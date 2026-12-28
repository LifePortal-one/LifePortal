/**
 * Spec 052: the meal guess. A photo of a meal becomes a list of foods with estimated amounts; the
 * app matches each to a food it knows (the person's own, then the world catalogue) and the person
 * checks it before anything is logged. Every amount is an estimate and is labelled as one.
 */
import type { FoodLookupResult, FoodUnit, FoodWithUsage } from './nutrition';

export const MEAL_GUESS_PROVIDERS = ['anthropic', 'openai'] as const;
export type MealGuessProvider = (typeof MEAL_GUESS_PROVIDERS)[number];

export interface MealGuessModel {
  /** The provider's own model id, sent as is. */
  id: string;
  provider: MealGuessProvider;
  label: string;
  /** US dollars per million tokens, standard tier, as published on `pricesCheckedOn`. */
  inputPerMillion: number;
  outputPerMillion: number;
  /** LP-126: cached input as a share of `inputPerMillion`, when it differs from the provider's (`CACHE_PRICES`). */
  cacheRead?: number;
  cacheWrite?: number;
  /**
   * An item below this confidence is marked "not sure" for the person. Per model because each
   * provider uses the scale differently: in the owner's comparison (2026-11-30) GPT models said
   * 83–98% for answers Claude models gave 55–85%, and both dropped to 30–55% on a dark photo.
   */
  unsureBelow: number;
}

/** When the prices below were read from the providers' own pages. */
export const MEAL_GUESS_PRICES_CHECKED_ON = '2026-11-29';

/**
 * LP-126: what cached input costs, as a share of the input price, per provider; a model can say
 * otherwise (`cacheRead`, `cacheWrite`). OpenAI's were read from its pricing and prompt-caching
 * pages on `CACHE_PRICES_CHECKED_ON` (reads 0.1×, 0.05× on GPT-6.1 Terra and GPT-6.2 Sol; writes
 * 1.25× on GPT-5.6 and later). Anthropic's were read from its pricing page on 2026-12-25 (LP-516):
 * five-minute writes 1.25×, reads 0.1× on Haiku 5.5 and 0.05× on the Sonnet and Opus 5.5 and 5.6.
 */
export const CACHE_PRICES: Record<MealGuessProvider, { read: number; write: number }> = {
  anthropic: { read: 0.1, write: 1.25 },
  openai: { read: 0.1, write: 1.25 },
};
export const CACHE_PRICES_CHECKED_ON = '2026-12-02';

/**
 * The models the comparison can run: each provider's cheapest models that take a photo and
 * answer in a fixed JSON shape, and one stronger model each for reference.
 */
export const MEAL_GUESS_MODELS: readonly MealGuessModel[] = [
  { id: 'claude-haiku-5-5', provider: 'anthropic', label: 'Claude Haiku 5.5', inputPerMillion: 0.1, outputPerMillion: 0.5, unsureBelow: 0.5 },
  // LP-492: the 5.6 models (same prices as 5.5) are the defaults; the 5.5 ones stay listed, so a
  // setting or a comparison that names one still works.
  { id: 'claude-sonnet-5-6', provider: 'anthropic', label: 'Claude Sonnet 5.6', inputPerMillion: 2, outputPerMillion: 10, cacheRead: 0.05, unsureBelow: 0.5 },
  { id: 'claude-opus-5-6', provider: 'anthropic', label: 'Claude Opus 5.6', inputPerMillion: 4, outputPerMillion: 20, cacheRead: 0.05, unsureBelow: 0.5 },
  { id: 'claude-sonnet-5-5', provider: 'anthropic', label: 'Claude Sonnet 5.5', inputPerMillion: 2, outputPerMillion: 10, cacheRead: 0.05, unsureBelow: 0.5 },
  { id: 'claude-opus-5-5', provider: 'anthropic', label: 'Claude Opus 5.5', inputPerMillion: 4, outputPerMillion: 20, cacheRead: 0.05, unsureBelow: 0.5 },
  { id: 'gpt-6-luna', provider: 'openai', label: 'GPT-6 Luna', inputPerMillion: 0.1, outputPerMillion: 0.5, unsureBelow: 0.8 },
  { id: 'gpt-6.1-terra', provider: 'openai', label: 'GPT-6.1 Terra', inputPerMillion: 1, outputPerMillion: 5, cacheRead: 0.05, unsureBelow: 0.8 },
  { id: 'gpt-6.2-sol', provider: 'openai', label: 'GPT-6.2 Sol', inputPerMillion: 2, outputPerMillion: 10, cacheRead: 0.05, unsureBelow: 0.8 },
];

