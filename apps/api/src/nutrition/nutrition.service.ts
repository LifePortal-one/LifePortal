import { copyOf, perRequest } from '../common/request-memo';
import { HealthService } from './health.service';
import { activityTargets, applyPlanTargets, cleanBrand, combinePlanRules, kcalLooksWrong, followedRulesOn, type FollowedPlanRules } from '@life-portal/shared-domain';
import type { AiFoodLook, PlanRule, Sex, WidgetQuickFood, WorldFoodSource } from '@life-portal/shared-types';

/** The fields of a followed meal plan these targets read. */
interface FollowedPlanRow {
  userId: string;
  name: string;
  rules?: PlanRule[];
  days?: { id: string; rules?: PlanRule[] }[];
  activeSince?: string;
  dayChoices?: { day: string; dayId: string }[];
}
import type { SharedFoodDiary, SharedStat } from '@life-portal/shared-types';
import { SocialGraphService } from '../social-graph/social-graph.module';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { withId } from '../common/client-id';
import { plainRow } from '../common/mongoose';
import { assertBase, atVersion, BUMP, rowDeleted, staleEdit, versionOf } from '../common/row-version';
import { isValidObjectId, Model, Types } from 'mongoose';
import type {
  BarcodeLookupResponse,
  BarcodeScanResponse,
  CheatDayInfo,
  CheatMealView,
  DayTotals,
  Food as FoodDto,
  FoodLookupResponse,
  FoodLookupResult,
  FoodWithUsage,
  LoggedFoods,
  MealEntry as MealEntryDto,
  NutritionDay,
  NutritionLibrary,
  NutritionOverview,
  NutritionProfile as NutritionProfileDto,
  NutritionSummary,
  NutritionTargets,
  PublicFood,
  PublicFoodsResponse,
  RecentMeal,
  RecentMealItem,
  SavedMeal as SavedMealDto,
  SavedMealComponentView,
  WeekBalance,
  WeighIn as WeighInDto,
  PortalFood,
} from '@life-portal/shared-types';
import {
  portalFoodWeek,
  addDays,
  ageOn,
  cheatDayInfo,
  dayTotals,
  diffDays,
  decorateEntry,
  entryTotals,
  factsFromInput,
  mergeFactsInput,
  macroEnergyMismatch,
  foodListOrder,
  mealSuggestions,
  nextCheatDay,
  nutritionTargets,
  type FoodDayFacts,
  perServingTotals,
  servingsToAmount,
  snapshotFacts,
  SUGGESTION_LOOKBACK_DAYS,
  summariseNutrition,
  sumTotals,
  toDay,
  weekBalance,
  weekEnd,
  weekStart,
  isRecorded,
  recipePortion,
  servingsProblem,
} from '@life-portal/shared-domain';
import { BrandsService } from './brands';
import { OpenFoodFactsProvider } from './openfoodfacts.provider';
import { WorldFoodsService, displayName, type WorldFoodRecord } from './world-foods';
import { ScanCountsService } from './scan-counts';
import {
  CheatMeal,
  Food,
  MealEntry,
  NutritionProfile,
  SavedMeal,
  WeighIn,
} from './nutrition.schemas';
import { User } from '../auth/schemas/user.schema';
import { MediaService } from '../media/media.service';
import type {
  CreateCheatMealDto,
  CreateEntryDto,
  CreateFoodDto,
  CreateSavedMealDto,
  LogFoodsDto,
  LogSavedMealDto,
  NewFoodDto,
  RepeatMealDto,
  SaveSlotAsMealDto,
  UpdateCheatMealDto,
  UpdateEntryDto,
  UpdateFoodDto,
  UpdateProfileDto,
  UpdateSavedMealDto,
  UpsertWeighInDto,
} from './nutrition.dto';

/** How many recent meals the "repeat this" list offers. */
const RECENT_MEAL_LIMIT = 10;
const RECENT_MEAL_DAYS = 14;
/** LP-378: the most days of diary one request may ask for, and what it gets when it names none. */
const ENTRY_RANGE_MAX = 92;
const ENTRY_RANGE_DEFAULT = 31;

const DEFAULT_PROFILE = {
  activityLevel: 'light',
  goal: 'maintain',
  cheatDays: [] as number[],
  dayStartHour: 4,
  defaultFoodVisibility: 'private',
  shareMeals: false,
  shareDiary: false,
  shareWeight: false,
  shareTargets: false,
};

/**
 * Food, macros, body metrics and the cheat-day queue.
 *
 * Six collections, one concern. Every query names `userId` explicitly, as the other multi-model
 * services do (`BoardsService`, `CashflowService`) — there is no unscoped read here.
 *
 * Nothing derived is stored: totals, targets, countdowns, banked calories and the food picker's
 * recency order are all computed on read (principle III). The single exception is the `facts`
 * snapshot on a meal entry, which records what was true when the meal was eaten rather than
 * caching a derivation — the reasoning is in `docs/DECISIONS.md`.
 */
/** LP-379: the driver's first answer is 101 rows; with this a long list is one round trip, not two. */
const READ_BATCH = 1000;

const foodGone = () =>
  new NotFoundException({
    code: 'FOOD_GONE',
    message: 'This food no longer exists, so the meal could not be saved. Log it again with another food, or discard it.',
  });

const idTaken = () => new ConflictException({ code: 'ID_TAKEN', message: 'That id is already in use. Try again.' });

const isDuplicateKey = (error: unknown) => (error as { code?: number } | null)?.code === 11000;

/** A create with an id the device chose that some row, whoever's, already has (LP-403: the index says so). */
const refuseTakenId = (error: unknown): never => {
  throw isDuplicateKey(error) ? idTaken() : error;
};

/** A recipe's written lines: trimmed, empty ones dropped. */
const cleanLines = (lines?: string[]) => (lines ?? []).map((line) => line.trim()).filter(Boolean);

/** A stored weigh-in as the app gets it. */
const toWeighIn = (row: unknown): WeighInDto => plainRow<WeighInDto>(row);

/** What `FoodSchema` fills in on a document; a plain row of an older food may lack them. */
const FOOD_DEFAULTS = { unit: 'g', entryMode: 'per_serving', favourite: false, source: 'manual', archived: false, visibility: 'private', privacyVersion: 1 } as const;

/** LP-551: what the coach's food correction can change (`AiFoodFields`, as stored). */
const COACH_FOOD_FIELDS = ['name', 'brand', 'servingSize', 'energyKcalPer100', 'proteinMgPer100', 'carbMgPer100', 'fatMgPer100', 'fibreMgPer100', 'sugarMgPer100', 'satFatMgPer100', 'sodiumMgPer100'] as const;

@Injectable()
export class NutritionService {
  private readonly logger = new Logger(NutritionService.name);

  constructor(
    private readonly health: HealthService,
    private readonly graph: SocialGraphService,
    @InjectModel(Food.name) private readonly foods: Model<Food>,
    @InjectModel(MealEntry.name) private readonly entries: Model<MealEntry>,
    @InjectModel(SavedMeal.name) private readonly savedMeals: Model<SavedMeal>,
    @InjectModel(NutritionProfile.name)
    private readonly profiles: Model<NutritionProfile>,
    @InjectModel(WeighIn.name) private readonly weighIns: Model<WeighIn>,
    @InjectModel(CheatMeal.name) private readonly cheatMeals: Model<CheatMeal>,
    @InjectModel(User.name) private readonly users: Model<User>,
    private readonly lookup: OpenFoodFactsProvider,
    private readonly media: MediaService,
    // Optional so the many tests that build this service by hand need not supply it.
    @Optional() private readonly brands?: BrandsService,
    /**
     * Spec 043: followed meal plans, read for their daily rules. By name, not by class: the meal
     * plans file imports this service, and the class would make the import circular.
     */
    @Optional() @InjectModel('MealPlanRecord') private readonly mealPlans?: Model<FollowedPlanRow>,
    /** Spec 050: the shared catalogue every lookup goes through. Optional for hand-built tests. */
    @Optional() private readonly world?: WorldFoodsService,
    /** LP-529: how many scans are found, never whose. Optional for hand-built tests. */
    @Optional() private readonly scanCounts?: ScanCountsService,
  ) {}

  /** The plans followed, as their rules need them. */
  private async followedPlans(userId: string): Promise<FollowedPlanRules[]> {
    return (await this.followedPlansOf([userId])).get(userId) ?? [];
  }

  private async followedPlansOf(userIds: string[]): Promise<Map<string, FollowedPlanRules[]>> {
    const plans = new Map<string, FollowedPlanRules[]>();
    if (!this.mealPlans) return plans;
    const rows = await this.mealPlans
      .find({ userId: userIds.length === 1 ? userIds[0] : { $in: userIds }, activeSince: { $type: 'string' } })
      .select('userId name rules days.id days.rules activeSince dayChoices')
      .lean();
    for (const row of rows)
      plans.set(row.userId, [
        ...(plans.get(row.userId) ?? []),
        {
          id: String(row._id),
          name: row.name,
          rules: row.rules ?? [],
          days: row.days ?? [],
          activeSince: row.activeSince as string,
          dayChoices: row.dayChoices,
        },
      ]);
    return plans;
  }

  /**
   * Spec 043: targets with the daily rules of followed plans applied. A plan's number replaces the
   * app's for what it sets; shares of the day are taken of the plans' calories, else the app's.
   */
  private applyPlans(targets: NutritionTargets, profile: NutritionProfileDto, plans: FollowedPlanRules[], day: string, fromStart = false): NutritionTargets {
    const sourced = followedRulesOn(plans, day, fromStart);
    if (!sourced.length) return targets;
    const combined = combinePlanRules(sourced, {
      weightGrams: targets.weightGrams,
      targetWeightGrams: profile.targetWeightGrams,
      dayEnergyKcal: targets.energyKcal?.value,
      dayEnergyEstimated: !!targets.energyKcal && !isRecorded(targets.energyKcal),
    });
    return applyPlanTargets(targets, combined);
  }

  /** A food's brand as it is stored: an existing brand's own name, or a new brand of the person's. */
  private brandFor(userId: string, text: string | undefined): Promise<string | undefined> {
    return this.brands ? this.brands.resolve(userId, text) : Promise.resolve(text);
  }

  /** The owner's view of a food: its picture as a signed link. Only for the owner's own foods. */
  private async withImage<T extends FoodDto>(food: T, image?: StoredImage): Promise<T> {
    if (!image) return food;
    const url = await this.media.signKey(image.key);
    return url ? { ...food, image: { url, width: image.width, height: image.height } } : food;
  }

  // ---------------------------------------------------------------- foods

  /**
   * The food picker's list: favourites first, then most recently eaten, then most recently
   * added. Recency and use count come from one aggregation over the log rather than a stored
   * counter, which would drift the moment an entry is deleted or back-dated.
   */
  async listFoods(
    userId: string,
    options: {
      q?: string;
      favourite?: boolean;
      includeArchived?: boolean;
    } = {},
  ): Promise<FoodWithUsage[]> {
    const filter: Record<string, unknown> = { userId };
    if (!options.includeArchived) filter['archived'] = false;
    if (options.favourite) filter['favourite'] = true;
    if (options.q?.trim()) {
      // Escaped, because a stray `(` in a search box should not be a 500.
      const pattern = new RegExp(
        options.q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
        'i',
      );
      filter['$or'] = [{ name: pattern }, { brand: pattern }];
    }

    const searched = options.favourite || options.q?.trim();
    const [rows, usage] = await Promise.all([
      searched
        ? this.foods.find(filter).then((found) => found.map((row) => ({ food: foodJson(row), image: row.image })))
        : this.foodRows(userId).then((all) => (options.includeArchived ? all : all.filter(({ food }) => !food.archived))),
      this.usageByFood(userId),
    ]);

    const signed = await Promise.all(rows.map(({ food, image }) => this.withImage(food, image)));
    return signed
      .map((food) => {
        const used = usage.get(food.id);
        const withUsage: FoodWithUsage = {
          ...food,
          perServing: perServingTotals(food),
          useCount: used?.useCount ?? 0,
        };
        if (used?.lastUsedDay) withUsage.lastUsedDay = used.lastUsedDay;
        return withUsage;
      })
      .sort(foodListOrder);
  }

