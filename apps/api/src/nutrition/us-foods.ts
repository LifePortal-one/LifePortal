import { createHash } from 'node:crypto';
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { createGunzip } from 'node:zlib';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectModel, Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Cron, CronExpression } from '@nestjs/schedule';
import type { Model } from 'mongoose';
import { canonicalBarcode, type UsPackagedFood } from '@life-portal/shared-domain';
import type { FoodLookupResult, WorldFoodStats } from '@life-portal/shared-types';
import { CONFIG, type AppConfig } from '../config/configuration';
import { WorldFoodImportRow } from './world-food-imports';

/**
 * LP-528: USDA's Branded Foods, the label of every US packet its makers reported, found by barcode.
 *
 * Its own collection, not more rows of `world_foods`: hundreds of thousands of products there would
 * crowd every search by name and slow it down. A scan reads one row here by its id; the product then
 * joins `world_foods` like any other, so what people really scan becomes searchable.
 *
 * USDA's file is several gigabytes, so a GitHub job (`.github/workflows/us-foods.yml`) boils it down
 * and attaches the list to the repository's `us-foods` release. The server asks once a day whether
 * there is a newer one and loads it line by line, gently, carrying on after a restart.
 */
@Schema({ collection: 'us_foods', versionKey: false })
export class UsFoodRow {
  /** The barcode as `canonicalBarcode()` writes it: 13 digits. */
  @Prop({ type: String, required: true }) _id!: string;
  /** Which list it came with (`listId()`); a row the newest list lacks is removed. */
  @Prop({ required: true }) list!: string;
  @Prop({ required: true }) fdcId!: number;
  @Prop({ required: true }) name!: string;
  @Prop() brand?: string;
  @Prop({ type: String, required: true, enum: ['g', 'ml'] }) unit!: 'g' | 'ml';
  @Prop() servingSize?: number;
  @Prop({ required: true }) energyKcalPer100!: number;
  @Prop() proteinMgPer100?: number;
  @Prop() fatMgPer100?: number;
  @Prop() carbMgPer100?: number;
  @Prop() fibreMgPer100?: number;
  @Prop() sugarMgPer100?: number;
  @Prop() satFatMgPer100?: number;
  @Prop() sodiumMgPer100?: number;
}
export const UsFoodSchema = SchemaFactory.createForClass(UsFoodRow);

interface Manifest {
  date: string;
  count: number;
  file: string;
  sha256: string;
}

/** The date of USDA's file, and the list made from it: a better job makes a new list from the same file. */
const listId = (manifest: Manifest) => `${manifest.date}-${manifest.sha256.slice(0, 8)}`;

const KEY = 'usFoods';
const RELEASE = 'https://github.com/LifePortal-one/LifePortal/releases/download/us-foods';
const DAY_MS = 24 * 60 * 60 * 1000;
const BATCH = 500;

@Injectable()
export class UsFoodsService {
  private readonly logger = new Logger(UsFoodsService.name);
  private running?: Promise<void>;
  private askedAt = 0;
  /** Where the list is, and the rest between two batches so people's requests go first; tests change both. */
  release = RELEASE;
  pauseMs = 1000;

