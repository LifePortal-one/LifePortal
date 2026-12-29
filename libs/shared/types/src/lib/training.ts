/**
 * Training (spec 020): exercise catalogue and workout logging.
 *
 * Units: weight and assistance in whole **grams**, distance in whole **metres**, durations in
 * whole **seconds**. kg/lb is a display preference only. Calendar days are `YYYY-MM-DD`;
 * `startedAt`/`endedAt`/`loggedAt` are ISO instants.
 */

export const MUSCLES = [
  'abdominals',
  'abductors',
  'adductors',
  'biceps',
  'calves',
  'chest',
  'forearms',
  'glutes',
  'hamstrings',
  'lats',
  'lower_back',
  'middle_back',
  'neck',
  'quadriceps',
  'shoulders',
  'traps',
  'triceps',
] as const;
export type Muscle = (typeof MUSCLES)[number];

export const EQUIPMENT_TYPES = [
  'barbell',
  'dumbbell',
  'kettlebell',
  'cable',
  'machine',
  'smith_machine',
  'band',
  'bodyweight',
  'ez_bar',
  'trap_bar',
  'plate',
  'medicine_ball',
  'exercise_ball',
  'foam_roll',
  'other',
] as const;
export type EquipmentType = (typeof EQUIPMENT_TYPES)[number];

/** What a set of an exercise records. One per exercise; see research R2. */
export const MEASURES = [
  'weight_reps',
  'bodyweight_reps',
  'assisted_reps',
  'duration',
  'distance_duration',
] as const;
export type Measure = (typeof MEASURES)[number];

export const SET_TYPES = ['warmup', 'working', 'drop', 'failure'] as const;
export type SetType = (typeof SET_TYPES)[number];

export const WEIGHT_UNITS = ['kg', 'lb'] as const;
export type WeightUnit = (typeof WEIGHT_UNITS)[number];

export const MECHANICS = ['compound', 'isolation'] as const;
export type Mechanic = (typeof MECHANICS)[number];

export const EXERCISE_LEVELS = ['beginner', 'intermediate', 'expert'] as const;
export type ExerciseLevel = (typeof EXERCISE_LEVELS)[number];

/** The numeric fields a set may carry. Which apply depends on the exercise's measure. */
export const SET_VALUE_FIELDS = [
  'reps',
  'weightGrams',
  'assistGrams',
  'durationSeconds',
  'distanceMeters',
] as const;
export type SetValueField = (typeof SET_VALUE_FIELDS)[number];

export interface SetValues {
  reps?: number;
  weightGrams?: number;
  assistGrams?: number;
  durationSeconds?: number;
  /** Whole metres. */
  distanceMeters?: number;
}

/** Shown on every shared catalogue exercise (research R1). */
export const CATALOGUE_CREDIT = {
  label: 'Exercise list based on free-exercise-db',
  url: 'https://github.com/yuhonas/free-exercise-db',
} as const;

// ------------------------------------------------------------------ catalogue

export interface ExerciseListItem {
  id: string;
  name: string;
  primaryMuscles: Muscle[];
  equipmentType: EquipmentType;
  measure: Measure;
  /** A private exercise of the caller's, rather than a shared catalogue row. */
  isOwn: boolean;
  /** The caller logged it in the last 90 days; such rows are listed first. */
  recent?: boolean;
  /** How load is entered for this exercise, from its rank standard (e.g. per dumbbell). */
  loadNote?: string;
  /**
   * #23: the name and every alias, normalised, as the server searches them. Sent only in the
   * device copy (`/training/exercises/offline`), so offline search finds "Machine Bench Press"
   * under its new name too. A copy saved before this has none; search falls back to `name`.
   */
  searchName?: string;
  /** LP-562: its other names, only where they were asked for (the coach's search). */
  aliases?: string[];
}

/** A signed, short-lived link to a stored photo. The storage key never leaves the API. */
export interface TrainingImage {
  url: string;
  width: number;
  height: number;
}

export interface Exercise extends ExerciseListItem {
  aliases: string[];
  secondaryMuscles: Muscle[];
  mechanic?: Mechanic;
  level?: ExerciseLevel;
  instructions?: string[];
  archived: boolean;
  /** Set on shared rows taken from a dataset. */
  attribution?: { label: string; url: string };
  /** Spec 036: an own exercise copied from someone's post, and from whom. */
  sharedBy?: { label: string; postId?: string; authorId?: string };
  image?: TrainingImage;
  /** LP-259: signed links to the clips that show how it is done. Shared rows only. */
  demo?: ExerciseDemo;
}

export const DEMO_FIGURES = ['male', 'female'] as const;
export type DemoFigure = (typeof DEMO_FIGURES)[number];
export const DEMO_MODES = ['light', 'dark'] as const;
export type DemoMode = (typeof DEMO_MODES)[number];
/**
 * A silent loop per figure, once for light and once for dark mode. `figure` is the one to show, from
 * the reader's own Food profile; absent when their sex is not set there, and then they choose.
 */
