import type { Id, IsoDate } from './common';
import type { MealGuessProvider } from './meal-guess';
import type { MealSlot, PlanRuleInput } from './nutrition';
import type { PlanRotation, PlanTarget, TrainingDays } from './training';

/**
 * LP-54 (spec 054): the AI chat. One conversation per person, on their own diary, with facts it
 * remembers that the person can see and delete. It never logs anything itself: it proposes a
 * card and the person taps Log.
 */
export const AI_CHAT_MAX_LENGTH = 2000;
export const AI_MEMORY_MAX = 40;
export const AI_MEMORY_MAX_LENGTH = 200;

/** One food in a proposed log: the person's own food, or one from the world database. */
export interface AiLogItem {
  /** `estimate` (LP-81): an item of a scan the AI estimated; Log makes it a food first. */
  ref:
    | { kind: 'own'; foodId: Id }
    | { kind: 'world'; worldId: string }
    | { kind: 'estimate'; per100: { energyKcal: number; proteinMg: number; carbMg: number; fatMg: number }; fromLabel?: true; brand?: string };
  /** LP-81: the scan item it came from, marked logged when the card is. */
  scan?: { id: Id; index: number };
  name: string;
  amount: number;
  unit: 'g' | 'ml';
  energyKcal: number;
  proteinMg: number;
  look?: AiFoodLook;
}

/**
 * LP-519: a card for something the person clearly asked for, so the server did it with the answer
 * (`status` is `logged`, or still `proposed` when that failed) and the card offers Undo.
 */
export interface AiDoneCard {
  direct?: true;
  /** Undo was tapped: what it did was taken back (`status` is `dismissed`). */
  undone?: true;
}

/** LP-519: how a food looks, read each time a card is shown and never stored with it. */
export interface AiFoodLook {
  /** Its own photo, the database's, or the meal photo it was seen in: a signed link. */
  imageUrl?: string;
  brand?: string;
  /** Per 100, for the icon's tint when there is no photo. */
  macros?: { proteinMg: number; carbMg: number; fatMg: number };
}

export interface AiLogCard extends AiDoneCard {
  id: string;
  kind: 'log';
  day: IsoDate;
  slot: MealSlot;
  items: AiLogItem[];
  status: 'proposed' | 'logged' | 'dismissed';
}

/**
 * LP-100: a new food the coach proposes (from a label in a photo, or its own estimate), and
 * optionally an amount to log of it. Nothing is saved until the person taps Add.
 */
export interface AiFoodCard extends AiDoneCard {
  id: string;
  kind: 'food';
  food: {
    name: string;
    brand?: string;
    unit: 'g' | 'ml';
    /** Whole kcal and whole milligrams per 100 of the unit. */
    per100: { energyKcal: number; proteinMg: number; carbMg: number; fatMg: number; sugarMg?: number; satFatMg?: number; fibreMg?: number; sodiumMg?: number };
    servingSize: number;
    /** Where the numbers come from: copied from a label, or the AI's own estimate. */
    source: 'label' | 'estimate';
    /** LP-551: only a portion's numbers were printed; those per 100 were worked out from `servingSize`. */
    portion?: true;
  };
  log?: { day: IsoDate; slot: MealSlot; amount: number; energyKcal: number; proteinMg: number };
  /** `logged` here means added (and logged, when the card had an amount). */
  status: 'proposed' | 'logged' | 'dismissed';
  /** The food made when the person tapped Add. */
  foodId?: Id;
  look?: AiFoodLook;
}

/**
 * LP-120: a training plan the coach proposes, from exercises the person can use. Nothing is saved
 * until they tap Save; then it is one of their own plans like any other (`planId`).
 */
export interface AiTrainingPlanCard {
  id: string;
  kind: 'trainingPlan';
  plan: {
    name: string;
    description?: string;
    workouts: {
      /** An existing workout of the plan being changed, kept (its history and "next up" stay). */
      id?: Id;
      name: string;
      exercises: {
        exerciseId: Id;
        name: string;
        restSeconds?: number;
        note?: string;
        targets: PlanTarget[];
        /** LP-522: what can take its place, as it will be saved; empty: they are removed. */
        alternatives?: { exerciseId: Id; name: string; targets?: PlanTarget[]; restSeconds?: number }[];
        rotation?: PlanRotation;
      }[];
    }[];
    /** LP-521: the weekdays it is trained on (ISO); empty clears them, absent leaves them as they are. */
    trainingDays?: TrainingDays;
    /** LP-521: the workout (its place in `workouts`) to be next up once saved. */
    next?: number;
  };
  /** LP-197: changes to one of their own plans instead of a new one; what changed, in words. */
  replaces?: { id: Id; name: string };
  changes?: string;
  status: 'proposed' | 'logged' | 'dismissed';
  planId?: Id;
}

/**
 * LP-121: a meal plan the coach proposes, from the person's foods and the food database (a
 * database food becomes one of theirs when they save). Nothing is saved until they tap Save.
 */
