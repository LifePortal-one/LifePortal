import { BadRequestException, ForbiddenException, HttpException, HttpStatus, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import type { BoughtProducts, Currency, ReceiptItem, ReceiptView, SpendSortModel } from '@life-portal/shared-types';
import { cleanJpeg, fitsSearch, RECEIPT_SCHEMA, RECEIPT_SYSTEM, readReceipt, receiptPrompt } from '@life-portal/shared-domain';
import { AiCoreService } from '../ai/ai-core';
import { AnthropicGuesser } from '../nutrition/meal-guess';
import { StorageService } from '../storage/storage.module';
import type { ReceiptDto } from './spending.dto';
import { SpendReceiptRow, SpendSortingRow } from './spending.schemas';
import { SpendingService } from './spending.service';

/** Small faded print in Georgian: the best reader there is. */
const MODEL: SpendSortModel = 'claude-opus-5-6';
const READ_MS = 120_000;
const READ_TOKENS = 16_000;
/** Each costs real money. */
const READS_PER_DAY = 40;
/** A long receipt, in parts. */
const PHOTOS_MAX = 4;
const PHOTO_BYTES = 1_500_000;
const PRODUCTS_SHOWN = 200;

type Row = SpendReceiptRow & { _id: unknown };

/**
 * LP-623: the receipt of a payment. Its photos are private files read through links signed per read;
 * they go to the AI only when the person allowed receipts, with the names of their categories and
 * nothing of the payment or of them. A split is offered from the products and saved only as the
 * person's own decision.
 */
@Injectable()
export class SpendReceiptsService {
  private readonly logger = new Logger(SpendReceiptsService.name);

  constructor(
    @InjectModel(SpendReceiptRow.name) private readonly receipts: Model<SpendReceiptRow>,
    @InjectModel(SpendSortingRow.name) private readonly rows: Model<SpendSortingRow>,
    private readonly spending: SpendingService,
    private readonly storage: StorageService,
    private readonly claude: AnthropicGuesser,
    private readonly ai: AiCoreService,
  ) {}

  async view(userId: string, paymentId: string): Promise<ReceiptView> {
    await this.spending.one(userId, paymentId);
    const [row, allowed] = await Promise.all([this.receipts.findOne({ userId, paymentId }).lean<Row | null>(), this.allowed(userId)]);
    return { ...(row ? { receipt: await this.read(row) } : {}), canKeep: this.storage.configured, canRead: this.claude.available, allowed };
  }

  async allow(userId: string, allowed: boolean): Promise<{ allowed: boolean }> {
    await this.rows.updateOne({ userId }, allowed ? { $set: { receiptsAllowedAt: new Date() } } : { $unset: { receiptsAllowedAt: '' } }, { upsert: true });
    return { allowed };
  }

  async addPhoto(userId: string, paymentId: string, data: string): Promise<ReceiptView> {
    const payment = await this.spending.one(userId, paymentId);
    if (!this.storage.configured) throw new ServiceUnavailableException('Photos cannot be kept right now.');
    const photo = cleanJpeg(new Uint8Array(Buffer.from(data.replace(/^data:image\/jpeg;base64,/, ''), 'base64')));
    if (!photo || photo.bytes.length > PHOTO_BYTES || Math.min(photo.width, photo.height) < 64 || Math.max(photo.width, photo.height) > 4096) throw new BadRequestException('That is not a photo that can be kept.');
    await this.receipts.updateOne({ userId, paymentId }, { $setOnInsert: { currency: payment.currency } }, { upsert: true });
    const key = `receipts/${userId}/${paymentId}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}.jpg`;
    await this.storage.write(key, 'image/jpeg', photo.bytes);
    const kept = await this.receipts.updateOne({ userId, paymentId, [`photos.${PHOTOS_MAX - 1}`]: { $exists: false } }, { $push: { photos: { key, width: photo.width, height: photo.height } } });
    if (!kept.matchedCount) {
      await this.storage.delete(key);
      throw new BadRequestException(`A receipt can have ${PHOTOS_MAX} photos.`);
    }
    return this.view(userId, paymentId);
  }

  async remove(userId: string, paymentId: string): Promise<ReceiptView> {
    await this.spending.dropReceipt(userId, paymentId);
    return this.view(userId, paymentId);
  }

  /** What the person corrected or typed in. */
  async save(userId: string, paymentId: string, dto: ReceiptDto): Promise<ReceiptView> {
    const payment = await this.spending.one(userId, paymentId);
    const items = dto.items.map((item): ReceiptItem => JSON.parse(JSON.stringify(item)));
    await this.receipts.updateOne({ userId, paymentId }, { $set: { items, otherCents: dto.otherCents, ...(dto.currency ? { currency: dto.currency } : {}) }, ...(dto.currency ? {} : { $setOnInsert: { currency: payment.currency } }) }, { upsert: true });
    return this.view(userId, paymentId);
  }

  async readPhotos(userId: string, today: string, paymentId: string): Promise<ReceiptView> {
    const row = await this.receipts.findOne({ userId, paymentId }).lean<Row | null>();
    if (!row?.photos.length) throw new NotFoundException('Add a photo of the receipt first.');
    if (!(await this.allowed(userId))) throw new ForbiddenException({ code: 'CONSENT_REQUIRED', message: 'Allow receipts to be read first.' });
    if (!this.claude.available) throw new ServiceUnavailableException('There is no AI to read it right now.');
    const model = await this.ai.grantSpending(today, MODEL);
    await this.countRead(userId, today);
    const { categories } = await this.spending.sortingBook(userId);
    const photos = await Promise.all(row.photos.map(async ({ key }) => {
      const bytes = await this.storage.read(key, PHOTO_BYTES).catch(() => null);
      if (!bytes) throw new ServiceUnavailableException('A photo could not be opened. Try again.');
      return Buffer.from(bytes).toString('base64');
    }));
    let json: unknown;
    try {
      const answer = await this.claude.ask(model, photos, { name: 'receipt', system: RECEIPT_SYSTEM, prompt: receiptPrompt(categories), schema: RECEIPT_SCHEMA as unknown as Record<string, unknown>, timeoutMs: READ_MS, maxTokens: READ_TOKENS });
      void this.ai.recordDaily(today, model, 'spending', answer.usage);
      json = answer.json;
    } catch (error) {
      this.logger.warn(`A receipt was not read: ${error instanceof Error ? error.message : String(error)}`);
      throw new ServiceUnavailableException('The AI could not be reached. Try again in a while.');
    }
    const read = readReceipt(json, categories);
    if (!read) throw new BadRequestException('No receipt could be read in that photo. Try a sharper one, flat and in good light.');
    await this.receipts.updateOne({ userId, paymentId }, { $set: { ...read, readAt: new Date() } });
    return this.view(userId, paymentId);
  }

  /** Every product bought, the newest first. */
  async products(userId: string, search: string): Promise<BoughtProducts> {
    const receipts = await this.receipts.find({ userId, 'items.0': { $exists: true } }).select('paymentId currency items').lean<Row[]>();
    const payments = new Map((receipts.length ? await this.spending.list(userId) : []).map((payment) => [payment.id, payment]));
    const all = receipts.flatMap((row) => {
      const payment = payments.get(row.paymentId);
      return payment ? row.items.filter((item) => fitsSearch(item, search)).map(({ name, printed, cents, count, unit }) => ({ paymentId: row.paymentId, day: payment.day, ...(payment.merchant ? { shop: payment.merchant } : {}), name, printed, cents, currency: row.currency as Currency, count, unit })) : [];
    });
    return { rows: all.sort((a, b) => b.day.localeCompare(a.day)).slice(0, PRODUCTS_SHOWN), found: all.length, receipts: receipts.length };
  }

  private async allowed(userId: string): Promise<boolean> {
    return !!(await this.rows.findOne({ userId }).select('receiptsAllowedAt').lean())?.receiptsAllowedAt;
  }

  private async countRead(userId: string, today: string): Promise<void> {
    await this.rows.updateOne({ userId, readsDay: { $ne: today } }, { $set: { readsDay: today, reads: 0 } });
    const counted = await this.rows.updateOne({ userId, readsDay: today, reads: { $lt: READS_PER_DAY } }, { $inc: { reads: 1 } });
    if (!counted.matchedCount) throw new HttpException('That is enough receipts for today. You can go on tomorrow.', HttpStatus.TOO_MANY_REQUESTS);
  }

  private async read(row: Row) {
    const photos = this.storage.configured ? await Promise.all(row.photos.map(async ({ key, width, height }) => ({ url: await this.storage.presignGet(key), width, height }))) : [];
    return { paymentId: row.paymentId, photos, currency: row.currency as Currency, items: row.items, otherCents: row.otherCents, ...(row.readAt ? { readAt: row.readAt.toISOString() } : {}) };
  }
}