export type ExerciseDemo = Record<DemoFigure, Record<DemoMode, string>> & { figure?: DemoFigure };

export interface TrainingProfile {
  weightUnit: WeightUnit;
  defaultRestSeconds: number;
  /** Strength-rank standards (issue #5b); absent until the member chooses. */
  rankStandards?: RankStandards;
  /** LP-531: the figure exercise pictures show, from their Food profile; absent when it has no sex. Read only. */
  figure?: DemoFigure;
  /**
   * Spec 046: what Training shows on the portal, each its own switch, all off until turned on
   * (the module's audience decides who). Workouts: this week, the week streak and recent workouts.
   * Body weight is never shown, whatever is on.
   */
  shareWorkouts: boolean;
  shareRecords: boolean;
  shareLevel: boolean;
  shareRanks: boolean;
}

/** One bar of the portal's week; `upcoming` is a day of this week that has not come yet (LP-362). */
export interface PortalTrainingDay {
  day: string;
  minutes: number;
  upcoming?: boolean;
}

/** Spec 046: Training on a portal, each part only behind its own switch. */
export interface PortalTraining {
  weightUnit: WeightUnit;
  workouts?: {
    thisWeek: number;
    minutesThisWeek: number;
    streakWeeks: number;
    /** LP-273: days trained in the streak (the number people see); `streakWeeks` is how long it ran. */
    streakDays: number;
    /** This week, Monday to Sunday. */
    days: PortalTrainingDay[];
    /** Finished workouts, newest first, as Training's History lists them, without their ids. */
    recent: Omit<SessionListItem, 'id' | 'startedAt' | 'endedAt'>[];
    /** Training's own week summary, for its hero; the record only with records shared. */
    summary: Pick<TrainingSummary, 'workoutsThisWeek' | 'secondsThisWeek' | 'latestRecord' | 'daysSinceLast' | 'weightUnit'>;
  };
  /** Newest first, at most five, never one that depends on a weigh-in. */
  records?: { exerciseName: string; label: string; value: string; day: string }[];
  level?: { level: number; xpIntoLevel: number; xpForLevel: number };
  ranks?: { exerciseName: string; tier: RankTier; division: RankDivision; current: boolean }[];
}

// ------------------------------------------------------------------ sessions

export type SessionStatus = 'open' | 'finished';

/** Frozen at the moment an exercise is added to a session. Never refreshed. */
export interface ExerciseSnapshot {
  name: string;
  equipmentType: EquipmentType;
  measure: Measure;
  primaryMuscles: Muscle[];
  /**
   * Only on workouts logged before #14, when a private machine could be attached. History, shown
   * read-only; nothing writes these any more.
   */
  machineName?: string;
  machineBrand?: string;
}

// ------------------------------------------------------------------ progress (spec 020 US3)

/**
 * What a personal record is a record of. Which kinds apply depends on the measure; warm-ups never
 * count. `most_reps` on a loaded exercise means "more reps than ever at this load or heavier".
 */
export const RECORD_KINDS = [
  'heaviest',
  'best_1rm',
  'most_reps',
  'longest_duration',
  'longest_distance',
  'fastest_pace',
] as const;
export type RecordKind = (typeof RECORD_KINDS)[number];

/**
 * An estimated one-rep max, always with how it was worked out (principle 6). `weightGrams` is the
 * load the estimate came from; `bodyWeightDay` is set when that load includes a weigh-in.
 */
export interface OneRepMaxEstimate {
  valueGrams: number;
  basis: {
    formula: 'epley';
    fromSetId: string;
    weightGrams: number;
    reps: number;
    bodyWeightDay?: string;
  };
}

/** The current best of one kind, and the set that holds it. */
export interface RecordEntry {
  kind: RecordKind;
  /** Grams, reps, seconds, metres, or seconds per kilometre for pace. */
  value: number;
  setId: string;
  sessionId: string;
  day: string;
  /** Set when the value depends on a weigh-in (bodyweight or assisted loads). */
  bodyWeightDay?: string;
  /** For `most_reps` on a loaded exercise: the load those reps were done at. */
  loadGrams?: number;
}

export interface ExerciseHistorySession {
  sessionId: string;
  day: string;
  sets: WorkoutSet[];
  /** The session's best working set: highest 1RM, else load, reps, distance or time. */
  bestSetId?: string;
  /** Load × reps over working sets with a known load. */
  volumeGrams?: number;
  oneRepMax?: OneRepMaxEstimate;
}

