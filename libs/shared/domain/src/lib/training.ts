import { addDays, diffDays, weekdayOf } from './dates';
import {
  EQUIPMENT_TYPES,
  MUSCLES,
  SET_VALUE_FIELDS,
  type EquipmentType,
  type Measure,
  type Muscle,
  type OneRepMaxEstimate,
  type PortalTrainingDay,
  type RecordEntry,
  type RecordKind,
  type SetType,
  type SetValueField,
  type SetValues,
  type TrainingSummary,
} from '@life-portal/shared-types';

/**
 * Training (spec 020): pure rules shared by the API, the web form and the tests.
 * No clock, no Mongo: "now" is always an argument.
 */

// ------------------------------------------------------------------ set fields per measure

export interface SetFieldRule {
  /** Fields a set of this measure may carry. Anything else is rejected, not ignored. */
  allowed: readonly SetValueField[];
  /** Fields it must carry. */
  required: readonly SetValueField[];
}

const SET_FIELD_RULES: Record<Measure, SetFieldRule> = {
  weight_reps: { allowed: ['reps', 'weightGrams'], required: ['reps', 'weightGrams'] },
  // Body weight plus a signed external load: optional added weight (a belt, a vest) or optional
  // assistance (a band, a machine), never both. Older sets carry neither or only added weight,
  // and read exactly as before (#5).
  bodyweight_reps: { allowed: ['reps', 'weightGrams', 'assistGrams'], required: ['reps'] },
  assisted_reps: { allowed: ['reps', 'assistGrams'], required: ['reps', 'assistGrams'] },
  // The weight is optional (a loaded carry for time).
  duration: { allowed: ['durationSeconds', 'weightGrams'], required: ['durationSeconds'] },
  distance_duration: {
    allowed: ['distanceMeters', 'durationSeconds'],
    required: ['distanceMeters', 'durationSeconds'],
  },
};

export function setFieldsFor(measure: Measure): SetFieldRule {
  return SET_FIELD_RULES[measure];
}

/** Inclusive bounds for each value. Anything outside is implausible input (spec edge cases). */
export const SET_LIMITS: Record<SetValueField, { min: number; max: number }> = {
  reps: { min: 1, max: 1000 },
  weightGrams: { min: 0, max: 1_000_000 },
  assistGrams: { min: 1, max: 500_000 },
  durationSeconds: { min: 1, max: 86_400 },
  distanceMeters: { min: 1, max: 1_000_000 },
};

const FIELD_LABELS: Record<SetValueField, string> = {
  reps: 'Reps',
  weightGrams: 'Weight',
  assistGrams: 'Assistance',
  durationSeconds: 'Time',
  distanceMeters: 'Distance',
};

/**
 * Checks a complete set's values against its measure. Returns a message for the person, or
 * `null` when valid. `undefined` and `null` both mean "not given".
 */
export function validateSetValues(
  measure: Measure,
  values: SetValues,
): string | null {
  const rule = setFieldsFor(measure);
  for (const field of SET_VALUE_FIELDS) {
    const value = values[field];
    const given = value !== undefined && value !== null;
    if (given && !rule.allowed.includes(field)) {
      return `${FIELD_LABELS[field]} does not apply to this exercise.`;
    }
    if (!given) {
      if (rule.required.includes(field)) return `${FIELD_LABELS[field]} is required.`;
      continue;
    }
    if (typeof value !== 'number' || !Number.isInteger(value)) {
      return `${FIELD_LABELS[field]} must be a whole number.`;
    }
    const { min, max } = SET_LIMITS[field];
    if (value < min || value > max) {
      return `${FIELD_LABELS[field]} must be between ${min} and ${max}.`;
    }
  }
  if (measure === 'bodyweight_reps' && values.weightGrams && values.assistGrams) {
    return 'Use added weight or assistance, not both.';
  }
  return null;
}

/** RPE is a 1–10 scale in half steps. */
export function isValidRpe(rpe: number): boolean {
  return rpe >= 1 && rpe <= 10 && Number.isInteger(rpe * 2);
}

// ------------------------------------------------------------------ sessions

/** An open session with no activity for this long is offered to be finished or discarded. */
export const STALE_SESSION_MS = 12 * 60 * 60 * 1000;

/**
 * A session's duration in whole seconds: to `endedAt` when finished, else to its last
 * activity (the last set, or the start). Never to "now": an open session that was abandoned
 * must not keep growing.
 */
export function sessionDurationSeconds(input: {
  startedAt: string;
  endedAt?: string;
  lastSetAt?: string;
  /** Paused stretches are not training time. */
  pauses?: readonly SessionPause[];
}): number {
  const start = Date.parse(input.startedAt);
  const end = Date.parse(input.endedAt ?? input.lastSetAt ?? input.startedAt);
  return Math.max(0, Math.round((end - start) / 1000) - pausedSeconds(input.pauses, start, end));
}

/** A paused stretch of a workout: from `at` until `until` (still paused while absent). */
export interface SessionPause {
  at: string;
  until?: string;
}

