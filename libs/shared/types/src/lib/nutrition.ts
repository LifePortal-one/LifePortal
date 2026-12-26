import type { FoodAttribution } from './posts';
import type { Estimate, Id, IsoDate, Timestamped } from './common';

/**
 * Widget 9 — "Food".
 *
 * What was eaten today, against what should be eaten, plus a prioritised cheat-day queue.
 *
 * Two conventions to know before reading further:
 *
 * 1. **Nutrition numbers are integers, by analogy with money** (constitution principle II).
 *    Energy is whole kilocalories; macronutrients are whole **milligrams** in fields named
 *    `*Mg`, the way money is named `*Cents`; body weight is whole grams. Nothing is a float,
 *    and the conversion to "27 g of protein" happens at the render edge.
 * 2. **Facts are stored per 100 base units**, where a base unit is a gram for solids and a
 *    millilitre for liquids. Amounts are logged in the same base unit, so every derivation is
 *    one multiply and a serving size is only ever a convenience.
 */

export const MEAL_SLOTS = [
  'breakfast',
  'lunch',
  'dinner',
  'snack',
  'uncategorized',
] as const;
export type MealSlot = (typeof MEAL_SLOTS)[number];

/** Grams for solids, millilitres for liquids. Never converted between (see docs/DECISIONS.md). */
export const FOOD_UNITS = ['g', 'ml'] as const;
export type FoodUnit = (typeof FOOD_UNITS)[number];

/** How the owner typed a food's numbers in, so the form reopens the way they filled it. */
export const FOOD_ENTRY_MODES = ['per_serving', 'per_100'] as const;
export type FoodEntryMode = (typeof FOOD_ENTRY_MODES)[number];

export const FOOD_SOURCES = ['manual', 'openfoodfacts', 'imported', 'usda'] as const;
export type FoodSource = (typeof FOOD_SOURCES)[number];

export const FOOD_VISIBILITY = ['private', 'public'] as const;
export type FoodVisibility = (typeof FOOD_VISIBILITY)[number];

export const ACTIVITY_LEVELS = [
  'sedentary',
  'light',
  'moderate',
  'very',
  'athlete',
] as const;
export type ActivityLevel = (typeof ACTIVITY_LEVELS)[number];

export const NUTRITION_GOALS = [
  /** Fastest loss the guardrails allow; accepts some lean-mass loss. */
  'pure_weight_loss',
  /** Slower deficit, protein high enough to protect muscle. */
  'fat_loss',
  /**
   * Body recomposition: lose fat and build muscle at the same time. A small deficit and a lot of
   * protein, which is the combination the evidence supports — and it works better the more fat
   * there is to draw on.
   */
  'recomp',
  'maintain',
  /** Small surplus: muscle with as little fat as possible. */
  'lean_gain',
  /** Largest surplus that is still mostly muscle — capped on purpose. */
  'max_gain',
] as const;
export type NutritionGoal = (typeof NUTRITION_GOALS)[number];

export const SEXES = ['male', 'female'] as const;
export type Sex = (typeof SEXES)[number];

// ------------------------------------------------------------------ foods

/** Per 100 base units. The optional fields are absent when unknown, never zero. */
export interface NutritionFacts {
  energyKcalPer100: number;
  proteinMgPer100: number;
  fatMgPer100: number;
  carbMgPer100: number;
  fibreMgPer100?: number;
  sugarMgPer100?: number;
  satFatMgPer100?: number;
  sodiumMgPer100?: number;
}

export interface Food extends NutritionFacts, Timestamped {
  id: Id;
  userId: Id;
  name: string;
  brand?: string;
  unit: FoodUnit;
  /** Base units in one serving. */
  servingSize: number;
  /** Display only, e.g. "1 slice", "1 can". */
  servingLabel?: string;
  entryMode: FoodEntryMode;
  favourite: boolean;
  barcode?: string;
  source: FoodSource;
  /** Open Food Facts product code, for the attribution link. */
  sourceRef?: string;
  attribution?: FoodAttribution;
  postImportKey?: string;
  /** A food that has been logged is archived rather than deleted, so history keeps its name. */
  archived: boolean;
  notes?: string;
  /** Whether this food is visible to other users. */
  visibility: FoodVisibility;
  /** The food's picture, for its owner only. A signed link, valid for an hour or more. */
  image?: FoodImage;
}

