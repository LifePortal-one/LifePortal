import {
  PLAN_LIMITS,
  PLAN_ROTATIONS,
  PLAN_TARGET_TYPES,
  SET_VALUE_FIELDS,
  type Measure,
  type PlanInput,
  type PlanTarget,
  type PlanUse,
  type PlannedExercise,
  type SetType,
  type SetValues,
  type WeightUnit,
} from '@life-portal/shared-types';
import { addDays, diffDays, formatDay } from './dates';
import { SET_LIMITS, setFieldsFor } from './training';
import { formatDistance, formatDuration, formatWeight } from './training-format';
import { isSupersetKey } from './training-workout';

/**
 * Workout plans (spec 023): checking a plan, describing a target, and what a started plan
 * workout suggests. Pure: no clock, no Mongo. See `docs/modules/training.md`.
 */

// ------------------------------------------------------------------ validation

const FIELD_LABELS: Record<(typeof SET_VALUE_FIELDS)[number], string> = {
  reps: 'Reps',
  weightGrams: 'Weight',
  assistGrams: 'Assistance',
  durationSeconds: 'Time',
  distanceMeters: 'Distance',
};

const REP_MEASURES: readonly Measure[] = ['weight_reps', 'bodyweight_reps', 'assisted_reps'];

const isWhole = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value);

/**
 * One target set against its exercise's measure. A target carries the same fields as a set
 * (`setFieldsFor`), but less is required: a plan may leave the weight to the person. Reps are
 * required for rep measures, time for timed ones, and distance or time for distance ones.
 * Returns a message for the person, or `null` when valid.
 */
export function validatePlanTarget(measure: Measure, target: PlanTarget): string | null {
  if (!(PLAN_TARGET_TYPES as readonly string[]).includes(target.type)) {
    return 'A planned set is a warm-up or a working set.';
  }
  const rule = setFieldsFor(measure);
  for (const field of SET_VALUE_FIELDS) {
    const value = target[field];
    if (value === undefined || value === null) continue;
    if (!rule.allowed.includes(field)) return `${FIELD_LABELS[field]} does not apply to this exercise.`;
    if (!isWhole(value)) return `${FIELD_LABELS[field]} must be a whole number.`;
    const { min, max } = SET_LIMITS[field];
    if (value < min || value > max) return `${FIELD_LABELS[field]} must be between ${min} and ${max}.`;
  }
  if (measure === 'bodyweight_reps' && target.weightGrams && target.assistGrams) {
    return 'Use added weight or assistance, not both.';
  }
  if (REP_MEASURES.includes(measure) && target.reps == null) return 'Reps are required.';
  if (measure === 'duration' && target.durationSeconds == null) return 'Time is required.';
  if (measure === 'distance_duration' && target.distanceMeters == null && target.durationSeconds == null) {
    return 'A distance or a time is required.';
  }
  if (target.repsMax != null) {
    if (target.reps == null) return 'A rep range needs its lower end.';
    if (!isWhole(target.repsMax) || target.repsMax > SET_LIMITS.reps.max) {
      return `The top of the rep range must be a whole number up to ${SET_LIMITS.reps.max}.`;
    }
    if (target.repsMax <= target.reps) return 'The top of the rep range must be above its lower end.';
  }
  return null;
}

export interface PlanProblem {
  /** Where, e.g. `workouts.1.exercises.0.targets.2`. */
  path: string;
  message: string;
}

/**
 * A whole plan against `PLAN_LIMITS` and each target against its exercise's measure.
 * `measureOf` answers `undefined` for an exercise the caller may not use. An empty list is valid.
 */