  /**
   * LP-378: every food of the person, archived ones included, read once per GET request. Callers
   * share the rows: never change one. The photo is only its storage key until `withImage`.
   */
  private foodRows(userId: string): Promise<{ food: FoodDto; image?: StoredImage }[]> {
    return perRequest(`foods:${userId}`, async () =>
      (await this.foods.find({ userId }).batchSize(READ_BATCH).lean()).map((row) => {
        const { image, ...rest } = row;
        return { food: plainRow<FoodDto>(rest, FOOD_DEFAULTS as Partial<FoodDto>), image };
      }),
    );
  }

  /**
   * LP-378: the person's foods by id, archived ones included, for a caller that needs names and
   * facts: no use counts (a read of the whole diary) and no signed photo links.
   */
  async foodsById(userId: string): Promise<ReadonlyMap<string, FoodDto>> {
    return new Map((await this.foodRows(userId)).map(({ food }) => [food.id, food]));
  }

  /** LP-378: one of the person's foods, archived or not; undefined when it is not theirs. */
  async ownFood(userId: string, id: string): Promise<FoodDto | undefined> {
    const row = isValidObjectId(id) ? await this.foods.findOne({ _id: id, userId }) : null;
    return row ? foodJson(row) : undefined;
  }

  /** LP-378: what the Food screens need that changes far less often than a day does. */
  async library(userId: string): Promise<NutritionLibrary> {
    const [foods, savedMeals, weighIns] = await Promise.all([this.listFoods(userId), this.listSavedMeals(userId), this.listWeighIns(userId)]);
    return { foods, savedMeals, weighIns };
  }

  private usageByFood(
    userId: string,
  ): Promise<Map<string, { lastUsedDay: string; useCount: number }>> {
    return perRequest(`food-usage:${userId}`, () => this.readUsageByFood(userId));
  }

  /** Answered from the `{userId, foodId, day}` index alone: no entry is loaded. */
  private async readUsageByFood(
    userId: string,
    foodId?: string,
  ): Promise<Map<string, { lastUsedDay: string; useCount: number }>> {
    const rows = await this.entries.aggregate<{
      _id: string;
      lastUsedDay: string;
      useCount: number;
    }>([
      { $match: { userId, ...(foodId ? { foodId } : {}) } },
      {
        $group: {
          _id: '$foodId',
          lastUsedDay: { $max: '$day' },
          useCount: { $sum: 1 },
        },
      },
    ]);
    return new Map(
      rows.map((row) => [
        String(row._id),
        { lastUsedDay: row.lastUsedDay, useCount: row.useCount },
      ]),
    );
  }

  async createFood(userId: string, dto: CreateFoodDto): Promise<FoodDto> {
    const servingSize = dto.servingSize;
    const entryMode = (dto.entryMode ?? 'per_serving') as
      | 'per_serving'
      | 'per_100';
    const facts = factsFromInput(dto, entryMode, servingSize);
    this.warnOnImplausibleFacts(dto.name, facts);

    // Use user's default visibility if not specified
    const visibility = dto.visibility ?? (await this.profile(userId)).defaultFoodVisibility;

    const created = await this.foods.create({
      userId,
      name: dto.name,
      brand: await this.brandFor(userId, dto.brand),
      unit: dto.unit ?? 'g',
      servingSize,
      servingLabel: dto.servingLabel,
      entryMode,
      favourite: dto.favourite ?? false,
      barcode: dto.barcode,
      source: 'manual',
      archived: dto.archived ?? false,
      notes: dto.notes,
      visibility,
      ...facts,
    } as never);
    if (dto.imageMediaId) {
      try {
        const image = await this.media.copyForFood(userId, dto.imageMediaId, String(created._id));
        await this.foods.updateOne({ _id: created._id }, { $set: { image } });
        return this.withImage(foodJson(created), image);
      } catch (error) {
        // A food without its picture is still a food; only a bad request is worth undoing it for.
        await this.foods.deleteOne({ _id: created._id });
        throw error;
      }
    }
    return foodJson(created);
  }

  async updateFood(
    userId: string,
    id: string,
    dto: UpdateFoodDto,
  ): Promise<FoodDto> {
    await this.ensurePrivateSharing();
    const existing = await this.findFood(userId, id);
    const servingSize = dto.servingSize ?? existing.servingSize;
    const entryMode = (dto.entryMode ?? existing.entryMode) as
      | 'per_serving'
      | 'per_100';

    const patch: Record<string, unknown> = {
      ...(dto.name != null ? { name: dto.name } : {}),
      ...(dto.brand != null ? { brand: (await this.brandFor(userId, dto.brand)) ?? '' } : {}),
      ...(dto.unit != null ? { unit: dto.unit } : {}),
      ...(dto.servingLabel != null ? { servingLabel: dto.servingLabel } : {}),
      ...(dto.favourite != null ? { favourite: dto.favourite } : {}),
      ...(dto.barcode != null ? { barcode: dto.barcode } : {}),
      ...(dto.archived != null ? { archived: dto.archived } : {}),
      ...(dto.notes != null ? { notes: dto.notes } : {}),
      ...(dto.visibility != null ? { visibility: dto.visibility } : {}),
      servingSize,
      entryMode,
    };

    // LP-226: the numbers sent are read in the food's basis; those not sent keep their stored
    // per-100 values (they used to become 0, so an assistant fixing the calories wiped the macros).
    // LP-306: fibre, sugar, saturated fat or sodium alone is an edit too (it used to be dropped).
    if (
      dto.energyKcal != null ||
      dto.proteinMg != null ||
      dto.fatMg != null ||
      dto.carbMg != null ||
      dto.fibreMg != null ||
      dto.sugarMg != null ||
      dto.satFatMg != null ||
      dto.sodiumMg != null
    ) {
      const facts = mergeFactsInput(
        {
          energyKcalPer100: existing.energyKcalPer100,
          proteinMgPer100: existing.proteinMgPer100,
          fatMgPer100: existing.fatMgPer100,
          carbMgPer100: existing.carbMgPer100,
        },
        {
          ...(dto.energyKcal != null ? { energyKcal: dto.energyKcal } : {}),
          ...(dto.proteinMg != null ? { proteinMg: dto.proteinMg } : {}),
          ...(dto.fatMg != null ? { fatMg: dto.fatMg } : {}),
          ...(dto.carbMg != null ? { carbMg: dto.carbMg } : {}),
          ...(dto.fibreMg != null ? { fibreMg: dto.fibreMg } : {}),
          ...(dto.sugarMg != null ? { sugarMg: dto.sugarMg } : {}),
          ...(dto.satFatMg != null ? { satFatMg: dto.satFatMg } : {}),
          ...(dto.sodiumMg != null ? { sodiumMg: dto.sodiumMg } : {}),
        },
        entryMode,
        servingSize,
      );
      this.warnOnImplausibleFacts(dto.name ?? existing.name, facts);
      Object.assign(patch, facts);
    }

    const oldImage = (await this.foods.findOne({ userId, _id: id }).select('image').lean())?.image;
    let unset: Record<string, ''> | undefined;
    if (dto.imageMediaId) patch['image'] = await this.media.copyForFood(userId, dto.imageMediaId, id);
    else if (dto.removeImage) unset = { image: '' };
    const updated = await this.foods.findOneAndUpdate(
      { userId, _id: id },
      { $set: patch, ...(unset ? { $unset: unset } : {}) },
      { new: true, runValidators: true },
    );
    if (!updated) throw new NotFoundException(`Food ${id} not found`);
    if (oldImage && (dto.imageMediaId || dto.removeImage)) void this.media.deleteKey(oldImage.key);
    return this.withImage(foodJson(updated), updated.image);
  }

  /**
   * Deleting a food that has been eaten would orphan nothing — entries keep their snapshot — but
   * it would erase the row the log points at, so a logged food is archived instead. An unused
   * food is deleted outright.
   */
  async removeFood(
    userId: string,
    id: string,
  ): Promise<{ id: string; deleted?: true; archived?: true }> {
    await this.findFood(userId, id);
    const [entryCount, cheatCount, savedCount] = await Promise.all([
      this.entries.countDocuments({ userId, foodId: id }),
      this.cheatMeals.countDocuments({ userId, foodId: id }),
      this.savedMeals.countDocuments({ userId, 'components.foodId': id }),
    ]);
    if (entryCount + cheatCount + savedCount === 0) {
      const deleted = await this.foods.findOneAndDelete({ userId, _id: id });
      void this.media.deleteKey(deleted?.image?.key);
      return { id, deleted: true };
    }
    await this.foods.findOneAndUpdate(
      { userId, _id: id },
      { $set: { archived: true } },
    );
    return { id, archived: true };
  }

  /** A warning in the log, never a rejection: real labels disagree with their own macros. */
  private warnOnImplausibleFacts(
    name: string,
    facts: Parameters<typeof macroEnergyMismatch>[0],
  ) {
    const mismatch = macroEnergyMismatch(facts);
    if (mismatch) {
      this.logger.warn(
        `"${name}" states ${facts.energyKcalPer100} kcal/100 but its macros imply ${mismatch.impliedKcal}. Stored as entered.`,
      );
    }
  }

  private async findFood(userId: string, id: string, purpose?: 'log') {
    const gone = () => (purpose === 'log' ? foodGone() : new NotFoundException(`Food ${id} not found`));
    if (!isValidObjectId(id)) throw gone();
    const found = await this.foods.findOne({ userId, _id: id });
    if (!found) throw gone();
    return foodJson(found);
  }

  // ---------------------------------------------------------------- lookup

  /** Spec 050: the world catalogue, then Open Food Facts within the server's budget. */
  async searchLookup(query: string): Promise<FoodLookupResponse> {
    return this.world ? this.world.search(query ?? '') : this.lookup.search(query ?? '');
  }

  async barcodeLookup(code: string): Promise<BarcodeLookupResponse> {
    return this.world ? this.world.byBarcode(code) : this.lookup.byBarcode(code);
  }

  private async scanBarcode(code: string): Promise<{ answer: BarcodeLookupResponse; row?: WorldFoodRecord }> {
    return this.world ? this.world.scan(code) : { answer: await this.lookup.byBarcode(code) };
  }

  /**
   * LP-427: a packet held to the camera, looked up and added to the person's foods in one request,
   * so its sheet can open. Without a `food` the answer says what is missing, as the lookup does.
   */
  async scanFood(userId: string, code: string): Promise<BarcodeScanResponse> {
    const { answer, row } = await this.scanBarcode(code);
    this.scanCounts?.record(userId, code, answer, row?.source);
    return row ? { ...answer, food: await this.addWorldFood(userId, row) } : answer;
  }

  /**
   * Imports a product by its barcode as the owner's own food row. From then on it is theirs and
   * editable — the import is a starting point, not a live link to somebody else's database.
   */
  async importFood(userId: string, code: string): Promise<FoodDto> {
    const { answer: found, row } = await this.scanBarcode(code);
    if (!found.result) {
      throw new BadRequestException(
        found.reason ??
          `Open Food Facts has no usable product for ${code}. Add it by hand instead.`,
      );
    }
    const result = found.result;
    if (result.energyKcalPer100 == null) {
      throw new BadRequestException(
        `"${result.name}" has no calorie figure in Open Food Facts, so it cannot be imported as-is. Add it by hand from the packet.`,
      );
    }
    if (row) return this.addWorldFood(userId, row);
    return foodJson(await this.createFromLookup(userId, result, 'off'));
  }