/** The Home card's figures (research R11). No energy figure anywhere (FR-025). */
export interface TrainingSummary {
  /** Sessions whose day is in this Monday-based week, up to today. */
  workoutsThisWeek: number;
  /**
   * LP-153: workouts other apps saved to Apple Health this week that are not one of ours
   * (`mergeExternalWorkouts`). Shown beside `workoutsThisWeek`, never added to it. Absent when none.
   */
  otherWorkoutsThisWeek?: number;
  secondsThisWeek: number;
  /** The newest record set in the last 14 days, if any. */
  latestRecord?: RecordEntry & { exerciseName: string };
  /** Days since the last workout's day, when there is no recent record. */
  daysSinceLast?: number;
  /** The person's display unit, so the server-built card shows a record as the page would. */
  weightUnit: WeightUnit;
  /** The open workout, if one is in progress: the card then offers Resume. */
  openSessionId?: string;
  /**
   * With nothing open: the next workout of the plan used most recently in the last 28 days (the
   * first `GET /plans/suggested` entry), so Home's Play starts it (issue #7). Absent otherwise.
   */
  nextPlanWorkout?: NextPlanWorkout;
  /**
   * LP-273: the training streak: alive while every week has a workout; `days` is the days trained
   * in it. Home's card shows it; absent only in a portal's copy of the summary.
   * LP-291: workouts imported from a previous app count too; `imported` is the part of it that only
   * they trained. A portal shows the same streak.
   */
  streak?: {
    weeks: number;
    days: number;
    imported?: { weeks: number; days: number };
  };
}

export interface NextPlanWorkout {
  planId: string;
  planName: string;
  planWorkoutId: string;
  workoutName: string;
  /** LP-480: the plan's training days, when it has them. */
  trainingDays?: TrainingDays;
}

export interface ExerciseHistory {
  exercise: ExerciseListItem;
  sessions: ExerciseHistorySession[];
  /** Over every set of this exercise the caller ever logged, not just this page. */
  records: RecordEntry[];
  nextCursor?: string;
}

export interface WorkoutSet extends SetValues {
  id: string;
  workoutExerciseId: string;
  exerciseId: string;
  order: number;
  type: SetType;
  rpe?: number;
  restSeconds?: number;
  loggedAt: string;
  /** Spec 030: how many times it was edited; sent back as `baseVersion` with an edit. */
  version?: number;
  /** Records this set set when it was done (computed on read; empty or absent for most sets). */
  records?: RecordKind[];
  /**
   * Bodyweight and assisted sets only: the load the set moved, body weight from the weigh-in on
   * or before the session's day (± added load or assistance). Absent without a weigh-in: no load
   * is invented (FR-020). Computed on read, never stored.
   */
  effectiveLoad?: { grams: number; bodyWeightDay: string };
}

/**
 * LP-403: one lift in one workout as a saved set left it: the records and loads of every set of it
 * there, and their best estimate. With it the app need not read the workout again after a set.
 */
export interface WorkoutLift {
  exerciseId: string;
  measure: Measure;
  oneRepMax?: OneRepMaxEstimate;
  /** By set id. */
  sets: Record<string, Pick<WorkoutSet, 'effectiveLoad'> & { records: RecordKind[] }>;
}

/** What logging or correcting a set answers. */
export interface SavedSet {
  set: WorkoutSet;
  records: RecordKind[];
  lift: WorkoutLift;
}

export interface SessionExercise {
  id: string;
  sessionId: string;
  exerciseId: string;
  /** Legacy (before #14), read-only: the private machine this was logged on. */
  machineId?: string;
  order: number;
  snapshot: ExerciseSnapshot;
  notes?: string;
  /** Spec 030: how many times it was edited; sent back as `baseVersion` with an edit. */
  version?: number;
  sets: WorkoutSet[];
  /** The caller's sets of this exercise from their most recent earlier session. */
  previous?: { sessionId: string; day: string; sets: WorkoutSet[] };
  /** The best estimate from this session's sets of the exercise. */
  oneRepMax?: OneRepMaxEstimate;
  /** Spec 023: the plan's targets, copied when the workout started. Never edited afterwards. */
  planned?: PlannedExercise;
  /** Derived: the planned targets not yet used up by logged sets, in order. `[]` when skipped. */
  openTargets: PlanTarget[];
  skipped: boolean;
  /**
   * Spec 025: this workout's rest after a set of the exercise, when the person changed it here.
   * Wins over `planned.restSeconds` and the profile's default.
   */
  restSeconds?: number;
  /** Spec 025: exercises next to each other with the same key are a superset. */
  superset?: string;
  /** LP-374: how its weight is meant ("per dumbbell"). Derived on read, never in `snapshot`. */
  loadNote?: string;
}

export interface SessionListItem {
  id: string;
  day: string;
  status: SessionStatus;
  /** Spec 060: brought in from another app (`strong`, `liftoff`, `hevy`). */
  importedFrom?: string;
  startedAt: string;
  endedAt?: string;
  durationSeconds: number;
  exerciseNames: string[];
  setCount: number;
  plan?: { planName: string; workoutName: string };
  /** LP-116: the workout's photo, small, as a signed link that expires. */
  photo?: WorkoutPhoto;
}

/** LP-116: a workout's photo. Links are signed per read and expire; never stored on a device for long. */
export interface WorkoutPhoto {
  thumbUrl?: string;
  /** Only in a workout's detail. */
  photoUrl?: string;
  width: number;
  height: number;
}