export interface AiMealPlanCard {
  id: string;
  kind: 'mealPlan';
  plan: {
    name: string;
    description?: string;
    /** An entry is a food (`ref`) or, LP-197, one of their recipes already in the plan (`savedMealId`). */
    /** LP-199: rules for every day. Absent on a change: the plan keeps its own. */
    rules?: PlanRuleInput[];
    days: { id?: Id; name: string; entries: (Omit<AiLogItem, 'ref'> & { ref?: AiLogItem['ref']; savedMealId?: Id; slot: MealSlot })[]; rules?: PlanRuleInput[] }[];
  };
  /** LP-197: changes to one of their own meal plans instead of a new one. */
  replaces?: { id: Id; name: string };
  changes?: string;
  status: 'proposed' | 'logged' | 'dismissed';
  mealPlanId?: Id;
}

/**
 * LP-122: a programme, a training plan and a meal plan under one name. Each half is a new plan
 * (as on its own card) or one of theirs (`…Ref`); Save makes the new halves, then the pairing.
 */
export interface AiProgrammeCard {
  id: string;
  kind: 'programme';
  name: string;
  description?: string;
  trainingPlan?: AiTrainingPlanCard['plan'];
  trainingPlanRef?: { id: Id; name: string };
  mealPlan?: AiMealPlanCard['plan'];
  mealPlanRef?: { id: Id; name: string };
  status: 'proposed' | 'logged' | 'dismissed';
  programmeId?: Id;
  planId?: Id;
  mealPlanId?: Id;
}

/** LP-200: a recipe (saved meal): foods with amounts, and its own words. */
export interface AiRecipeCard {
  id: string;
  kind: 'recipe';
  name: string;
  slot?: MealSlot;
  servings?: number;
  items: AiLogItem[];
  ingredients?: string[];
  steps?: string[];
  status: 'proposed' | 'logged' | 'dismissed';
  savedMealId?: Id;
}

/** LP-200: a weigh-in the person told the coach about. */
export interface AiWeighInCard extends AiDoneCard {
  id: string;
  kind: 'weighIn';
  day: IsoDate;
  weightGrams: number;
  /** What that day held before, if anything: Save replaces it. */
  replacesGrams?: number;
  status: 'proposed' | 'logged' | 'dismissed';
}

/** LP-200: new daily targets, each beside what it is now. Absent fields are not changed. */
export interface AiTargetsCard {
  id: string;
  kind: 'targets';
  energyKcal?: number;
  proteinG?: number;
  fatG?: number;
  carbG?: number;
  targetWeightGrams?: number;
  now: { energyKcal?: number; proteinG?: number; fatG?: number; carbG?: number; targetWeightGrams?: number };
  status: 'proposed' | 'logged' | 'dismissed';
}

/** LP-200: an exercise of their own, for one the catalogue does not have. */
export interface AiExerciseCard {
  id: string;
  kind: 'exercise';
  exercise: { name: string; primaryMuscles: string[]; secondaryMuscles?: string[]; equipmentType: string; measure: string; instructions?: string[] };
  status: 'proposed' | 'logged' | 'dismissed';
  exerciseId?: Id;
}

/** LP-306: a food's name, brand, serving and numbers per 100 g or ml, as a food card compares them. */
export interface AiFoodFields {
  name?: string;
  brand?: string;
  servingSize?: number;
  energyKcal?: number;
  proteinMg?: number;
  carbMg?: number;
  fatMg?: number;
  fibreMg?: number;
  sugarMg?: number;
  satFatMg?: number;
  sodiumMg?: number;
}

/**
 * LP-306: a change to one of the person's own foods, or its removal (archived when it was logged).
 * Logged meals keep the numbers they were logged with; `relog` lists that day's meals of this food
 * to log again with the corrected numbers (each deleted and logged again, as by hand).
 */
export interface AiFoodEditCard extends AiDoneCard {
  id: string;
  kind: 'foodEdit';
  foodId: Id;
  name: string;
  unit: 'g' | 'ml';
  remove?: true;
  /** Only the fields that change. */
  changes: AiFoodFields;
  /** The same fields as they are now. */
  before: AiFoodFields;
  /** `amount` (LP-551): the one meal's right amount, when that was wrong too. */
  relog?: { day: IsoDate; entryIds: Id[]; amount?: number; amountBefore?: number };
  /** Filled while saving: each re-logged meal's new id, so a retry never logs one twice. */
  relogged?: Record<string, Id>;
  status: 'proposed' | 'logged' | 'dismissed';
}

/** LP-306: a correction to a logged meal (amount, meal or day), or deleting it. Its numbers stay as logged. */
export interface AiEntryEditCard extends AiDoneCard {
  id: string;
  kind: 'entryEdit';
  entryId: Id;
  /** LP-519: the food it was logged from, for its photo. */
  foodId?: Id;
  look?: AiFoodLook;
  name: string;
  unit: 'g' | 'ml';
  day: IsoDate;
  slot: MealSlot;
  amount: number;
  energyKcal: number;
  remove?: true;
  changes: { day?: IsoDate; slot?: MealSlot; amount?: number };
  status: 'proposed' | 'logged' | 'dismissed';
}