  /**
   * Spec 050: a catalogue product added to one's foods. Adding the same product again answers
   * with the food already made from it (unless that was deleted), so a second tap in search
   * never makes a duplicate.
   */
  async addWorldFood(userId: string, product: string | WorldFoodRecord): Promise<FoodWithUsage> {
    if (!this.world) throw new NotFoundException('The food catalogue is not available.');
    const row = typeof product === 'string' ? await this.world.get(product) : product;
    const source = row.source === 'off' ? 'openfoodfacts' : 'usda';
    const existing = await this.foods.findOne({ userId, source, sourceRef: row.ref, archived: false });
    // LP-224: numbers no food can have are never copied into someone's foods.
    if (!existing && kcalLooksWrong(row)) {
      throw new BadRequestException('This product\'s numbers in the database cannot be right. Add it with the numbers from the packet.');
    }
    const doc = existing ?? (await this.createFromLookup(userId, { ...row, name: displayName(row), brand: cleanBrand(row.brand), code: row.ref } as unknown as FoodLookupResult, row.source));
    if (!existing) {
      await this.world.used(String(row._id));
      // The product's photo becomes the food's own copy, deleted with it like any food photo.
      if (row.image) {
        try {
          const key = await this.media.copyStored(row.image.key, `foods/${userId}/${String(doc._id)}-`);
          const image = { key, width: row.image.width, height: row.image.height };
          await this.foods.updateOne({ _id: doc._id }, { $set: { image } });
          doc.image = image;
        } catch {
          // No photo is better than no food: the tile stands in.
        }
      }
    }
    const food = await this.withImage(foodJson(doc), doc.image);
    // A food made just now was never eaten.
    const used = existing ? (await this.readUsageByFood(userId, food.id)).get(food.id) : undefined;
    const withUsage: FoodWithUsage = { ...food, perServing: perServingTotals(food), useCount: used?.useCount ?? 0 };
    if (used?.lastUsedDay) withUsage.lastUsedDay = used.lastUsedDay;
    return withUsage;
  }

  private async createFromLookup(userId: string, result: FoodLookupResult, from: WorldFoodSource) {
    // Use user's default visibility
    const profile = await this.profile(userId);
    const url = result.attribution.match(/https?:\/\/\S+$/)?.[0];
    return this.foods.create({
      userId,
      name: result.name,
      brand: result.brand,
      unit: result.unit,
      servingSize: result.servingSize ?? 100,
      entryMode: 'per_100',
      favourite: false,
      barcode: from !== 'usda' && /^\d+$/.test(result.code) ? result.code : undefined,
      source: from === 'off' ? 'openfoodfacts' : 'usda',
      sourceRef: result.code,
      // LP-261: a photo chosen for the catalogue food comes with its credit.
      ...(url ? { attribution: { label: `${from === 'off' ? 'Open Food Facts · ODbL' : 'USDA FoodData Central'}${(result as { photoCredit?: string }).photoCredit ? ` · Photo: ${(result as { photoCredit?: string }).photoCredit}` : ''}`, url } } : {}),
      archived: false,
      visibility: profile.defaultFoodVisibility,
      energyKcalPer100: result.energyKcalPer100,
      proteinMgPer100: result.proteinMgPer100 ?? 0,
      fatMgPer100: result.fatMgPer100 ?? 0,
      carbMgPer100: result.carbMgPer100 ?? 0,
      fibreMgPer100: result.fibreMgPer100,
      sugarMgPer100: result.sugarMgPer100,
      satFatMgPer100: result.satFatMgPer100,
      sodiumMgPer100: result.sodiumMgPer100,
    } as never) as unknown as Promise<Food & { _id: unknown; image?: Food['image']; toJSON(): unknown }>;
  }

  /**
   * Explicit one-time private baseline, with a per-row marker safe across concurrent requests.
   * LP-397: for every account at once, the first time anybody needs it after a start (new rows are
   * created at version 1, so it is done for good), where each person's first screen after a start
   * ran it for them, twice.
   */
  async ensurePrivateSharing(): Promise<void> {
    const old = { userId: { $exists: true }, privacyVersion: { $ne: 1 } };
    const asked = (this.privateBaseline ??= Promise.all([
      this.foods.updateMany(old, { $set: { visibility: 'private', privacyVersion: 1 } }),
      this.profiles.updateMany(old, {
        $set: {
          defaultFoodVisibility: 'private',
          shareMeals: false,
          shareDiary: false,
          shareWeight: false,
          shareTargets: false,
          privacyVersion: 1,
        },
      }),
    ]));
    try {
      await asked;
    } catch (error) {
      if (this.privateBaseline === asked) this.privateBaseline = undefined;
      throw error;
    }
  }
  private privateBaseline?: Promise<unknown>;

  // ---------------------------------------------------------------- public foods (sharing)

  /** Lists public foods from other users that can be imported. */
  async listPublicFoods(
    userId: string,
    options: { q?: string; limit?: number; skip?: number } = {},
  ): Promise<PublicFoodsResponse> {
    const filter: Record<string, unknown> = {
      userId: { $ne: userId, $nin: await this.graph.blockedUserIds(userId) },
      visibility: 'public',
      privacyVersion: 1,
      archived: false,
    };
    if (options.q?.trim()) {
      const pattern = new RegExp(
        options.q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
        'i',
      );
      filter['$or'] = [{ name: pattern }, { brand: pattern }];
    }

    const [rows, total, userIds] = await Promise.all([
      this.foods
        .find(filter)
        .sort({ name: 1 })
        .skip(options.skip ?? 0)
        .limit(options.limit ?? 50),
      this.foods.countDocuments(filter),
      this.foods.distinct('userId', filter),
    ]);

    // Fetch user names for attribution
    const users = await this.users.find({ _id: { $in: userIds } });
    const userMap = new Map(users.map((u) => [String(u._id), u.name]));

    const foods: PublicFood[] = rows.map((row) => {
      const food = foodJson(row);
      const { userId: foodUserId, ...rest } = food;
      return {
        ...rest,
        sharedByUserId: foodUserId,
        sharedByName: userMap.get(foodUserId) ?? 'Unknown',
      };
    });

    return { foods, total };
  }

  /** Checks if there are any public foods from other users available to import. */
  async hasPublicFoodsToImport(userId: string): Promise<boolean> {
    const count = await this.foods.countDocuments({
      userId: { $ne: userId, $nin: await this.graph.blockedUserIds(userId) },
      visibility: 'public',
      privacyVersion: 1,
      archived: false,
    });
    return count > 0;
  }

  /** Imports a public food from another user into the current user's database. */
  async importPublicFood(userId: string, foodId: string): Promise<FoodDto> {
    if (!isValidObjectId(foodId))
      throw new NotFoundException(`Food ${foodId} not found`);

    const source = await this.foods.findOne({
      _id: foodId,
      visibility: 'public',
      privacyVersion: 1,
      archived: false,
    });
    if (!source || (await this.graph.isBlocked(userId, source.userId)))
      throw new NotFoundException(`Public food ${foodId} not found`);
    if (source.userId === userId) {
      throw new BadRequestException('You cannot import your own food.');
    }

    // Use user's default visibility for the imported copy
    const profile = await this.profile(userId);

    const created = await this.foods.create({
      userId,
      name: source.name,
      brand: source.brand,
      unit: source.unit,
      servingSize: source.servingSize,
      servingLabel: source.servingLabel,
      entryMode: source.entryMode,
      favourite: false,
      barcode: source.barcode,
      source: 'imported',
      sourceRef: String(source._id),
      ...(source.attribution
        ? { attribution: source.attribution }
        : source.source === 'openfoodfacts' &&
            source.sourceRef &&
            /^\d{5,20}$/.test(source.sourceRef)
          ? {
              attribution: {
                label: 'Open Food Facts · ODbL',
                url: `https://world.openfoodfacts.org/product/${source.sourceRef}`,
              },
            }
          : {}),
      archived: false,
      visibility: profile.defaultFoodVisibility,
      energyKcalPer100: source.energyKcalPer100,
      proteinMgPer100: source.proteinMgPer100,
      fatMgPer100: source.fatMgPer100,
      carbMgPer100: source.carbMgPer100,
      fibreMgPer100: source.fibreMgPer100,
      sugarMgPer100: source.sugarMgPer100,
      satFatMgPer100: source.satFatMgPer100,
      sodiumMgPer100: source.sodiumMgPer100,
      notes: source.notes,
    } as never);
    return foodJson(created);
  }

  // ---------------------------------------------------------------- profile and weigh-ins

  /** LP-379: many people's time zones at once, 500 a read. Nobody's profile is made by asking. */
  async timeZonesOf(userIds: readonly string[]): Promise<Map<string, string>> {
    const zones = new Map<string, string>();
    for (let from = 0; from < userIds.length; from += 500) {
      const rows = await this.profiles
        .find({ userId: { $in: userIds.slice(from, from + 500) } })
        .select('userId timeZone')
        .lean<{ userId: string; timeZone?: string }[]>();
      for (const row of rows) if (row.timeZone) zones.set(row.userId, row.timeZone);
    }
    return zones;
  }

  /** LP-259: which figure shows an exercise. Nobody's profile is made by asking. */
  async sexOf(userId: string): Promise<Sex | undefined> {
    return (await this.profileRow(userId))?.sex as Sex | undefined;
  }

  /** LP-531: the stored profile, if there is one: one read per GET request for `sexOf()` and `profile()`, whichever asks first. */
  private profileRow(userId: string) {
    return perRequest(`nutrition-profile-row:${userId}`, async () => this.profiles.findOne({ userId }));
  }

  /** Created on first read with defaults, exactly as `SettingsService.get` does. */
  async profile(userId: string): Promise<NutritionProfileDto> {
    // LP-325: a screen's widgets each asked for it; one read per GET request, a copy each.
    const found = await perRequest(`nutrition-profile:${userId}`, async () => {
      await this.ensurePrivateSharing();
      // LP-372: a plain read; only an account without a profile costs a write.
      const row =
        (await this.profileRow(userId)) ??
        (await this.profiles.findOneAndUpdate(
          { userId },
          { $setOnInsert: { userId, ...DEFAULT_PROFILE } },
          { new: true, upsert: true },
        ));
      return row.toJSON() as unknown as NutritionProfileDto;
    });
    return copyOf(found);
  }

