import { createHash } from 'node:crypto';
import { BadRequestException, Body, Controller, Get, Inject, Injectable, Logger, NotFoundException, Param, Patch, Post } from '@nestjs/common';
import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';
import { InjectModel, Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Cron, CronExpression } from '@nestjs/schedule';
import { isValidObjectId, type Model } from 'mongoose';
import type {
  BarcodeLookupResponse,
  FoodLookupResponse,
  FoodLookupResult,
  AiFoodLook,
  WorldFoodSource,
  WorldFoodStats,
} from '@life-portal/shared-types';
import { AccessService } from '../access/access.module';
import { CurrentUser } from '../auth/current-user.decorator';
import { CONFIG, type AppConfig } from '../config/configuration';
import { MediaService } from '../media/media.service';
import { barcodeForms, canonicalBarcode, cleanBrand, friendlyFoodName, kcalLooksWrong, queryTerms, rankFoods } from '@life-portal/shared-domain';
import { EVERYDAY_FOODS } from './everyday-foods';
import { everydayPhoto } from './everyday-photos';
import { OpenFoodFactsProvider } from './openfoodfacts.provider';
import { UsFoodsService } from './us-foods';
import { WorldFoodImportRow } from './world-food-imports';

/**
 * Spec 050: the world food catalogue. One shared collection of products, with no `userId`, that
 * grows every time anyone looks something up: each Open Food Facts product a search or a scan
 * returns is kept here, and the USDA's basic foods are imported once by the developer. A search
 * reads this first and asks Open Food Facts only when the catalogue has too little, within a
 * server-wide budget, because Open Food Facts allows about 10 searches a minute per address and
 * every person shares the server's.
 *
 * The catalogue is a cache of public data, never anyone's record: adding a product to one's foods
 * copies it into a `foods` row of their own, exactly as importing from Open Food Facts always did,
 * so a correction there never moves a past meal (the facts snapshot still applies on logging).
 */
@Schema({ collection: 'world_foods', timestamps: true, versionKey: false })
export class WorldFoodRow {
  @Prop({ type: String, required: true, enum: ['off', 'usda', 'usdaBranded'] }) source!: WorldFoodSource;
  /** Open Food Facts: the product code. USDA: the FDC id. US packaged foods (LP-528): the barcode. Unique with `source`. */
  @Prop({ required: true }) ref!: string;
  @Prop() barcode?: string;
  @Prop({ required: true, maxlength: 300 }) name!: string;
  @Prop({ maxlength: 200 }) brand?: string;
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
  /** Open Food Facts' address for the photo: fetched once by the server, never sent to a phone. */
  @Prop() imageUrl?: string;
  /** Our own copy of the photo (spec 050), signed per read like every stored image. */
  @Prop({ type: Object }) image?: { key: string; width: number; height: number };
  /** When the server last tried to keep the photo, so a broken one is not fetched on every search. */
  @Prop() photoTriedAt?: Date;
  @Prop({ required: true }) attribution!: string;
  /** Lower-cased words of the name and brand: the search matches the start of each. */
  @Prop({ type: [String], default: [] }) words!: string[];
  /** LP-261: a name the developer gave it, shown instead of the source's. */
  @Prop({ maxlength: 120 }) curatedName?: string;
  /** LP-261: the developer checked its figures: shown with the basic foods, marked as checked. */
  @Prop() checked?: boolean;
  /** LP-261: who made a photo the developer chose (a licence that allows it), shown with the source. */
  @Prop({ maxlength: 200 }) photoCredit?: string;
  /** LP-370: what a person corrected (`curate()`); the everyday-foods job never writes over these. */
  @Prop({ type: [String], default: undefined }) byHand?: ('name' | 'checked' | 'photo')[];
  /** How many times someone has added it to their foods. A count, never who. */
  @Prop({ default: 0 }) uses!: number;
  @Prop() lastUsedAt?: Date;
}
export const WorldFoodSchema = SchemaFactory.createForClass(WorldFoodRow);
WorldFoodSchema.index({ source: 1, ref: 1 }, { unique: true });
WorldFoodSchema.index({ barcode: 1 }, { sparse: true });
WorldFoodSchema.index({ words: 1, uses: -1 });

export type WorldFoodRecord = WorldFoodRow & { _id: unknown };
type Row = WorldFoodRecord;