export interface FoodImage {
  url: string;
  width: number;
  height: number;
}

/** What one serving works out to. Derived, so the UI never does the arithmetic twice. */
export interface ServingTotals {
  energyKcal: number;
  proteinMg: number;
  fatMg: number;
  carbMg: number;
  fibreMg?: number;
}

export interface FoodWithUsage extends Food {
  perServing: ServingTotals;
  /** Derived from the log by aggregation — never stored (constitution principle III). */
  lastUsedDay?: IsoDate;
  useCount: number;
}

// ------------------------------------------------------------------ entries

/**
 * The facts a meal was logged with, frozen at that moment. Correcting a food later must not
 * rewrite what happened last week — the same reasoning as a stock lot storing its purchase
 * price rather than today's quote.
 */
export interface EntryFacts extends NutritionFacts {
  name: string;
  brand?: string;
  /**
   * The food's serving size at log time. Frozen with the rest, so "1.5 servings" still means
   * what it meant on the day — a later edit to the serving size cannot rewrite it.
   */
  servingSize: number;
}

export type EntryTotals = ServingTotals;

export interface MealEntry extends Timestamped {
  id: Id;
  userId: Id;
  day: IsoDate;
  slot: MealSlot;
  foodId: Id;
  /** Base units eaten. */
  amount: number;
  unit: FoodUnit;
  facts: EntryFacts;
  /** Set when the entry came from a saved meal, so the group can be undone together. */
  savedMealId?: Id;
  /** Set when the entry came from the cheat-day queue. */
  cheatMealId?: Id;
  /** Spec 042: the meal plan line it was logged from, set by the server. */
  planEntryId?: Id;
  /**
   * Spec 044: the meals logged together from one recipe share this id, so the day shows them as
   * the recipe. Chosen by the device (or the server) when the recipe is logged.
   */
  mealLogId?: Id;
  /** Spec 044: how many of the recipe's servings that logging was. */
  mealServings?: number;
  note?: string;
  /** Spec 030: how many times it was edited; sent back as `baseVersion` with an edit. */
  version?: number;
  /** LP-470: its place in its meal, once the person has moved it; missing ones follow, as logged. */
  position?: number;
  /** Derived from `amount` and `facts`. */
  totals: EntryTotals;
  /** Servings this amount works out to, for display. */
  servings: number;
}

export interface SlotTotals {
  slot: MealSlot;
  totals: EntryTotals;
  entries: MealEntry[];
}

export interface DayTotals {
  day: IsoDate;
  totals: EntryTotals;
  slots: SlotTotals[];
  entryCount: number;
}

// ------------------------------------------------------------------ saved meals

export interface SavedMealComponent {
  foodId: Id;
  amount: number;
}

/** A component with today's facts resolved, for display before it is logged. */
export interface SavedMealComponentView extends SavedMealComponent {
  name?: string;
  brand?: string;
  unit?: FoodUnit;
  totals?: EntryTotals;
  /** The referenced food was deleted or archived: the meal cannot be logged until it is fixed. */
  missing: boolean;
}

export interface SavedMeal extends Timestamped {
  id: Id;
  userId: Id;
  name: string;
  defaultSlot?: MealSlot;
  components: SavedMealComponentView[];
  /**
   * Spec 042: a recipe's own words. Ingredients written out by hand, for a recipe (or a part of
   * one) that has no foods with numbers behind it, and the method, one step a line. Both
   * optional; a recipe needs foods, ingredients or steps.
   */
  ingredients?: string[];
  steps?: string[];
  /** Spec 044: how many servings the whole recipe makes. Absent: one. `totals` are for the whole. */
  servings?: number;
  archived: boolean;
  totals: EntryTotals;
  loggable: boolean;
}

