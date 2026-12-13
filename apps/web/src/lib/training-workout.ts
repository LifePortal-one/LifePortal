'use client';

import { extraRows } from './training-drafts';
import { useSyncExternalStore } from 'react';
import { plannedSetCount, restAfter, startingRowCount, supersetRuns, workoutFocus, type FocusExercise, type SupersetPlace } from '@life-portal/shared-domain';
import type { PlanDetail, PlanInput, SessionDetail, SessionExercise } from '@life-portal/shared-types';

/**
 * Spec 025 on the web side: what an open workout is focused on, and the rest after a set. All of
 * it is derived from the session and the sets still being sent; nothing here is stored, except
 * the rest timer's skip and ±15 s, which live in memory for the current rest only.
 */

export interface SessionFocus {
  doneIds: Set<string>;
  currentId?: string;
  current?: SessionExercise;
  /** The exercise of the most recent set, sent or still waiting. */
  lastId?: string;
  /** Seconds to rest after that set; 0 mid-way through a superset round. */
  restSeconds: number;
  supersets: Map<string, SupersetPlace>;
}

/**
 * How many sets make an exercise done (issue #32): the rows it has. That is as many as it started
 * with (last time's count when there is history, else the plan's, else one) plus the rows the
 * person added in this workout, or minus the ones they removed. The rows are the plan: adding a
 * fourth set to a three-set exercise makes it a four-set exercise, and an exercise added during
 * the workout with three rows is a three-set exercise, done at three.
 *
 * The added rows are the set table's draft (`training-drafts.ts`). A caller that shows this must
 * re-render when drafts change: `useDraftsVersion()`.
 */
export const setGoal = (exercise: SessionExercise): number =>
  Math.max(0, startingRowCount(exercise.previous?.sets, exercise.planned?.targets) + extraRows(exercise.sessionId, exercise.id));

/**
 * LP-232: planned sets done and still open in a workout, the one count the progress bar and the
 * finish sheet both show. Like `setGoal`, re-render on `useDraftsVersion()`.
 */
export const sessionPlannedSets = (session: Pick<SessionDetail, 'exercises'>) =>
  plannedSetCount(
    session.exercises.map((exercise) => ({ skipped: exercise.skipped, targetCount: setGoal(exercise), logged: exercise.sets.length })),
  );

/** The rest an exercise asks for: chosen in this workout, else the plan's. Absent: the default. */
export const exerciseRest = (exercise: SessionExercise): number | undefined =>
  exercise.restSeconds ?? exercise.planned?.restSeconds;

export function sessionFocus(
  session: SessionDetail,
  pending: readonly { workoutExerciseId: string }[],
  defaultRestSeconds: number,
): SessionFocus {
  const waiting = new Map<string, number>();
  for (const item of pending) waiting.set(item.workoutExerciseId, (waiting.get(item.workoutExerciseId) ?? 0) + 1);
  const items: FocusExercise[] = session.exercises.map((exercise) => ({
    id: exercise.id,
    superset: exercise.superset,
    skipped: exercise.skipped,
    targetCount: setGoal(exercise),
    logged: exercise.sets.length + (waiting.get(exercise.id) ?? 0),
    restSeconds: exerciseRest(exercise),
  }));
  const lastId = pending.length
    ? pending[pending.length - 1].workoutExerciseId
    : session.lastSetAt
      ? session.exercises.find((exercise) => exercise.sets.some((set) => set.loggedAt === session.lastSetAt))?.id
      : undefined;
  const focus = workoutFocus(items, lastId);
  return {
    ...focus,
    current: session.exercises.find((exercise) => exercise.id === focus.currentId),
    lastId,
    restSeconds: restAfter(items, lastId, focus.currentId, defaultRestSeconds),
    supersets: supersetRuns(session.exercises),
  };
}

/**
 * The two lines of the bar under the header. With nothing left to do a workout is ready to finish,
 * but one without any exercise has only just begun (LP-398). The detail is one cut-off line beside
 * the rest countdown, so what matters comes first and a long plan name is what gives way (LP-401).
 */
export function workoutBarLines(
  session: Pick<SessionDetail, 'isStale' | 'plan'> & { exercises: readonly unknown[] },
  currentName: string | undefined,
): { title: string; detail: string } {
  const planned = session.plan?.workoutName;
  const name = planned ?? 'Workout in progress';
  if (!session.exercises.length) return { title: session.isStale ? 'Unfinished workout' : name, detail: 'No exercises yet' };
  return {
    title: session.isStale ? 'Unfinished workout' : (currentName ?? 'Ready to finish'),
    detail: currentName ? name : planned ? `Every exercise done · ${planned}` : 'Every exercise done',
  };
}

// ------------------------------------------------------------------ the current rest

interface RestState {
  /** The `lastSetAt` the state belongs to; a new set starts a fresh rest. */
  since?: string;
  skipped: boolean;
  addSeconds: number;
}

let restState: RestState = { skipped: false, addSeconds: 0 };
const listeners = new Set<() => void>();

function setRest(since: string, change: (state: RestState) => Partial<RestState>) {
  const base = restState.since === since ? restState : { since, skipped: false, addSeconds: 0 };
  restState = { ...base, ...change(base) };
  listeners.forEach((listener) => listener());
}