  /**
   * Two things this has to get right, both of which Mongo is strict about:
   *
   * 1. **No path may appear in `$set` and `$setOnInsert` at once** — Mongo rejects the whole
   *    update with `ConflictingUpdateOperators` rather than picking one, so a default is only
   *    seeded for a field the caller did not send.
   * 2. **An explicit `null` clears the field.** `undefined` disappears in JSON, so a form that
   *    wants to *remove* an override (a measured basal rate, a manual protein target) has to send
   *    `null`, and that has to become `$unset` — `$set: null` would leave a null sitting where the
   *    type says the field is absent, which is the mistake `centsField` exists to prevent.
   *
   * When `updateExistingFoodsVisibility` is true and `defaultFoodVisibility` changes, all foods
   * that had the old default visibility are updated to the new one.
   */
  async updateProfile(
    userId: string,
    dto: UpdateProfileDto,
  ): Promise<NutritionProfileDto> {
    if (dto.timeZone?.trim()) {
      try {
        new Intl.DateTimeFormat('en', { timeZone: dto.timeZone }).format();
      } catch {
        throw new BadRequestException('Choose a valid timezone.');
      }
    }
    const { updateExistingFoodsVisibility, ...sent } = dto;
    // LP-511: an emptied time zone means "none", never a stored empty one.
    const profileFields = sent.timeZone?.trim() === '' ? { ...sent, timeZone: null } : sent;

    // Get current profile to check if defaultFoodVisibility is changing
    const currentProfile = await this.profile(userId);
    const oldVisibility = currentProfile.defaultFoodVisibility;
    const newVisibility = profileFields.defaultFoodVisibility;
    const visibilityChanging = newVisibility && newVisibility !== oldVisibility;

    const set: Record<string, unknown> = {};
    const unset: Record<string, ''> = {};
    for (const [field, value] of Object.entries(profileFields)) {
      if (value === null) unset[field] = '';
      else if (value !== undefined) set[field] = value;
    }
    const seed = Object.fromEntries(
      Object.entries(DEFAULT_PROFILE).filter(
        ([field]) => !(field in set) && !(field in unset),
      ),
    );

    const updated = await this.profiles.findOneAndUpdate(
      { userId },
      {
        ...(Object.keys(set).length ? { $set: set } : {}),
        ...(Object.keys(unset).length ? { $unset: unset } : {}),
        $setOnInsert: { userId, ...seed },
      },
      { new: true, upsert: true, runValidators: true },
    );

    // Bulk update foods visibility if requested
    if (visibilityChanging && updateExistingFoodsVisibility) {
      await this.foods.updateMany(
        { userId, visibility: oldVisibility },
        { $set: { visibility: newVisibility } },
      );
    }

    return updated.toJSON() as unknown as NutritionProfileDto;
  }

  /**
   * Weigh-ins on or before `day`, ascending, as `{day, weightGrams}` only. For Training (spec 020),
   * which needs body weight on the day of a bodyweight or assisted set and never reads `weigh_ins`
   * itself (one owner per fact). One query.
   */
  async weighInsUpTo(userId: string, day: string): Promise<{ day: string; weightGrams: number }[]> {
    const rows = await this.weighIns
      .find({ userId, day: { $lte: day } })
      .sort({ day: 1 })
      .select('day weightGrams')
      .lean<{ day: string; weightGrams: number }[]>();
    return rows.map((row) => ({ day: row.day, weightGrams: row.weightGrams }));
  }

  /**
   * Facts for profile badges (spec 022): whole kcal eaten per logged day up to `today`, that
   * day's **starting** calorie target (no Apple Health adjustment, which cannot be reproduced for
   * past days), and the cheat weekdays. Only these facts leave the module. The target is computed
   * once per (weigh-in in effect, age) pair, not once per day. Empty when nothing was logged, and
   * then no profile is read or created.
   */
  /**
   * LP-143: the foods most logged at each meal from `from` to `to`, at most `limit` each, with the
   * amount last logged and what that comes to (from the food's numbers at that log). Archived and
   * deleted foods are left out.
   */
  async quickLog(userId: string, from: string, to: string, limit = 3): Promise<Partial<Record<'breakfast' | 'lunch' | 'dinner' | 'snack', WidgetQuickFood[]>>> {
    type Slot = 'breakfast' | 'lunch' | 'dinner' | 'snack';
    // LP-375: counted in the database, one row per food and meal with the newest log's amount and
    // facts, where every entry of the month used to be read with its facts.
    const groups = await this.entries.aggregate<{ _id: { slot: Slot; foodId: string }; count: number; day: string; createdAt: Date; amount: number; unit: 'g' | 'ml'; facts: MealEntryDto['facts'] }>([
      { $match: { userId, day: { $gte: from, $lte: to }, slot: { $in: ['breakfast', 'lunch', 'dinner', 'snack'] } } },
      { $sort: { day: -1, createdAt: -1 } },
      { $limit: 2000 },
      {
        $group: {
          _id: { slot: '$slot', foodId: '$foodId' },
          count: { $sum: 1 },
          day: { $first: '$day' },
          createdAt: { $first: '$createdAt' },
          amount: { $first: '$amount' },
          unit: { $first: '$unit' },
          facts: { $first: '$facts' },
        },
      },
    ]);
    if (!groups.length) return {};
    const names = new Map(
      (await this.foods.find({ _id: { $in: [...new Set(groups.map((row) => row._id.foodId))] }, userId, archived: { $ne: true } }).select('name').lean<{ _id: unknown; name: string }[]>()).map(
        (food) => [String(food._id), food.name],
      ),
    );
    // Most logged first; of two logged as often, the one logged last.
    const ranked = groups
      .filter((row) => names.has(row._id.foodId))
      .sort((a, b) => b.count - a.count || b.day.localeCompare(a.day) || b.createdAt.getTime() - a.createdAt.getTime());
    const out: Partial<Record<Slot, WidgetQuickFood[]>> = {};
    for (const slot of new Set(ranked.map((row) => row._id.slot))) {
      out[slot] = ranked
        .filter((row) => row._id.slot === slot)
        .slice(0, limit)
        .map((latest) => {
          const { foodId } = latest._id;
          const totals = entryTotals(latest.amount, latest.facts);
          return { foodId, name: names.get(foodId) ?? 'Food', amount: latest.amount, unit: latest.unit, energyKcal: Math.round(totals.energyKcal), proteinMg: Math.round(totals.proteinMg), carbMg: Math.round(totals.carbMg), fatMg: Math.round(totals.fatMg) };
        });
    }
    return out;
  }

  /**
   * Spec 057: what a challenge scores, per day from `from` to `to`: how many meals were logged,
   * calories and protein eaten, and that day's own calorie and protein targets (with followed
   * plans' rules, as the badges work them out). Never leaves the challenges module as more than
   * a hit or a miss.
   */
  async challengeDays(userIds: string[], from: string, to: string): Promise<Map<string, ChallengeDay[]>> {
    // LP-378: one read of each kind for everybody in the challenge, added up by the database.
    const eaten = new Map<string, EatenDay[]>();
    for (const row of await this.eatenPerDay({ userId: { $in: userIds }, day: { $gte: from, $lte: to } }))
      eaten.set(row.userId, [...(eaten.get(row.userId) ?? []), row]);
    const ids = [...eaten.keys()];
    if (!ids.length) return new Map();
    const [profiles, weighIns, plans] = await Promise.all([
      this.profiles.find({ userId: { $in: ids } }),
      this.weighIns.find({ userId: { $in: ids } }).sort({ day: 1 }).lean(),
      this.followedPlansOf(ids),
    ]);
    const profileOf = new Map(profiles.map((row) => [row.userId, row.toJSON() as unknown as NutritionProfileDto]));
    const weights = new Map<string, WeighInDto[]>();
    for (const row of weighIns) weights.set(row.userId, [...(weights.get(row.userId) ?? []), toWeighIn(row)]);
    const out = new Map<string, ChallengeDay[]>();
    for (const [userId, days] of eaten)
      out.set(userId, this.challengeDaysOf(days, profileOf.get(userId) ?? (await this.profile(userId)), weights.get(userId) ?? [], plans.get(userId) ?? []));
    return out;
  }

  private challengeDaysOf(rows: EatenDay[], profile: NutritionProfileDto, weighIns: WeighInDto[], plans: FollowedPlanRules[]): ChallengeDay[] {
    return rows.map(({ day, ...eaten }) => {
        const app = nutritionTargets({ profile, weighIns: weighIns.filter((row) => row.day <= day), today: day });
        const planned = followedRulesOn(plans, day, true).length > 0;
        const targets = planned ? this.applyPlans(app, profile, plans, day, true) : app;
        return {
          day,
          entries: eaten.entries,
          eatenKcal: Math.round(eaten.kcal),
          proteinG: Math.round(eaten.proteinMg / 1000),
          // A target the person set themselves counts even when the app cannot work one out.
          ...(targets.energyKcal ? { targetKcal: Math.round(targets.energyKcal.value) } : {}),
          ...(targets.proteinG ? { proteinTargetG: Math.round(targets.proteinG.value) } : {}),
          // Maintenance is the app's own estimate: a plan changes the target, not the body.
          ...(app.tdee ? { maintenanceKcal: Math.round(app.tdee.value) } : {}),
        };
      });
  }

  /** LP-143: the days from `from` to `to` with at least one entry. */
  async loggedDays(userId: string, from: string, to: string): Promise<string[]> {
    return (await this.entries.distinct('day', { userId, day: { $gte: from, $lte: to } })) as string[];
  }

  /**
   * LP-378: what was eaten on each day, added up in Mongo, in day order. The sums are those of
   * `entryTotals()`: each entry rounded on its own, half up (`$round` would round half to even).
   */
  private async eatenPerDay(match: Record<string, unknown>): Promise<EatenDay[]> {
    const sum = (fact: string) => ({
      $sum: { $floor: { $add: [{ $multiply: [`$facts.${fact}`, { $divide: ['$amount', 100] }] }, 0.5] } },
    });
    const rows = await this.entries.aggregate<{ _id: { userId: string; day: string }; entries: number; kcal: number; proteinMg: number }>([
      { $match: match },
      {
        $group: {
          _id: { userId: '$userId', day: '$day' },
          entries: { $sum: 1 },
          kcal: sum('energyKcalPer100'),
          proteinMg: sum('proteinMgPer100'),
        },
      },
    ]);
    return rows
      .map(({ _id, ...row }) => ({ ..._id, ...row }))
      .sort((a, b) => a.day.localeCompare(b.day));
  }

  async badgeInputs(
    userId: string,
    today: string,
  ): Promise<{ days: FoodDayFacts[]; cheatDays: number[] }> {
    // LP-378: one row a day from the database, not every meal ever logged.
    const eaten = new Map((await this.eatenPerDay({ userId, day: { $lte: today } })).map((row) => [row.day, row.kcal]));
    if (!eaten.size) return { days: [], cheatDays: [] };
    const [profile, weighIns, plans] = await Promise.all([
      this.profile(userId),
      this.listWeighIns(userId),
      this.followedPlans(userId),
    ]);
    const cache = new Map<string, number | undefined>();
    let pointer = -1;
    const days = [...eaten.keys()].sort().map((day): FoodDayFacts => {
      while (pointer + 1 < weighIns.length && weighIns[pointer + 1].day <= day) pointer += 1;
      // Spec 043: a plan counts for a past day only from the day it was followed, and its plan
      // day depends on the date, so days under plans are not shared through the cache.
      const planned = followedRulesOn(plans, day, true).length > 0;
      const key = planned ? `plan|${day}` : `${pointer}|${profile.birthDate ? ageOn(profile.birthDate, day) : ''}`;
      if (!cache.has(key)) {
        const app = nutritionTargets({ profile, weighIns, today: day });
        const targets = planned ? this.applyPlans(app, profile, plans, day, true) : app;
        cache.set(key, targets.available ? targets.energyKcal?.value : undefined);
      }
      const targetKcal = cache.get(key);
      return {
        day,
        eatenKcal: eaten.get(day) ?? 0,
        ...(targetKcal != null ? { targetKcal: Math.round(targetKcal) } : {}),
      };
    });
    return { days, cheatDays: profile.cheatDays ?? [] };
  }

  /** Issue #25: the latest weigh-ins, newest first. */
  async recentWeighIns(userId: string, limit: number): Promise<{ id: string; day: string; weightGrams: number; version?: number }[]> {
    const rows = await this.weighIns.find({ userId }).sort({ day: -1 }).limit(limit).lean();
    return rows.map((row) => ({
      id: String(row._id),
      day: row.day,
      weightGrams: row.weightGrams,
      ...(row.version !== undefined ? { version: row.version } : {}),
    }));
  }

  async listWeighIns(userId: string): Promise<WeighInDto[]> {
    // LP-325: one read per GET request, a copy for each caller.
    return copyOf(
      await perRequest(`weigh-ins:${userId}`, async () => {
        const rows = await this.weighIns.find({ userId }).sort({ day: 1 }).lean();
        return rows.map(toWeighIn);
      }),
    );
  }