/**
 * A food this slot has eaten before, offered for one tap.
 *
 * Derived on every read from the log (principle III) and priced with the food's **current**
 * facts, not with any old snapshot — logging it takes a fresh snapshot, so the calories shown
 * on the button are the calories that land in the day.
 */
export interface MealSuggestion {
  slot: MealSlot;
  foodId: Id;
  name: string;
  brand?: string;
  unit: FoodUnit;
  /** Base units: what this food added to this slot on `lastDay`. */
  amount: number;
  servings: number;
  totals: EntryTotals;
  /** The most recent day this food was eaten in this slot. */
  lastDay: IsoDate;
  /** Distinct days it appeared in this slot inside the lookback window. */
  dayCount: number;
}

/** One of the last few logged meals, for "repeat this". */
export interface RecentMeal {
  day: IsoDate;
  slot: MealSlot;
  label: string;
  entryIds: Id[];
  /** LP-427: what was eaten, so the device can log it again at once. Absent in a copy kept from before. */
  items?: RecentMealItem[];
  totals: EntryTotals;
}

/** LP-427: one food of an earlier meal. `facts` only when the food is not among the person's listed foods. */
export interface RecentMealItem {
  entryId: Id;
  foodId: Id;
  amount: number;
  unit: FoodUnit;
  note?: string;
  facts?: EntryFacts;
}

/**
 * LP-426: several foods logged together (`POST /nutrition/entries/batch`): a plate read from a
 * photo, an earlier meal repeated. `foods` holds the ones that were not among the person's foods.
 */
export interface LoggedFoods {
  entries: MealEntry[];
  foods: FoodWithUsage[];
}

// ------------------------------------------------------------------ profile

export const EVERYDAY_MOVEMENT = [
  'sitting',
  'mixed',
  'moving',
  'demanding',
  'varies',
] as const;
export type EverydayMovement = (typeof EVERYDAY_MOVEMENT)[number];
export const EXERCISE_TYPES = [
  'strength',
  'walk_run',
  'cycling',
  'swimming',
  'sports',
  'mixed',
] as const;
export type ExerciseType = (typeof EXERCISE_TYPES)[number];
export interface HealthSample {
  id: string;
  type: 'activeEnergy' | 'steps' | 'workout';
  source: string;
  start: string;
  end: string;
  value: number;
}
export interface ActivityHour {
  hour: number;
  activeKcal: number;
  steps: number;
  hasActiveEnergy: boolean;
  hasSteps: boolean;
  /** an hour with steps and no recorded energy, estimated from the steps. */
  estimatedKcal?: number;
}
export interface ActivityAdjustment {
  /** Local clock hours, ordered from the configured food-day boundary. Missing is not zero. */
  timeline?: ActivityHour[];
  startingTargetKcal: number;
  /** Recorded energy plus the steps-only hours' estimate. */
  recordedActiveKcal: number;
  /** the part of `recordedActiveKcal` estimated from steps (no Watch that hour). */
  estimatedFromStepsKcal?: number;
  expectedReplacedKcal: number;
  adjustmentKcal: number;
  currentTargetKcal: number;
  steps: number;
  workouts: number;
  lastSync?: string;
  status: 'missing' | 'stale' | 'partial';
}
export interface NutritionProfile extends Timestamped {
  everydayMovement?: EverydayMovement;
  exerciseSessionsPerWeek?: number;
  exerciseMinutes?: number;
  exerciseType?: ExerciseType;
  nutritionPreferences?: string;
  timeZone?: string;
  id: Id;
  userId: Id;
  sex?: Sex;
  heightCm?: number;
  birthDate?: IsoDate;
  activityLevel: ActivityLevel;
  goal: NutritionGoal;
  /** The owner's own measured figure. Beats every equation, and is not an estimate. */
  basalRateKcal?: number;
  /** Weekdays, `0` = Sunday, matching `weekdayOf()` in the domain library. */
  cheatDays: number[];
  /** A meal logged before this hour belongs to the previous day. Default 4. */
  dayStartHour: number;
  energyOverrideKcal?: number;
  /** Spec 043: the weight the person is aiming for, in grams. */
  targetWeightGrams?: number;
  proteinOverrideG?: number;
  fatOverrideG?: number;
  carbOverrideG?: number;
  /** Default visibility for newly created foods. */
  defaultFoodVisibility: FoodVisibility;
  /** Whether to share daily meals with other users. */
  shareMeals: boolean;
  /** Separate opt-in for sharing actual foods and portions on the shared profile. */
  shareDiary: boolean;
  /** Whether to share weight/body metrics with other users. */
  shareWeight: boolean;
  /** Whether to share nutrition targets with other users. */
  shareTargets: boolean;
}