  constructor(
    @InjectModel(UsFoodRow.name) private readonly rows: Model<UsFoodRow>,
    @InjectModel(WorldFoodImportRow.name) private readonly imports: Model<WorldFoodImportRow>,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {}

  async find(code: string): Promise<FoodLookupResult | undefined> {
    const id = canonicalBarcode(code);
    const row = id ? await this.rows.findById(id).lean() : null;
    if (!row) return undefined;
    const { _id, list: _list, fdcId, ...facts } = row;
    return {
      ...facts,
      code: _id,
      attribution: `Source: USDA FoodData Central (public domain), from the maker's label. https://fdc.nal.usda.gov/food-details/${fdcId}/nutrients`,
    };
  }

  async stats(): Promise<WorldFoodStats['usFoods']> {
    const [foods, state] = await Promise.all([this.rows.estimatedDocumentCount(), this.imports.findOne({ key: KEY }).lean()]);
    return {
      status: state?.status ?? 'idle',
      foods,
      ...(state?.list ? { date: state.list.slice(0, 10) } : {}),
      ...(state?.error ? { error: state.error } : {}),
    };
  }

  /** Once a day for a newer list; every half hour while one is half loaded. */
  @Cron(CronExpression.EVERY_30_MINUTES, { name: 'us-foods' })
  async refresh(): Promise<void> {
    if (this.config.disableSchedules) return;
    const state = await this.imports.findOne({ key: KEY }).lean();
    if (state?.status === 'done' && Date.now() - this.askedAt < DAY_MS) return;
    await this.load();
  }

  load(): Promise<void> {
    this.running ??= this.loadNewest()
      .catch(async (error: unknown) => {
        const message = error instanceof Error ? error.message : String(error);
        this.logger.warn(`US foods stopped: ${message}`);
        await this.imports
          .updateOne({ key: KEY, status: { $ne: 'done' } }, { $set: { status: 'paused', error: 'Loading stopped. It carries on within half an hour.' } })
          .catch(() => undefined);
      })
      .finally(() => {
        this.running = undefined;
      });
    return this.running;
  }

  private async loadNewest(): Promise<void> {
    const response = await fetch(`${this.release}/manifest.json`, { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`The list answered ${response.status}.`);
    const manifest = (await response.json()) as Manifest;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(manifest.date) || !/^[\w.-]+$/.test(manifest.file) || !/^[0-9a-f]{64}$/.test(manifest.sha256) || !(manifest.count > 0)) throw new Error('The list has a manifest that cannot be read.');
    this.askedAt = Date.now();
    const state = await this.imports.findOne({ key: KEY }).lean();
    const list = listId(manifest);
    const same = state?.list === list;
    if (same && state?.status === 'done') return;
    // `imported` counts the lines already written, so a restart (every deploy is one) skips them.
    const skip = same ? (state?.imported ?? 0) : 0;
    await this.imports.updateOne({ key: KEY }, { $set: { status: 'running', list, imported: skip }, $unset: { error: '' } }, { upsert: true });

    const file = await fetch(`${this.release}/${manifest.file}`);
    if (!file.ok || !file.body) throw new Error(`The list's file answered ${file.status}.`);
    const source = Readable.fromWeb(file.body as never);
    const gunzip = createGunzip();
    // `pipe` does not pass a broken download on; without this the loop below would wait for ever.
    source.on('error', (error) => gunzip.destroy(error));
    const hash = createHash('sha256');
    source.on('data', (chunk: Buffer) => hash.update(chunk));
    const lines = createInterface({ input: source.pipe(gunzip), crlfDelay: Infinity });
    let seen = 0;
    let batch: UsPackagedFood[] = [];
    const write = async () => {
      if (batch.length === 0) return;
      const written = await this.rows.bulkWrite(
        batch.map(({ code, ...facts }) => ({ replaceOne: { filter: { _id: code }, replacement: { _id: code, ...facts, list }, upsert: true } })),
        { ordered: false },
      );
      // Unordered, Mongoose leaves out a row its schema refuses and says nothing: count them.
      if (written.matchedCount + written.upsertedCount !== batch.length) throw new Error('Some foods were refused.');
      batch = [];
      await this.imports.updateOne({ key: KEY }, { $set: { imported: seen } });
      await new Promise((resolve) => setTimeout(resolve, this.pauseMs));
    };
    for await (const line of lines) {
      if (!line) continue;
      seen += 1;
      if (seen <= skip) continue;
      batch.push(JSON.parse(line) as UsPackagedFood);
      if (batch.length >= BATCH) await write();
    }
    await write();
    if (seen !== manifest.count || hash.digest('hex') !== manifest.sha256) {
      await this.imports.updateOne({ key: KEY }, { $set: { imported: 0 } });
      throw new Error(`The list is not the one its manifest describes (${seen} of ${manifest.count} foods).`);
    }
    // Only after a whole list: products no longer in it.
    await this.rows.deleteMany({ list: { $ne: list } });
    await this.imports.updateOne({ key: KEY }, { $set: { status: 'done', imported: seen }, $unset: { error: '' } });
    this.logger.log(`US foods: ${seen} loaded from USDA's file of ${manifest.date}.`);
  }
}