/** One food the model saw, as it answered (before matching). */
export interface MealGuessItemRaw {
  /** How the person would name it: "grilled chicken breast". */
  name: string;
  /** A short generic name to look it up by: "chicken breast". */
  searchTerm: string;
  amount: number;
  unit: FoodUnit;
  /** 0 to 1: how sure the model is that this is in the photo at about this amount. */
  confidence: number;
  /** The model's own per-100 estimate, used only when no known food matches. */
  per100: { energyKcal: number; proteinMg: number; carbMg: number; fatMg: number };
  /** LP-76: one of the candidate foods it was shown ("own:<id>" or "world:<id>"), when it is that food. */
  myFood?: string;
  /** LP-76: how many servings of `myFood` (8 khinkali); the server turns them into grams. */
  servings?: number;
  /** LP-76: another name to look it up by, often the local one ("khinkali" for "dumplings"). */
  otherTerm?: string;
  /**
   * LP-77: a variant no known food stands for (khinkali, but deep-fried): the model's own numbers
   * are used and no food is matched to it.
   */
  estimateOnly?: true;
  /** LP-77: one line on how the model reached its own numbers, shown with the estimate. */
  why?: string;
  /**
   * LP-101: `per100` was copied from a nutrition table readable in the photo, not estimated.
   * Like `estimateOnly`, nothing is matched to it; it is shown as "From the label".
   */
  fromLabel?: true;
  /** LP-101: the brand printed on the pack, when visible. */
  brand?: string;
}

/**
 * Spec 052 (LP-59): a question the model asks when the answer would change the totals. Shown in
 * the review dialog with its choices; answering sends one free follow-up.
 */
export interface MealGuessQuestion {
  text: string;
  /** 0 to 4 short answers to tap; the person can always type their own. */
  choices: string[];
  /** A photo from another angle would settle it. */
  wantsPhoto: boolean;
}

/** What a guessed item was matched to. */
export type MealGuessMatch =
  | { kind: 'own'; food: FoodWithUsage }
  | { kind: 'world'; result: FoodLookupResult }
  | { kind: 'estimate' };

export interface MealGuessItem extends MealGuessItemRaw {
  match: MealGuessMatch;
}

export interface MealGuessUsage {
  inputTokens: number;
  outputTokens: number;
  /** What the call cost, in millionths of a US dollar (integer, like every money figure). */
  costMicros: number;
  ms: number;
}

export interface MealGuess {
  /** LP-80: the scan this guess was kept as (absent when it could not be kept). */
  scanId?: string;
  model: string;
  items: MealGuessItem[];
  /** Said plainly when the model could not see food, or could not answer. */
  note?: string;
  /** The plate looks mostly eaten: the amounts are what is left, not what was eaten. */
  looksEaten?: boolean;
  /** At most 2, only when the answer would change the totals; never on a follow-up. */
  questions?: MealGuessQuestion[];
  /** This answer already takes the person's answers into account. */
  followUp?: boolean;
  /** Read by the standard model: the month's AI budget is spent. */
  onStandard?: boolean;
  /** Items below this confidence are shown as "not sure" (the model's own threshold). */
  unsureBelow?: number;
  /** Always shown with the result (constitution VI). */
  basis: string;
}

/** Developer only: one model's answer in the comparison. */
export interface MealGuessComparisonRow {
  model: MealGuessModel;
  guess?: MealGuess;
  usage?: MealGuessUsage;
  error?: string;
}

export interface MealGuessStatus {
  /** Whether the meal guess is open to this person (their tier has it and a provider is on). */
  enabled: boolean;
  model?: string;
  provider?: MealGuessProvider;
  tier?: import('./ai').AiTier;
  /** Photos left today and this month; `null` is no limit (LP-336). */
  remainingToday: number | null;
  remainingMonth?: number | null;
  /** The month's AI budget is spent: the standard model now. */
  onStandard?: boolean;
  /** Why there are no photos left, and when they come back. */
  limitMessage?: string;
}