export interface WeighIn extends Timestamped {
  id: Id;
  userId: Id;
  day: IsoDate;
  weightGrams: number;
  /** Decimal, e.g. `0.18` for 18%. The one input that switches the basal-rate equation. */
  bodyFatPct?: number;
  note?: string;
  /** Spec 030: how many times it was edited; sent back as `baseVersion` with an edit. */
  version?: number;
  /** LP-132: read from Apple Health (or Health Connect) rather than typed in; cleared by an edit. */
  source?: 'appleHealth' | 'healthConnect';
}

// ------------------------------------------------------------------ targets

/**
 * A figure the owner supplied rather than one the system derived. Rendered without the `est`
 * mark, because labelling a recorded value as an estimate is its own kind of lie
 * (constitution principle VI).
 */
export interface Recorded<T = number> {
  value: T;
  recorded: true;
}

export type TargetFigure = Estimate<number> | Recorded<number>;

export interface NutritionTargets {
  expenditure?: {
    restingKcal: number;
    digestionKcal: number;
    everydayKcal: number;
    exerciseKcal: number;
  };
  activity?: ActivityAdjustment;
  available: boolean;
  /** Named inputs the calculation is missing, e.g. `['birthDate', 'weighIn']`. */
  missingInputs: string[];
  bmr?: TargetFigure;
  tdee?: Estimate<number>;
  /** Deurenberg estimate, shown when body fat was not measured. Display only. */
  bodyFatPct?: Estimate<number>;
  /** Present when a weigh-in recorded it. */
  bodyFatRecordedPct?: number;
  energyKcal?: TargetFigure;
  proteinG?: TargetFigure;
  fatG?: TargetFigure;
  carbG?: TargetFigure;
  fibreG?: Estimate<number>;
  /** Set when a goal's deficit was clipped by the safety floor. */
  floorApplied?: { floorKcal: number; requestedKcal: number; reason: string };
  /** Set when a macro had to be cut to keep carbohydrate non-negative. */
  macroAdjustment?: {
    what: 'fat' | 'protein';
    fromG: number;
    toG: number;
    reason: string;
  };
  projectedWeeklyChangeKg?: number;
  rateVerdict?: 'sane' | 'fast' | 'slow';
  /** Goal-specific caveat, e.g. why maximum growth stops at +20%. */
  goalNote?: string;
  weightGrams?: number;
  weighInDay?: IsoDate;
  /**
   * Spec 043: the target weight against the goal. `there` within 1 kg; `heading` with the weeks
   * it would take at the projected rate; `mismatch` when the goal does not move towards it.
   */
  targetWeight?: { grams: number; diffKg: number; status: 'there' | 'heading' | 'mismatch'; weeks?: Estimate<number> };
  /**
   * Spec 043: present when followed plans set daily targets. Their numbers replace the app's in
   * `energyKcal`, `proteinG`, `fatG` and `carbG`; `app` keeps what the app worked out.
   */
  plan?: PlanTargets;
}