/**
 * LP-403: what finishing a workout answers: the workout, and what the app asks about it next, worked
 * out from the same rows. A part that could not be made is missing, and its own route says why.
 */
export interface FinishedWorkout extends SessionDetail {
  recap?: WorkoutRecap;
  planUpdate?: PlanDayUpdatePreview;
}

export interface SessionDetail {
  id: string;
  day: string;
  status: SessionStatus;
  /** Spec 060: brought in from another app (`strong`, `liftoff`, `hevy`). */
  importedFrom?: string;
  startedAt: string;
  endedAt?: string;
  notes?: string;
  /** Spec 030: how many times it was edited; sent back as `baseVersion` with an edit. */
  version?: number;
  /** Derived: to `endedAt`, or to the last activity while open, less paused time. */
  durationSeconds: number;
  /** Paused stretches (open while `until` is absent); the clock and the duration leave them out. */
  pauses?: { at: string; until?: string }[];
  /** Derived: open, and nothing happened in it for more than 12 hours. */
  isStale: boolean;
  /** When the last set was logged, if any. */
  lastSetAt?: string;
  exercises: SessionExercise[];
  /** Spec 023: the plan workout this session was started from, with names as they were then. */
  plan?: SessionPlan;
  /** Set when `POST /sessions` found a session already open. */
  resumed?: boolean;
  /** LP-116: the workout's photo. */
  photo?: WorkoutPhoto;
}

export interface SessionPage {
  sessions: SessionListItem[];
  nextCursor?: string;
}

// ------------------------------------------------------------------ requests

export interface StartSessionInput {
  requestId: string;
  day: string;
  /** Spec 023: start from a plan's workout. Both or neither. */
  planId?: string;
  planWorkoutId?: string;
  /**
   * Spec 028: an id the client chose (ObjectId format), so a workout made offline keeps it. With
   * an id, another open workout answers 409 `SESSION_CONFLICT` instead of being resumed.
   */
  id?: string;
  /** Spec 028: when it started, for a workout started offline. Clamped to the last 48 hours. */
  startedAt?: string;
}

/** Spec 028: `POST /sessions/:id/finish`. `endedAt` is when it was finished offline. */
export interface FinishSessionInput {
  at?: 'now' | 'lastSet';
  endedAt?: string;
}

export interface SwapSessionExerciseInput {
  requestId: string;
  exerciseId: string;
  /** Spec 028: the new row's id, chosen by the client. */
  id?: string;
}

export interface AddSessionExerciseInput {
  requestId: string;
  exerciseId: string;
  /** Spec 028: the new row's id, chosen by the client. */
  id?: string;
}

/** A private exercise. Shared catalogue rows cannot be written. */
export interface ExerciseInput {
  name: string;
  aliases?: string[];
  primaryMuscles: Muscle[];
  secondaryMuscles?: Muscle[];
  equipmentType: EquipmentType;
  measure: Measure;
  instructions?: string[];
  imageMediaId?: string;
}

export type ExercisePatch = Partial<ExerciseInput> & { removeImage?: boolean };

/** `DELETE` of an own exercise: removed, or archived because a workout refers to it. */
export type TrainingDeleteResult = { id: string; deleted: true } | { id: string; archived: true };

export interface SetInput extends SetValues {
  requestId: string;
  /** Spec 028: the set's id, chosen by the client. */
  id?: string;
  /** Spec 028: when it was done (offline), clamped to its workout's start and now. */
  loggedAt?: string;
  type?: SetType;
  rpe?: number;
  restSeconds?: number;
}

export type SetPatch = Partial<Omit<SetInput, 'requestId' | 'id' | 'loggedAt'>>;

// ------------------------------------------------------------------ plans (spec 023)

export const PLAN_TARGET_TYPES = ['warmup', 'working'] as const;
export type PlanTargetType = (typeof PLAN_TARGET_TYPES)[number];

/** What one planned set aims for. Same fields and units as a set; which apply follows the measure. */
export interface PlanTarget extends SetValues {
  type: PlanTargetType;
  /** With `reps`, the top of a rep range (`reps`–`repsMax`). */
  repsMax?: number;
}

export const PLAN_LIMITS = {
  name: 80,
  description: 1000,
  workouts: 14,
  exercises: 30,
  targetsMin: 1,
  targetsMax: 20,
  restMax: 900,
  note: 200,
  /** Spec 025: a superset key, opaque, `[A-Za-z0-9_-]`. */
  superset: 40,
  ownPlans: 100,
  /** Spec 056: alternatives in one slot, besides its own exercise. */
  alternatives: 3,
} as const;

/** Spec 056: how a slot with alternatives chooses: the next in order, or asked at the start. */
export type PlanRotation = 'rotate' | 'pick';
export const PLAN_ROTATIONS: readonly PlanRotation[] = ['rotate', 'pick'];

/** Spec 056: another exercise a slot can be done with; its own targets, or the slot's. */
export interface PlanAlternativeInput {
  exerciseId: string;
  /** Required when its measure differs from the slot's exercise; otherwise optional. */
  targets?: PlanTarget[];
  /** Its own rest after a set; the slot's when absent. */
  restSeconds?: number;
}