/** Developer only: the settings page. */
export interface MealGuessAdmin {
  keys: Record<MealGuessProvider, boolean>;
  models: MealGuessModel[];
  pricesCheckedOn: string;
  /** The last 30 days, by model: counts and cost, never a person. */
  usage: { model: string; calls: number; inputTokens: number; outputTokens: number; costMicros: number }[];
}

/**
 * Developer only: one photo of a comparison batch, kept so past runs can be read again. The
 * photo is kept only as a small thumbnail; `expected` is what the photo is known to show (the
 * built-in test set has it), so each model's answer can be scored against it.
 */
export interface MealGuessRun {
  id: string;
  batchId: string;
  label: string;
  /** A small JPEG (data URL), to recognise the photo in the history. */
  thumb?: string;
  expected?: string[];
  rows: MealGuessComparisonRow[];
  createdAt: string;
}

/** Free follow-ups (after answering questions) a person may make a day: bounded, but never counted as photos. */
export const MEAL_GUESS_FOLLOW_UPS_PER_DAY = 30;

/** Guesses one person may make a day: the cost ceiling. */
export const MEAL_GUESSES_PER_DAY = 30;

/**
 * LP-62: a nutrition label read from a photo. The numbers are what the label prints (per 100 g or
 * ml, whole kcal and milligrams), not estimates; anything the label does not show is absent.
 */
export interface LabelReading {
  /** False when the photo shows no readable nutrition table. */
  readable: boolean;
  name?: string;
  brand?: string;
  unit: 'g' | 'ml';
  energyKcalPer100?: number;
  proteinMgPer100?: number;
  carbMgPer100?: number;
  fatMgPer100?: number;
  sugarMgPer100?: number;
  fibreMgPer100?: number;
  satFatMgPer100?: number;
  sodiumMgPer100?: number;
  /** A serving printed on the pack, in the unit above. */
  servingSize?: number;
  note?: string;
  model: string;
  basis: string;
}

/** LP-60: what is left of each logged food (same order as sent), from an after photo. */
export interface MealLeftovers {
  left: number[];
  note?: string;
  model: string;
}

/**
 * LP-80: a meal photo kept as a scan. The photo and its thumbnail stay 90 days in the person's
 * private storage (signed links, per read); the result stays until the scan is deleted.
 */
export const SCAN_PHOTO_DAYS = 90;

export interface MealScanItem {
  name: string;
  amount: number;
  unit: 'g' | 'ml';
  /** What it was matched to: the person's food, the database, or the AI's own estimate. */
  kind: 'own' | 'world' | 'estimate';
  /** The matched food's name, when it is not the AI's estimate. */
  matchName?: string;
  energyKcal: number;
  proteinMg: number;
  /** Logged from this scan. Absent until the person logs (or for items left out). */
  logged?: true;
  /**
   * LP-559: what was logged of it, when that is known: the amount and its kcal as the diary
   * took them (the person may change the amount in the review). Absent for items not logged.
   */
  loggedAmount?: number;
  loggedKcal?: number;
  /** LP-81: the food it was matched to ("own:<id>" or "world:<id>"), so it can be logged later. */
  ref?: string;
  /** LP-81: the AI's own numbers per 100, for an estimate (whole kcal and mg). */
  per100?: { energyKcal: number; proteinMg: number; carbMg: number; fatMg: number };
  /** LP-101: those numbers were read from a label in the photo, with the brand if printed. */
  fromLabel?: true;
  brand?: string;
}

export interface MealScan {
  id: string;
  /** The day the meal belongs to (the eater's day). */
  day: string;
  createdAt: string;
  items: MealScanItem[];
  note?: string;
  /** The person's answers to the AI's questions, if any, in order. */
  answers?: string[];
  status: 'open' | 'logged';
  /** Signed, expiring links; absent once the photo's 90 days are over. */
  thumbUrl?: string;
  photoUrl?: string;
  /** Until when the photo is kept (YYYY-MM-DD). */
  photoUntil?: string;
}

export interface MealScansPage {
  scans: MealScan[];
  hasMore: boolean;
}