/** Daily targets that come from followed plans (spec 043). */
export interface PlanTargets {
  rules: {
    metric: PlanRuleMetric;
    /** In kcal, or g for a macro. */
    low?: number;
    high?: number;
    target?: number;
    planNames: string[];
    conflict: boolean;
    estimated: boolean;
  }[];
  /** The app's own targets, for "the app would suggest". */
  app: { energyKcal?: number; proteinG?: number; fatG?: number; carbG?: number };
  /** Carbs were not set by a plan and were worked out as the calories left. */
  carbFromRest?: boolean;
}

// ------------------------------------------------------------------ week and cheat day

export interface WeekDayBalance {
  day: IsoDate;
  eatenKcal: number;
  logged: boolean;
  isToday: boolean;
}

export interface WeekBalance {
  weekStart: IsoDate;
  weekEnd: IsoDate;
  eatenKcal: number;
  /** Absent when targets are unavailable. */
  targetKcal?: number;
  differenceKcal?: number;
  daysLogged: number;
  days: WeekDayBalance[];
  /**
   * Calories under target on days already logged this week, clamped at zero. An allowance for
   * the cheat day, not a rule. Unlogged days are excluded, so forgetting to log does not hand
   * out a fictional deficit.
   */
  bankedKcal: number;
}

export interface CheatMeal extends Timestamped {
  id: Id;
  userId: Id;
  foodId: Id;
  amount: number;
  order: number;
  eaten: boolean;
  eatenDay?: IsoDate;
  note?: string;
}

/** A queue row with the referenced food resolved. The row never copies the food's facts. */
export interface CheatMealView extends CheatMeal {
  name?: string;
  brand?: string;
  unit?: FoodUnit;
  servings?: number;
  totals?: EntryTotals;
  missing: boolean;
}

export interface CheatDayInfo {
  cheatDays: number[];
  nextDay?: IsoDate;
  daysUntil?: number;
  isToday: boolean;
  queue: CheatMealView[];
  queueTotals: EntryTotals;
  bankedKcal: number;
}

// ------------------------------------------------------------------ lookup

/** One Open Food Facts hit, mapped to this app's shape. Unknown nutriments stay absent. */
export interface FoodLookupResult {
  code: string;
  name: string;
  brand?: string;
  unit: FoodUnit;
  servingSize?: number;
  energyKcalPer100?: number;
  proteinMgPer100?: number;
  fatMgPer100?: number;
  carbMgPer100?: number;
  fibreMgPer100?: number;
  sugarMgPer100?: number;
  satFatMgPer100?: number;
  sodiumMgPer100?: number;
  imageUrl?: string;
  /** ODbL notice and source URL, rendered wherever the result is shown. */
  attribution: string;
  /** The catalogue row (spec 050): `POST /nutrition/foods/world/:id` adds it to one's foods. */
  worldId?: string;
  /** Where the catalogue got it: Open Food Facts (packaged) or USDA (basic foods). */
  worldSource?: WorldFoodSource;
  /** LP-261: checked figures (a basic USDA food), not crowd-sourced ones. */
  verified?: boolean;
}

export interface FoodLookupStatus {
  available: boolean;
  /** Why the lookup is unavailable, for the UI to show plainly. */
  reason?: string;
}

export interface FoodLookupResponse extends FoodLookupStatus {
  results: FoodLookupResult[];
}

// ------------------------------------------------------------------ world foods (spec 050)

export const WORLD_FOOD_SOURCES = ['off', 'usda', 'usdaBranded'] as const;
export type WorldFoodSource = (typeof WORLD_FOOD_SOURCES)[number];

export type WorldImportStatus = 'idle' | 'running' | 'paused' | 'done' | 'failed';