export function validatePlan(
  plan: PlanInput,
  measureOf: (exerciseId: string) => Measure | undefined,
): PlanProblem[] {
  const problems: PlanProblem[] = [];
  const push = (path: string, message: string) => problems.push({ path, message });
  const name = plan.name?.trim() ?? '';
  if (!name) push('name', 'The plan needs a name.');
  else if (name.length > PLAN_LIMITS.name) push('name', `A plan name is at most ${PLAN_LIMITS.name} characters.`);
  if ((plan.description?.length ?? 0) > PLAN_LIMITS.description) {
    push('description', `A description is at most ${PLAN_LIMITS.description} characters.`);
  }
  if (plan.workouts.length > PLAN_LIMITS.workouts) {
    push('workouts', `A plan has at most ${PLAN_LIMITS.workouts} workouts.`);
  }
  plan.workouts.forEach((workout, w) => {
    const at = `workouts.${w}`;
    const workoutName = workout.name?.trim() ?? '';
    if (!workoutName) push(`${at}.name`, 'Each workout needs a name.');
    else if (workoutName.length > PLAN_LIMITS.name) {
      push(`${at}.name`, `A workout name is at most ${PLAN_LIMITS.name} characters.`);
    }
    if (workout.exercises.length > PLAN_LIMITS.exercises) {
      push(`${at}.exercises`, `A workout has at most ${PLAN_LIMITS.exercises} exercises.`);
    }
    workout.exercises.forEach((exercise, e) => {
      const ex = `${at}.exercises.${e}`;
      const measure = measureOf(exercise.exerciseId);
      if (!measure) {
        push(`${ex}.exerciseId`, 'That exercise is not available.');
        return;
      }
      if (exercise.restSeconds != null && (!isWhole(exercise.restSeconds) || exercise.restSeconds < 0 || exercise.restSeconds > PLAN_LIMITS.restMax)) {
        push(`${ex}.restSeconds`, `Rest is between 0 and ${PLAN_LIMITS.restMax} seconds.`);
      }
      if (exercise.superset != null && !isSupersetKey(exercise.superset)) {
        push(`${ex}.superset`, 'A superset key is letters, digits, - and _.');
      }
      if ((exercise.note?.length ?? 0) > PLAN_LIMITS.note) {
        push(`${ex}.note`, `A note is at most ${PLAN_LIMITS.note} characters.`);
      }
      if (exercise.targets.length < PLAN_LIMITS.targetsMin || exercise.targets.length > PLAN_LIMITS.targetsMax) {
        push(`${ex}.targets`, `An exercise has ${PLAN_LIMITS.targetsMin} to ${PLAN_LIMITS.targetsMax} planned sets.`);
      }
      exercise.targets.forEach((target, t) => {
        const problem = validatePlanTarget(measure, target);
        if (problem) push(`${ex}.targets.${t}`, problem);
      });
      // Spec 056: alternatives, each a different exercise; another measure brings its own targets.
      const alternatives = exercise.alternatives ?? [];
      if (alternatives.length > PLAN_LIMITS.alternatives) {
        push(`${ex}.alternatives`, `A slot has at most ${PLAN_LIMITS.alternatives} alternatives.`);
      }
      if (exercise.rotation != null && !(PLAN_ROTATIONS as readonly string[]).includes(exercise.rotation)) {
        push(`${ex}.rotation`, 'Rotation is "rotate" or "pick".');
      }
      const seenOptions = new Set([exercise.exerciseId]);
      alternatives.forEach((alternative, a) => {
        const alt = `${ex}.alternatives.${a}`;
        if (seenOptions.has(alternative.exerciseId)) {
          push(`${alt}.exerciseId`, 'An exercise appears once in a slot.');
          return;
        }
        seenOptions.add(alternative.exerciseId);
        if (alternative.restSeconds != null && (!isWhole(alternative.restSeconds) || alternative.restSeconds < 0 || alternative.restSeconds > PLAN_LIMITS.restMax)) {
          push(`${alt}.restSeconds`, `Rest is between 0 and ${PLAN_LIMITS.restMax} seconds.`);
        }
        const altMeasure = measureOf(alternative.exerciseId);
        if (!altMeasure) {
          push(`${alt}.exerciseId`, 'That exercise is not available.');
          return;
        }
        const own = alternative.targets ?? [];
        if (!own.length) {
          if (altMeasure !== measure) push(`${alt}.targets`, 'An alternative measured differently needs its own planned sets.');
          return;
        }
        if (own.length > PLAN_LIMITS.targetsMax) {
          push(`${alt}.targets`, `An exercise has ${PLAN_LIMITS.targetsMin} to ${PLAN_LIMITS.targetsMax} planned sets.`);
        }
        own.forEach((target, t) => {
          const problem = validatePlanTarget(altMeasure, target);
          if (problem) push(`${alt}.targets.${t}`, problem);
        });
      });
    });
  });
  return problems;
}

// ------------------------------------------------------------------ display

/**
 * A target in a few characters: `8–12 reps`, `60 kg × 5`, `+10 kg × 8`, `−20 kg × 6–8`, `0:45`,
 * `1 km in 5:00`; warm-ups are prefixed `Warm-up`. Display only.
 */
