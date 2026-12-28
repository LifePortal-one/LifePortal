import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Inject, Injectable, Logger, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { InjectModel, Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { ArrayMaxSize, IsArray, IsInt, IsMongoId, IsOptional, IsString, Matches, Min } from 'class-validator';
import { isValidObjectId, Types, type Model } from 'mongoose';
import { SCAN_PHOTO_DAYS, type MealGuess, type MealScan, type MealScanItem, type MealScansPage } from '@life-portal/shared-types';
import { cleanJpeg } from '@life-portal/shared-domain';
import { RequireModule } from '../access/access.module';
import { CurrentUser } from '../auth/current-user.decorator';
import { CONFIG, type AppConfig } from '../config/configuration';
import { StorageService } from '../storage/storage.module';

/**
 * LP-80: every meal photo kept as a scan. The photo (as sent to the AI, 1024 px) and a small
 * thumbnail go to the person's private storage for `SCAN_PHOTO_DAYS`, read through signed links
 * only; the result (what the AI saw, the person's answers, what was logged) stays until the scan
 * is deleted. Keeping a scan never fails a guess: a storage problem leaves the scan without its
 * photo, logged for whoever runs the server.
 */

/** A diary row made from a scan's item: its id, and the amount and kcal it was logged with when known (LP-559). */
export interface LoggedEntry {
  id: string;
  amount?: number;
  kcal?: number;
}

@Schema({ _id: false, versionKey: false })
class ScanFileRow {
  @Prop({ required: true }) key!: string;
  /** LP-85: the picture's size, so a shared scan is laid out before it loads. */
  @Prop() width?: number;
  @Prop() height?: number;
}
const ScanFileSchema = SchemaFactory.createForClass(ScanFileRow);

@Schema({ collection: 'meal_scans', timestamps: true, versionKey: false })
export class MealScanRow {
  @Prop({ required: true }) userId!: string;
  @Prop({ required: true }) day!: string;
  @Prop({ type: ScanFileSchema }) photo?: ScanFileRow;
  @Prop({ type: ScanFileSchema }) thumb?: ScanFileRow;
  /** The last day the photo is kept; the daily clean-up deletes it after. */
  @Prop() photoUntil?: string;
  @Prop() model?: string;
  @Prop({ type: [Object], default: [] }) items!: MealScanItem[];
  @Prop() note?: string;
  @Prop({ type: [String], default: undefined }) answers?: string[];
  @Prop({ type: String, default: 'open' }) status!: 'open' | 'logged';
  @Prop({ type: [String], default: undefined }) entryIds?: string[];
  createdAt!: Date;
}
export const MealScanSchema = SchemaFactory.createForClass(MealScanRow);
MealScanSchema.index({ userId: 1, _id: -1 });
MealScanSchema.index({ photoUntil: 1 });

const PAGE = 30;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

const addDays = (day: string, days: number) => {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

/** The items as kept: what the AI saw and what it was matched to, with the numbers at the time. */
export function scanItems(guess: Pick<MealGuess, 'items'>): MealScanItem[] {
  return guess.items.map((item) => {
    const facts =
      item.match.kind === 'own'
        ? { energyKcal: item.match.food.energyKcalPer100, proteinMg: item.match.food.proteinMgPer100 }
        : item.match.kind === 'world'
          ? { energyKcal: item.match.result.energyKcalPer100 ?? 0, proteinMg: item.match.result.proteinMgPer100 ?? 0 }
          : { energyKcal: item.per100.energyKcal, proteinMg: item.per100.proteinMg };
    return {
      name: item.name,
      amount: item.amount,
      unit: item.unit,
      kind: item.match.kind,
      ...(item.match.kind === 'own'
        ? { matchName: item.match.food.name, ref: `own:${item.match.food.id}` }
        : item.match.kind === 'world'
          ? { matchName: item.match.result.name, ...(item.match.result.worldId ? { ref: `world:${item.match.result.worldId}` } : {}) }
          : { per100: item.per100, ...(item.fromLabel ? { fromLabel: true as const } : {}), ...(item.brand ? { brand: item.brand } : {}) }),
      energyKcal: Math.round((facts.energyKcal * item.amount) / 100),
      proteinMg: Math.round((facts.proteinMg * item.amount) / 100),
    };
  });
}

/** LP-559: told when a scan is kept or deleted (the coach's chat shows it, or stops showing it). */
export interface ScanWatcher {
  kept(userId: string, scan: ScanRow): Promise<void>;
  removed(userId: string, scanId: string): Promise<void>;
}
export type ScanRow = MealScanRow & { _id: unknown };

@Injectable()
export class MealScansService {
  private readonly logger = new Logger(MealScansService.name);
  private readonly watchers: ScanWatcher[] = [];

  constructor(
    @InjectModel(MealScanRow.name) private readonly scans: Model<MealScanRow>,
    private readonly storage: StorageService,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {}

  watch(watcher: ScanWatcher): void {
    this.watchers.push(watcher);
  }

  /** A new scan for a guess. Never throws: returns no id when even the record could not be kept. */
  async keep(userId: string, day: string, guess: MealGuess, photo: string, thumb?: string): Promise<string | undefined> {
    try {
      const id = new Types.ObjectId();
      const files: Partial<Record<'photo' | 'thumb', ScanFileRow>> = {};
      if (this.storage.configured) {
        for (const [field, data, suffix] of [['photo', photo, ''], ['thumb', thumb, '-t']] as const) {
          const bytes = data ? cleanJpeg(new Uint8Array(Buffer.from(data, 'base64'))) : null;
          if (!bytes) continue;
          const key = `scans/${userId}/${String(id)}${suffix}.jpg`;
          try {
            await this.storage.write(key, 'image/jpeg', bytes.bytes);
            files[field] = { key, width: bytes.width, height: bytes.height };
          } catch (error) {
            this.logger.warn(`A scan's ${field} could not be stored: ${(error as Error).message}`);
          }
        }
      }
      const row = await this.scans.create({
        _id: id,
        userId,
        day,
        ...files,
        ...(files.photo ? { photoUntil: addDays(day, SCAN_PHOTO_DAYS) } : {}),
        model: guess.model,
        items: scanItems(guess),
        ...(guess.note ? { note: guess.note } : {}),
      });
      for (const watcher of this.watchers) await watcher.kept(userId, row.toObject()).catch((error: Error) => this.logger.warn(`A scan could not be shown in the chat: ${error.message}`));
      return String(id);
    } catch (error) {
      this.logger.warn(`A scan could not be kept: ${(error as Error).message}`);
      return undefined;
    }
  }

  /** The person answered the AI's questions: the corrected result replaces the first. Never throws. */
  async corrected(userId: string, scanId: string | undefined, guess: MealGuess, answers: string[]): Promise<void> {
    if (!scanId || !isValidObjectId(scanId)) return;
    try {
      await this.scans.updateOne(
        { _id: scanId, userId, status: 'open' },
        { $set: { items: scanItems(guess), model: guess.model, ...(guess.note ? { note: guess.note } : {}) }, $push: { answers: { $each: answers.slice(0, 2).map((answer) => answer.slice(0, 300)) } } },
      );
    } catch (error) {
      this.logger.warn(`A scan could not be updated: ${(error as Error).message}`);
    }
  }

  /** What was logged from a scan: by item position, with the diary rows it became. */
  async logged(userId: string, scanId: string, items: number[], entries: LoggedEntry[]): Promise<MealScan> {
    await this.markLogged(userId, scanId, items, entries);
    return this.view((await this.scans.findById(scanId).lean())!);
  }

  /**
   * LP-426: the same for a plate logged with its scan named in the request. Never throws: the
   * meals are saved, and a scan deleted meanwhile is no reason to refuse them.
   */
  async loggedWithMeals(userId: string, scanId: string, items: number[], entries: LoggedEntry[]): Promise<void> {
    try {
      await this.markLogged(userId, scanId, items, entries);
    } catch (error) {
      this.logger.warn(`A scan could not be marked as logged: ${(error as Error).message}`);
    }
  }

  /** LP-519: the person undid a log the coach made from a scan: those items can be logged again. */
  async unlogged(userId: string, scanId: string, items: number[]): Promise<void> {
    const row = await this.own(userId, scanId);
    const left = row.items.some((item, index) => item.logged && !items.includes(index));
    const set: Record<string, unknown> = left ? {} : { status: 'open', entryIds: [] };
    const unset: Record<string, ''> = {};
    for (const index of items)
      if (Number.isInteger(index) && index >= 0 && index < row.items.length) {
        set[`items.${index}.logged`] = false;
        unset[`items.${index}.loggedAmount`] = '';
        unset[`items.${index}.loggedKcal`] = '';
      }
    await this.scans.updateOne({ _id: scanId, userId }, { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) });
  }

  private async markLogged(userId: string, scanId: string, items: number[], entries: LoggedEntry[]): Promise<void> {
    const row = await this.own(userId, scanId);
    const set: Record<string, unknown> = { status: 'logged', entryIds: entries.map((entry) => entry.id).slice(0, 50) };
    // LP-559: the diary rows come in the order of the items they were logged from, so each item
    // keeps the amount and kcal that were logged (the review may have changed the amount).
    const paired = entries.length === items.length;
    items.forEach((index, at) => {
      if (!Number.isInteger(index) || index < 0 || index >= row.items.length) return;
      set[`items.${index}.logged`] = true;
      const entry = paired ? entries[at] : undefined;
      if (entry?.amount != null && entry.kcal != null) {
        set[`items.${index}.loggedAmount`] = entry.amount;
        set[`items.${index}.loggedKcal`] = entry.kcal;
      }
    });
    await this.scans.updateOne({ _id: scanId, userId }, { $set: set });
  }

  async list(userId: string, options: { before?: string; day?: string; ids?: string[] } = {}): Promise<MealScansPage> {
    const filter: Record<string, unknown> = { userId };
    if (options.before && isValidObjectId(options.before)) filter['_id'] = { $lt: new Types.ObjectId(options.before) };
    if (options.day && DAY.test(options.day)) filter['day'] = options.day;
    if (options.ids) filter['_id'] = { $in: options.ids.filter((id) => isValidObjectId(id)).map((id) => new Types.ObjectId(id)) };
    const rows = await this.scans.find(filter).sort({ _id: -1 }).limit(PAGE + 1).lean();
    return { scans: await Promise.all(rows.slice(0, PAGE).map((row) => this.view(row))), hasMore: rows.length > PAGE };
  }

  /** The scans of a day or matching words, for the AI coach (LP-81). Text only. */
  async find(userId: string, options: { id?: string; day?: string; words?: string[]; limit: number }): Promise<(MealScanRow & { _id: unknown })[]> {
    const filter: Record<string, unknown> = { userId };
    if (options.id) {
      if (!isValidObjectId(options.id)) return [];
      filter['_id'] = new Types.ObjectId(options.id);
    }
    if (options.day && DAY.test(options.day)) filter['day'] = options.day;
    if (options.words?.length) {
      const pattern = options.words.map((word) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
      filter['$or'] = [{ 'items.name': { $regex: pattern, $options: 'i' } }, { 'items.matchName': { $regex: pattern, $options: 'i' } }, { note: { $regex: pattern, $options: 'i' } }];
    }
    return this.scans.find(filter).sort({ _id: -1 }).limit(options.limit).lean();
  }

  /** Several of a person's scans by id, as stored: for the messages that show them (LP-559). */
  async byIds(userId: string, ids: string[]): Promise<Map<string, ScanRow>> {
    const valid = [...new Set(ids)].filter((id) => isValidObjectId(id));
    const rows = valid.length ? await this.scans.find({ _id: { $in: valid }, userId }).lean() : [];
    return new Map(rows.map((row) => [String(row._id), row]));
  }

  /** One item of a person's scan, or nothing (LP-81: logging from a scan in the coach). */
  async item(userId: string, scanId: string, index: number): Promise<MealScanItem | undefined> {
    const row = isValidObjectId(scanId) ? await this.scans.findOne({ _id: scanId, userId }).lean() : null;
    return Number.isInteger(index) ? row?.items[index] : undefined;
  }

  /** A scan as the coach reads it: one line, items numbered, nothing private beyond the person's own. */
  static line(row: { _id: unknown; day: string; items: MealScanItem[]; status: string; photo?: unknown }): string {
    const items = row.items.map((item, index) => `${index} ${item.name} ${item.amount} ${item.unit} (${item.kind === 'own' ? 'their food' : item.kind === 'world' ? 'database' : item.fromLabel ? `read from the label${item.brand ? `, brand ${item.brand}` : ''}` : 'AI estimate'}, ${item.energyKcal} kcal, ${item.logged ? (item.loggedAmount != null && item.loggedAmount !== item.amount ? `logged as ${item.loggedAmount} ${item.unit}, ${item.loggedKcal} kcal` : 'logged') : 'not logged'})`);
    return `[scan ${String(row._id)} · ${row.day}${row.photo ? '' : ' · no photo'}: ${items.join('; ') || 'no food found'}]`;
  }

  async get(userId: string, scanId: string): Promise<MealScan> {
    return this.view(await this.own(userId, scanId));
  }

  /**
   * LP-85: what is needed to send a scan into a chat: its photo (if still kept) and a caption
   * listing what the AI saw. The caller copies the file; nothing here leaves the owner's scans.
   */
  async forSharing(userId: string, scanId: string): Promise<{ photo?: { key: string; width: number; height: number }; caption: string }> {
    const row = await this.own(userId, scanId);
    const total = row.items.reduce((sum, item) => sum + item.energyKcal, 0);
    const caption = `${row.items.map((item) => `${item.name} ${item.amount} ${item.unit}`).join(' · ') || 'A meal'} · about ${total.toLocaleString('en-GB')} kcal`;
    return { ...(row.photo ? { photo: { key: row.photo.key, width: row.photo.width ?? 1024, height: row.photo.height ?? 1024 } } : {}), caption: caption.slice(0, 1000) };
  }

  /** A scan's own photo, as stored, for the AI to look at again (LP-81). Null once it has expired. */
  async photoBase64(userId: string, scanId: string): Promise<string | null> {
    const row = await this.own(userId, scanId);
    if (!row.photo || !this.storage.configured) return null;
    const bytes = await this.storage.read(row.photo.key, 3_000_000).catch(() => null);
    return bytes ? Buffer.from(bytes).toString('base64') : null;
  }

  async remove(userId: string, scanId: string): Promise<void> {
    const row = await this.own(userId, scanId);
    for (const file of [row.photo, row.thumb]) if (file && this.storage.configured) await this.storage.delete(file.key);
    await this.scans.deleteOne({ _id: scanId, userId });
    for (const watcher of this.watchers) await watcher.removed(userId, scanId);
  }

  @Cron(CronExpression.EVERY_DAY_AT_3AM, { name: 'expire-scan-photos' })
  async expireDaily(): Promise<void> {
    if (this.config.disableSchedules) return;
    await this.expirePhotos(new Date().toISOString().slice(0, 10));
  }

  /** Photos past their 90 days are deleted; the results stay. A failed delete is tried again tomorrow. */
  async expirePhotos(today: string): Promise<number> {
    const rows = await this.scans.find({ photoUntil: { $lt: today } }).limit(500).lean();
    let done = 0;
    for (const row of rows) {
      const files = [row.photo, row.thumb].filter((file): file is ScanFileRow => !!file);
      const deleted = this.storage.configured ? (await Promise.all(files.map((file) => this.storage.delete(file.key)))).every(Boolean) : true;
      if (!deleted) continue;
      await this.scans.updateOne({ _id: row._id }, { $unset: { photo: '', thumb: '', photoUntil: '' } });
      done += 1;
    }
    return done;
  }

  private async own(userId: string, scanId: string) {
    const row = isValidObjectId(scanId) ? await this.scans.findOne({ _id: scanId, userId }).lean() : null;
    if (!row) throw new NotFoundException('That scan is gone.');
    return row;
  }

  private async view(row: MealScanRow & { _id: unknown }): Promise<MealScan> {
    const signed = async (file?: ScanFileRow) => (file && this.storage.configured ? await this.storage.presignGet(file.key).catch(() => undefined) : undefined);
    const [thumbUrl, photoUrl] = await Promise.all([signed(row.thumb), signed(row.photo)]);
    return {
      id: String(row._id),
      day: row.day,
      createdAt: new Date(row.createdAt).toISOString(),
      items: row.items,
      ...(row.note ? { note: row.note } : {}),
      ...(row.answers?.length ? { answers: row.answers } : {}),
      status: row.status,
      ...(thumbUrl ? { thumbUrl } : {}),
      ...(photoUrl ? { photoUrl } : {}),
      ...(row.photoUntil ? { photoUntil: row.photoUntil } : {}),
    };
  }
}

class ScansQuery {
  @IsOptional() @IsString() before?: string;
  @IsOptional() @Matches(DAY) day?: string;
  @IsOptional() @IsString() today?: string;
}
class ScanLoggedDto {
  @IsArray() @ArrayMaxSize(25) @IsInt({ each: true }) @Min(0, { each: true }) items!: number[];
  @IsArray() @ArrayMaxSize(50) @IsMongoId({ each: true }) entryIds!: string[];
}

/** A person's own scans. Closed to pages (no `@ForPages`): it is one person's meals. */
@RequireModule('nutrition')
@Controller('nutrition/meal-scans')
export class MealScansController {
  constructor(private readonly scans: MealScansService) {}

  @Get()
  list(@CurrentUser('userId') userId: string, @Query() query: ScansQuery) {
    return this.scans.list(userId, query);
  }

  @Get(':id')
  get(@CurrentUser('userId') userId: string, @Param('id') id: string) {
    return this.scans.get(userId, id);
  }

  @Post(':id/logged')
  @HttpCode(200)
  logged(@CurrentUser('userId') userId: string, @Param('id') id: string, @Body() dto: ScanLoggedDto) {
    if (!dto.items.length) throw new BadRequestException('Say which items were logged.');
    return this.scans.logged(userId, id, dto.items, dto.entryIds.map((entryId) => ({ id: entryId })));
  }

  @Delete(':id')
  @HttpCode(204)
  async remove(@CurrentUser('userId') userId: string, @Param('id') id: string) {
    await this.scans.remove(userId, id);
  }
}