  /**
   * LP-372: the weigh-in in effect on a day (the latest on or before it), as a list of one or
   * none, which is all `nutritionTargets()` looks at. One row instead of every weigh-in ever.
   */
  private async weighInAt(userId: string, day: string): Promise<WeighInDto[]> {
    return copyOf(
      await perRequest(`weigh-in-at:${userId}:${day}`, async () => {
        const row = await this.weighIns.findOne({ userId, day: { $lte: day } }).sort({ day: -1 }).lean();
        return row ? [toWeighIn(row)] : [];
      }),
    );
  }

  /**
   * One weigh-in per day: stepping on the scale twice corrects it rather than stacking rows.
   *
   * Spec 030: with `baseVersion` the device says which weigh-in it saw for that day (0: none). If
   * another device weighed in or corrected it since, the measurement is not overwritten: 409
   * `STALE_EDIT` with the stored one, and the person chooses.
   */
  async upsertWeighIn(
    userId: string,
    today: string,
    dto: UpsertWeighInDto,
    /**
     * Issue #25 (Training's finish sheet): change the weight only, keeping the day's body fat and
     * note, and only against a known version. The same weight again is not a write.
     */
    options: { weightOnly?: boolean } = {},
  ): Promise<WeighInDto> {
    const day = dto.day ? toDay(dto.day) : today;
    const patch: Record<string, unknown> = { weightGrams: dto.weightGrams };
    // `$unset` rather than skipping, so clearing a body-fat reading actually clears it and the
    // basal rate falls back to the weight-based equation.
    // LP-132: a reading edited in the app is the person's own from now on.
    const unset: Record<string, ''> = { source: '' };
    if (!options.weightOnly) {
      if (dto.bodyFatPct != null) patch['bodyFatPct'] = dto.bodyFatPct;
      else unset['bodyFatPct'] = '';
      if (dto.note != null) patch['note'] = dto.note;
    }
    const update = { $set: patch, ...BUMP, ...(Object.keys(unset).length ? { $unset: unset } : {}) };

    if (options.weightOnly) {
      if (dto.baseVersion === undefined) throw new BadRequestException('baseVersion is required.');
      const same = await this.weighIns.findOne({ userId, day });
      if (same && versionOf(same) === dto.baseVersion && same.weightGrams === dto.weightGrams) {
        return same.toJSON() as unknown as WeighInDto;
      }
    }

    if (dto.baseVersion === undefined) {
      const saved = await this.weighIns.findOneAndUpdate({ userId, day }, update, {
        new: true,
        upsert: true,
        runValidators: true,
      });
      return saved.toJSON() as unknown as WeighInDto;
    }
    const existing = await this.weighIns.findOne({ userId, day });
    if (existing && versionOf(existing) !== dto.baseVersion) throw staleEdit(existing.toJSON());
    if (!existing && dto.baseVersion > 0) throw rowDeleted();
    try {
      // Upserts only while the day is still as the device saw it; `$inc` makes a new one version 1.
      const saved = await this.weighIns.findOneAndUpdate(
        { userId, day, ...atVersion(dto.baseVersion) },
        update,
        { new: true, upsert: dto.baseVersion === 0, runValidators: true },
      );
      if (saved) return saved.toJSON() as unknown as WeighInDto;
    } catch (error) {
      // Another device created the day's weigh-in between the read and the write.
      if (!isDuplicateKey(error)) throw error;
    }
    const now = await this.weighIns.findOne({ userId, day });
    throw now ? staleEdit(now.toJSON()) : rowDeleted();
  }

  /**
   * LP-132: weigh-ins read from Apple Health (or Health Connect), one per day. A day with no
   * weigh-in gets one; a day whose weigh-in came from the same import is updated when the weight
   * changed; a day the person entered or edited in the app is never touched. Answers how many
   * were added or changed.
   */
  async importWeighIns(userId: string, source: 'appleHealth' | 'healthConnect', readings: { day: string; weightGrams: number }[]): Promise<number> {
    let written = 0;
    for (const { day, weightGrams } of readings) {
      try {
        const result = await this.weighIns.updateOne(
          { userId, day: toDay(day), source, weightGrams: { $ne: weightGrams } },
          { $set: { weightGrams, source }, ...BUMP },
          { upsert: true, runValidators: true },
        );
        written += result.upsertedCount + result.modifiedCount;
      } catch (error) {
        // The day has a weigh-in of the person's own (or the same weight already): left as it is.
        if (!isDuplicateKey(error)) throw error;
      }
    }
    return written;
  }

  /**
   * LP-132: removes the weigh-ins an import made (Disconnect, "also delete weigh-ins from Health"),
   * for instance after connecting on someone else's phone. Never one the person entered or edited.
   */
  async removeImportedWeighIns(userId: string, source: 'appleHealth' | 'healthConnect'): Promise<number> {
    const { deletedCount } = await this.weighIns.deleteMany({ userId, source });
    return deletedCount;
  }

  /** Spec 030: deleting a weigh-in already gone (from another device) counts as done. */
  async removeWeighIn(
    userId: string,
    id: string,
  ): Promise<{ id: string; deleted: true }> {
    if (!isValidObjectId(id))
      throw new NotFoundException(`Weigh-in ${id} not found`);
    await this.weighIns.deleteOne({ userId, _id: id });
    return { id, deleted: true };
  }

  private async withActivity(
    userId: string,
    targets: NutritionTargets,
    profile: NutritionProfileDto,
    day: string,
  ) {
    // LP-325: read once per GET request however many cards of a screen need the day's targets.
    const [health, plans] = await Promise.all([
      perRequest(`health:${userId}:${day}`, () => this.health.data(userId, day)).then(copyOf),
      perRequest(`followed-plans:${userId}`, () => this.followedPlans(userId)).then(copyOf),
    ]);
    const withActivity = activityTargets(
      targets,
      profile,
      day,
      health?.samples ?? [],
      new Date().toISOString(),
      health?.lastSync,
    );
    // Spec 043: followed plans' daily rules replace the app's numbers, after activity.
    return this.applyPlans(withActivity, profile, plans, day);
  }

  /** What `GET /nutrition/profile` answers. */
  async profileAndTargets(userId: string, today: string): Promise<{ profile: NutritionProfileDto; targets: NutritionTargets }> {
    const [profile, targets] = await Promise.all([this.profile(userId), this.targets(userId, today)]);
    return { profile, targets };
  }

  async targets(userId: string, today: string): Promise<NutritionTargets> {
    // LP-325: the Food card, the portal and the summary each asked; one read per GET request.
    return copyOf(await perRequest(`nutrition-targets:${userId}:${today}`, () => this.readTargets(userId, today)));
  }

  private async readTargets(userId: string, today: string): Promise<NutritionTargets> {
    const [profile, weighIns] = await Promise.all([
      this.profile(userId),
      this.weighInAt(userId, today),
    ]);
    return this.withActivity(
      userId,
      nutritionTargets({ profile, weighIns, today }),
      profile,
      today,
    );
  }

  // ---------------------------------------------------------------- entries

  async listEntries(
    userId: string,
    range: { day?: string; from?: string; to?: string },
  ): Promise<MealEntryDto[]> {
    // LP-325: one day's meals are read by several cards of a screen; one read per GET request.
    if (range.day && !range.from && !range.to)
      return copyOf(await perRequest(`meals:${userId}:${toDay(range.day)}`, () => this.readEntries(userId, range)));
    return this.readEntries(userId, range);
  }

  /**
   * `GET /nutrition/entries`: as `listEntries()`, never an unlimited stretch of the diary (LP-378).
   * With no day and no start it is the last 31 days; more than 92 days is refused.
   */
  async entriesFor(userId: string, query: { day?: string; from?: string; to?: string }, today: string): Promise<MealEntryDto[]> {
    if (query.day) return this.listEntries(userId, { day: query.day });
    const to = query.to ? toDay(query.to) : undefined;
    const from = query.from ? toDay(query.from) : addDays(to ?? today, -(ENTRY_RANGE_DEFAULT - 1));
    if (diffDays(from, to ?? today) >= ENTRY_RANGE_MAX)
      throw new BadRequestException({ code: 'RANGE_TOO_LONG', message: `Ask for at most ${ENTRY_RANGE_MAX} days of meals at a time.` });
    return this.listEntries(userId, { from, ...(to ? { to } : {}) });
  }

  private async readEntries(
    userId: string,
    range: { day?: string; from?: string; to?: string },
  ): Promise<MealEntryDto[]> {
    const filter: Record<string, unknown> = { userId };
    if (range.day) filter['day'] = toDay(range.day);
    else if (range.from || range.to) {
      filter['day'] = {
        ...(range.from ? { $gte: toDay(range.from) } : {}),
        ...(range.to ? { $lte: toDay(range.to) } : {}),
      };
    }
    const rows = await this.entries
      .find(filter)
      .sort({ day: -1, createdAt: 1 })
      .batchSize(READ_BATCH)
      .lean();
    return rows.map((row) => decorateEntry(plainRow(row)));
  }

  /**
   * LP-378: the entries of several ranges, read in as few queries as they overlap into: today's
   * Food day needs three ranges, which are one read of about two weeks.
   */
  private async entriesIn(userId: string, ranges: { from: string; to: string }[]): Promise<MealEntryDto[][]> {
    const reads: { from: string; to: string }[] = [];
    for (const range of [...ranges].sort((a, b) => a.from.localeCompare(b.from))) {
      const last = reads[reads.length - 1];
      if (last && range.from <= addDays(last.to, 1)) last.to = range.to > last.to ? range.to : last.to;
      else reads.push({ ...range });
    }
    const read = await Promise.all(reads.map((range) => this.readEntries(userId, range)));
    return ranges.map(({ from, to }) =>
      read[reads.findIndex((each) => each.from <= from && to <= each.to)].filter((entry) => from <= entry.day && entry.day <= to),
    );
  }

  private serializeEntry(row: unknown): MealEntryDto {
    const plain = (row as { toJSON: () => unknown }).toJSON() as Omit<
      MealEntryDto,
      'totals' | 'servings'
    >;
    return decorateEntry(plain);
  }

  /**
   * The one write that matters. The `facts` snapshot is built here from the food, never accepted
   * from the client: what a meal contained is not something a request gets to assert.
   */
  async createEntry(
    userId: string,
    dto: CreateEntryDto,
    /** Spec 042: where the server itself is logging from. Never read from a request. */
    origin?: { planEntryId: string; savedMealId?: string; mealLogId?: string },
  ): Promise<MealEntryDto> {
    const food = await this.findFood(userId, dto.foodId, 'log');
    const amount = this.resolveAmount(dto, food.servingSize);
    // Spec 029: a meal logged offline arrives with the id the device gave it. The facts are
    // still snapshotted here, from the food as it is now, never taken from the request.
    const created = await this.entries.create({
      ...withId(dto.id),
      userId,
      day: toDay(dto.day),
      slot: dto.slot,
      foodId: food.id,
      amount,
      unit: food.unit,
      facts: snapshotFacts(food),
      note: dto.note,
      ...(origin ? { planEntryId: origin.planEntryId, ...(origin.savedMealId ? { savedMealId: origin.savedMealId } : {}), ...(origin.mealLogId ? { mealLogId: origin.mealLogId } : {}) } : {}),
    } as never).catch(refuseTakenId);
    return this.serializeEntry(created);
  }