export interface PlanExerciseInput {
  id?: string;
  exerciseId: string;
  restSeconds?: number;
  note?: string;
  /** Spec 025: exercises next to each other with the same key are a superset. */
  superset?: string;
  targets: PlanTarget[];
  /** Spec 056: other exercises this slot rotates through, in order after its own. */
  alternatives?: PlanAlternativeInput[];
  /** Spec 056: with alternatives; `rotate` when absent. */
  rotation?: PlanRotation;
}

export interface PlanWorkoutInput {
  id?: string;
  /**
   * Issue #15: the day's revision as the editor loaded it. Sent back, a save that would change a
   * day edited since answers 409 `PLAN_CHANGED` instead of undoing the newer edit. Optional, so an
   * old client keeps last-write-wins.
   */
  revision?: number;
  name: string;
  exercises: PlanExerciseInput[];
}

/**
 * LP-480: the weekdays a plan is trained on, ISO numbers (1 Monday … 7 Sunday), sorted. Absent: no
 * fixed days, the next workout whenever the person goes. The workouts rotate either way.
 */
export type TrainingDays = number[];

export interface PlanInput {
  name: string;
  description?: string;
  /** LP-480: empty or absent clears them. */
  trainingDays?: TrainingDays;
  workouts: PlanWorkoutInput[];
}

/**
 * LP-530: one stretch of training from a plan, first to last workout. Derived from the workouts on
 * every read, never stored.
 */
export interface PlanUse {
  from: string;
  to: string;
  workouts: number;
}

export interface PlanListItem {
  id: string;
  name: string;
  description?: string;
  isOwn: boolean;
  workoutCount: number;
  exerciseCount: number;
  /** The last day any of its workouts was done (US3). */
  lastDoneDay?: string;
  nextWorkout?: { id: string; name: string };
  trainingDays?: TrainingDays;
  /** LP-530: when it was trained, newest first; absent when never. */
  uses?: PlanUse[];
}

export interface PlanExerciseDetail {
  id: string;
  exerciseId: string;
  exercise: { name: string; measure: Measure; equipmentType: EquipmentType; archived: boolean };
  restSeconds?: number;
  note?: string;
  superset?: string;
  targets: PlanTarget[];
  /** Spec 056: the slot's other options, in order. */
  alternatives?: {
    exerciseId: string;
    exercise: { name: string; measure: Measure; equipmentType: EquipmentType; archived: boolean };
    targets?: PlanTarget[];
    restSeconds?: number;
  }[];
  rotation?: PlanRotation;
  /**
   * Spec 056, derived on read: the option on which sets were last logged in a finished workout of
   * this slot. What the next start rotates from, on the device as on the server.
   */
  lastDoneExerciseId?: string;
}

export interface PlanWorkoutDetail {
  id: string;
  /** Issue #15: bumped whenever this day's exercises change. Concurrency only; not shown. */
  revision: number;
  name: string;
  lastDoneDay?: string;
  isNext: boolean;
  exercises: PlanExerciseDetail[];
  /** Spec 036: this workout was copied into the plan from someone's post. */
  sharedBy?: { label: string; postId?: string; authorId?: string };
}

export interface PlanDetail {
  id: string;
  name: string;
  description?: string;
  isOwn: boolean;
  archived: boolean;
  copiedFrom?: { planId: string; name: string };
  /** Spec 036: the whole plan was copied from someone's post. */
  sharedBy?: { label: string; postId?: string; authorId?: string };
  trainingDays?: TrainingDays;
  /** LP-530: when it was trained, newest first; absent when never. */
  uses?: PlanUse[];
  workouts: PlanWorkoutDetail[];
}

export interface PlanList {
  shared: PlanListItem[];
  own: PlanListItem[];
}

/** Frozen on a session started from a plan. */
export interface SessionPlan {
  planId: string;
  planWorkoutId: string;
  planName: string;
  workoutName: string;
}

/** Frozen on a workout exercise that came from a plan. */
export interface PlannedExercise {
  /** The plan exercise it was copied from (spec 025: "also save to plan" uses it). */
  planExerciseId: string;
  restSeconds?: number;
  note?: string;
  targets: PlanTarget[];
  /**
   * Spec 056: the slot's options as they were when the workout started (frozen, like `targets`):
   * each with the targets it is done with. What the "2 of 3" chip and a swap to an option read.
   */
  options?: { exerciseId: string; name: string; targets: PlanTarget[]; restSeconds?: number }[];
}

// ------------------------------------------------------------------ plan day update (issue #15)

/**
 * One change a finished workout would make to the plan day it came from. Names are for display;
 * `planExerciseId` points into the day as it is now.
 */