export function describeTarget(measure: Measure, target: PlanTarget, unit: WeightUnit = 'kg'): string {
  const reps = target.reps == null ? '' : target.repsMax ? `${target.reps}–${target.repsMax}` : `${target.reps}`;
  const w = (grams: number) => formatWeight(grams, unit);
  // LP-233: `1 rep`, never `1 reps`.
  const repsText = `${reps} ${reps === '1' ? 'rep' : 'reps'}`;
  let text: string;
  switch (measure) {
    case 'weight_reps':
      text = target.weightGrams != null ? `${w(target.weightGrams)} × ${reps}` : repsText;
      break;
    case 'bodyweight_reps':
      text = target.weightGrams
        ? `+${w(target.weightGrams)} × ${reps}`
        : target.assistGrams
          ? `−${w(target.assistGrams)} × ${reps}`
          : repsText;
      break;
    case 'assisted_reps':
      text = target.assistGrams ? `−${w(target.assistGrams)} × ${reps}` : repsText;
      break;
    case 'duration': {
      const time = formatDuration(target.durationSeconds ?? 0);
      text = target.weightGrams ? `${time} with ${w(target.weightGrams)}` : time;
      break;
    }
    case 'distance_duration':
      text =
        target.distanceMeters != null && target.durationSeconds != null
          ? `${formatDistance(target.distanceMeters)} in ${formatDuration(target.durationSeconds)}`
          : target.distanceMeters != null
            ? formatDistance(target.distanceMeters)
            : formatDuration(target.durationSeconds ?? 0);
      break;
  }
  return target.type === 'warmup' ? `Warm-up ${text}` : text;
}

// ------------------------------------------------------------------ a started plan workout

/**
 * The planned sets still to do (research R5): logged sets use up targets in order, whatever was
 * logged. Nothing links a set to a target, so deleting a set brings its target back.
 */
export function openTargets(
  planned: Pick<PlannedExercise, 'targets'> | undefined,
  loggedSetCount: number,
  skipped = false,
): PlanTarget[] {
  if (!planned || skipped) return [];
  return planned.targets.slice(Math.max(loggedSetCount, 0));
}

export interface Prefill {
  type: SetType;
  values: SetValues;
  /** Where the values came from, shown beside the suggestion (principle 6). */
  source: 'last_time' | 'plan';
}

/**
 * What a suggestion's fields start with (research R6, FR-012). From last time when the person
 * did this exercise before: the set at the same position, else that session's last set. Otherwise
 * from the target: the low end of a rep range and any planned weight, assistance, time or
 * distance. Only fields the measure allows are returned. The set type always follows the target.
 */
export function prefillFor(
  measure: Measure,
  target: PlanTarget,
  previousSets: readonly SetValues[] | undefined,
  position: number,
): Prefill {
  const allowed = setFieldsFor(measure).allowed;
  const pick = (source: SetValues): SetValues => {
    const values: SetValues = {};
    for (const field of allowed) {
      const value = source[field];
      if (value !== undefined && value !== null) values[field] = value;
    }
    return values;
  };
  const before = previousSets?.length ? (previousSets[position] ?? previousSets[previousSets.length - 1]) : undefined;
  if (before) return { type: target.type, values: pick(before), source: 'last_time' };
  return { type: target.type, values: pick(target), source: 'plan' };
}

/**
 * Issue #32: how many set rows an exercise in a new workout starts with. Last time wins over the
 * plan, including the count: people repeat what they actually did. The plan's count is used only
 * for an exercise never done before, and an exercise with neither starts with one row.
 */
export function startingRowCount(
  previousSets: readonly unknown[] | undefined,
  targets: readonly PlanTarget[] | undefined,
): number {
  if (previousSets?.length) return previousSets.length;
  if (targets?.length) return targets.length;
  return 1;
}

/**
 * Issue #32: what the row at `position` starts with. With history, the set at the same position
 * last time, type included (a warm-up stays a warm-up), whatever the plan says; a row beyond last
 * time's count gets nothing here (the caller carries the row above down). Without history, the
 * plan's target at that position. Without either, nothing. Only fields the measure allows.
 */
export function startingSet(
  measure: Measure,
  position: number,
  previousSets: readonly (SetValues & { type?: SetType })[] | undefined,
  target: PlanTarget | undefined,
): Prefill | undefined {
  if (previousSets?.length) {
    const before = previousSets[position];
    if (!before) return undefined;
    const values: SetValues = {};
    for (const field of setFieldsFor(measure).allowed) {
      const value = before[field];
      if (value !== undefined && value !== null) values[field] = value;
    }
    return { type: before.type ?? 'working', values, source: 'last_time' };
  }
  return target ? prefillFor(measure, target, undefined, position) : undefined;
}

// ------------------------------------------------------------------ progress (research R8)

/** The part of a session that progress reads. Open sessions count: you are doing it now. */
export interface PlanSessionRef {
  planId: string;
  planWorkoutId: string;
  day: string;
  /** Orders two sessions on one day. */
  startedAt: number;
}

export interface PlanProgress {
  /** The latest day each workout was done, by workout id. Workouts never done are absent. */
  lastDoneDay: Record<string, string>;
  /**
   * The workout chosen as next (LP-521) until the plan is trained again; else the one after the most
   * recently done, wrapping; the first when none was done.
   */
  nextWorkoutId?: string;
}