  /**
   * LP-426: several foods eaten together, saved as one: a plate read from a photo, an earlier meal
   * repeated. Every food is found or made first and the meals are written in one go at the end, so
   * a refusal leaves no half a plate. Sent again it changes nothing: the ids of the meals and of
   * the new foods are the device's, and those already saved are answered as they are.
   *
   * The facts are the food's as it is now, as for any meal; a repeated meal whose food has been
   * deleted keeps that meal's own (`repeats`).
   */
  async logFoods(userId: string, dto: LogFoodsDto): Promise<LoggedFoods> {
    const day = toDay(dto.day);
    for (const item of dto.items)
      if (item.worldId ? item.foodId || item.food : !item.foodId)
        throw new BadRequestException('Each food is one of your own, one from the database or a new one.');

    const known = new Map(
      (await this.foods.find({ userId, _id: { $in: dto.items.flatMap((item) => item.foodId ?? []) } })).map((row) => [String(row._id), foodJson(row)]),
    );
    const gone = dto.items.filter((item) => item.foodId && !item.food && !known.has(item.foodId));
    const earlier = new Map(
      gone.some((item) => item.repeats)
        ? (await this.entries.find({ userId, _id: { $in: gone.flatMap((item) => item.repeats ?? []) } })).map((row) => [String(row._id), row] as const)
        : [],
    );
    if (gone.some((item) => earlier.get(item.repeats ?? '')?.foodId !== item.foodId)) throw foodGone();

    const worldIds = [...new Set(dto.items.flatMap((item) => item.worldId ?? []))];
    const fromWorld = new Map(await Promise.all(worldIds.map(async (id) => [id, await this.addWorldFood(userId, id)] as const)));
    const made = await this.makeFoods(userId, new Map(dto.items.flatMap((item) => (item.food && !known.has(item.foodId!) ? [[item.foodId!, item.food] as const] : []))));

    const newFoods = [...new Set(dto.items.flatMap((item) => (item.food ? (known.get(item.foodId!) ?? made.get(item.foodId!) ?? []) : [])))];

    const rows = dto.items.map((item) => {
      const food = item.worldId ? fromWorld.get(item.worldId) : (known.get(item.foodId!) ?? made.get(item.foodId!));
      const before = food ? undefined : earlier.get(item.repeats!);
      return {
        ...withId(item.id),
        userId,
        day,
        slot: dto.slot,
        foodId: food?.id ?? item.foodId,
        amount: item.amount,
        unit: food?.unit ?? before?.unit,
        facts: food ? snapshotFacts(food) : before?.facts,
        note: item.note,
      };
    });
    const entries = await this.entries.insertMany(rows as never, { ordered: false }).catch(async (error: unknown) => {
      if (!isDuplicateKey(error)) throw error;
      // Sent before and the answer was lost: the others went in just now, these are already here.
      const saved = await this.entries.find({ userId, _id: { $in: dto.items.map((item) => item.id) } });
      const byId = new Map(saved.map((row) => [String(row._id), row]));
      return dto.items.map((item) => {
        const row = byId.get(item.id.toLowerCase());
        if (!row) throw idTaken();
        return row;
      });
    });
    return {
      entries: entries.map((row) => this.serializeEntry(row)),
      foods: [...fromWorld.values(), ...newFoods.map((food) => ({ ...food, perServing: perServingTotals(food), useCount: 0 }))],
    };
  }

  /** New foods with the ids the device chose, written together. */
  private async makeFoods(userId: string, wanted: ReadonlyMap<string, NewFoodDto>): Promise<Map<string, FoodDto>> {
    if (!wanted.size) return new Map();
    const { defaultFoodVisibility } = await this.profile(userId);
    const rows: Record<string, unknown>[] = [];
    // One after another: two foods of one new brand must not make that brand twice.
    for (const [id, food] of wanted) {
      const facts = factsFromInput(food as CreateFoodDto, 'per_100', food.servingSize);
      this.warnOnImplausibleFacts(food.name, facts);
      rows.push({
        ...withId(id),
        userId,
        name: food.name,
        brand: food.brand ? await this.brandFor(userId, food.brand) : undefined,
        unit: food.unit,
        servingSize: food.servingSize,
        entryMode: 'per_100',
        favourite: false,
        source: 'manual',
        archived: false,
        notes: food.notes,
        visibility: defaultFoodVisibility,
        ...facts,
      });
    }
    const created = (await this.foods.insertMany(rows as never).catch(refuseTakenId)) as unknown as { _id: unknown; toJSON(): unknown }[];
    return new Map(created.map((row) => [String(row._id), foodJson(row)]));
  }

  /**
   * Corrects an amount, a slot, a day or a note.
   *
   * The snapshot is deliberately **not** refreshed: fixing "I ate 60 g, not 40 g" must not
   * silently re-price the meal with numbers that were edited afterwards. `foodId` is not editable
   * either — a different food is a different meal.
   */
  async updateEntry(
    userId: string,
    id: string,
    dto: UpdateEntryDto,
  ): Promise<MealEntryDto> {
    if (!isValidObjectId(id))
      throw new NotFoundException(`Entry ${id} not found`);
    const existing = await assertBase(
      await this.entries.findOne({ userId, _id: id }),
      dto.baseVersion,
      (row) => this.serializeEntry(row),
      () => new NotFoundException(`Entry ${id} not found`),
    );

    const patch: Record<string, unknown> = {};
    if (dto.day) patch['day'] = toDay(dto.day);
    if (dto.slot) patch['slot'] = dto.slot;
    if (dto.note != null) patch['note'] = dto.note;
    if (dto.amount != null || dto.servings != null) {
      patch['amount'] = this.resolveAmount(dto, existing.facts.servingSize);
    }
    // LP-472: a food moved to another meal (or day) leaves its old place behind and goes to the end
    // of the new meal, as a newly logged one does; a drag then saves its place with `/entries/order`.
    const moved = (patch['slot'] !== undefined && patch['slot'] !== existing.slot) || (patch['day'] !== undefined && patch['day'] !== existing.day);

    const updated = await this.entries.findOneAndUpdate(
      { userId, _id: id, ...atVersion(dto.baseVersion) },
      { $set: patch, ...(moved ? { $unset: { position: 1 } } : {}), ...BUMP },
      { new: true, runValidators: true },
    );
    if (!updated) {
      // Changed or deleted between the check and the write.
      const now = await this.entries.findOne({ userId, _id: id });
      if (dto.baseVersion === undefined) throw new NotFoundException(`Entry ${id} not found`);
      throw now ? staleEdit(this.serializeEntry(now)) : rowDeleted();
    }
    return this.serializeEntry(updated);
  }

  /** LP-306: one of the person's meals (the coach's cards read it before proposing a change). */
  async getEntry(userId: string, id: string): Promise<MealEntryDto | null> {
    if (!isValidObjectId(id)) return null;
    const row = await this.entries.findOne({ userId, _id: id });
    return row ? this.serializeEntry(row) : null;
  }

  /** LP-519: a meal exactly as stored, kept by the coach before it deletes one so Undo can put it back. */
  async entryCopy(userId: string, id: string): Promise<Record<string, unknown> | undefined> {
    if (!isValidObjectId(id)) return undefined;
    return ((await this.entries.findOne({ userId, _id: id }).lean()) as unknown as Record<string, unknown> | null) ?? undefined;
  }

  /** LP-519: puts a deleted meal back as it was, frozen facts included. Already back counts as done. */
  async putBackEntry(userId: string, copy: Record<string, unknown>): Promise<void> {
    if (await this.entries.exists({ userId, _id: copy['_id'] as string })) return;
    await this.entries.create({ ...copy, userId } as never);
  }

  /** LP-551: the fields of a food the coach's correction may change, for its Undo. */
  async foodCopy(userId: string, id: string): Promise<Record<string, unknown> | undefined> {
    const food = await this.foods.findOne({ userId, _id: id }).lean();
    return food ? Object.fromEntries(COACH_FOOD_FIELDS.flatMap((key) => (food[key] === undefined || food[key] === null ? [] : [[key, food[key]]]))) : undefined;
  }

  /** LP-551: puts those fields back as they were; one that was not filled in is empty again. */
  async putBackFood(userId: string, id: string, copy: Record<string, unknown>): Promise<void> {
    const gone = COACH_FOOD_FIELDS.filter((key) => copy[key] === undefined);
    await this.foods.updateOne({ userId, _id: id }, { $set: copy, ...(gone.length ? { $unset: Object.fromEntries(gone.map((key) => [key, ''])) } : {}) });
  }

  /** LP-519: how these foods of the person look (photo, brand, macros), for the coach's cards. */
  async foodLooks(userId: string, ids: string[]): Promise<Map<string, AiFoodLook>> {
    const wanted = ids.filter((id) => isValidObjectId(id));
    if (!wanted.length) return new Map();
    const rows = await this.foods.find({ userId, _id: { $in: wanted } }).lean();
    return new Map(
      await Promise.all(
        rows.map(async (row): Promise<[string, AiFoodLook]> => {
          const imageUrl = row.image ? await this.media.signKey(row.image.key) : undefined;
          return [String(row._id), { ...(imageUrl ? { imageUrl } : {}), ...(row.brand ? { brand: row.brand } : {}), macros: { proteinMg: row.proteinMgPer100, carbMg: row.carbMgPer100, fatMg: row.fatMgPer100 } }];
        }),
      ),
    );
  }

  /**
   * LP-470: the foods of one meal in the order the person put them: `position` is each one's index.
   * Only the caller's entries on that day are touched, and only their place: not their meal (a move
   * is an edit of its own, sent first), not `version` (an order is bookkeeping, spec 030).
   */
  async orderEntries(userId: string, dto: { day: string; slot: string; ids: string[] }): Promise<{ day: string; slot: string; ids: string[] }> {
    const day = toDay(dto.day);
    const ids = [...new Set(dto.ids)].filter((id) => isValidObjectId(id));
    if (ids.length)
      await this.entries.bulkWrite(
        ids.map((id, index) => ({ updateOne: { filter: { userId, day, _id: id }, update: { $set: { position: index } } } })),
        { ordered: false },
      );
    return { day, slot: dto.slot, ids };
  }

  /** Spec 030: deleting a meal already gone (from another device) counts as done. */
  async removeEntry(
    userId: string,
    id: string,
  ): Promise<{ id: string; deleted: true }> {
    if (!isValidObjectId(id))
      throw new NotFoundException(`Entry ${id} not found`);
    await this.entries.deleteOne({ userId, _id: id });
    return { id, deleted: true };
  }

  /** Servings are converted with the serving size and stored as base units. */
  private resolveAmount(
    dto: { amount?: number; servings?: number },
    servingSize: number,
  ): number {
    if (dto.amount != null && dto.servings != null) {
      throw new BadRequestException(
        'Give either an amount or a number of servings, not both.',
      );
    }
    if (dto.amount != null) return dto.amount;
    if (dto.servings != null)
      return servingsToAmount(dto.servings, servingSize);
    throw new BadRequestException(
      'An amount or a number of servings is required.',
    );
  }

  /**
   * Logs an earlier meal again. The facts are taken from the food **as it is now** — this is a
   * new meal, so it gets today's numbers — falling back to the old snapshot when the food itself
   * has since been deleted.
   */
  async repeatMeal(
    userId: string,
    dto: RepeatMealDto,
  ): Promise<MealEntryDto[]> {
    const filter: Record<string, unknown> = {
      userId,
      day: toDay(dto.sourceDay),
    };
    if (dto.sourceSlot) filter['slot'] = dto.sourceSlot;
    if (dto.entryIds?.length)
      filter['_id'] = { $in: dto.entryIds.filter(isValidObjectId) };

    const sources = await this.entries.find(filter).sort({ createdAt: 1 });
    if (sources.length === 0) {
      throw new BadRequestException('There is nothing logged there to repeat.');
    }

    const foods = await this.foods.find({
      userId,
      _id: { $in: sources.map((row) => row.foodId).filter(isValidObjectId) },
    });
    const byId = new Map(
      foods.map((row) => [String(row._id), foodJson(row)]),
    );

    const created = await this.entries.insertMany(
      sources.map((source) => {
        const food = byId.get(source.foodId);
        return {
          userId,
          day: toDay(dto.day),
          slot: dto.slot ?? source.slot,
          foodId: source.foodId,
          amount: source.amount,
          unit: food?.unit ?? source.unit,
          facts: food ? snapshotFacts(food) : source.facts,
          note: source.note,
        };
      }) as never,
    );
    return created.map((row) => this.serializeEntry(row));
  }