export type PlanDayChange =
  | { kind: 'added'; exerciseId: string; name: string; sets: number }
  | { kind: 'removed'; planExerciseId: string; name: string }
  | { kind: 'replaced'; planExerciseId: string; fromName: string; toName: string; targetsKept: boolean }
  | { kind: 'moved'; planExerciseId: string; name: string; from: number; to: number }
  | { kind: 'rest'; planExerciseId: string; name: string; from?: number; to?: number }
  | { kind: 'superset'; planExerciseId: string; name: string; from?: string; to?: string };

export type PlanDayChangeKind = PlanDayChange['kind'];

/** A line of the day as it is, or would be: enough to show before and after. */
export interface PlanDayLine {
  name: string;
  measure: Measure;
  targets: PlanTarget[];
  restSeconds?: number;
  superset?: string;
  /** What happened to it, on the "after" side. */
  change?: 'added' | 'replaced' | 'moved' | 'changed';
}

export type PlanDayUpdateStatus =
  /** There is something to apply. */
  | 'available'
  /** The day already matches what was done. */
  | 'no_changes'
  /** The workout is still open. */
  | 'open'
  /** This workout already updated its plan day; it does so once. */
  | 'applied'
  /** Not started from a plan (ad-hoc) and nothing to save: open, or no logged sets. */
  | 'not_from_plan'
  /** A finished ad-hoc workout with logged sets: it can be saved as a new plan workout. */
  | 'saveable'
  /** The plan or the day is gone. */
  | 'missing'
  /** The change would leave the day invalid (e.g. a superset split up); nothing is offered. */
  | 'invalid';

export interface PlanDayUpdatePreview {
  status: PlanDayUpdateStatus;
  planId?: string;
  planWorkoutId?: string;
  planName?: string;
  workoutName?: string;
  /** A ready-made plan: applying saves the caller's own copy with this day updated. */
  shared?: boolean;
  /** The day's revision this preview was built from. Send it back to apply. */
  revision?: number;
  /** The day was edited after this workout started; the changes are against today's version. */
  editedSince?: boolean;
  /** Set once this workout updated a plan, so the card can say so. */
  applied?: { planId: string; planWorkoutId: string; copied: boolean };
  message?: string;
  changes: PlanDayChange[];
  before: PlanDayLine[];
  after: PlanDayLine[];
}

export interface PlanDayUpdateInput {
  requestId: string;
  revision: number;
}

/**
 * Save a finished ad-hoc workout as a new workout (day) of a plan: an own plan (`planId`), or a
 * new plan made on the spot (`planName`). Exactly one of the two.
 */
export interface PlanSaveInput {
  requestId: string;
  workoutName: string;
  planId?: string;
  planName?: string;
}

export interface PlanDayUpdateResult {
  planId: string;
  planWorkoutId: string;
  /** A ready-made plan was copied first. */
  copied: boolean;
}

/**
 * The member's training level (issue #5a): uncapped, from meaningful finished workouts, computed
 * on read by `trainingLevel` in the domain lib. Never stored. Own view only; not a strength rank.
 */
export interface TrainingLevel {
  level: number;
  /** All XP earned, ever. */
  xp: number;
  /** XP earned since reaching `level`. */
  xpIntoLevel: number;
  /** XP this level needs in all, to reach `level + 1`. */
  xpForLevel: number;
  /** Finished workouts that earned XP (meaningful and within the weekly and daily limits). */
  countedWorkouts: number;
}

/** Issue #6: an exercise's progress over time, for the statistics view. All derived on read. */
export const PROGRESS_RANGES = ['3m', '1y', 'all'] as const;
export type ProgressRange = (typeof PROGRESS_RANGES)[number];

/**
 * A per-session figure that can be charted. Weights are grams, `reps` a count, `duration`
 * seconds, `distance` metres, `pace` seconds per km (lower is better), `volume` load × reps grams.
 */
export type ProgressMetric = 'one_rep_max' | 'heaviest' | 'reps' | 'duration' | 'distance' | 'pace' | 'volume';

export interface ProgressPoint {
  day: string;
  sessionId: string;
  /** The session's best for each metric that applies; absent where it cannot be known. */
  values: Partial<Record<ProgressMetric, number>>;
}

/** The best of `metric` in the last 28 days against the 28 days before. */
export interface ProgressTrend {
  metric: ProgressMetric;
  current: number;
  previous: number;
}

/** The record to beat next, and for a weighted lift one set that would beat it (Epley). */
export interface NextRecord {
  kind: RecordKind;
  current: number;
  target: number;
  suggestion?: { loadGrams: number; reps: number };
}

export interface ExerciseProgressView {
  exercise: ExerciseListItem;
  range: ProgressRange;
  /** What can be charted for this measure, the primary one first. */
  metrics: ProgressMetric[];
  /** Oldest first, at most `MAX_PROGRESS_POINTS`, evenly thinned when there are more. */
  points: ProgressPoint[];
  /** Sessions in the range before thinning. */
  sessionsInRange: number;
  /** Every session with this exercise, ever. */
  totalSessions: number;
  lastDay?: string;
  trend?: ProgressTrend;
  nextRecord?: NextRecord;
  records: RecordEntry[];
  /**
   * Sets logged before the catalogue changed how this exercise is measured (#5: weighted
   * pull-ups and dips were weight only). They stay in their workouts unchanged and are left out
   * of this history, its records and ranks. Absent when there are none.
   */
  earlierMeasureSets?: number;
}


