import { Controller, Get, Injectable, Logger } from '@nestjs/common';
import { InjectModel, Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { addDays, barcodeMarket, canonicalBarcode } from '@life-portal/shared-domain';
import type { BarcodeLookupResponse, ScanCoverage, ScanMarket, ScanOutcome, ScanReport, WorldFoodSource } from '@life-portal/shared-types';
import { AccessService } from '../access/access.module';
import { CurrentUser } from '../auth/current-user.decorator';
import { UsFoodRow } from './us-foods';

/** Both are kept this long after the day (the code's last scan), then Mongo deletes them. */
export const SCAN_COUNT_DAYS = 365;
const REPORT_DAYS = 30;
const MISSES_SHOWN = 100;
const DAY_MS = 86_400_000;
/** The most scans remembered in a day to count each person's packet once. */
const REMEMBERED = 50_000;

/** LP-529: a day, where the barcode is from, how the scan ended, a count. Never who. */
@Schema({ collection: 'barcode_scans_daily', timestamps: false, versionKey: false })
export class BarcodeScanDaily {
  @Prop({ required: true }) day!: string;
  @Prop({ type: String, required: true }) market!: ScanMarket;
  @Prop({ type: String, required: true }) outcome!: ScanOutcome;
  @Prop({ required: true, default: 0 }) count!: number;
  @Prop({ required: true }) expiresAt!: Date;
}
export const BarcodeScanDailySchema = SchemaFactory.createForClass(BarcodeScanDaily);
BarcodeScanDailySchema.index({ day: 1, market: 1, outcome: 1 }, { unique: true });
BarcodeScanDailySchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

/** LP-529: a barcode nobody could be answered for: the product's code and a count, never who. */
@Schema({ collection: 'barcode_misses', timestamps: false, versionKey: false })
export class BarcodeMiss {
  @Prop({ type: String, required: true }) _id!: string;
  @Prop({ type: String, required: true }) market!: ScanMarket;
  @Prop({ required: true, default: 0 }) count!: number;
  @Prop({ required: true }) lastDay!: string;
  @Prop({ required: true }) expiresAt!: Date;
}
export const BarcodeMissSchema = SchemaFactory.createForClass(BarcodeMiss);
BarcodeMissSchema.index({ count: -1 });
BarcodeMissSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export function scanOutcome(answer: BarcodeLookupResponse, source?: WorldFoodSource): ScanOutcome {
  if (source) return source;
  if (!answer.available) return 'unanswered';
  return answer.result ? 'unusable' : 'missing';
}

@Injectable()
export class ScanCountsService {
  private readonly logger = new Logger(ScanCountsService.name);
  /** Today's scans already counted, in memory only: the camera reads a packet again and again. */
  private counted = { day: '', scans: new Set<string>() };

  constructor(
    @InjectModel(BarcodeScanDaily.name) private readonly daily: Model<BarcodeScanDaily>,
    @InjectModel(BarcodeMiss.name) private readonly misses: Model<BarcodeMiss>,
    @InjectModel(UsFoodRow.name) private readonly usFoods: Model<UsFoodRow>,
    private readonly access: AccessService,
  ) {}

  /** Never awaited by the scan and never throws. The person is used only to count a packet once a day. */
  record(userId: string, scanned: string, answer: BarcodeLookupResponse, source?: WorldFoodSource, now = new Date()): void {
    const code = canonicalBarcode(scanned);
    // A code typed or misread is not a packet we lack.
    if (!code) return;
    const day = now.toISOString().slice(0, 10);
    if (this.counted.day !== day || this.counted.scans.size >= REMEMBERED) this.counted = { day, scans: new Set() };
    const outcome = scanOutcome(answer, source);
    const once = `${userId}|${code}|${outcome}`;
    if (this.counted.scans.has(once)) return;
    this.counted.scans.add(once);
    void this.write(code, day, outcome).catch((error: unknown) => {
      this.logger.warn(`A scan was not counted: ${error instanceof Error ? error.message : String(error)}`);
    });
  }

  private async write(code: string, day: string, outcome: ScanOutcome): Promise<void> {
    const market = barcodeMarket(code);
    const expiresAt = new Date(Date.parse(`${day}T00:00:00Z`) + (SCAN_COUNT_DAYS + 1) * DAY_MS);
    await this.daily.updateOne({ day, market, outcome }, { $inc: { count: 1 }, $setOnInsert: { expiresAt } }, { upsert: true });
    // A shop's own code holds a weight or price, so it is never a product to look for.
    if (market === 'store' || outcome === 'unanswered') return;
    if (outcome === 'missing' || outcome === 'unusable') {
      await this.misses.updateOne({ _id: code }, { $inc: { count: 1 }, $set: { market, lastDay: day, expiresAt } }, { upsert: true });
    } else await this.misses.deleteOne({ _id: code });
  }

  async report(userId: string, now = new Date()): Promise<ScanReport> {
    this.access.requireDeveloper(userId);
    const from = addDays(now.toISOString().slice(0, 10), 1 - REPORT_DAYS);
    const [days, misses] = await Promise.all([
      this.daily.find({ day: { $gte: from } }).lean(),
      this.misses.find().sort({ count: -1, lastDay: -1 }).limit(MISSES_SHOWN).lean(),
    ]);
    const empty = (): ScanCoverage => ({ scans: 0, found: 0, unusable: 0, missing: 0, unanswered: 0 });
    const markets: ScanReport['markets'] = { us: empty(), other: empty(), store: empty() };
    for (const { market, outcome, count } of days) {
      const of = markets[market];
      const kind = outcome === 'unusable' || outcome === 'missing' || outcome === 'unanswered' ? outcome : 'found';
      of[kind] += count;
      if (kind !== 'unanswered') of.scans += count;
    }
    // A newer USDA list may have brought some since.
    const known = new Set((await this.usFoods.find({ _id: { $in: misses.map((miss) => miss._id) } }, { _id: 1 }).lean()).map((row) => row._id));
    return {
      days: REPORT_DAYS,
      markets,
      misses: misses.filter((miss) => !known.has(miss._id)).map(({ _id, market, count, lastDay }) => ({ code: _id, market, count, lastDay })),
    };
  }
}

/** Developer only. */
@Controller('nutrition/scans')
export class ScanCountsController {
  constructor(private readonly counts: ScanCountsService) {}

  @Get('report')
  report(@CurrentUser('userId') userId: string) {
    return this.counts.report(userId);
  }
}