/**
 * Whole seconds of the stretch `startMs`..`endMs` spent paused. A pause still open runs to
 * `endMs`; a pause outside the stretch counts nothing; overlapping pauses count once.
 */
export function pausedSeconds(pauses: readonly SessionPause[] | undefined, startMs: number, endMs: number): number {
  if (!pauses?.length || endMs <= startMs) return 0;
  const spans = pauses
    .map((pause) => [Math.max(startMs, Date.parse(pause.at)), Math.min(endMs, pause.until ? Date.parse(pause.until) : endMs)] as const)
    .filter(([from, to]) => Number.isFinite(from) && Number.isFinite(to) && to > from)
    .sort((a, b) => a[0] - b[0]);
  let total = 0;
  let reached = startMs;
  for (const [from, to] of spans) {
    const begin = Math.max(from, reached);
    if (to > begin) total += to - begin;
    reached = Math.max(reached, to);
  }
  return Math.round(total / 1000);
}

/** Whether the workout is paused now: its last pause has not ended. */
export function isPaused(pauses: readonly SessionPause[] | undefined): boolean {
  const last = pauses?.[pauses.length - 1];
  return !!last && !last.until;
}

/** The workout's clock as of `nowMs`: time since it started, less every pause (an open one to now). */
export function workoutElapsedSeconds(input: { startedAt: string; endedAt?: string; pauses?: readonly SessionPause[] }, nowMs: number): number {
  const start = Date.parse(input.startedAt);
  const end = input.endedAt ? Date.parse(input.endedAt) : nowMs;
  return Math.max(0, Math.floor((end - start) / 1000) - pausedSeconds(input.pauses, start, end));
}

export function isStaleSession(
  input: { status: 'open' | 'finished'; startedAt: string; lastSetAt?: string },
  nowMs: number,
): boolean {
  if (input.status !== 'open') return false;
  const last = Date.parse(input.lastSetAt ?? input.startedAt);
  return nowMs - last > STALE_SESSION_MS;
}

// ------------------------------------------------------------------ catalogue