  // ---------------------------------------------------------------- saved meals

  async listSavedMeals(userId: string, foods?: ReadonlyMap<string, FoodDto>): Promise<SavedMealDto[]> {
    const [rows, byId] = await Promise.all([
      this.savedMeals.find({ userId, archived: false }).sort({ name: 1 }).lean(),
      foods ?? this.foodsById(userId),
    ]);

    return rows.map((row) => this.savedMealView(row, byId));
  }

  /** A recipe with each food's name and numbers, as it is now. */
  private savedMealView(row: unknown, byId: ReadonlyMap<string, FoodDto>): SavedMealDto {
    const plain = plainRow<SavedMealDto>(row, { components: [], archived: false } as Partial<SavedMealDto>) as unknown as Omit<
      SavedMealDto,
      'components' | 'totals' | 'loggable'
    > & { components: { foodId: string; amount: number }[] };

    const components: SavedMealComponentView[] = plain.components.map(
      (component) => {
        const food = byId.get(component.foodId);
        if (!food || food.archived) {
          return {
            ...component,
            missing: true,
            ...(food ? { name: food.name } : {}),
          };
        }
        return {
          ...component,
          name: food.name,
          brand: food.brand,
          unit: food.unit,
          totals: entryTotals(component.amount, food),
          missing: false,
        };
      },
    );

    return {
      ...plain,
      components,
      totals: sumTotals(
        components.filter((c) => c.totals).map((c) => c.totals as never),
      ),
      loggable: components.length > 0 && components.every((c) => !c.missing),
    };
  }

  async createSavedMeal(
    userId: string,
    dto: CreateSavedMealDto,
  ): Promise<SavedMealDto> {
    const components = dto.components ?? [];
    const ingredients = cleanLines(dto.ingredients);
    const steps = cleanLines(dto.steps);
    // Spec 042: a recipe may have no foods with numbers, as long as it says something.
    if (!components.length && !ingredients.length && !steps.length)
      throw new BadRequestException('Add a food, an ingredient or a step.');
    await this.assertFoodsExist(
      userId,
      components.map((c) => c.foodId),
    );
    const created = await this.savedMeals.create({
      userId,
      name: dto.name,
      defaultSlot: dto.defaultSlot,
      components,
      ...(ingredients.length ? { ingredients } : {}),
      ...(steps.length ? { steps } : {}),
      ...(dto.servings ? { servings: dto.servings } : {}),
      archived: false,
    } as never);
    return this.oneSavedMeal(userId, String(created._id));
  }

  /** Saves what was logged in one slot as a reusable meal, which is how real ones get built. */
  async saveSlotAsMeal(
    userId: string,
    dto: SaveSlotAsMealDto,
  ): Promise<SavedMealDto> {
    const entries = await this.entries.find({
      userId,
      day: toDay(dto.day),
      slot: dto.slot,
    });
    if (entries.length === 0) {
      throw new BadRequestException(
        'There is nothing logged in that slot to save.',
      );
    }
    const created = await this.savedMeals.create({
      userId,
      name: dto.name,
      defaultSlot: dto.slot,
      components: entries.map((entry) => ({
        foodId: entry.foodId,
        amount: entry.amount,
      })),
      archived: false,
    } as never);
    return this.oneSavedMeal(userId, String(created._id));
  }

  async updateSavedMeal(
    userId: string,
    id: string,
    dto: UpdateSavedMealDto,
  ): Promise<SavedMealDto> {
    if (!isValidObjectId(id))
      throw new NotFoundException(`Saved meal ${id} not found`);
    if (dto.components?.length) {
      await this.assertFoodsExist(
        userId,
        dto.components.map((c) => c.foodId),
      );
    }
    const text = {
      ...(dto.ingredients !== undefined ? { ingredients: cleanLines(dto.ingredients) } : {}),
      ...(dto.steps !== undefined ? { steps: cleanLines(dto.steps) } : {}),
    };
    const updated = await this.savedMeals.findOneAndUpdate(
      { userId, _id: id },
      { $set: { ...dto, ...text } },
      { new: true, runValidators: true },
    );
    if (!updated) throw new NotFoundException(`Saved meal ${id} not found`);
    return this.oneSavedMeal(userId, id);
  }

  async removeSavedMeal(
    userId: string,
    id: string,
  ): Promise<{ id: string; deleted: true }> {
    if (!isValidObjectId(id))
      throw new NotFoundException(`Saved meal ${id} not found`);
    const deleted = await this.savedMeals.findOneAndDelete({ userId, _id: id });
    if (!deleted) throw new NotFoundException(`Saved meal ${id} not found`);
    return { id, deleted: true };
  }

  /** One entry per component, each with its own snapshot, all tagged with the meal they came from. */
  async logSavedMeal(
    userId: string,
    id: string,
    dto: LogSavedMealDto,
  ): Promise<MealEntryDto[]> {
    const { meal, foods: byId } = await this.savedMealWithFoods(userId, id);
    if (!meal.loggable) {
      throw new BadRequestException(
        `"${meal.name}" refers to a food that has been deleted or archived. Fix the meal before logging it.`,
      );
    }
    // Spec 029: logged offline, each component arrives with the id the device gave it.
    if (dto.ids && dto.ids.length !== meal.components.length) {
      throw new ConflictException({
        code: 'MEAL_CHANGED',
        message: `"${meal.name}" was changed since it was logged on this device. Log it again.`,
      });
    }
    // Spec 044: some servings of the recipe, every food scaled alike, grouped by one id.
    const servings = dto.servings ?? 1;
    const problem = servingsProblem(servings);
    if (problem) throw new BadRequestException(problem);
    const mealLogId = dto.logId ?? String(new Types.ObjectId());
    const portion = recipePortion(meal.components, meal.servings, servings);

    const created = await this.entries.insertMany(
      portion.map((component, index) => {
        const food = byId.get(component.foodId) as FoodDto;
        return {
          ...withId(dto.ids?.[index]),
          userId,
          day: toDay(dto.day),
          slot: dto.slot ?? meal.defaultSlot ?? 'uncategorized',
          foodId: food.id,
          amount: component.amount,
          unit: food.unit,
          facts: snapshotFacts(food),
          savedMealId: meal.id,
          mealLogId,
          mealServings: servings,
        };
      }) as never,
    ).catch(refuseTakenId);
    return created.map((row) => this.serializeEntry(row));
  }

  private async oneSavedMeal(
    userId: string,
    id: string,
  ): Promise<SavedMealDto> {
    return (await this.savedMealWithFoods(userId, id)).meal;
  }

  /** LP-427: one recipe and the foods it is made of, without reading the other recipes or foods. */
  private async savedMealWithFoods(userId: string, id: string): Promise<{ meal: SavedMealDto; foods: ReadonlyMap<string, FoodDto> }> {
    const row = isValidObjectId(id) ? await this.savedMeals.findOne({ userId, _id: id, archived: false }).lean() : null;
    if (!row) throw new NotFoundException(`Saved meal ${id} not found`);
    const ids = row.components.map((component) => component.foodId).filter(isValidObjectId);
    const foods = new Map((ids.length ? await this.foods.find({ userId, _id: { $in: ids } }) : []).map((food) => [String(food._id), foodJson(food)]));
    return { meal: this.savedMealView(row, foods), foods };
  }

  private async assertFoodsExist(
    userId: string,
    foodIds: string[],
  ): Promise<void> {
    const ids = foodIds.filter(isValidObjectId);
    const count = await this.foods.countDocuments({
      userId,
      _id: { $in: ids },
    });
    if (count !== new Set(ids).size) {
      throw new BadRequestException('One of those foods no longer exists.');
    }
  }

  // ---------------------------------------------------------------- cheat day

  async cheatInfo(userId: string, today: string, balance?: WeekBalance): Promise<CheatDayInfo> {
    const [profile, rows, week] = await Promise.all([
      this.profile(userId),
      this.cheatMeals.find({ userId }).sort({ order: 1, createdAt: 1 }),
      balance ?? this.weekBalanceFor(userId, today),
    ]);
    // LP-378: an empty queue needs no food.
    const byId = rows.length ? await this.foodsById(userId) : new Map<string, FoodDto>();

    const queue: CheatMealView[] = rows.map((row) => {
      const plain = row.toJSON() as unknown as CheatMealView;
      const food = byId.get(plain.foodId);
      if (!food || food.archived) return { ...plain, missing: true };
      return {
        ...plain,
        name: food.name,
        brand: food.brand,
        unit: food.unit,
        servings: Math.round((plain.amount / food.servingSize) * 100) / 100,
        totals: entryTotals(plain.amount, food),
        missing: false,
      };
    });

    return cheatDayInfo({
      today,
      cheatDays: profile.cheatDays,
      queue,
      bankedKcal: week.bankedKcal,
    });
  }

  async createCheatMeal(
    userId: string,
    today: string,
    dto: CreateCheatMealDto,
  ): Promise<CheatDayInfo['queue']> {
    const food = await this.findFood(userId, dto.foodId);
    const amount = this.resolveAmount(dto, food.servingSize);
    // New rows go to the back of the queue; the owner reorders deliberately.
    const last = await this.cheatMeals
      .find({ userId })
      .sort({ order: -1 })
      .limit(1);
    await this.cheatMeals.create({
      userId,
      foodId: food.id,
      amount,
      order: (last[0]?.order ?? -1) + 1,
      eaten: false,
      note: dto.note,
    } as never);
    return (await this.cheatInfo(userId, today)).queue;
  }

  async updateCheatMeal(
    userId: string,
    id: string,
    today: string,
    dto: UpdateCheatMealDto,
  ): Promise<CheatDayInfo['queue']> {
    if (!isValidObjectId(id))
      throw new NotFoundException(`Cheat meal ${id} not found`);
    const existing = await this.cheatMeals.findOne({ userId, _id: id });
    if (!existing) throw new NotFoundException(`Cheat meal ${id} not found`);

    const patch: Record<string, unknown> = {};
    if (dto.note != null) patch['note'] = dto.note;
    if (dto.eaten != null) {
      patch['eaten'] = dto.eaten;
      // Re-queueing clears the day it was eaten, so the row stops claiming a past cheat day.
      if (!dto.eaten) patch['eatenDay'] = undefined;
    }
    if (dto.amount != null || dto.servings != null) {
      const food = await this.findFood(userId, existing.foodId);
      patch['amount'] = this.resolveAmount(dto, food.servingSize);
    }

    await this.cheatMeals.findOneAndUpdate(
      { userId, _id: id },
      { $set: patch },
      { runValidators: true },
    );
    return (await this.cheatInfo(userId, today)).queue;
  }

  async removeCheatMeal(
    userId: string,
    id: string,
  ): Promise<{ id: string; deleted: true }> {
    if (!isValidObjectId(id))
      throw new NotFoundException(`Cheat meal ${id} not found`);
    const deleted = await this.cheatMeals.findOneAndDelete({ userId, _id: id });
    if (!deleted) throw new NotFoundException(`Cheat meal ${id} not found`);
    return { id, deleted: true };
  }

  /** The full id array, rewritten to `order: index` — the same shape boards use. */
  async reorderCheatMeals(
    userId: string,
    today: string,
    order: string[],
  ): Promise<CheatDayInfo['queue']> {
    await Promise.all(
      order
        .filter(isValidObjectId)
        .map((id, index) =>
          this.cheatMeals.updateOne(
            { userId, _id: id },
            { $set: { order: index } },
          ),
        ),
    );
    return (await this.cheatInfo(userId, today)).queue;
  }