/** Developer only: how big the shared catalogue is and where the USDA import has got to. */
export interface WorldFoodStats {
  total: number;
  bySource: Record<WorldFoodSource, number>;
  /** Rows someone has added to their foods at least once. */
  used: number;
  usda: {
    status: WorldImportStatus;
    /** The next page to ask for. */
    page: number;
    imported: number;
    /** Whether a real key is set; without one the public demo key is used (slow, but it finishes). */
    keySet: boolean;
    error?: string;
    updatedAt?: string;
  };
  /** LP-528: USDA's US packaged foods, found by barcode; loaded by the server on its own. */
  usFoods: {
    status: WorldImportStatus;
    foods: number;
    /** The date of USDA's file in use. */
    date?: string;
    error?: string;
  };
  /** LP-261: the everyday foods given a plain name, the checked mark and a photo. */
  everyday: {
    total: number;
    status: WorldImportStatus;
    named: number;
    photos: number;
    /** Everyday foods not among the imported basic foods yet (their keys). */
    missing: string[];
  };
}

/** LP-529: how one scan ended. `unusable`: the product is known, but its numbers are missing or cannot be right. */
export const SCAN_OUTCOMES = ['off', 'usda', 'usdaBranded', 'unusable', 'missing', 'unanswered'] as const;
export type ScanOutcome = (typeof SCAN_OUTCOMES)[number];
export type ScanMarket = 'us' | 'other' | 'store';

export interface ScanCoverage {
  /** Scans that were answered; what the share is of. */
  scans: number;
  found: number;
  /** Known, but without numbers to log. */
  unusable: number;
  missing: number;
  /** Nothing could be asked just then (the source was down, or too many at once): left out of the share. */
  unanswered: number;
}

/** Developer only (LP-529): what share of scanned barcodes are found, and the ones that are not. No person in it. */
export interface ScanReport {
  days: number;
  markets: Record<ScanMarket, ScanCoverage>;
  misses: { code: string; market: ScanMarket; count: number; lastDay: IsoDate }[];
}

export interface BarcodeLookupResponse extends FoodLookupStatus {
  result?: FoodLookupResult;
}

/** LP-427: a packet scanned to be logged: what the database says, and the food it became in the person's foods. */
export interface BarcodeScanResponse extends BarcodeLookupResponse {
  food?: FoodWithUsage;
}

// ------------------------------------------------------------------ summary and overview

export interface NutritionSummary {
  activity?: ActivityAdjustment;
  day: IsoDate;
  eatenKcal: number;
  proteinEatenG: number;
  carbEatenG: number;
  fatEatenG: number;
  carbTargetG?: number;
  fatTargetG?: number;
  /** Present only for calculated targets; recorded overrides have no estimate marker. */
  targetBasis?: Partial<
    Record<'calories' | 'protein' | 'carbs' | 'fat', string>
  >;
  entryCount: number;
  targetsAvailable: boolean;
  targetKcal?: number;
  leftKcal?: number;
  proteinTargetG?: number;
  proteinLeftG?: number;
  goal: NutritionGoal;
  nextCheatDay?: IsoDate;
  daysUntilCheat?: number;
  /** Spec 043: the plans the targets come from, when any. */
  fromPlans?: string[];
}

/** Everything the detail page renders, in one round trip. */
export interface NutritionOverview {
  today: IsoDate;
  /** The day being viewed, which may not be today. */
  day: IsoDate;
  profile: NutritionProfile;
  targets: NutritionTargets;
  dayTotals: DayTotals;
  week: WeekBalance;
  cheat: CheatDayInfo;
  weighIns: WeighIn[];
  foods: FoodWithUsage[];
  savedMeals: SavedMeal[];
  recentMeals: RecentMeal[];
  /** Per-slot one-tap offers, in slot order then rank. Empty until something has been eaten. */
  suggestions: MealSuggestion[];
  foodLookup: FoodLookupStatus;
  /** Whether there are public foods from other users available to import. */
  hasPublicFoodsToImport: boolean;
}

/** `GET /nutrition/library`: what the Food screens need that a meal does not change: the foods and recipes to choose from, and every weigh-in (LP-378). */
export type NutritionLibrary = Pick<NutritionOverview, 'foods' | 'savedMeals' | 'weighIns'>;

/** `GET /nutrition?…&library=0`: a Food day without them. */
export type NutritionDay = Omit<NutritionOverview, keyof NutritionLibrary> & Partial<NutritionLibrary>;