/** Lower-case, accents folded, punctuation dropped, spaces collapsed. Used for search. */
export function normaliseSearch(text: string): string {
  return text
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * Offline exercise search (spec 028, #23): every word of the query appears somewhere in the
 * name or one of its aliases. `searchText` is the server's `searchName` when the device has it,
 * else the name. Looser than the server's contains-match, which suits a short device list.
 */
export function matchesExerciseSearch(searchText: string, query: string): boolean {
  const haystack = normaliseSearch(searchText);
  return normaliseSearch(query)
    .split(' ')
    .filter(Boolean)
    .every((word) => haystack.includes(word));
}

/** A free-exercise-db entry, as vendored (facts only). */
export interface CatalogueEntry {
  id: string;
  name: string;
  force: string | null;
  level: string | null;
  mechanic: string | null;
  equipment: string | null;
  primaryMuscles: string[];
  secondaryMuscles: string[];
  category: string;
  /** LP-270: set on the rows Life Portal adds itself (`catalogue/life-portal-exercises.json`). */
  origin?: 'life-portal';
}

const EQUIPMENT_MAP: Record<string, EquipmentType> = {
  barbell: 'barbell',
  dumbbell: 'dumbbell',
  'body only': 'bodyweight',
  cable: 'cable',
  machine: 'machine',
  kettlebells: 'kettlebell',
  bands: 'band',
  'medicine ball': 'medicine_ball',
  'exercise ball': 'exercise_ball',
  'foam roll': 'foam_roll',
  'e-z curl bar': 'ez_bar',
  other: 'other',
};

/**
 * Catalogue rows whose dataset name does not say their equipment, and the equipment to add (#14).
 * Since there is no separate machine choice, the name alone has to tell "Butterfly" (a machine)
 * from a dumbbell fly. Only machine and cable rows that need it are listed; the dataset name stays
 * as a search alias. Rank standards and ready-made plans are keyed by `seedKey`, and past workouts
 * keep their frozen snapshot name, so renaming moves nothing.
 */
export const CATALOGUE_EQUIPMENT_SUFFIX: Readonly<Record<string, 'Machine' | 'Cable'>> = {
  Butterfly: 'Machine',
  Chair_Squat: 'Machine',
  Glute_Ham_Raise: 'Machine',
  Leg_Extensions: 'Machine',
  Lunge_Sprint: 'Machine',
  Lying_Leg_Curls: 'Machine',
  'Lying_T-Bar_Row': 'Machine',
  Reverse_Hyperextension: 'Machine',
  Seated_Calf_Raise: 'Machine',
  Seated_Leg_Curl: 'Machine',
  'Single-Leg_Leg_Extension': 'Machine',
  Standing_Calf_Raises: 'Machine',
  Standing_Leg_Curl: 'Machine',
  Thigh_Abductor: 'Machine',
  Thigh_Adductor: 'Machine',
  Pallof_Press: 'Cable',
  Pallof_Press_With_Rotation: 'Cable',
  Pull_Through: 'Cable',
  Shotgun_Row: 'Cable',
};

/**
 * Rows people look for by another name (#23). Search matches the name and aliases as text, so a
 * row is only found by words it carries: the dataset's "Machine Bench Press" (the selectorised,
 * weight-stack chest press) never matched "chest press". `name` replaces the display name (the
 * dataset name is always kept as an alias); `aliases` adds search terms. Renaming moves nothing,
 * for the reasons above. Look-alikes stay separate rows: the iso-lateral press (Leverage Chest Press) is plate-loaded.
 */
export const CATALOGUE_DISPLAY_NAMES: Readonly<Record<string, { name?: string; aliases: readonly string[] }>> = {
  Machine_Bench_Press: {
    name: 'Chest Press',
    aliases: ['Seated Chest Press (Machine)', 'Machine Chest Press', 'Chest Press Machine', 'Selectorized Chest Press'],
  },
  // LP-562: "Leverage" is the dataset's word for the plate-loaded machines whose arms move separately.
  Leverage_Chest_Press: {
    name: 'Iso-Lateral Chest Press (Plate-Loaded)',
    aliases: ['Iso-Lateral Chest Press', 'Plate-Loaded Chest Press', 'Isolateral Chest Press', 'Iso-Lateral Bench Press', 'Hammer Strength Chest Press', 'Iso-Lateral Chest Press (Machine)'],
  },
  // LP-563: the other plate-loaded presses take the same kind of name (catalogue v9).
  Leverage_Incline_Chest_Press: {
    name: 'Iso-Lateral Incline Chest Press (Plate-Loaded)',
    aliases: ['Iso-Lateral Incline Chest Press', 'Plate-Loaded Incline Chest Press', 'Hammer Strength Incline Press'],
  },
  Leverage_Decline_Chest_Press: {
    name: 'Iso-Lateral Decline Chest Press (Plate-Loaded)',
    aliases: ['Iso-Lateral Decline Chest Press', 'Plate-Loaded Decline Chest Press', 'Hammer Strength Decline Press'],
  },
  Leverage_Shoulder_Press: {
    name: 'Iso-Lateral Shoulder Press (Plate-Loaded)',
    aliases: ['Iso-Lateral Shoulder Press', 'Plate-Loaded Shoulder Press', 'Hammer Strength Shoulder Press'],
  },
  // LP-270: the names Liftoff uses, so an import from it matches and the two apps read alike.
  Side_Lateral_Raise: { name: 'Dumbbell Lateral Raise', aliases: ['Lateral Raise'] },
  Pullups: { name: 'Pull Ups', aliases: ['Pull-Up', 'Assisted Pull Ups', 'Machine Assisted Pull Up'] },
  Side_Bridge: { name: 'Side Plank', aliases: [] },
  Butterfly: { name: 'Machine Chest Fly', aliases: ['Butterfly (Machine)', 'Pec Deck', 'Machine Fly'] },
  'One-Arm_Dumbbell_Row': { name: 'Dumbbell Row', aliases: ['Single Arm Dumbbell Row'] },
  Split_Squat_with_Dumbbells: { name: 'Dumbbell Bulgarian Split Squat', aliases: ['Dumbbell Split Squat', 'Dumbbell Rear Foot Elevated Split Squat'] },
  Leg_Press: { name: 'Sled Leg Press', aliases: ['45 Degree Leg Press'] },
  Leverage_High_Row: { name: 'Machine High Row', aliases: ['Iso-Lateral High Row', 'Plate-Loaded High Row', 'Hammer Strength High Row'] },
  Leverage_Iso_Row: { name: 'Machine Row', aliases: ['Seated Machine Row', 'Machine Iso Row', 'Iso-Lateral Row', 'Iso-Lateral Row (Machine)', 'Plate-Loaded Row', 'Hammer Strength Row'] },
  Reverse_Machine_Flyes: { name: 'Machine Reverse Fly', aliases: ['Reverse Pec Deck', 'Machine Rear Delt Fly'] },
  Preacher_Curl: { name: 'Barbell Preacher Curl', aliases: [] },
  // LP-270, the rest of a real Liftoff export (catalogue v6).
  'Barbell_Bench_Press_-_Medium_Grip': { name: 'Bench Press', aliases: ['Barbell Bench Press'] },
  Barbell_Squat: { name: 'Squat', aliases: ['Back Squat'] },
  Parallel_Bar_Dip: { name: 'Dips', aliases: ['Chest Dips'] },
  Dumbbell_Bicep_Curl: { name: 'Dumbbell Curl', aliases: [] },
  'EZ-Bar_Curl': { name: 'EZ Bar Curl', aliases: [] },
  Hammer_Curls: { name: 'Hammer Curl', aliases: [] },
  Incline_Dumbbell_Press: { name: 'Incline Dumbbell Bench Press', aliases: [] },
  Incline_Hammer_Curls: { name: 'Incline Hammer Curl', aliases: [] },
  'Wide-Grip_Lat_Pulldown': { name: 'Lat Pulldown', aliases: ['Lat Pulldown (Cable)'] },
  Lying_Leg_Curls: { name: 'Lying Leg Curl', aliases: ['Lying Leg Curls (Machine)'] },
  Seated_Cable_Rows: { name: 'Seated Cable Row', aliases: [] },
  Seated_Calf_Raise: { name: 'Seated Calf Raise', aliases: ['Seated Calf Raise (Machine)'] },
  Seated_Dumbbell_Press: { name: 'Seated Dumbbell Shoulder Press', aliases: [] },
  'Triceps_Pushdown_-_Rope_Attachment': { name: 'Tricep Rope Pushdown', aliases: [] },
  // LP-312: Strong's names, which put the equipment in brackets (catalogue v7).
  Dumbbell_Shoulder_Press: { aliases: ['Overhead Press (Dumbbell)', 'Dumbbell Overhead Press'] },
  Romanian_Deadlift: { aliases: ['Romanian Deadlift (Barbell)'] },
  Face_Pull: { aliases: ['Face Pull (Cable)'] },
  Triceps_Pushdown: { aliases: ['Triceps Pushdown (Cable - Straight Bar)'] },
};

/** A dataset entry's display name and search aliases: "Butterfly (Machine)", alias "Butterfly". */
export function catalogueName(entry: Pick<CatalogueEntry, 'id' | 'name'>): { name: string; aliases: string[] } {
  const dataset = entry.name.trim();
  const suffix = CATALOGUE_EQUIPMENT_SUFFIX[entry.id];
  const override = CATALOGUE_DISPLAY_NAMES[entry.id];
  const name = override?.name ?? (suffix ? `${dataset} (${suffix})` : dataset);
  const aliases = [...(name === dataset ? [] : [dataset]), ...(override?.aliases ?? [])];
  return { name, aliases: [...new Set(aliases.filter((alias) => alias !== name))] };
}

export function catalogueEquipment(entry: Pick<CatalogueEntry, 'equipment'>): EquipmentType {
  return (entry.equipment && EQUIPMENT_MAP[entry.equipment]) || 'other';
}

/** `middle back` → `middle_back`; unknown names are dropped. */
export function catalogueMuscles(names: string[]): Muscle[] {
  const known = new Set<string>(MUSCLES);
  return [
    ...new Set(
      names.map((name) => name.replace(/ /g, '_')).filter((name) => known.has(name)),
    ),
  ] as Muscle[];
}

/**
 * Dataset exercises tagged equipment "other" that move the lifter's own body: pull-ups, dips,
 * muscle-ups and suspended rows. Logged as weight only they ignored body weight, so a weighted
 * pull-up could not be ranked or compared (#5). They are body weight plus a signed external load
 * (added weight or assistance). Sets logged before the change keep the measure in their snapshot
 * and are never reinterpreted. Sled_Row is the one "other" pull that stays weight × reps: the
 * sled, not the body, is the load.
 */
export const BODYWEIGHT_CATALOGUE_IDS: ReadonlySet<string> = new Set([
  'Bodyweight_Mid_Row',
  'Dips_-_Chest_Version',
  'Gironda_Sternum_Chins',
  'Inverted_Row_with_Straps',
  'Kipping_Muscle_Up',
  'Mixed_Grip_Chin',
  'Muscle_Up',
  'One_Arm_Chin-Up',
  'Parallel_Bar_Dip',
  'Ring_Dips',
  'Rocky_Pull-Ups_Pulldowns',
  'Side_To_Side_Chins',
  'Suspended_Push-Up',
  'Suspended_Row',
  'Weighted_Bench_Dip',
  'Weighted_Pull_Ups',
]);

/**
 * How a dataset exercise is measured (research R2): cardio is distance and time, stretches and
 * static holds are time, movements without equipment are bodyweight reps, the rest weight × reps.
 * `BODYWEIGHT_CATALOGUE_IDS` are bodyweight reps whatever their equipment tag.
 */
export function catalogueMeasure(
  entry: Pick<CatalogueEntry, 'category' | 'equipment' | 'force'> & { id?: string },
): Measure {
  if (entry.category === 'cardio') return 'distance_duration';
  if (entry.category === 'stretching' || entry.force === 'static') return 'duration';
  if (entry.equipment === 'body only' || entry.equipment === null) return 'bodyweight_reps';
  if (entry.id && BODYWEIGHT_CATALOGUE_IDS.has(entry.id)) return 'bodyweight_reps';
  return 'weight_reps';
}

/**
 * How a workout exercise logged on a private machine before #14 relates to the one-picker model.
 * `same_exercise`: the exercise is itself machine, cable or Smith work, so the machine only named
 * the gym's model and the exercise already says everything. `free_weight_on_machine`: a
 * free-weight or bodyweight exercise with a machine attached (a "Barbell Squat" on a Smith
 * machine), which is really another movement. Neither is rewritten: the second kind stays
 * unranked as before, and the audit lists it for an explicit decision.
 */
export type LegacyMachineCase = 'same_exercise' | 'free_weight_on_machine';

const MACHINE_EQUIPMENT: ReadonlySet<string> = new Set(['machine', 'cable', 'smith_machine']);

export function legacyMachineCase(equipmentType: string): LegacyMachineCase {
  return MACHINE_EQUIPMENT.has(equipmentType) ? 'same_exercise' : 'free_weight_on_machine';
}

export function isEquipmentType(value: string): value is EquipmentType {
  return (EQUIPMENT_TYPES as readonly string[]).includes(value);
}

// ------------------------------------------------------------------ progress (spec 020 US3)

/** A weigh-in as Training reads it from Nutrition: whole grams on a calendar day. */
export interface BodyWeight {
  day: string;
  weightGrams: number;
}

/** The latest weigh-in on or before `day`, from weigh-ins in ascending day order. */
export function bodyWeightOn(weighIns: readonly BodyWeight[], day: string): BodyWeight | undefined {
  let found: BodyWeight | undefined;
  for (const weighIn of weighIns) {
    if (weighIn.day > day) break;
    found = weighIn;
  }
  return found;
}

/** The weight a set moved, and where it came from. */
export interface EffectiveLoad {
  grams: number;
  /** Set when the load includes body weight: the day of the weigh-in used. */
  bodyWeightDay?: string;
}

/**
 * The load a set moved, in whole grams. Weight × reps: the weight. Bodyweight reps: body weight
 * plus any added load. Assisted reps: body weight minus the assistance, never below zero.
 * `undefined` when body weight is needed and unknown (no figure rather than a wrong one, FR-020),
 * and for timed and distance work, where load is not what is measured.
 */
export function effectiveLoadGrams(
  measure: Measure,
  set: SetValues,
  body?: BodyWeight,
): EffectiveLoad | undefined {
  switch (measure) {
    case 'weight_reps':
      return set.weightGrams === undefined ? undefined : { grams: set.weightGrams };
    case 'bodyweight_reps':
      // Body weight plus added load, or minus assistance (never below zero).
      return body
        ? { grams: Math.max(0, body.weightGrams + (set.weightGrams ?? 0) - (set.assistGrams ?? 0)), bodyWeightDay: body.day }
        : undefined;
    case 'assisted_reps':
      return body
        ? { grams: Math.max(0, body.weightGrams - (set.assistGrams ?? 0)), bodyWeightDay: body.day }
        : undefined;
    default:
      return undefined;
  }
}

/** Estimates come only from sets of 1–12 reps (research R3). */
export const ONE_REP_MAX_MAX_REPS = 12;

/**
 * Epley: `load × (1 + reps / 30)`, and a single rep is the load itself. Whole grams, rounded once.
 * `undefined` outside 1–12 reps or without a positive load.
 */
export function estimateOneRepMax(loadGrams: number, reps: number): number | undefined {
  if (!(loadGrams > 0) || !Number.isInteger(reps) || reps < 1 || reps > ONE_REP_MAX_MAX_REPS) return undefined;
  return reps === 1 ? loadGrams : Math.round(loadGrams * (1 + reps / 30));
}

/** Load × reps, or `undefined` without a load or reps. */
export function setVolumeGrams(load: EffectiveLoad | undefined, reps: number | undefined): number | undefined {
  return load && reps ? load.grams * reps : undefined;
}

/** Seconds per kilometre, for "fastest pace". `undefined` without both a distance and a time. */
export function paceSecondsPerKm(set: SetValues): number | undefined {
  if (!set.distanceMeters || !set.durationSeconds) return undefined;
  return Math.round((set.durationSeconds * 1000) / set.distanceMeters);
}

/** One logged set as progress sees it: in time order, with its session's day and body weight. */
export interface ProgressSet extends SetValues {
  id: string;
  sessionId: string;
  day: string;
  type: SetType;
  /** The weigh-in on or before `day`, if any (bodyweight and assisted loads need it). */
  body?: BodyWeight;
}

/** The labelled estimate for one set, or `undefined` when none can be made. */
export function oneRepMaxFor(measure: Measure, set: ProgressSet): OneRepMaxEstimate | undefined {
  if (set.type === 'warmup' || set.reps === undefined) return undefined;
  const load = effectiveLoadGrams(measure, set, set.body);
  const value = load && estimateOneRepMax(load.grams, set.reps);
  if (!load || !value) return undefined;
  return {
    valueGrams: value,
    basis: {
      formula: 'epley',
      fromSetId: set.id,
      weightGrams: load.grams,
      reps: set.reps,
      ...(load.bodyWeightDay ? { bodyWeightDay: load.bodyWeightDay } : {}),
    },
  };
}

/** The best estimate among some sets (the highest value; the earliest set on a tie). */
export function bestOneRepMax(measure: Measure, sets: readonly ProgressSet[]): OneRepMaxEstimate | undefined {
  let best: OneRepMaxEstimate | undefined;
  for (const set of sets) {
    const estimate = oneRepMaxFor(measure, set);
    if (estimate && (!best || estimate.valueGrams > best.valueGrams)) best = estimate;
  }
  return best;
}

/** Which record kinds apply to a measure (FR-019). */
export function recordKindsFor(measure: Measure): RecordKind[] {
  switch (measure) {
    case 'weight_reps':
      return ['heaviest', 'best_1rm', 'most_reps'];
    case 'bodyweight_reps':
    case 'assisted_reps':
      return ['most_reps', 'heaviest', 'best_1rm'];
    case 'duration':
      return ['longest_duration'];
    case 'distance_duration':
      return ['longest_distance', 'longest_duration', 'fastest_pace'];
  }
}

interface Candidate {
  value: number;
  /** Lower is better (pace). */
  lowerIsBetter?: boolean;
  bodyWeightDay?: string;
  loadGrams?: number;
}

function candidate(kind: RecordKind, measure: Measure, set: ProgressSet): Candidate | undefined {
  const load = effectiveLoadGrams(measure, set, set.body);
  switch (kind) {
    case 'heaviest':
      return load && load.grams > 0 ? { value: load.grams, bodyWeightDay: load.bodyWeightDay } : undefined;
    case 'best_1rm': {
      const estimate = oneRepMaxFor(measure, set);
      return estimate ? { value: estimate.valueGrams, bodyWeightDay: estimate.basis.bodyWeightDay } : undefined;
    }
    case 'most_reps':
      return set.reps ? { value: set.reps, loadGrams: measure === 'weight_reps' ? set.weightGrams : undefined } : undefined;
    case 'longest_duration':
      return set.durationSeconds ? { value: set.durationSeconds } : undefined;
    case 'longest_distance':
      return set.distanceMeters ? { value: set.distanceMeters } : undefined;
    case 'fastest_pace': {
      const pace = paceSecondsPerKm(set);
      return pace ? { value: pace, lowerIsBetter: true } : undefined;
    }
  }
}

/** One set's value for a record kind, as a `RecordEntry`; `undefined` if the kind does not apply. */
export function recordEntryFor(kind: RecordKind, measure: Measure, set: ProgressSet): RecordEntry | undefined {
  const value = set.type === 'warmup' ? undefined : candidate(kind, measure, set);
  if (!value) return undefined;
  return {
    kind,
    value: value.value,
    setId: set.id,
    sessionId: set.sessionId,
    day: set.day,
    ...(value.bodyWeightDay ? { bodyWeightDay: value.bodyWeightDay } : {}),
    ...(value.loadGrams !== undefined ? { loadGrams: value.loadGrams } : {}),
  };
}

const beats = (a: Candidate, b: Candidate) => (a.lowerIsBetter ? a.value < b.value : a.value > b.value);

/**
 * Personal records over one exercise's sets, given **in the order they were done** (session day,
 * then session start, then set order). Warm-ups never count.
 *
 * - `marks`: for each set, the kinds it was a record for **when it was done**: it beat every
 *   earlier working set. A set is only marked once there is an earlier session to beat, so a
 *   first workout is not a page of "records". Later sets never change an earlier set's marks,
 *   so deleting or lowering a set simply moves the records to the true best remaining one.
 * - `best`: the current best of each kind and the set that holds it (the earliest on a tie).
 *
 * `most_reps` on a loaded exercise is "more reps than any earlier set at this load or heavier",
 * so 10 reps at 80 kg after 8 at 80 kg is a record even though 12 at 60 kg came before.
 */
export function personalRecords(
  measure: Measure,
  sets: readonly ProgressSet[],
): { marks: Map<string, RecordKind[]>; best: RecordEntry[] } {
  const kinds = recordKindsFor(measure);
  const marks = new Map<string, RecordKind[]>();
  const best = new Map<RecordKind, { set: ProgressSet; candidate: Candidate }>();
  // LP-441: the most reps done so far at each load. A long history repeats a few dozen loads, so a
  // set is checked against those, not against every set before it.
  const repsAt = new Map<number, number>();
  const sessionsSeen = new Set<string>();
  for (const set of sets) {
    if (set.type === 'warmup') continue;
    const hasEarlierSession = sessionsSeen.size > (sessionsSeen.has(set.sessionId) ? 1 : 0);
    const won: RecordKind[] = [];
    const load = effectiveLoadGrams(measure, set, set.body)?.grams;
    for (const kind of kinds) {
      const mine = candidate(kind, measure, set);
      if (!mine) continue;
      if (kind === 'most_reps' && measure === 'weight_reps') {
        // Reps at this load or heavier. Without a load, no reps record.
        if (load === undefined) continue;
        let top = -1;
        for (const [grams, reps] of repsAt) if (grams >= load && reps > top) top = reps;
        if (hasEarlierSession && top >= 0 && (set.reps ?? 0) > top) won.push(kind);
      } else {
        const current = best.get(kind);
        if (hasEarlierSession && current && beats(mine, current.candidate)) won.push(kind);
      }
      const current = best.get(kind);
      if (!current || beats(mine, current.candidate)) best.set(kind, { set, candidate: mine });
    }
    if (won.length) marks.set(set.id, won);
    if (load !== undefined) repsAt.set(load, Math.max(repsAt.get(load) ?? 0, set.reps ?? 0));
    sessionsSeen.add(set.sessionId);
  }
  return {
    marks,
    best: kinds.flatMap((kind) => {
      const entry = best.get(kind);
      if (!entry) return [];
      return [
        {
          kind,
          value: entry.candidate.value,
          setId: entry.set.id,
          sessionId: entry.set.sessionId,
          day: entry.set.day,
          ...(entry.candidate.bodyWeightDay ? { bodyWeightDay: entry.candidate.bodyWeightDay } : {}),
          ...(entry.candidate.loadGrams !== undefined ? { loadGrams: entry.candidate.loadGrams } : {}),
        },
      ];
    }),
  };
}

/**
 * The best working set of one session: highest estimated 1RM, else heaviest load, else most reps,
 * else longest distance, else longest time. `undefined` when only warm-ups were done.
 */
export function bestSetOf(measure: Measure, sets: readonly ProgressSet[]): string | undefined {
  const working = sets.filter((set) => set.type !== 'warmup');
  const order: RecordKind[] = ['best_1rm', 'heaviest', 'most_reps', 'longest_distance', 'longest_duration'];
  for (const kind of order) {
    let top: { id: string; candidate: Candidate } | undefined;
    for (const set of working) {
      const mine = candidate(kind, measure, set);
      if (mine && (!top || beats(mine, top.candidate))) top = { id: set.id, candidate: mine };
    }
    if (top) return top.id;
  }
  return working[0]?.id;
}

/** Load × reps over working sets with a known load; `undefined` when there is none. */
export function sessionVolumeGrams(measure: Measure, sets: readonly ProgressSet[]): number | undefined {
  let total: number | undefined;
  for (const set of sets) {
    if (set.type === 'warmup') continue;
    const volume = setVolumeGrams(effectiveLoadGrams(measure, set, set.body), set.reps);
    if (volume !== undefined) total = (total ?? 0) + volume;
  }
  return total;
}

// ------------------------------------------------------------------ Home card (spec 020 US4)

/** A record counts as "latest" on the card for this many days (research R11). */
export const RECENT_RECORD_DAYS = 14;

/**
 * The Training card's figures: workouts and time this Monday-based week (in the person's days,
 * up to `today`), then the newest record within 14 days, else days since the last workout.
 * `today` is explicit (principle 5). Sessions after `today` are ignored; durations are already
 * derived (`sessionDurationSeconds`).
 */
export function weekSummary(input: {
  sessions: readonly { id: string; day: string; status: 'open' | 'finished'; durationSeconds: number }[];
  records: readonly (RecordEntry & { exerciseName: string })[];
  today: string;
}): Omit<TrainingSummary, 'weightUnit'> {
  const monday = addDays(input.today, -((weekdayOf(input.today) + 6) % 7));
  const past = input.sessions.filter((session) => session.day <= input.today);
  const week = past.filter((session) => session.day >= monday);
  const since = addDays(input.today, -(RECENT_RECORD_DAYS - 1));
  const latestRecord = [...input.records]
    .filter((record) => record.day >= since && record.day <= input.today)
    .sort((a, b) => b.day.localeCompare(a.day))[0];
  const lastDay = past.reduce<string | undefined>((max, session) => (!max || session.day > max ? session.day : max), undefined);
  const open = input.sessions.find((session) => session.status === 'open');
  return {
    workoutsThisWeek: week.length,
    secondsThisWeek: week.reduce((total, session) => total + session.durationSeconds, 0),
    ...(latestRecord ? { latestRecord } : lastDay ? { daysSinceLast: diffDays(lastDay, input.today) } : {}),
    ...(open ? { openSessionId: open.id } : {}),
  };
}

/** The Monday of the week a day falls in (weeks start on Monday, as Training's do). */
function mondayOf(day: string): string {
  return addDays(day, -((weekdayOf(day) + 6) % 7));
}

/** LP-273: a training streak: how long it has run (weeks) and how many days were trained in it. */
export interface TrainingStreak {
  weeks: number;
  days: number;
}

/**
 * The training streak (spec 046, LP-273). It stays alive while every week (Monday to Sunday) has at
 * least one workout, so rest days never break it; its number is the **days trained** in those weeks
 * (owner, 2026-12-08), each day once however many workouts it had. A week with nothing logged yet
 * *this* week does not break it: the streak then counts from last week, so it does not drop to zero
 * every Monday morning. Pure.
 */
export function trainingStreak(workoutDays: readonly string[], today: string): TrainingStreak {
  const days = new Set(workoutDays.filter((day) => day <= today));
  const weeks = new Map<string, number>();
  for (const day of days) {
    const monday = mondayOf(day);
    weeks.set(monday, (weeks.get(monday) ?? 0) + 1);
  }
  let week = mondayOf(today);
  if (!weeks.has(week)) week = addDays(week, -7);
  const streak: TrainingStreak = { weeks: 0, days: 0 };
  while (weeks.has(week)) {
    streak.weeks++;
    streak.days += weeks.get(week) ?? 0;
    week = addDays(week, -7);
  }
  return streak;
}

/** LP-291: the streak with imported workouts in it, and which part of it they are. */
export interface TrainingStreakWithImports extends TrainingStreak {
  /** The streak's days that only an imported workout trained, and its weeks with nothing else in them. */
  imported: TrainingStreak;
}

/**
 * LP-291 (owner, 2026-12-09): the streak counts workouts imported from a previous app too
 * (for friends as well since 2026-12-12), and says how much of it they are: a day is "imported" when only imported workouts trained it,
 * a week when none of its days had a workout from this app. Pure.
 */
export function trainingStreakWithImports(ownDays: readonly string[], importedDays: readonly string[], today: string): TrainingStreakWithImports {
  const all = trainingStreak([...ownDays, ...importedDays], today);
  const own = new Set(ownDays.filter((day) => day <= today));
  const imported: TrainingStreak = { weeks: 0, days: 0 };
  if (all.weeks > 0) {
    let first = mondayOf(today);
    const inStreak = new Set([...ownDays, ...importedDays].filter((day) => day <= today));
    if (![...inStreak].some((day) => mondayOf(day) === first)) first = addDays(first, -7);
    const oldest = addDays(first, -7 * (all.weeks - 1));
    const ownWeeks = new Set([...own].map(mondayOf));
    for (const day of new Set(importedDays)) {
      if (day > today || own.has(day) || mondayOf(day) < oldest) continue;
      imported.days++;
    }
    for (let i = 0; i < all.weeks; i++) if (!ownWeeks.has(addDays(first, -7 * i))) imported.weeks++;
  }
  return { ...all, imported };
}

/** The streak's length in weeks (the phone widgets and badges still count weeks). */
export function trainingWeekStreak(workoutDays: readonly string[], today: string): number {
  return trainingStreak(workoutDays, today).weeks;
}

/**
 * Spec 046: this week's training on a portal, Monday to Sunday like the count and the streak beside
 * it (LP-362): the minutes trained each day (all of that day's workouts), for the week chart. Days
 * after today are marked `upcoming`.
 */
export function portalTrainingWeek(today: string, sessions: readonly { day: string; durationSeconds: number }[]): PortalTrainingDay[] {
  const monday = mondayOf(today);
  return Array.from({ length: 7 }, (_, i) => {
    const day = addDays(monday, i);
    if (day > today) return { day, minutes: 0, upcoming: true };
    const seconds = sessions.filter((row) => row.day === day).reduce((sum, row) => sum + row.durationSeconds, 0);
    return { day, minutes: Math.round(seconds / 60) };
  });
}

/**
 * LP-153: which Health workouts from other apps are really one of ours. A Health workout that
 * overlaps one of our workouts for more than half of its own time is the same workout (the Watch's
 * Workout app running while it was logged here): it is attached to ours (its energy shown there)
 * instead of listed again. Everything else is a workout of its own, from another app. Pure.
 */
export function mergeExternalWorkouts<
  S extends { id: string; startedAt: string; endedAt?: string; durationSeconds?: number },
  E extends { startedAt: string; endedAt: string },
>(sessions: readonly S[], externals: readonly E[]): { attached: Map<string, E[]>; standalone: E[] } {
  const attached = new Map<string, E[]>();
  const standalone: E[] = [];
  const spans = sessions.map((session) => {
    const start = Date.parse(session.startedAt);
    const end = session.endedAt ? Date.parse(session.endedAt) : start + (session.durationSeconds ?? 0) * 1000;
    return { id: session.id, start, end };
  });
  for (const external of externals) {
    const start = Date.parse(external.startedAt);
    const end = Date.parse(external.endedAt);
    const length = Math.max(1, end - start);
    let best: { id: string; overlap: number } | null = null;
    for (const span of spans) {
      const overlap = Math.min(end, span.end) - Math.max(start, span.start);
      if (overlap > length / 2 && (!best || overlap > best.overlap)) best = { id: span.id, overlap };
    }
    if (best) attached.set(best.id, [...(attached.get(best.id) ?? []), external]);
    else standalone.push(external);
  }
  return { attached, standalone };
}

/**
 * LP-476, LP-480: the day from which the plan's next workout is shown in place of the record (Home's
 * card, the small widget): shown when `today >= due`. With no training days, the day after the last
 * workout (or today, before any): the record only on the day it was set. With training days (ISO
 * weekdays, 1 Monday … 7 Sunday), the first of them after the last workout and not before today, so
 * a training day not yet trained shows it, a day off does not, and a missed day carries over to the
 * next training day (the workouts rotate, nothing is skipped).
 */
export function nextWorkoutDue(workoutDays: readonly string[], today: string, trainingDays?: readonly number[]): string {
  const last = workoutDays.filter((day) => day <= today).sort().pop();
  const after = last ? addDays(last, 1) : today;
  const days = (trainingDays ?? []).filter((day) => day >= 1 && day <= 7);
  if (!days.length) return after;
  const from = after > today ? after : today;
  for (let ahead = 0; ahead < 7; ahead += 1) {
    const day = addDays(from, ahead);
    if (days.includes(isoWeekday(day))) return day;
  }
  return from;
}

const WEEKDAY_SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
/** LP-480: a plan's training days in words, "Mon, Wed, Fri" (ISO weekdays, 1 Monday … 7 Sunday). */
export function trainingDaysText(days: readonly number[]): string {
  return days.length === 7 ? 'Every day' : days.map((day) => WEEKDAY_SHORT[day - 1]).join(', ');
}

/** 1 Monday … 7 Sunday. */
function isoWeekday(day: string): number {
  return ((weekdayOf(day) + 6) % 7) + 1;
}