  /** Turns a queued row into a real meal, and marks the row as eaten on that day. */
  async logCheatMeal(
    userId: string,
    id: string,
    dto: LogSavedMealDto,
  ): Promise<{ entry: MealEntryDto; cheat: CheatDayInfo }> {
    if (!isValidObjectId(id))
      throw new NotFoundException(`Cheat meal ${id} not found`);
    const row = await this.cheatMeals.findOne({ userId, _id: id });
    if (!row) throw new NotFoundException(`Cheat meal ${id} not found`);

    const food = await this.findFood(userId, row.foodId);
    const day = toDay(dto.day);
    const created = await this.entries.create({
      userId,
      day,
      slot: dto.slot ?? 'uncategorized',
      foodId: food.id,
      amount: row.amount,
      unit: food.unit,
      facts: snapshotFacts(food),
      cheatMealId: String(row._id),
      note: row.note,
    } as never);

    await this.cheatMeals.updateOne(
      { userId, _id: id },
      { $set: { eaten: true, eatenDay: day } },
    );
    return {
      entry: this.serializeEntry(created),
      cheat: await this.cheatInfo(userId, day),
    };
  }

  // ---------------------------------------------------------------- derived views

  private async weekBalanceFor(userId: string, today: string) {
    const [entries, targets] = await Promise.all([
      this.listEntries(userId, { from: weekStart(today), to: weekEnd(today) }),
      this.targets(userId, today),
    ]);
    return weekBalance(
      entries,
      today,
      targets.activity?.startingTargetKcal ?? targets.energyKcal?.value,
    );
  }

  async dayView(userId: string, day: string): Promise<DayTotals> {
    return dayTotals(day, await this.listEntries(userId, { day }));
  }

  /** The last few logged meals, newest first, for one-tap repeating. */
  private recentMeals(entries: MealEntryDto[], foods: ReadonlyMap<string, FoodDto>): RecentMeal[] {
    const item = ({ id, foodId, amount, unit, note, facts }: MealEntryDto): RecentMealItem => {
      const food = foods.get(foodId);
      // The device has the facts of the foods it lists; of any other it is told what a repeat gets.
      const own = food && !food.archived ? undefined : food ? snapshotFacts(food) : facts;
      return { entryId: id, foodId, amount, unit: food?.unit ?? unit, ...(note ? { note } : {}), ...(own ? { facts: own } : {}) };
    };
    const groups = new Map<string, RecentMeal>();
    for (const entry of entries) {
      const key = `${entry.day}:${entry.slot}`;
      const existing = groups.get(key);
      if (existing) {
        existing.entryIds.push(entry.id);
        existing.items?.push(item(entry));
        existing.totals = sumTotals([existing.totals, entry.totals]);
        existing.label = `${existing.entryIds.length} items`;
      } else {
        groups.set(key, {
          day: entry.day,
          slot: entry.slot,
          label: entry.facts.name,
          entryIds: [entry.id],
          items: [item(entry)],
          totals: entry.totals,
        });
      }
    }
    return [...groups.values()]
      .sort((a, b) => b.day.localeCompare(a.day))
      .slice(0, RECENT_MEAL_LIMIT);
  }

  /**
   * Everything the Food day renders, in one round trip. The foods, the recipes and the
   * weigh-ins are most of it and hardly change, so the app asks for them apart (`library()`, LP-378); they are
   * still here for whoever does not (an app from before that, the assistants).
   */
  overview(userId: string, today: string, day?: string): Promise<NutritionOverview>;
  overview(userId: string, today: string, day: string | undefined, options: { library: boolean }): Promise<NutritionDay>;
  async overview(
    userId: string,
    today: string,
    day?: string,
    { library = true }: { library?: boolean } = {},
  ): Promise<NutritionDay> {
    const viewed = day ? toDay(day) : today;
    const [profile, latest, lists, byId, hasPublicFoods, windows] = await Promise.all([
      this.profile(userId),
      // The only weigh-in the targets look at: the one in effect today.
      this.weighInAt(userId, today),
      library ? this.library(userId) : {},
      this.foodsById(userId),
      this.hasPublicFoodsToImport(userId),
      // The day viewed with the history its suggestions rank over, this week, and the recent meals.
      this.entriesIn(userId, [
        { from: addDays(viewed, -SUGGESTION_LOOKBACK_DAYS), to: viewed },
        { from: weekStart(today), to: weekEnd(today) },
        { from: addDays(today, -RECENT_MEAL_DAYS), to: today },
        // LP-428: the week of the day viewed, for its week strip (the same read when it is this week).
        { from: weekStart(viewed), to: weekEnd(viewed) },
      ]),
    ]);
    const [history, weekEntries, recent, viewedWeek] = windows;
    const [targets, todays] = await Promise.all(
      [viewed, today].map((each) => this.withActivity(userId, nutritionTargets({ profile, weighIns: latest, today }), profile, each)),
    );
    const balance = (of: NutritionTargets) =>
      weekBalance(weekEntries, today, of.activity?.startingTargetKcal ?? of.energyKcal?.value);

    return {
      today,
      day: viewed,
      profile,
      targets,
      dayTotals: dayTotals(viewed, history),
      // LP-428: the week of the day viewed; the cheat day below stays on this week.
      week: weekBalance(viewedWeek, today, targets.activity?.startingTargetKcal ?? targets.energyKcal?.value, viewed),
      cheat: await this.cheatInfo(userId, today, balance(todays)),
      ...lists,
      recentMeals: this.recentMeals(recent, byId),
      suggestions: mealSuggestions({ entries: history, foods: [...byId.values()], day: viewed }),
      foodLookup: this.lookup.status,
      hasPublicFoodsToImport: hasPublicFoods,
    };
  }

  /** Only explicitly shared food categories leave this module. No profile or entry rows. */
  async sharedStats(
    userId: string,
    today: string,
    sharedProfile?: NutritionProfileDto,
  ): Promise<SharedStat[]> {
    const profile = sharedProfile ?? (await this.profile(userId));
    const stats: SharedStat[] = [];
    let summary: NutritionSummary | undefined;
    if (profile.shareMeals || profile.shareTargets)
      summary = await this.summary(userId, today);
    if (profile.shareMeals && summary)
      stats.push({ label: 'Eaten today', value: `${summary.eatenKcal.toLocaleString('en-GB')} kcal` });
    if (profile.shareTargets && summary?.targetKcal !== undefined)
      stats.push({
        label: 'Daily target',
        value: `${summary.targetKcal.toLocaleString('en-GB')} kcal`,
        estimated: summary.targetBasis?.calories !== undefined,
      });
    if (profile.shareWeight) {
      const [latest] = await this.weighInAt(userId, today);
      if (latest)
        stats.push({
          label: 'Weight',
          value: `${latest.weightGrams / 1000} kg`,
        });
    }
    if (profile.shareMeals && summary && stats.length < 3)
      stats.push({ label: 'Protein', value: `${summary.proteinEatenG} g` });
    if (profile.shareMeals && summary && stats.length < 3)
      stats.push({ label: 'Logged foods', value: String(summary.entryCount) });
    return stats;
  }

  /**
   * Spec 046: Food on a portal, part by part behind the owner's switches: today's totals and the
   * this week with meals shared, targets with targets shared. Caller checks the audience.
   */
  async portalFood(userId: string, today: string, sharedProfile?: NutritionProfileDto): Promise<PortalFood | undefined> {
    const profile = sharedProfile ?? (await this.profile(userId));
    if (!profile.shareMeals && !profile.shareTargets) return undefined;
    // LP-441: this week's meals hold today's too, so what needs today takes them from here.
    const week = profile.shareMeals ? this.readEntries(userId, { from: weekStart(today), to: today }) : undefined;
    if (week) void perRequest(`meals:${userId}:${today}`, async () => (await week).filter((entry) => entry.day === today)).catch(() => undefined);
    const [summary, entries] = await Promise.all([this.summary(userId, today), week ?? []]);
    const out: PortalFood = {};
    if (profile.shareMeals) {
      out.today = { eatenKcal: summary.eatenKcal, proteinG: summary.proteinEatenG, carbG: summary.carbEatenG, fatG: summary.fatEatenG };
      const byDay = new Map<string, number>();
      for (const entry of entries) byDay.set(entry.day, (byDay.get(entry.day) ?? 0) + entry.totals.energyKcal);
      out.week = portalFoodWeek(today, byDay);
    }
    if (profile.shareTargets && summary.targetsAvailable)
      out.targets = {
        ...(summary.targetKcal !== undefined ? { kcal: summary.targetKcal } : {}),
        ...(summary.proteinTargetG !== undefined ? { proteinG: summary.proteinTargetG } : {}),
        ...(summary.carbTargetG !== undefined ? { carbG: summary.carbTargetG } : {}),
        ...(summary.fatTargetG !== undefined ? { fatG: summary.fatTargetG } : {}),
        estimated: summary.targetBasis?.calories !== undefined,
      };
    return out;
  }

  /** Caller must check module audience and graph access before requesting this projection. */
  async sharedDiary(
    userId: string,
    day: string,
    today: string,
  ): Promise<SharedFoodDiary | null> {
    if ((await this.profile(userId)).shareDiary !== true) return null;
    const entries = await this.listEntries(userId, { day });
    const totals = dayTotals(day, entries);
    return {
      day,
      today,
      totals: totals.totals,
      slots: totals.slots
        .filter((slot) => slot.entries.length)
        .map((slot) => ({
          slot: slot.slot,
          foods: slot.entries.map((entry) => ({
            name: entry.facts.name,
            ...(entry.facts.brand ? { brand: entry.facts.brand } : {}),
            amount: entry.amount,
            unit: entry.unit,
            totals: entryTotals(entry.amount, entry.facts),
          })),
        })),
    };
  }

  /** The dashboard card's three numbers, plus the cheat-day countdown. */
  /** Once per GET request (LP-375): a portal's widget and its Home card show the same figures. */
  summary(userId: string, today: string): Promise<NutritionSummary> {
    return perRequest(`nutrition-summary:${userId}:${today}`, () => this.readSummary(userId, today));
  }

  private async readSummary(userId: string, today: string): Promise<NutritionSummary> {
    const [profile, weighIns, entries] = await Promise.all([
      this.profile(userId),
      this.weighInAt(userId, today),
      this.listEntries(userId, { day: today }),
    ]);
    const targets = await this.withActivity(
      userId,
      nutritionTargets({ profile, weighIns, today }),
      profile,
      today,
    );
    const totals = dayTotals(today, entries);
    const next = nextCheatDay(today, profile.cheatDays);

    return summariseNutrition({
      day: today,
      totals: totals.totals,
      entryCount: totals.entryCount,
      targets,
      goal: profile.goal,
      cheat: next
        ? { nextDay: next.day, daysUntil: next.daysUntil }
        : undefined,
    });
  }
}

/** One day of one person's diary, added up. */
interface EatenDay {
  userId: string;
  day: string;
  entries: number;
  kcal: number;
  proteinMg: number;
}

export interface ChallengeDay {
  day: string;
  entries: number;
  eatenKcal: number;
  proteinG: number;
  targetKcal?: number;
  proteinTargetG?: number;
  maintenanceKcal?: number;
}

interface StoredImage {
  key: string;
  width: number;
  height: number;
}

/** A food row as JSON, without its storage key. A picture is added back only as a signed link. */
function foodJson(row: { toJSON(): unknown }): FoodDto {
  const json = row.toJSON() as FoodDto & { image?: unknown };
  delete json.image;
  return json;
}