/** LP-521: the workout a person set as next, and when. An event; what is next stays derived. */
export interface ChosenNext {
  workoutId: string;
  at: number;
}

const newestFirst = (a: PlanSessionRef, b: PlanSessionRef) =>
  a.day === b.day ? b.startedAt - a.startedAt : a.day < b.day ? 1 : -1;

/**
 * Derived on every read from the plan's sessions, never stored (principle III), so a deleted
 * session simply stops counting. A session for a workout no longer in the plan sets no last-done
 * day and is passed over when choosing the next workout.
 */
export function planProgress(workoutIds: readonly string[], sessions: readonly PlanSessionRef[], chosen?: ChosenNext): PlanProgress {
  const lastDoneDay: Record<string, string> = {};
  const known = new Set(workoutIds);
  const ordered = [...sessions].filter((session) => known.has(session.planWorkoutId)).sort(newestFirst);
  for (const session of ordered) lastDoneDay[session.planWorkoutId] ??= session.day;
  if (!workoutIds.length) return { lastDoneDay };
  if (chosen && known.has(chosen.workoutId) && !ordered.some((session) => session.startedAt >= chosen.at)) {
    return { lastDoneDay, nextWorkoutId: chosen.workoutId };
  }
  const latest = ordered[0];
  const nextWorkoutId = latest
    ? workoutIds[(workoutIds.indexOf(latest.planWorkoutId) + 1) % workoutIds.length]
    : workoutIds[0];
  return { lastDoneDay, nextWorkoutId };
}

/**
 * LP-556: the workout that comes after a skipped one, wrapping; nothing when the plan has no other or
 * the skipped one is not in it.
 */
export function workoutAfterSkip(workoutIds: readonly string[], skipped: string): string | undefined {
  const at = workoutIds.indexOf(skipped);
  return at < 0 || workoutIds.length < 2 ? undefined : workoutIds[(at + 1) % workoutIds.length];
}

/**
 * Plans with a session in the `days` up to and including `today`, newest first, one entry per
 * plan, at most `max`. Sessions after `today` (another time zone's tomorrow) still count.
 */
export function recentPlanIds(
  sessions: readonly PlanSessionRef[],
  today: string,
  days = 28,
  max = 3,
): string[] {
  const from = addDays(today, -(days - 1));
  const ids: string[] = [];
  for (const session of [...sessions].sort(newestFirst)) {
    if (session.day < from) break;
    if (!ids.includes(session.planId)) ids.push(session.planId);
    if (ids.length === max) break;
  }
  return ids;
}

/** LP-530: a longer break than this ends a plan's period of use. The same 28 days "recent" means. */
const USE_BREAK_DAYS = 28;
/** A break longer than this also ends it when another plan was trained meanwhile; a one-off does not. */
const SWITCH_BREAK_DAYS = 14;

/**
 * LP-530: when a plan was trained, as periods, newest first. `sessions` are the person's workouts
 * from every plan, so that a switch to another one and back shows as two periods.
 */
export function planUses(planId: string, sessions: readonly PlanSessionRef[]): PlanUse[] {
  const days = sessions.filter((session) => session.planId === planId).map((session) => session.day).sort();
  const others = sessions.filter((session) => session.planId !== planId).map((session) => session.day);
  const uses: PlanUse[] = [];
  for (const day of days) {
    const last = uses[uses.length - 1];
    const gap = last ? diffDays(last.to, day) : 0;
    const ended = gap > USE_BREAK_DAYS || (gap > SWITCH_BREAK_DAYS && others.some((other) => other > last.to && other < day));
    if (last && !ended) {
      last.to = day;
      last.workouts++;
    } else uses.push({ from: day, to: day, workouts: 1 });
  }
  return uses.reverse();
}

/**
 * `Since 3 Nov 2026 · 8 weeks · 21 workouts` for the period still going, else
 * `3 Nov 2026 – 24 Dec 2026 · 8 weeks · 21 workouts`. Weeks are rounded to the nearest.
 */
export function planUseText(use: PlanUse, today: string, current = false): string {
  const going = current && diffDays(use.to, today) <= USE_BREAK_DAYS;
  const end = going && today > use.to ? today : use.to;
  const days = diffDays(use.from, end) + 1;
  const weeks = Math.round(days / 7);
  const long = days < 14 ? `${days} ${days === 1 ? 'day' : 'days'}` : `${weeks} weeks`;
  const when = going ? `Since ${formatDay(use.from)}` : use.from === use.to ? formatDay(use.from) : `${formatDay(use.from)} – ${formatDay(use.to)}`;
  return `${when} · ${long} · ${use.workouts} ${use.workouts === 1 ? 'workout' : 'workouts'}`;
}