// ------------------------------------------------------------------ public foods (sharing)

/** A food shared by another user, available for import. */
export interface PublicFood extends Omit<Food, 'userId'> {
  /** Display name of the user who shared this food. */
  sharedByName: string;
  sharedByUserId: Id;
}

export interface PublicFoodsResponse {
  foods: PublicFood[];
  /** Total count of public foods available (for pagination info). */
  total: number;
}

/** How much text a recipe may carry (spec 042). */
export const RECIPE_LIMITS = { ingredients: 40, ingredientLength: 200, steps: 30, stepLength: 600, servingsMax: 50, logServingsMax: 20 } as const;

// ------------------------------------------------------------------ meal plans (spec 042)

/** How large a meal plan may be. */
export const MEAL_PLAN_LIMITS = { days: 14, entriesPerDay: 20, name: 80, dayName: 40, description: 500 } as const;

/**
 * One line of a plan's day: a recipe (a saved meal), or one food with an amount in the food's own
 * unit. Stored as ids and amounts; names and totals are worked out on read.
 */
export interface MealPlanEntry {
  id: Id;
  /** The first of `slots`, or the one meal. */
  slot: MealSlot;
  /** Spec 042: every meal the line may be eaten at, when more than one ("lunch or dinner"). */
  slots?: MealSlot[];
  savedMealId?: Id;
  foodId?: Id;
  amount?: number;
  /** Spec 043: other things that may be eaten instead ("chicken, or pork, or tofu"). */
  options?: MealPlanChoice[];
}

/** One option of a plan line: a recipe, or one food with an amount. */
export interface MealPlanChoice {
  savedMealId?: Id;
  foodId?: Id;
  amount?: number;
}
export const MEAL_PLAN_OPTIONS_MAX = 5;

export interface MealPlanDay {
  id: Id;
  name: string;
  entries: MealPlanEntry[];
  /** Spec 043: rules for this day only, on top of the plan's own. */
  rules?: PlanRule[];
}

/** What is stored, and what a save sends. */
export interface MealPlanInput {
  name: string;
  description?: string;
  /** Spec 043: rules for every day. */
  rules?: PlanRuleInput[];
  days: {
    id?: Id;
    name: string;
    entries: { id?: Id; slot: MealSlot; slots?: MealSlot[]; savedMealId?: Id; foodId?: Id; amount?: number; options?: MealPlanChoice[] }[];
    rules?: PlanRuleInput[];
  }[];
}

/** An entry with today's facts resolved. `missing`: its food or recipe is gone, or the recipe has no numbers. */
export interface MealPlanEntryView extends Omit<MealPlanEntry, 'options'> {
  name: string;
  unit?: FoodUnit;
  totals: EntryTotals;
  missing: boolean;
  /** Spec 043: the other options, resolved the same way. */
  options?: MealPlanChoiceView[];
}
export interface MealPlanChoiceView extends MealPlanChoice {
  name: string;
  unit?: FoodUnit;
  totals: EntryTotals;
  missing: boolean;
}

export interface MealPlanDayView {
  id: Id;
  name: string;
  entries: MealPlanEntryView[];
  totals: EntryTotals;
  rules?: PlanRule[];
}

export interface MealPlan extends Timestamped {
  id: Id;
  userId: Id;
  name: string;
  description?: string;
  days: MealPlanDayView[];
  /** The average of the days that have anything in them. */
  dailyAverage: EntryTotals;
  /** Whether every entry still resolves to foods with numbers, so a day can be logged or shared. */
  complete: boolean;
  /** Spec 042: the day the person started following this plan, while they follow it. */
  activeSince?: IsoDate;
  /** Spec 043: rules for every day. */
  rules: PlanRule[];
  /** Spec 043: who recommended it, for a plan saved from a post. */
  source?: PlanSource;
}

/** Who a plan saved from a post came from. The name is read on each request, never stored. */
export interface PlanSource {
  postId: Id;
  authorId: Id;
  name?: string;
  username?: string;
  isPage?: boolean;
}