/** Fewer catalogue hits than this and a search also asks Open Food Facts. */
const ENOUGH_HITS = 8;
const MAX_HITS = 20;
/** Basic foods read for one search before ranking: every match for any ordinary word. */
const GENERIC_CANDIDATES = 400;
const USDA_PAGE_SIZE = 200;
/** How long a search waits for photos it is fetching for the first time. */
const PHOTO_WAIT_MS = 1500;
/** A photo that could not be fetched is tried again after this long. */
const PHOTO_RETRY_MS = 7 * 24 * 60 * 60 * 1000;
/** LP-370: hourly tries for the everyday photos that did not come; then only the button tries again. */
const EVERYDAY_TRIES = 24;
/** Changes when `EVERYDAY_FOODS` does. */
const EVERYDAY_LIST = createHash('sha256').update(JSON.stringify(EVERYDAY_FOODS)).digest('hex').slice(0, 16);
const USDA_BASE = 'https://api.nal.usda.gov/fdc/v1';
/** LP-528: a photo from Open Food Facts on a food whose numbers are USDA's. */
const OFF_PHOTO_CREDIT = 'Open Food Facts, CC BY-SA';
const USDA_ATTRIBUTION = 'Source: USDA FoodData Central (public domain).';

/** Requests allowed in a sliding minute, for the whole server. */
export class Budget {
  private times: number[] = [];
  constructor(private readonly perMinute: number, private readonly now: () => number = Date.now) {}
  take(): boolean {
    const at = this.now();
    this.times = this.times.filter((time) => at - time < 60_000);
    if (this.times.length >= this.perMinute) return false;
    this.times.push(at);
    return true;
  }
}