// ------------------------------------------------------------------ strength ranks (issue #5b)

/** Eight tiers, lowest first, each in three divisions III → II → I: 24 milestones. */
export const RANK_TIERS = ['Initiate', 'Explorer', 'Challenger', 'Achiever', 'Veteran', 'Elite', 'Master', 'Legend'] as const;
export type RankTier = (typeof RANK_TIERS)[number];
export const RANK_DIVISIONS = ['III', 'II', 'I'] as const;
export type RankDivision = (typeof RANK_DIVISIONS)[number];

/**
 * Which published standards a member's lifts are compared with. Their own private choice in the
 * training profile, never inferred from anything else; without it nothing is ranked.
 */
export const RANK_STANDARDS = ['men', 'women'] as const;
export type RankStandards = (typeof RANK_STANDARDS)[number];

/**
 * How an exercise is scored. `e1rm`: the best estimated one-rep max (Epley, 1–12 reps), body
 * weight included for bodyweight lifts, scaled to the standards' reference body weight with a 2/3
 * exponent; the score is that as thousandths of the reference body weight. `reps`: the most reps
 * in one set (push-ups), which already moves your own body.
 */
export const RANK_METHODS = ['e1rm', 'reps'] as const;
export type RankMethod = (typeof RANK_METHODS)[number];

/** Why an exercise has no rank. */
export const RANK_UNAVAILABLE = ['no_benchmark', 'needs_standards', 'needs_body_weight', 'no_valid_sets'] as const;
export type RankUnavailable = (typeof RANK_UNAVAILABLE)[number];

/** The set a rank comes from, with everything its score was worked out from. */
export interface RankBasis {
  setId: string;
  sessionId: string;
  day: string;
  reps: number;
  /** `e1rm`: the load moved, body weight included where it counts. */
  loadGrams?: number;
  oneRepMaxGrams?: number;
  bodyWeightGrams?: number;
  bodyWeightDay?: string;
  /**
   * `e1rm` only: the work-capacity part. The score is `strengthScore` raised by `bonusPercent`, one
   * percent per hard set after the first in the same workout (a hard set reaches at least 75% of
   * that workout's best), at most `RANK_WORK_CAPACITY_MAX_PERCENT`. Tier starts are strength alone.
   */
  strengthScore?: number;
  hardSets?: number;
  bonusPercent?: number;
}

export interface RankPosition {
  /** 0 (Initiate III) to 23 (Legend I). */
  milestone: number;
  tier: RankTier;
  division: RankDivision;
  /** `e1rm`: thousandths of the reference body weight (1250 = 1.25×). `reps`: reps. */
  score: number;
  /** The score where the next division starts; absent at Legend I. */
  nextScore?: number;
  /** Per mille of the way from this division's start to the next. */
  progress: number;
  basis: RankBasis;
}

export interface RankBenchmark {
  version: string;
  /** Not reviewed by the owner yet: values may still change, and so may ranks earned under it. */
  draft: boolean;
  method: RankMethod;
  standards: RankStandards;
  /** `e1rm` only. */
  referenceBodyWeightGrams?: number;
  /** Where each tier starts, in score units, Initiate first. */
  tierStarts: number[];
  basis: string;
  /** How load is read for this exercise, e.g. "The weight of one dumbbell." */
  note?: string;
  /** A machine or cable standard: loads differ between machines, so it is rougher. */
  machine?: boolean;
  /** Weaker evidence: extrapolated from the main lifts by typical ratios. Shown as provisional. */
  provisional?: boolean;
}

/** `GET /training/exercises/:id/rank`. Derived on every read; nothing about it is stored. */
export interface ExerciseRankView {
  exerciseId: string;
  /** `ranked`: a valid set in the last `windowDays`. `inactive`: ranked before, not lately. */
  status: 'ranked' | 'inactive' | 'unranked';
  reason?: RankUnavailable;
  benchmark?: RankBenchmark;
  /** The best valid set in the last `windowDays`, under the current benchmark. */
  current?: RankPosition;
  /** The best ever, under whichever benchmark version applied when each set was done. */
  highest?: RankPosition & { version: string };
  windowDays: number;
  /** Last day `current` holds without a new valid set. */
  currentUntil?: string;
  /** Sets left out, and why. */
  excluded: { implausible: number; noBodyWeight: number; machine: number };
}

/**
 * `GET /training/ranks`: one row per exercise the caller holds or has held a rank on, for marking
 * exercises in a list. Derived on every read like `ExerciseRankView`, of which it is a short form:
 * `ranked` carries the current position, `inactive` the highest ever.
 */
export interface ExerciseRankBadge {
  exerciseId: string;
  status: 'ranked' | 'inactive';
  tier: RankTier;
  division: RankDivision;
}