/** A line of the plan day, with whether the diary already has it on that calendar day. */
export interface ActivePlanLine extends MealPlanEntryView {
  logged: boolean;
}

/** How closely one calendar day followed its plan day. */
export interface PlanDayAdherence {
  day: IsoDate;
  dayName: string;
  planned: number;
  followed: number;
  plannedKcal: number;
  eatenKcal: number;
}

/**
 * The plan a person is using (spec 042), as it applies to one calendar day. One plan is in use
 * at a time. Its days run in order from the day it was started; picking another day for a
 * calendar day re-anchors the order from there.
 */
export interface ActiveMealPlan {
  planId: Id;
  name: string;
  /** The day the plan was started, as the device's calendar day. */
  since: IsoDate;
  /** Every day of the plan, to choose from. */
  days: { id: Id; name: string }[];
  /** The calendar day this answer is for. */
  calendarDay: IsoDate;
  /** The plan day for that calendar day. Empty id and name for a plan of rules alone (no days). */
  day: { id: Id; name: string; lines: ActivePlanLine[]; totals: EntryTotals };
  /** Spec 043: the rules that apply that day: the plan's own and that day's. */
  rules: PlanRule[];
  /** Spec 043: who recommended it, for a plan saved from a post. */
  source?: PlanSource;
  /** Whether that plan day was picked by hand for this calendar day. */
  chosen: boolean;
  /** The seven calendar days ending at the device's today, oldest first. */
  recent: PlanDayAdherence[];
}

// ------------------------------------------------------------------ plan rules (spec 043)

/** What a plan rule measures. */
export const PLAN_RULE_METRICS = ['energy', 'protein', 'carb', 'fat', 'fibre', 'sugar', 'satFat'] as const;
export type PlanRuleMetric = (typeof PLAN_RULE_METRICS)[number];
/** Where it applies: the whole day, or one meal. */
export const PLAN_RULE_SCOPES = ['day', 'breakfast', 'lunch', 'dinner', 'snack'] as const;
export type PlanRuleScope = (typeof PLAN_RULE_SCOPES)[number];
/** The limit. `about` is a target with a tolerance either side. */
export const PLAN_RULE_KINDS = ['atLeast', 'atMost', 'between', 'about'] as const;
export type PlanRuleKind = (typeof PLAN_RULE_KINDS)[number];
/**
 * What the number is. `amount`: kcal for calories, mg for a macro. `perKg` and `perKgTarget`:
 * the same per kg of current weight (latest weigh-in) or of target weight. `share`: whole
 * percent, of the calories in the rule's place that come from the macro, or, for calories at a
 * meal, of the day's calories. `per100`: per 100 g or ml of a food, for rules on each food only.
 */
export const PLAN_RULE_BASES = ['amount', 'perKg', 'perKgTarget', 'share', 'per100'] as const;
export type PlanRuleBasis = (typeof PLAN_RULE_BASES)[number];

export interface PlanRule {
  id: Id;
  metric: PlanRuleMetric;
  scope: PlanRuleScope;
  kind: PlanRuleKind;
  basis: PlanRuleBasis;
  /** At least, at most, about: the number, in the basis's unit. */
  value?: number;
  /** Between: both ends. */
  low?: number;
  high?: number;
  /** About: how far either side still counts, in whole percent. Default 10. */
  tolerancePct?: number;
  /**
   * Spec 043, slice 4: checked on each food rather than the total ("snacks under 10 g of sugar per
   * 100 g", "no food over 600 kcal", "30% of each food's calories from protein"). Advice shown
   * while choosing a food and on meals that break it; never added up.
   */
  each?: boolean;
}

/** A rule as a save sends it: the id is given by the server when absent. */
export type PlanRuleInput = Omit<PlanRule, 'id'> & { id?: Id };

export const PLAN_RULE_LIMITS = { perPlan: 20, perDay: 10, toleranceMax: 50 } as const;