/** The words a name is found by: lower-cased, accents dropped, punctuation as spaces. */
export function searchWords(...parts: (string | undefined)[]): string[] {
  const text = parts
    .filter(Boolean)
    .join(' ')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ');
  return [...new Set(text.split(' ').filter((word) => word.length > 0))].slice(0, 40);
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

interface UsdaNutrient {
  number?: string;
  name?: string;
  amount?: number;
  unitName?: string;
}
export interface UsdaFood {
  fdcId?: number;
  description?: string;
  dataType?: string;
  brandOwner?: string;
  foodNutrients?: UsdaNutrient[];
}

/**
 * One USDA food (the API's abridged form, amounts per 100 g) in the catalogue's shape, or
 * nothing when it has no energy figure. A missing nutrient stays absent, as with Open Food Facts.
 */
export function usdaToResult(food: UsdaFood): FoodLookupResult | undefined {
  const name = food.description?.trim();
  if (!food.fdcId || !name) return undefined;
  const byNumber = new Map<string, UsdaNutrient>();
  for (const nutrient of food.foodNutrients ?? []) {
    if (nutrient.number && typeof nutrient.amount === 'number' && Number.isFinite(nutrient.amount) && nutrient.amount >= 0) {
      byNumber.set(nutrient.number, nutrient);
    }
  }
  const mg = (...numbers: string[]): number | undefined => {
    for (const number of numbers) {
      const found = byNumber.get(number);
      if (!found) continue;
      const unit = (found.unitName ?? '').toLowerCase();
      const factor = unit === 'g' ? 1000 : unit === 'mg' ? 1 : unit === 'ug' || unit === 'µg' ? 0.001 : undefined;
      if (factor != null) return Math.round((found.amount as number) * factor);
    }
    return undefined;
  };
  const kcal = (() => {
    for (const number of ['208', '957', '958']) {
      const found = byNumber.get(number);
      if (found && (found.unitName ?? '').toLowerCase() === 'kcal') return Math.round(found.amount as number);
    }
    const kj = byNumber.get('268');
    return kj ? Math.round((kj.amount as number) / 4.184) : undefined;
  })();
  if (kcal == null) return undefined;
  const result: FoodLookupResult = {
    code: String(food.fdcId),
    name,
    unit: 'g',
    servingSize: 100,
    energyKcalPer100: kcal,
    attribution: `${USDA_ATTRIBUTION} https://fdc.nal.usda.gov/food-details/${food.fdcId}/nutrients`,
  };
  const set = (key: keyof FoodLookupResult, value: number | undefined) => {
    if (value != null) (result as unknown as Record<string, number>)[key] = value;
  };
  set('proteinMgPer100', mg('203'));
  set('fatMgPer100', mg('204'));
  set('carbMgPer100', mg('205'));
  set('fibreMgPer100', mg('291'));
  set('sugarMgPer100', mg('269', '2000'));
  set('satFatMgPer100', mg('606'));
  set('sodiumMgPer100', mg('307'));
  return result;
}

/** LP-261: a basic (USDA) food named as people say it; a product as its maker names it. */
export function displayName(row: Pick<Row, 'name' | 'source' | 'curatedName'>): string {
  return row.curatedName ?? (row.source === 'usda' ? friendlyFoodName(row.name) : row.name);
}

/** Basic foods and those the developer checked: shown first, marked as checked figures. */
export const isChecked = (row: Pick<Row, 'source' | 'checked'>) => row.source === 'usda' || row.checked === true;

function toResult(row: Row, imageUrl?: string): FoodLookupResult {
  const result: FoodLookupResult = {
    code: row.ref,
    name: displayName(row),
    unit: row.unit,
    attribution: row.photoCredit ? `${row.attribution} Photo: ${row.photoCredit}.` : row.attribution,
    worldId: String(row._id),
    worldSource: row.source,
    energyKcalPer100: row.energyKcalPer100,
  };
  const brand = cleanBrand(row.brand);
  if (brand) result.brand = brand;
  // Basic foods are checked figures; products are crowd-sourced.
  if (isChecked(row)) result.verified = true;
  for (const key of ['servingSize', 'proteinMgPer100', 'fatMgPer100', 'carbMgPer100', 'fibreMgPer100', 'sugarMgPer100', 'satFatMgPer100', 'sodiumMgPer100'] as const) {
    const value = row[key];
    if (value != null) (result as unknown as Record<string, unknown>)[key] = value;
  }
  if (imageUrl) result.imageUrl = imageUrl;
  return result;
}

/**
 * LP-224: a scanned product whose per-100 numbers cannot be right (over 950 kcal, macros over
 * 100 g, or calories far from the macros) is answered as "found, but without numbers", so the
 * person adds it from the packet instead of logging nonsense. Search leaves such rows out already
 * (`rankFoods()`); a barcode answers one product, so it keeps its name and says why.
 */
export function trustedBarcodeAnswer(result: FoodLookupResult): BarcodeLookupResponse {
  if (!kcalLooksWrong(result)) return { available: true, result };
  const { code, name, brand, unit, attribution, servingSize } = result;
  return {
    available: true,
    reason: `The database's numbers for “${name}” cannot be right. Add it with the numbers from the packet.`,
    result: { code, name, unit, attribution, ...(brand ? { brand } : {}), ...(servingSize != null ? { servingSize } : {}) },
  };
}

@Injectable()
export class WorldFoodsService {
  private readonly logger = new Logger(WorldFoodsService.name);
  /** Below Open Food Facts' own limits (10 searches, 15 product reads a minute), shared by all. */
  private readonly searchBudget = new Budget(8);
  private readonly productBudget = new Budget(12);
  private importing?: Promise<void>;

  constructor(
    @InjectModel(WorldFoodRow.name) private readonly rows: Model<WorldFoodRow>,
    @InjectModel(WorldFoodImportRow.name) private readonly imports: Model<WorldFoodImportRow>,
    private readonly off: OpenFoodFactsProvider,
    private readonly access: AccessService,
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly media: MediaService,
    private readonly usFoods: UsFoodsService,
  ) {}

  /**
   * The rows as results, each with its photo when we keep one. Photos not kept yet are fetched
   * now; whatever arrives within `waitMs` is shown, the rest is kept for the next search.
   */
  private async show(rows: Row[], waitMs = PHOTO_WAIT_MS): Promise<FoodLookupResult[]> {
    const keeping = this.keepPhotos(rows).catch(() => undefined);
    await Promise.race([keeping, new Promise((resolve) => setTimeout(resolve, waitMs))]);
    return Promise.all(rows.map(async (row) => toResult(row, row.image ? await this.media.signKey(row.image.key) : undefined)));
  }

  private async keepPhotos(rows: Row[]): Promise<void> {
    const retryBefore = Date.now() - PHOTO_RETRY_MS;
    const due = rows.filter((row) => row.imageUrl && !row.image && (!row.photoTriedAt || new Date(row.photoTriedAt).getTime() < retryBefore));
    if (due.length === 0) return;
    await this.rows.updateMany({ _id: { $in: due.map((row) => row._id) } }, { $set: { photoTriedAt: new Date() } });
    await Promise.all(
      due.map(async (row) => {
        const image = await this.media.storeWorldFoodPhoto(String(row._id), row.imageUrl as string);
        if (!image) return;
        row.image = image;
        await this.rows.updateOne({ _id: row._id }, { $set: { image } });
      }),
    ).catch(() => undefined);
  }

  get status() {
    return this.off.status;
  }

  /** The catalogue first; Open Food Facts too when it has too little and the budget allows. */
  async search(query: string, options: { live?: boolean } = {}): Promise<FoodLookupResponse> {
    const terms = queryTerms(query);
    if (query.trim().length < 3 || terms.length === 0) return { available: true, results: [] };
    // LP-261: every word must start a word of the name or brand, any of its synonyms will do.
    // Prefix regexes in `$in` keep to the index's bounds, which an alternation would not.
    const filter = { $and: terms.map((alternatives) => ({ words: { $in: alternatives.map((alt) => new RegExp(`^${escape(alt)}`)) } })) };
    // Basic foods are read on their own, so popular products never crowd them out.
    const [generic, products] = await Promise.all([
      // All of them, up to a few hundred, so the ranking sees "Bananas, raw" among sixty banana
      // baby foods and puddings; the everyday foods (checked) first, should a word match more.
      this.rows.find({ ...filter, $or: [{ source: 'usda' }, { checked: true }] }).sort({ checked: -1, uses: -1 }).limit(GENERIC_CANDIDATES).lean() as Promise<Row[]>,
      this.rows.find({ ...filter, source: { $ne: 'usda' }, checked: { $ne: true } }).sort({ uses: -1 }).limit(MAX_HITS * 3).lean() as Promise<Row[]>,
    ]);
    const rank = (rows: Row[]) =>
      rankFoods(
        query,
        rows.map((row) => ({ row, name: displayName(row), brand: row.brand, generic: isChecked(row), uses: row.uses, hasPhoto: !!(row.image || row.imageUrl), energyKcalPer100: row.energyKcalPer100, proteinMgPer100: row.proteinMgPer100, carbMgPer100: row.carbMgPer100, fatMgPer100: row.fatMgPer100 })),
      ).map((ranked) => ranked.row);
    const top = rank([...generic, ...products]).slice(0, MAX_HITS);
    if (top.length >= ENOUGH_HITS) return { available: true, results: await this.show(top) };
    // The meal guess reads the catalogue alone: it must not spend the people's Open Food Facts budget.
    if (options.live === false) return { available: true, results: await this.show(top, 0) };

    if (!this.searchBudget.take()) {
      return {
        available: true,
        results: await this.show(top),
        ...(top.length === 0 ? { reason: 'Many people are searching right now. Try again in a minute, or add the food by hand.' } : {}),
      };
    }
    const live = await this.off.search(query);
    const kept = await this.keep('off', live.results);
    const seen = new Set(top.map((row) => String(row._id)));
    // Open Food Facts' own search is loose ("puree" finds "Pure"): its answers are ranked by the same rules.
    const merged = rank([...top, ...kept.filter((row) => !seen.has(String(row._id)))]).slice(0, MAX_HITS);
    if (!live.available && merged.length === 0) return { available: false, reason: live.reason, results: [] };
    return { available: true, results: await this.show(merged) };
  }

  /** A barcode: the catalogue, then Open Food Facts, whose answer is kept for the next person. */
  async byBarcode(code: string): Promise<BarcodeLookupResponse> {
    return (await this.scan(code)).answer;
  }

  /**
   * LP-427: the same, with the catalogue row itself when there is one to add, so that adding the
   * product straight away does not read it again.
   */
  async scan(code: string): Promise<{ answer: BarcodeLookupResponse; row?: WorldFoodRecord }> {
    const clean = code.replace(/\D/g, '');
    if (!clean) return { answer: { available: true } };
    // LP-528: the same packet is read as 8, 12 or 13 digits, and kept as whichever came first.
    const row = (await this.rows.findOne({ barcode: { $in: barcodeForms(clean) } }).lean()) as Row | null;
    if (row) {
      if (kcalLooksWrong(row)) return (await this.scanUs(clean)) ?? { answer: trustedBarcodeAnswer(toResult(row)) };
      // A new label is a new FDC id, so its attribution differs from the one kept.
      const label = row.source === 'usdaBranded' ? await this.usFoods.find(clean) : undefined;
      if (label && label.attribution !== row.attribution && !kcalLooksWrong(label)) {
        const [fresh] = await this.keep('usdaBranded', [label]);
        if (fresh) return { answer: { available: true, result: (await this.show([fresh]))[0] }, row: fresh };
      }
      return { answer: trustedBarcodeAnswer((await this.show([row]))[0]), row };
    }
    const us = await this.scanUs(clean);
    if (us) return us;
    if (!this.productBudget.take()) {
      return { answer: { available: false, reason: 'Many people are scanning right now. Try again in a minute, or add the food by hand.' } };
    }
    const live = await this.off.byBarcode(this.offCode(clean));
    if (!live.result) return { answer: live };
    if (kcalLooksWrong(live.result)) return { answer: trustedBarcodeAnswer({ ...live.result, imageUrl: undefined }) };
    const [kept] = await this.keep('off', [live.result]);
    // A product without a calorie figure is not kept, but the form can still start from it (no photo).
    if (!kept) return { answer: { available: true, result: { ...live.result, imageUrl: undefined } } };
    return { answer: { available: true, result: (await this.show([kept]))[0] }, row: kept };
  }

  /** What Open Food Facts is asked for: a short US code (UPC-E) as the full one it stands for. */
  private offCode(clean: string): string {
    const full = canonicalBarcode(clean);
    return full && clean.length === 8 && !full.endsWith(clean) ? full : clean;
  }

  /**
   * LP-528: a US packet from USDA's list, kept in the catalogue from its first scan like any other
   * product. The list has no photos, so Open Food Facts is asked for one, briefly and within the
   * budget; the numbers are always the label's. Numbers that cannot be right are left to Open Food
   * Facts, which may have them right.
   */
  private async scanUs(clean: string): Promise<{ answer: BarcodeLookupResponse; row?: WorldFoodRecord } | undefined> {
    const found = await this.usFoods.find(clean);
    if (!found || kcalLooksWrong(found)) return undefined;
    const imageUrl = await this.offPhoto(clean);
    const [kept] = await this.keep('usdaBranded', [{ ...found, ...(imageUrl ? { imageUrl } : {}) }]);
    if (!kept) return undefined;
    if (imageUrl && !kept.photoCredit) {
      kept.photoCredit = OFF_PHOTO_CREDIT;
      await this.rows.updateOne({ _id: kept._id }, { $set: { photoCredit: OFF_PHOTO_CREDIT } });
    }
    return { answer: { available: true, result: (await this.show([kept]))[0] }, row: kept };
  }

  private async offPhoto(clean: string): Promise<string | undefined> {
    if (!this.productBudget.take()) return undefined;
    const asked = this.off.byBarcode(this.offCode(clean)).then((answer) => answer.result?.imageUrl, () => undefined);
    return Promise.race([asked, new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), PHOTO_WAIT_MS))]);
  }

  async get(id: string): Promise<Row> {
    const row = isValidObjectId(id) ? ((await this.rows.findById(id).lean()) as Row | null) : null;
    if (!row) throw new NotFoundException('That food is no longer in the catalogue. Search again.');
    return row;
  }

  /** LP-519: how these foods look, for the coach's cards. Photos not kept yet are left to a search. */
  async looks(ids: string[]): Promise<Map<string, AiFoodLook>> {
    const wanted = ids.filter((id) => isValidObjectId(id));
    if (!wanted.length) return new Map();
    const rows = (await this.rows.find({ _id: { $in: wanted } }).lean()) as Row[];
    return new Map(
      await Promise.all(
        rows.map(async (row): Promise<[string, AiFoodLook]> => {
          const imageUrl = row.image ? await this.media.signKey(row.image.key) : undefined;
          const brand = cleanBrand(row.brand);
          return [String(row._id), { ...(imageUrl ? { imageUrl } : {}), ...(brand ? { brand } : {}), macros: { proteinMg: row.proteinMgPer100 ?? 0, carbMg: row.carbMgPer100 ?? 0, fatMg: row.fatMgPer100 ?? 0 } }];
        }),
      ),
    );
  }

  /** Counted when someone adds it to their foods; popular products rise in everyone's search. */
  async used(id: string): Promise<void> {
    await this.rows.updateOne({ _id: id }, { $inc: { uses: 1 }, $set: { lastUsedAt: new Date() } });
  }

  /** Keeps what a source returned (refreshing rows it already had) and answers with the rows. */
  async keep(source: WorldFoodSource, results: FoodLookupResult[]): Promise<Row[]> {
    const usable = results.filter((result) => result.energyKcalPer100 != null && result.name.trim());
    if (usable.length === 0) return [];
    await this.rows.bulkWrite(
      usable.map((result) => {
        const set: Record<string, unknown> = {
          name: result.name.slice(0, 300),
          unit: result.unit,
          energyKcalPer100: result.energyKcalPer100,
          attribution: result.attribution,
          words: searchWords(result.name, result.brand),
        };
        const unset: Record<string, ''> = {};
        const barcode = source !== 'usda' && /^\d{6,20}$/.test(result.code) ? result.code : undefined;
        const optional = {
          brand: result.brand?.slice(0, 200),
          barcode,
          servingSize: result.servingSize,
          proteinMgPer100: result.proteinMgPer100,
          fatMgPer100: result.fatMgPer100,
          carbMgPer100: result.carbMgPer100,
          fibreMgPer100: result.fibreMgPer100,
          sugarMgPer100: result.sugarMgPer100,
          satFatMgPer100: result.satFatMgPer100,
          sodiumMgPer100: result.sodiumMgPer100,
          imageUrl: result.imageUrl,
        };
        for (const [key, value] of Object.entries(optional)) {
          if (value == null) unset[key] = '';
          else set[key] = value;
        }
        return {
          updateOne: {
            filter: { source, ref: result.code },
            update: { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}), $setOnInsert: { uses: 0 } },
            upsert: true,
          },
        };
      }),
      { ordered: false },
    );
    const rows = (await this.rows.find({ source, ref: { $in: usable.map((result) => result.code) } }).lean()) as Row[];
    // A name the developer gave it stays findable after the source's refresh.
    await Promise.all(
      rows.filter((row) => row.curatedName).map((row) => this.rows.updateOne({ _id: row._id }, { $set: { words: searchWords(row.name, row.brand, row.curatedName) } })),
    );
    const byRef = new Map(rows.map((row) => [row.ref, row]));
    return usable.flatMap((result) => {
      const row = byRef.get(result.code);
      return row ? [row] : [];
    });
  }

  // ---------------------------------------------------------------- the developer's side

  /**
   * LP-261: the most added basic and checked foods that still have no photo, so the developer (or
   * an assistant) can give the common ones a photo first. A photo then says "this is the usual one".
   */
  async needingPhotos(userId: string, limit = 30): Promise<{ worldId: string; name: string; sourceName: string; uses: number }[]> {
    this.access.requireDeveloper(userId);
    const rows = (await this.rows
      .find({ $or: [{ source: 'usda' }, { checked: true }], image: { $exists: false } })
      .sort({ uses: -1, name: 1 })
      .limit(Math.min(100, Math.max(1, limit)))
      .lean()) as Row[];
    return rows.map((row) => ({ worldId: String(row._id), name: displayName(row), sourceName: row.name, uses: row.uses }));
  }

  /**
   * LP-261: the developer's touch on a catalogue food: a name people say, the "checked" mark, and a
   * photo fetched once from an https address whose licence allows it, with its credit. The photo is
   * cleaned (`cleanJpeg`) and kept as our own copy, like every catalogue photo.
   */
  async curate(userId: string, id: string, change: { name?: string; checked?: boolean; photoUrl?: string; photoCredit?: string }): Promise<FoodLookupResult> {
    this.access.requireDeveloper(userId);
    const row = await this.get(id);
    const set: Record<string, unknown> = {};
    const unset: Record<string, ''> = {};
    const byHand = [
      ...(change.name !== undefined ? ['name'] : []),
      ...(change.checked !== undefined ? ['checked'] : []),
      ...(change.photoUrl || change.photoCredit !== undefined ? ['photo'] : []),
    ];
    if (change.name !== undefined) {
      const name = change.name.trim().slice(0, 120);
      if (name) set['curatedName'] = name;
      else unset['curatedName'] = '';
    }
    if (change.checked !== undefined) set['checked'] = change.checked;
    if (change.photoUrl) {
      if (!/^https:\/\//.test(change.photoUrl)) throw new BadRequestException('The photo must be an https address.');
      const image = await this.media.storeWorldFoodPhoto(String(row._id), change.photoUrl);
      if (!image) throw new BadRequestException('That photo could not be kept: it must be a JPEG under the size limit, and storage must be set up.');
      set['image'] = image;
      set['photoTriedAt'] = new Date();
      unset['imageUrl'] = '';
    }
    if (change.photoCredit !== undefined) {
      const credit = change.photoCredit.trim().slice(0, 200);
      if (credit) set['photoCredit'] = credit;
      else unset['photoCredit'] = '';
    }
    // Words come from every name it may be found by.
    const curatedName = (set['curatedName'] as string | undefined) ?? (unset['curatedName'] === '' ? undefined : row.curatedName);
    set['words'] = searchWords(row.name, row.brand, curatedName);
    await this.rows.updateOne(
      { _id: row._id },
      { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}), ...(byHand.length ? { $addToSet: { byHand: { $each: byHand } } } : {}) },
    );
    return (await this.show([await this.get(id)], 0))[0];
  }

  async stats(userId: string): Promise<WorldFoodStats> {
    this.access.requireDeveloper(userId);
    const [off, usda, usdaBranded, used, state, everyday, us] = await Promise.all([
      this.rows.countDocuments({ source: 'off' }),
      this.rows.countDocuments({ source: 'usda' }),
      this.rows.countDocuments({ source: 'usdaBranded' }),
      this.rows.countDocuments({ uses: { $gt: 0 } }),
      this.imports.findOne({ key: 'usda' }).lean(),
      this.imports.findOne({ key: 'everyday' }).lean(),
      this.usFoods.stats(),
    ]);
    const updatedAt = (state as unknown as { updatedAt?: Date } | null)?.updatedAt;
    return {
      total: off + usda + usdaBranded,
      bySource: { off, usda, usdaBranded },
      used,
      usFoods: us,
      usda: {
        status: state?.status ?? 'idle',
        page: state?.page ?? 0,
        imported: state?.imported ?? 0,
        keySet: this.config.usdaApiKey !== 'DEMO_KEY',
        ...(state?.error ? { error: state.error } : {}),
        ...(updatedAt ? { updatedAt: updatedAt.toISOString() } : {}),
      },
      everyday: {
        total: EVERYDAY_FOODS.length,
        status: everyday?.status ?? 'idle',
        named: everyday?.imported ?? 0,
        photos: everyday?.photos ?? 0,
        missing: everyday?.missing ?? [],
      },
    };
  }

  /** Starts the USDA import, or carries on where it stopped. Answers at once; it runs in the background. */
  async startUsda(userId: string, restart = false): Promise<WorldFoodStats> {
    this.access.requireDeveloper(userId);
    const state = await this.imports.findOne({ key: 'usda' }).lean();
    if (restart || state?.status === 'done') {
      await this.imports.updateOne({ key: 'usda' }, { $set: { status: 'idle', page: 0, imported: 0 }, $unset: { error: '' } }, { upsert: true });
    }
    this.runUsda();
    return this.stats(userId);
  }

  /** A paused import (the demo key's hourly limit, or a restart mid-run) carries on by itself. */
  @Cron(CronExpression.EVERY_HOUR, { name: 'world-foods-usda' })
  async resumeUsda(): Promise<void> {
    if (this.config.disableSchedules) return;
    const state = await this.imports.findOne({ key: 'usda' }).lean();
    if (state && (state.status === 'paused' || state.status === 'running')) this.runUsda();
    // LP-370: the everyday foods run again only for a reason: the list changed (a deploy), a restart
    // cut a run short, or a photo may still come. A food that is missing waits for the next import,
    // which applies them at its end.
    const everyday = await this.imports.findOne({ key: 'everyday' }).lean();
    if (!everyday || this.everydayRun) return;
    if (everyday.list !== EVERYDAY_LIST || everyday.status === 'running') void this.applyEveryday();
    else if (everyday.waiting?.length && (everyday.tries ?? 0) < EVERYDAY_TRIES) void this.applyEveryday(true);
  }

  /**
   * LP-261: the developer's button. Names, checks and photographs the everyday foods
   * (`EVERYDAY_FOODS`) among the basic foods already imported, and starts the USDA import when it
   * has not finished, which runs this again at its end. Answers at once.
   */
  async startEveryday(userId: string): Promise<WorldFoodStats> {
    this.access.requireDeveloper(userId);
    const usda = await this.imports.findOne({ key: 'usda' }).lean();
    if (usda?.status !== 'done' && usda?.status !== 'running') this.runUsda();
    void this.applyEveryday();
    return this.stats(userId);
  }

  private everydayRun?: Promise<void>;
  /** Asked again while a run was going (the import ended mid-run): one more run follows it. */
  private everydayAgain = false;
  /** Between two photo fetches; tests set it to 0. */
  everydayPause = 1500;

  /**
   * Each everyday food matched to its USDA row by description (exactly, else every word, shortest).
   * Writes only what differs, and never what a person corrected (`byHand`, LP-370). `retry`: the
   * hourly try for photos that did not come, counted until one does.
   */
  async applyEveryday(retry = false): Promise<void> {
    if (this.everydayRun) {
      this.everydayAgain = true;
      return this.everydayRun;
    }
    this.everydayRun = (async () => {
      const state = (fields: Partial<WorldFoodImportRow>) => this.imports.updateOne({ key: 'everyday' }, { $set: fields }, { upsert: true });
      const before = await this.imports.findOne({ key: 'everyday' }).lean();
      await state({ status: 'running' });
      let applied = 0;
      let photos = 0;
      const missing: string[] = [];
      const waiting: string[] = [];
      for (const food of EVERYDAY_FOODS) {
        // By its words, which have an index; the exact name is among them (LP-370).
        const rows = ((await this.rows.find({ source: 'usda', words: { $all: searchWords(food.usda) } }).lean()) as Row[]).sort((a, b) => a.name.length - b.name.length);
        const row = rows.find((each) => each.name.toLowerCase() === food.usda.toLowerCase()) ?? rows[0];
        if (!row) {
          missing.push(food.key);
          continue;
        }
        const set: Record<string, unknown> = {};
        const byHand = new Set(row.byHand ?? []);
        if (!byHand.has('name') && row.curatedName !== food.name) {
          set['curatedName'] = food.name;
          set['words'] = searchWords(row.name, row.brand, food.name);
        }
        if (!byHand.has('checked') && !row.checked) set['checked'] = true;
        if (food.photo && !byHand.has('photo') && (!row.image || row.photoCredit !== food.photo.credit)) {
          // The copy the app ships, else the file's address (a photo added to the list later).
          const shipped = await everydayPhoto(food.key);
          const image = shipped
            ? await this.media.storeWorldFoodPhotoBytes(String(row._id), shipped)
            : await this.media.storeWorldFoodPhoto(String(row._id), food.photo.url);
          if (image) {
            set['image'] = image;
            set['photoCredit'] = food.photo.credit;
            set['photoTriedAt'] = new Date();
          } else waiting.push(food.key);
          // Gently: one photo at a time, as Wikimedia asks; one it refuses is fetched in a later hour.
          if (!shipped) await new Promise((resolve) => setTimeout(resolve, this.everydayPause));
        }
        // A correction made while the photo was being fetched wins too.
        if (Object.keys(set).length) await this.rows.updateOne({ _id: row._id, byHand: row.byHand ?? { $exists: false } }, { $set: set });
        applied += 1;
        if (set['image'] || row.image) photos += 1;
      }
      const tries = retry && waiting.length >= (before?.waiting?.length ?? 0) ? (before?.tries ?? 0) + 1 : 0;
      await state({ status: missing.length || waiting.length ? 'paused' : 'done', imported: applied, photos, missing, waiting, tries, list: EVERYDAY_LIST });
      this.logger.log(`Everyday foods: ${applied} named, ${photos} with a photo, ${missing.length} not found yet.`);
    })()
      .catch((error: unknown) => {
        this.logger.warn(`Everyday foods stopped: ${error instanceof Error ? error.message : String(error)}`);
      })
      .finally(() => {
        this.everydayRun = undefined;
        if (this.everydayAgain) {
          this.everydayAgain = false;
          void this.applyEveryday();
        }
      });
    return this.everydayRun;
  }

  private runUsda(): void {
    if (this.importing) return;
    this.importing = this.importUsda()
      .catch((error: unknown) => {
        this.logger.warn(`USDA import stopped: ${error instanceof Error ? error.message : String(error)}`);
      })
      .finally(() => {
        this.importing = undefined;
      });
  }

  private async importUsda(): Promise<void> {
    const set = (fields: Partial<WorldFoodImportRow>, unsetError = true) =>
      this.imports.updateOne({ key: 'usda' }, { $set: fields, ...(unsetError ? { $unset: { error: '' } } : {}) }, { upsert: true });
    await set({ status: 'running' });
    for (;;) {
      const state = await this.imports.findOne({ key: 'usda' }).lean();
      const page = state?.page ?? 0;
      let response: Response;
      try {
        // The key goes in the query, as the API asks; the address is never logged.
        response = await fetch(`${USDA_BASE}/foods/list?api_key=${encodeURIComponent(this.config.usdaApiKey)}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({ dataType: ['Foundation', 'SR Legacy'], pageSize: USDA_PAGE_SIZE, pageNumber: page, sortBy: 'fdcId', sortOrder: 'asc' }),
          signal: AbortSignal.timeout(30_000),
        });
      } catch {
        await set({ status: 'paused', error: 'USDA did not answer. It carries on within the hour.' }, false);
        return;
      }
      if (response.status === 429) {
        await set({ status: 'paused', error: 'Paused at USDA’s hourly limit. It carries on by itself within the hour.' }, false);
        return;
      }
      if (response.status === 401 || response.status === 403) {
        await set({ status: 'failed', error: 'USDA refused the key. Check USDA_API_KEY on Render.' }, false);
        return;
      }
      if (!response.ok) {
        await set({ status: 'paused', error: `USDA answered ${response.status}. It tries again within the hour.` }, false);
        return;
      }
      const foods = (await response.json()) as UsdaFood[];
      const results = (Array.isArray(foods) ? foods : []).map(usdaToResult).filter((result): result is FoodLookupResult => !!result);
      await this.keep('usda', results);
      const done = !Array.isArray(foods) || foods.length < USDA_PAGE_SIZE;
      await this.imports.updateOne(
        { key: 'usda' },
        { $set: { page: page + 1, status: done ? 'done' : 'running' }, $inc: { imported: results.length }, $unset: { error: '' } },
      );
      if (done) {
        // LP-261: the basic foods are all here now, so every everyday food can be named and photographed.
        await this.applyEveryday();
        return;
      }
      const remaining = Number(response.headers.get('x-ratelimit-remaining'));
      if (Number.isFinite(remaining) && remaining <= 1) {
        await set({ status: 'paused', error: 'Paused at USDA’s hourly limit. It carries on by itself within the hour.' }, false);
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 2000));
    }
  }
}

export class CurateWorldFoodDto {
  @IsOptional() @IsString() @MaxLength(120) name?: string;
  @IsOptional() @IsBoolean() checked?: boolean;
  @IsOptional() @IsString() @MaxLength(2000) photoUrl?: string;
  @IsOptional() @IsString() @MaxLength(200) photoCredit?: string;
}

/** Developer only: the catalogue's size and the USDA import. */
@Controller('nutrition/world')
export class WorldFoodsController {
  constructor(private readonly world: WorldFoodsService) {}

  @Get('stats')
  stats(@CurrentUser('userId') userId: string) {
    return this.world.stats(userId);
  }

  @Post('usda')
  usda(@CurrentUser('userId') userId: string) {
    return this.world.startUsda(userId);
  }

  @Post('usda/restart')
  restart(@CurrentUser('userId') userId: string) {
    return this.world.startUsda(userId, true);
  }

  /** LP-261: name, check and photograph the everyday foods (and import USDA's when needed). */
  @Post('everyday')
  everyday(@CurrentUser('userId') userId: string) {
    return this.world.startEveryday(userId);
  }

  /** LP-261: popular basic foods without a photo yet. */
  @Get('curate')
  needingPhotos(@CurrentUser('userId') userId: string) {
    return this.world.needingPhotos(userId);
  }

  /** LP-261: a name, the checked mark, a photo and its credit. */
  @Patch(':id')
  curate(@CurrentUser('userId') userId: string, @Param('id') id: string, @Body() dto: CurateWorldFoodDto) {
    return this.world.curate(userId, id, dto);
  }
}