// ------------------------------------------------------------------ finishing a workout (#25)

/** A workout's numbers, worked out from its sets (`workoutTotals`). Derived, never stored. */
export interface WorkoutTotals {
  durationSeconds: number;
  exercises: number;
  /** Every logged set, warm-ups included. */
  sets: number;
  /** Sets that are not warm-ups. */
  workingSets: number;
  /** Reps over the non-warm-up sets. */
  reps: number;
  /**
   * Load × reps over the non-warm-up sets, whole grams. Bodyweight sets count only with a known
   * body weight (`effectiveLoad`); timed and distance work has no volume.
   */
  volumeGrams: number;
  /** Non-warm-up sets per primary muscle, most first. A set of a two-muscle exercise counts for both. */
  setsByMuscle: { muscle: Muscle; sets: number }[];
}

/** A record that stands at the end of this workout: the best of its kind on that exercise, and the set that holds it. */
export interface RecapRecord {
  exerciseId: string;
  name: string;
  measure: Measure;
  kind: RecordKind;
  setId: string;
  entry?: RecordEntry;
}

/** A strength rank that went up in this workout: the best ever before it, and after. */
export interface RecapRankUp {
  exerciseId: string;
  name: string;
  /** Absent: the first rank ever on this exercise. */
  from?: RankPosition;
  to: RankPosition;
  /** The standards version the ranks were worked out under. */
  version: string;
}

/** The overall training level before and after this workout (not a strength rank). */
export interface RecapLevel {
  from: number;
  to: number;
  xpGained: number;
  /** The level after, for the progress bar. */
  after: TrainingLevel;
}

/**
 * `GET /training/sessions/:id/recap` (issue #25). Recomputed on every read, as of the workout:
 * ranks and level before it are worked out without it, and after it with it, under the standards
 * and weigh-ins as they are now. `levels` and `ranks` are absent when the feature is off.
 */
export interface WorkoutRecap {
  sessionId: string;
  day: string;
  status: SessionStatus;
  totals: WorkoutTotals;
  records: RecapRecord[];
  rankUps?: RecapRankUp[];
  level?: RecapLevel;
  /** True when anything is worth celebrating: a record, a rank-up or a level-up. */
  achievements: boolean;
}

/** The weigh-ins the finish sheet needs: the two most recent (`GET /training/weigh-ins/recent`). */
export interface RecentWeighIns {
  weighIns: { id: string; day: string; weightGrams: number; version?: number }[];
}

/** `PUT /training/weigh-in`: body weight only, against the version the device saw (0: none that day). */
export interface TrainingWeighInInput {
  day: string;
  weightGrams: number;
  baseVersion: number;
}

/**
 * LP-153: a workout another app saved to Apple Health (the Watch's Workout app, Strava, Garmin…),
 * read by the iPhone app. Shown in Training beside ours, never counted for ranks, records, levels
 * or badges, never on a portal or in a post.
 */
export const EXTERNAL_WORKOUT_ACTIVITIES = [
  'run',
  'walk',
  'hike',
  'ride',
  'swim',
  'strength',
  'hiit',
  'yoga',
  'row',
  'elliptical',
  'dance',
  'sport',
  'other',
] as const;
export type ExternalWorkoutActivity = (typeof EXTERNAL_WORKOUT_ACTIVITIES)[number];

export interface ExternalWorkout {
  id: string;
  provider: 'appleHealth' | 'healthConnect';
  activity: ExternalWorkoutActivity;
  /** The app that recorded it, as Health names it ("Apple Watch", "Strava"). */
  sourceName: string;
  startedAt: string;
  endedAt: string;
  /** The phone's calendar day it started on. */
  day: string;
  durationSeconds: number;
  energyKcal?: number;
  /** Whole metres. */
  distanceMeters?: number;
}

/** `POST /training/external-workouts/sync`: what changed in Health since the last sync. */
export interface ExternalWorkoutSync {
  provider: 'appleHealth' | 'healthConnect';
  /** Health's own id for each, as `healthId`. */
  upserts: (Omit<ExternalWorkout, 'id' | 'provider'> & { healthId: string })[];
  /** Health ids deleted there. */
  deletes: string[];
}


/** Spec 060: an exercise name from another app's export, with our exercises that may be it. */
export interface WorkoutImportMatch {
  name: string;
  suggestions: { id: string; name: string; isOwn: boolean; measure: Measure }[];
}
/** Spec 060: what one batch of an import wrote. `skipped`: workouts already imported before. */
export interface WorkoutImportResult {
  created: number;
  skipped: number;
  sets: number;
}

/** LP-270: a shared catalogue exercise as the developer's rename screen lists it. */
export interface CatalogueAdminRow {
  id: string;
  name: string;
  aliases: string[];
  equipmentType: string;
  /** Where the row came from: free-exercise-db or Life Portal's own additions. */
  source: 'dataset' | 'life-portal';
  /** Set once renamed by hand; the seeder then keeps the name. */
  renamedAt?: string;
}