/** Skip and ±15 s for the rest after the set logged at `since`, shared by the timer and the pinned bar. */
export function useRestControls(since: string | undefined) {
  const state = useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => restState,
    () => restState,
  );
  const mine = since && state.since === since ? state : { skipped: false, addSeconds: 0 };
  return {
    skipped: mine.skipped,
    addSeconds: mine.addSeconds,
    skip: () => since && setRest(since, () => ({ skipped: true })),
    adjust: (by: number) => since && setRest(since, (current) => ({ addSeconds: current.addSeconds + by })),
  };
}

/**
 * Seconds of rest left (negative once over), or `undefined` when there is no rest to show: no
 * set, no rest, skipped, or more than a minute past the end.
 */
export function restLeft(
  since: string | undefined,
  seconds: number,
  controls: { skipped: boolean; addSeconds: number },
  now: number,
): number | undefined {
  if (!since || controls.skipped) return undefined;
  const total = seconds + controls.addSeconds;
  if (total <= 0) return undefined;
  const elapsed = Math.floor((now - Date.parse(since)) / 1000);
  if (elapsed < 0 || elapsed > total + 60) return undefined;
  return total - elapsed;
}

// ------------------------------------------------------------------ plans

/** A plan as it would be sent back whole by `PUT /plans/:id`, keeping every id. */
export function planInputOf(plan: PlanDetail): PlanInput {
  return {
    name: plan.name,
    ...(plan.description ? { description: plan.description } : {}),
    workouts: plan.workouts.map((workout) => ({
      id: workout.id,
      // Issue #15: a save over a newer edit of this day answers 409 instead of undoing it.
      revision: workout.revision,
      name: workout.name,
      exercises: workout.exercises.map((exercise) => ({
        id: exercise.id,
        exerciseId: exercise.exerciseId,
        ...(exercise.restSeconds != null ? { restSeconds: exercise.restSeconds } : {}),
        ...(exercise.note ? { note: exercise.note } : {}),
        ...(exercise.superset ? { superset: exercise.superset } : {}),
        targets: exercise.targets,
        // Spec 056: sent back with the rest, or saving a change elsewhere would drop them.
        ...(exercise.alternatives?.length
          ? {
              alternatives: exercise.alternatives.map((alternative) => ({
                exerciseId: alternative.exerciseId,
                ...(alternative.targets?.length ? { targets: alternative.targets } : {}),
                ...(alternative.restSeconds != null ? { restSeconds: alternative.restSeconds } : {}),
              })),
              rotation: exercise.rotation ?? 'rotate',
            }
          : {}),
      })),
    })),
  };
}

// ------------------------------------------------------------------ the pinned workout bar

let workoutOnScreen = false;
const screenListeners = new Set<() => void>();

/** Set by the Training page while its Workout tab is showing: the pinned bar then hides itself. */
export function setWorkoutOnScreen(value: boolean) {
  if (workoutOnScreen === value) return;
  workoutOnScreen = value;
  screenListeners.forEach((listener) => listener());
}

export function useWorkoutOnScreen(): boolean {
  return useSyncExternalStore(
    (listener) => {
      screenListeners.add(listener);
      return () => screenListeners.delete(listener);
    },
    () => workoutOnScreen,
    () => false,
  );
}

/** Asks an already-open Training page to show its Workout tab (the bar's tap on `/training`). */
export const OPEN_WORKOUT_EVENT = 'training:open-workout';

/**
 * LP-120: open Training on its Plans tab at the plan in the address (`/training?plan=<id>`). The
 * Training page stays mounted (a tab root), so a link alone would not change its tab.
 */
export const OPEN_PLAN_EVENT = 'lp:open-training-plan';
/**
 * LP-143: the phone's workout widget's Start opens `/training?start=<planId>.<planWorkoutId>`.
 * The shell turns it into a one-time request (`requestWidgetStart`) and opens plain `/training`;
 * the Training page takes the request once (`takeWidgetStart`) and starts that workout, as Home's
 * Play does. Never read from the address: the router keeps it, and reading it again would start
 * a new workout right after one is discarded.
 */
export const WIDGET_START_EVENT = 'lp:widget-start-workout';
let pendingStart: { planId: string; planWorkoutId: string } | null = null;
export function requestWidgetStart(from: { planId: string; planWorkoutId: string }): void {
  pendingStart = from;
  window.dispatchEvent(new Event(WIDGET_START_EVENT));
}
export function takeWidgetStart(): { planId: string; planWorkoutId: string } | null {
  const from = pendingStart;
  pendingStart = null;
  return from;
}
export function widgetStartFrom(search: string): { planId: string; planWorkoutId: string } | null {
  const [planId, planWorkoutId] = (new URLSearchParams(search).get('start') ?? '').split('.');
  return planId && planWorkoutId && /^[a-z0-9-]{6,64}$/i.test(planId) && /^[a-z0-9-]{6,64}$/i.test(planWorkoutId) ? { planId, planWorkoutId } : null;
}
export function openTrainingPlan(push: (path: string) => void, planId: string): void {
  push(`/training?plan=${planId}`);
  // After the address has changed, so the Plans screen reads the plan from it.
  window.setTimeout(() => window.dispatchEvent(new Event(OPEN_PLAN_EVENT)), 50);
}