/** LP-306: the profile the targets are worked out from. */
export interface AiProfileFields {
  sex?: string;
  heightCm?: number;
  birthDate?: IsoDate;
  activityLevel?: string;
  goal?: string;
}

/** LP-306: a change to that profile, each field beside what it is now. */
export interface AiProfileCard {
  id: string;
  kind: 'profile';
  changes: AiProfileFields;
  before: AiProfileFields;
  status: 'proposed' | 'logged' | 'dismissed';
}

/**
 * LP-521: the coach asks to look at the person's progress photos. Allow is remembered for the named
 * company until turned off in the chat; nothing is sent before it.
 */
export interface AiProgressAccessCard {
  id: string;
  kind: 'progressAccess';
  provider: MealGuessProvider;
  status: 'proposed' | 'logged' | 'dismissed';
}

export type AiCard =
  | AiLogCard
  | AiFoodCard
  | AiTrainingPlanCard
  | AiMealPlanCard
  | AiProgrammeCard
  | AiRecipeCard
  | AiWeighInCard
  | AiTargetsCard
  | AiExerciseCard
  | AiFoodEditCard
  | AiEntryEditCard
  | AiProfileCard
  | AiProgressAccessCard;
/** The cards kept as one `payload` in a message row (every field but id, kind and status). */
export const AI_PAYLOAD_CARD_KINDS = ['programme', 'recipe', 'weighIn', 'targets', 'exercise', 'foodEdit', 'entryEdit', 'profile', 'progressAccess'] as const;

/** LP-499: how many photos one message to the coach takes; each is one of the person's photos. */
export const MAX_COACH_PHOTOS = 5;
export interface AiChatPhoto {
  thumbUrl?: string;
  photoUrl?: string;
}

export interface AiChatMessage {
  id: Id;
  role: 'user' | 'assistant';
  text: string;
  cards?: AiCard[];
  /** The answer came from the fallback model (the month's budget was spent). */
  onStandard?: true;
  /** Spec 058: who wrote the answer. Older answers: from `onStandard`. */
  coach?: AiCoach;
  /** LP-516: the assistant coach read the message first and passed it to the head coach, who answered. */
  passedOn?: true;
  /** Spec 058: the person asked for the head coach while it was resting; back on this day (YYYY-MM-DD), when known. */
  headResting?: { until?: string };
  /** LP-83: a photo the person sent; links are signed and absent once its 90 days are over. */
  photo?: AiChatPhoto;
  /** LP-499: every photo of a message that has several, the first (`photo`) included. */
  photos?: AiChatPhoto[];
  /** LP-102: the meal scan this message brought into the chat. */
  scanId?: Id;
  /** LP-123: the app's request for the weekly look-back, shown as a marker, not a bubble. */
  review?: true;
  /** Pages from the web the answer drew on, shown under it. */
  sources?: { url: string; title: string }[];
  createdAt: string;
}

export interface AiMemory {
  id: Id;
  text: string;
  createdAt: string;
}

/** Spec 058: the two coaches in the chat. */
export const AI_COACHES = ['head', 'assistant'] as const;
export type AiCoach = (typeof AI_COACHES)[number];
export const AI_COACH_LABELS: Record<AiCoach, string> = { head: 'Head coach', assistant: 'Assistant coach' };

export interface AiChatView {
  /** Whether this person may chat now, and why not. */
  enabled: boolean;
  limitMessage?: string;
  /** LP-124: the person is on Free and ran out: the coach shows the Plus offer under the message. */
  offerPlus?: boolean;
  /** Spec 058: both coaches are out of credits (the wall): back on this day; more can be bought here when `canBuy`. */
  creditsOut?: { resetsOn: string; canBuy: boolean };
  provider?: MealGuessProvider;
  /** Agreed to the diary going to this provider with each message. */
  consented: boolean;
  messages: AiChatMessage[];
  /**
   * LP-558: the message being answered now. It joins `messages`, with its answer, when the answer is
   * ready; until then a chat opened again shows it from here. `photos` is how many went with it.
   */
  answering?: AiChatAnswering;
  hasMore: boolean;
  memories: AiMemory[];
  /** LP-123: the Monday look-back: on Plus (and its free week), and whether it is on. */
  weeklyReview: { available: boolean; on: boolean };
  /** LP-521: the coach may look at the person's progress photos when asked about them. */
  progressPhotos?: true;
  /**
   * Who answers next (`picked`). Since LP-516 that is the assistant coach on Plus, which passes what
   * matters to the head coach; `@head` asks the head coach for one message. `choosable` is false on
   * Free (one coach, nothing to choose); `headResting` while the head coach is out.
   */
  coach: { picked: AiCoach; choosable: boolean; headResting?: { until?: string } };
}

export interface AiChatAnswering {
  requestId: string;
  text: string;
  photos: number;
}

/** LP-198: `GET /ai/chat/progress`: what the coach has done so far in the turn in flight, oldest first. */
export interface AiChatProgress {
  steps: string[];
}

export interface AiChatSendResult {
  messages: AiChatMessage[];
}
