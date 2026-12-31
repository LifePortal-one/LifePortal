'use client';

import clsx from 'clsx';
import { useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Dumbbell,
  History as HistoryIcon,
  Layers,
  Link2,
  Play,
  Plus,
  Repeat,
  SkipForward,
  Timer,
  Trash2,
  Unlink,
  Pause,
} from 'lucide-react';
import type {
  ExerciseListItem,
  SessionDetail,
  SessionExercise,
  WorkoutSet,
} from '@life-portal/shared-types';
import {
  formatDay,
  linkWithNext,
  setFieldsFor,
  unlinkFromNext,
  type SupersetPlace,
  isPaused,
  workoutElapsedSeconds,
} from '@life-portal/shared-domain';
import { ErrorNote, Modal, Spinner, Textarea } from '../ui';
import { Collapsible } from '../collapsible';
import { useScrollAnchor } from '../../lib/scroll-anchor';
import { useScrollToCurrentOnEntry } from '../../lib/workout-entry-scroll';
import { ApiError } from '../../lib/api';
import { useApi } from '../../lib/hooks';
import {
  describeOneRepMax,
  describeSet,
  formatDuration,
  humanise,
  useTrainingProfile,
  useWeightUnit,
  useWorkoutDay,
} from '../../lib/training';
import {
  discardRefusedTraining,
  hasUnsyncedWrites,
  OFFLINE_EXERCISES_KEY,
  optionAsExercise,
  trainingWrites,
  useCurrentSession,
  useTrainingSync,
  useTrainingWrites,
} from '../../lib/training-offline';
import { ExerciseDetail, type ExerciseDetailTab } from './exercise-detail';
import { ExerciseSearch } from './exercise-picker';
import { SuggestedPlans, useCurrentPlan } from './plan-suggestions';
import { GROUP_STYLES, exerciseGroup, usePlanStyle } from '../../lib/training-colors';
import { ExerciseTile } from './exercise-tile';
import { RestTimer } from './rest-timer';
import { RestEditor } from './rest-editor';
import { exerciseRest, sessionFocus, sessionPlannedSets, setGoal } from '../../lib/training-workout';
import { useDraftsVersion } from '../../lib/training-drafts';
import { SetForm, type SetFormValue } from './set-row';
import { SetTable } from './set-table';
import { PlanDayUpdate } from './plan-day-update';
import { SaveWorkoutToPlan } from './save-to-plan';
import { FinishSheet } from './finish-sheet';
import { WorkoutRecapView } from './workout-recap';
import { WorkoutPhotoPanel } from './workout-photo';
import type { AfterFinish } from '../../lib/after-finish';

const message = (error: unknown) =>
  error instanceof ApiError ? error.message : 'Could not reach the server. Try again.';

/** Ticks once a second while `active`, for the workout clock. Display only. */
function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

/** The Workout tab: the open session, or a way to start one. */
export function CurrentWorkout({ onBrowsePlans }: { onBrowsePlans?: () => void }) {
  const { data, error, isLoading } = useCurrentSession();
  // Spec 028: keeps the exercises a workout may need (own, recent, in plans) on the device, so the
  // picker and a plan started offline have them even if the picker was never opened online.
  useApi(OFFLINE_EXERCISES_KEY, { shouldRetryOnError: false, revalidateOnFocus: false });
  const workoutDay = useWorkoutDay();
  // LP-557: with a plan's next workout shown above, this card offers only the empty workout.
  const followingPlan = Boolean(useCurrentPlan()?.nextWorkout);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);
  // Issue #25: the recap outlives the workout's screen, which goes back to "Ready" once finished.
  const [recap, setRecap] = useState<{ session: SessionDetail; after?: AfterFinish } | null>(null);
  const recapView = recap && <WorkoutRecapView session={recap.session} after={recap.after} celebrate onClose={() => setRecap(null)} />;

  const start = async () => {
    setStarting(true);
    setStartError(null);
    try {
      // Spec 028: stored on the device and shown at once; sent when there is a connection.
      await trainingWrites.start(workoutDay());
    } catch (caught) {
      setStartError(message(caught));
    } finally {
      setStarting(false);
    }
  };

  if (isLoading) return <Spinner />;
  if (error) return <ErrorNote message={(error as Error).message} />;
  if (!data) {
    return (
      <div className="space-y-4">
        {/* First: the next workout from a plan in use is the likeliest start. Nothing without one. */}
        <SuggestedPlans />
        <section className="card relative overflow-hidden p-5">
          <div aria-hidden className="pointer-events-none absolute -right-12 -top-12 h-36 w-36 rounded-full bg-train-legs/10" />
          <div className="relative flex items-center gap-4">
            <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-train-legs-solid to-train-pull-solid text-white shadow-lg shadow-train-legs-solid/30">
              <Dumbbell className="h-7 w-7" />
            </span>
            <div className="min-w-0">
              <p className="text-base font-bold">Ready when you are</p>
              <p className="text-xs text-ink-faint">
                {followingPlan
                  ? 'Or start an empty workout and add exercises as you go.'
                  : 'Start empty and add exercises as you go, or follow a plan.'}
              </p>
            </div>
          </div>
          <div className="relative mt-4 grid grid-cols-2 gap-2">
            <button
              type="button"
              data-haptic className="inline-flex min-h-[2.75rem] items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-train-legs-solid to-train-pull-solid px-3 text-sm font-semibold text-white shadow transition-opacity hover:opacity-90 disabled:opacity-60"
              disabled={starting}
              onClick={() => void start()}
            >
              <Play className="h-4 w-4" /> {starting ? 'Starting…' : 'Start empty'}
            </button>
            {onBrowsePlans && (
              <button type="button" className="btn-ghost min-h-[2.75rem] justify-center rounded-xl" onClick={onBrowsePlans}>
                <ClipboardList className="h-4 w-4" /> {followingPlan ? 'Change plan' : 'Choose a plan'}
              </button>
            )}
          </div>
          {startError && <div className="relative mt-3"><ErrorNote message={startError} /></div>}
        </section>
        {recapView}
      </div>
    );
  }
  return (
    <>
      <WorkoutSession session={data} onFinished={(session, after) => setRecap({ session, after })} />
      {recapView}
    </>
  );
}

/**
 * One session, open or finished: exercises in order, their sets as a table to tick off, and
 * the session's own controls. Finished sessions stay editable (spec 020, story 1 #5).
 */
export function WorkoutSession({
  session,
  onGone,
  onFinished,
}: {
  session: SessionDetail;
  onGone?: () => void;
  /** Issue #25: the workout as it was finished, for its recap; LP-116: with the photo and post asked for. */
  onFinished?: (session: SessionDetail, after?: AfterFinish) => void;
}) {
  const open = session.status === 'open';
  const now = useNow(open);
  const planStyle = usePlanStyle(session.plan?.planId);
  const profile = useTrainingProfile();
  const sync = useTrainingSync();
  const writes = useTrainingWrites();
  const unsynced = hasUnsyncedWrites(writes, session.id);
  const list = useRef<HTMLDivElement>(null);
  useScrollAnchor(list);
  // Issue #32: entering the open workout brings its first unfinished exercise into view.
  useScrollToCurrentOnEntry(list, open);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notes, setNotes] = useState(session.notes ?? '');
  const [finishing, setFinishing] = useState(false);
  const [showRecap, setShowRecap] = useState(false);
  useEffect(() => setNotes(session.notes ?? ''), [session.notes]);

  const run = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      // Spec 028: a write resolves once it is kept on the device; the server's answer (or
      // refusal) arrives through the outbox and shows in the sync sheet.
      await fn();
      return true;
    } catch (caught) {
      setError(message(caught));
      return false;
    } finally {
      setBusy(false);
    }
  };

  /** One step (#14): the exercise names its equipment, so there is no "which machine?". */
  const addExercise = async (exercise: ExerciseListItem) => {
    setPicking(false);
    await run(() => trainingWrites.addExercise(session.id, exercise));
  };

  const discard = async () => {
    if (!window.confirm('Discard this workout and every set in it?')) return;
    if (await run(() => trainingWrites.remove(session.id))) onGone?.();
  };

  const finish = async (at: 'now' | 'lastSet' = 'now') => {
    // Nothing was logged: offer to throw it away rather than keep an empty workout (the server
    // refuses to finish one). Sets still waiting to be sent count: they are in `session`.
    if (!session.exercises.some((exercise) => exercise.sets.length)) {
      await discard();
      return;
    }
    // Issue #25: finishing now is reviewed and confirmed in the finish sheet. A workout left open
    // by mistake is finished at its last set at once, as before.
    if (at === 'now') {
      setFinishing(true);
      return;
    }
    if (await run(() => trainingWrites.finish(session, at))) onFinished?.(finishedCopy(session, session.lastSetAt));
  };

  const saveNotes = () => {
    if (notes === (session.notes ?? '')) return;
    void run(() => trainingWrites.patchSession(session, { notes }));
  };

  const move = (index: number, by: -1 | 1) => {
    const ids = session.exercises.map((exercise) => exercise.id);
    const [moved] = ids.splice(index, 1);
    ids.splice(index + by, 0, moved);
    void run(() => trainingWrites.reorder(session.id, ids));
  };

  // Spec 025: which exercise is done and which is current, and the rest after the last set (the
  // exercise's own rest, 0 mid-way through a superset round). Derived on every render.
  // Adding or removing a set row changes how many sets make an exercise done.
  useDraftsVersion();
  const focus = sessionFocus(session, [], profile.defaultRestSeconds);
  const upNext = focus.current && focus.current.id !== focus.lastId ? focus.current.snapshot.name : undefined;

  /** Spec 025: links or splits a superset; saves only the exercises whose key changed. */
  const relink = (index: number, link: boolean) => {
    const keys = session.exercises.map((exercise) => exercise.superset);
    const makeKey = () => crypto.randomUUID().slice(0, 8);
    const changed = link ? linkWithNext(keys, index, makeKey) : unlinkFromNext(keys, index, makeKey);
    void run(async () => {
      for (const [i, exercise] of session.exercises.entries()) {
        if (changed[i] === exercise.superset) continue;
        await trainingWrites.patchExercise(session.id, exercise, { superset: changed[i] ?? null });
      }
    });
  };

  // Paused time does not count, and the clock stands still while paused.
  const elapsed = open ? workoutElapsedSeconds(session, now) : session.durationSeconds;
  const paused = open && isPaused(session.pauses);

  // Sets done over sets planned (spec 024): the planned sets are the rows each exercise has
  // (`setGoal`), so a row added is a set planned. Skipped exercises are left out, and sets beyond
  // the rows do not overfill the bar. The finish sheet counts the same way (LP-232).
  const { total: plannedTotal, done: plannedDone } = sessionPlannedSets(session);
  const setCount = session.exercises.reduce((sum, exercise) => sum + exercise.sets.length, 0);

  return (
    // Native scroll anchoring is off here: useScrollAnchor does it the same in every browser (#24).
    <div ref={list} className="space-y-4 [overflow-anchor:none]">
      <section className="card overflow-hidden p-0">
        <div className={clsx('relative bg-gradient-to-br p-4 text-white', planStyle.gradient)}>
          <div aria-hidden className="pointer-events-none absolute -right-10 -top-14 h-40 w-40 rounded-full bg-white/10" />
          <div className="relative flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-white/80">
                {open ? (paused ? 'Paused' : 'In progress') : 'Finished'} · {formatDay(session.day)}
              </p>
              <h2 className="line-clamp-2 break-words text-lg font-bold leading-snug">
                {session.plan ? session.plan.workoutName : open ? 'Workout' : `Workout · ${formatDay(session.day)}`}
              </h2>
              {session.plan && <p className="truncate text-sm text-white/85">{session.plan.planName}</p>}
            </div>
            {open ? (
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  data-haptic className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/20 text-white transition-colors hover:bg-white/30"
                  aria-label={paused ? 'Resume workout' : 'Pause workout'}
                  title={paused ? 'Resume' : 'Pause'}
                  onClick={() => void (paused ? trainingWrites.resume(session.id) : trainingWrites.pause(session.id))}
                >
                  {paused ? <Play className="h-4 w-4" /> : <Pause className="h-4 w-4" />}
                </button>
                <button
                  type="button"
                  data-haptic className="rounded-xl bg-white px-4 py-2 text-sm font-bold text-slate-900 shadow transition-colors hover:bg-white/90 disabled:opacity-60"
                  disabled={busy}
                  onClick={() => void finish('now')}
                >
                  Finish
                </button>
              </div>
            ) : (
              <button
                type="button"
                data-press className="shrink-0 rounded-xl bg-white/20 px-3 py-2 text-sm font-semibold text-white transition-colors hover:bg-white/30"
                onClick={() => setShowRecap(true)}
              >
                Summary
              </button>
            )}
          </div>
          <div className="relative mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm font-medium tabular-nums">
            <span className="flex items-center gap-1.5">
              {paused ? <Pause className="h-4 w-4 text-white/80" /> : <Timer className="h-4 w-4 text-white/80" />} {formatDuration(elapsed)}
            </span>
            <span className="flex items-center gap-1.5">
              <Layers className="h-4 w-4 text-white/80" /> {setCount} {setCount === 1 ? 'set' : 'sets'}
            </span>
            <span className="flex items-center gap-1.5">
              <Dumbbell className="h-4 w-4 text-white/80" /> {session.exercises.length}{' '}
              {session.exercises.length === 1 ? 'exercise' : 'exercises'}
            </span>
          </div>
          {plannedTotal > 0 && (
            <div className="relative mt-3">
              <div
                className="h-2 overflow-hidden rounded-full bg-white/25"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={plannedTotal}
                aria-valuenow={plannedDone}
                aria-label="Planned sets done"
              >
                <div
                  className="h-full rounded-full bg-white transition-[width] duration-500 motion-reduce:transition-none"
                  style={{ width: `${Math.round((plannedDone / plannedTotal) * 100)}%` }}
                />
              </div>
              <p className="mt-1 text-[11px] text-white/80">
                {plannedDone} of {plannedTotal} planned {plannedTotal === 1 ? 'set' : 'sets'}
              </p>
            </div>
          )}
        </div>
        <div className="space-y-3 p-4">
          {!open && <WorkoutPhotoPanel session={session} />}
          {session.isStale && (
            <div className="space-y-2 rounded-lg border border-warning-solid/40 bg-warning-solid/10 p-3 text-sm text-warning">
              <p>This workout has been open for over 12 hours.</p>
              <div className="flex flex-wrap gap-2">
                <button type="button" className="btn-ghost" disabled={busy || !session.lastSetAt} onClick={() => void finish('lastSet')}>
                  Finish at last set
                </button>
                <button type="button" className="btn-danger" disabled={busy} onClick={() => void discard()}>
                  Discard
                </button>
              </div>
            </div>
          )}
          {sync.offline && (
            <p className="text-xs text-warning">
              No connection: this workout is kept on this device and sent when it is back.
            </p>
          )}
          {/* Spec 028: records, ranks and levels are the server's; sets not yet sent do not count. */}
          {unsynced && (
            <p className="text-xs text-ink-faint">
              Records, ranks and your level update once these changes reach the server.
            </p>
          )}
          {sync.error && (
            <div>
              <ErrorNote message={sync.error} />
              <button
                type="button"
                className="mt-1 text-xs text-ink-faint underline"
                onClick={() => {
                  if (window.confirm('Discard the changes the server did not accept? They are not on the server.')) {
                    void discardRefusedTraining();
                  }
                }}
              >
                Discard changes not accepted
              </button>
            </div>
          )}
          {error && <ErrorNote message={error} />}
          <Textarea
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            onBlur={saveNotes}
            placeholder="Private note · only you see it, in your history"
            rows={2}
            maxLength={2000}
            aria-label="Private workout note"
          />
        </div>
      </section>

      {finishing && (
        <FinishSheet
          session={session}
          elapsedSeconds={elapsed}
          onClose={() => setFinishing(false)}
          onFinished={(finished, after) => {
            setFinishing(false);
            onFinished?.(finishedCopy(finished, new Date().toISOString(), elapsed), after);
          }}
        />
      )}
      {showRecap && <WorkoutRecapView session={session} onClose={() => setShowRecap(false)} />}

      {/* Issue #15: a finished plan workout may offer to update its plan day. Never blocks. */}
      {!open && session.plan && <PlanDayUpdate sessionId={session.id} />}
      {/* One not started from a plan may be saved as a plan workout. */}
      {!open && !session.plan && <SaveWorkoutToPlan sessionId={session.id} />}

      {/* Outside the card, so it can stick while the exercises scroll (see RestTimer). */}
      {open && <RestTimer since={session.lastSetAt} seconds={focus.restSeconds} next={upNext} />}

      {session.exercises.map((exercise, index) => {
        const place = focus.supersets.get(exercise.id);
        const next = session.exercises[index + 1];
        const linked = Boolean(place && next && focus.supersets.get(next.id)?.ids === place.ids);
        // A finished exercise offers no superset control, and finished ones stack close together.
        const done = open && focus.doneIds.has(exercise.id);
        const previous = session.exercises[index - 1];
        const afterDone = open && !!previous && focus.doneIds.has(previous.id);
        return (
        <div key={exercise.id} className={clsx(afterDone && '!mt-2')}>
        <ExerciseBlock
          session={session}
          exercise={exercise}
          state={!open ? 'idle' : focus.doneIds.has(exercise.id) ? 'done' : focus.currentId === exercise.id ? 'current' : 'idle'}
          superset={place}
          defaultRest={profile.defaultRestSeconds}
          canMoveUp={index > 0}
          canMoveDown={index < session.exercises.length - 1}
          onMove={(by) => move(index, by)}
          onRemove={() => {
            if (window.confirm(`Remove ${exercise.snapshot.name} and its sets from this workout?`)) {
              void run(() => trainingWrites.removeExercise(session.id, exercise));
            }
          }}
          onSkip={(skipped) => void run(() => trainingWrites.patchExercise(session.id, exercise, { skipped }))}
          onSwap={(replacement) => void run(() => trainingWrites.swap(session.id, exercise, replacement))}
          busy={busy}
        />
        {next && !done && (open || linked) && (
          <div className={clsx('flex justify-center', linked ? '-my-1' : 'py-0.5')}>
            {open ? (
              <button
                type="button"
                className={clsx(
                  'inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium transition-colors disabled:opacity-50',
                  linked ? 'text-train-pull hover:bg-train-pull/10' : 'text-ink-faint hover:bg-surface hover:text-ink',
                )}
                disabled={busy}
                onClick={() => relink(index, !linked)}
                aria-label={linked ? `Split the superset after ${exercise.snapshot.name}` : `Superset ${exercise.snapshot.name} with ${next.snapshot.name}`}
              >
                {linked ? <Unlink className="h-3.5 w-3.5" /> : <Link2 className="h-3.5 w-3.5" />}
                {linked ? `Superset ${place?.label}` : 'Superset with next'}
              </button>
            ) : (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-train-pull">
                <Link2 className="h-3.5 w-3.5" /> Superset {place?.label}
              </span>
            )}
          </div>
        )}
        </div>
        );
      })}

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          data-haptic className="inline-flex min-h-[2.75rem] flex-1 items-center justify-center gap-2 rounded-xl border-2 border-dashed border-accent/40 px-4 text-sm font-semibold text-accent transition-colors hover:border-accent hover:bg-accent/5"
          disabled={busy}
          onClick={() => setPicking(true)}
        >
          <Plus className="h-4 w-4" /> Add exercise
        </button>
        {!open && (
          <button type="button" className="btn-danger" disabled={busy} onClick={() => void discard()}>
            <Trash2 className="h-4 w-4" /> Delete workout
          </button>
        )}
      </div>

      <Modal
        open={picking}
        onClose={() => setPicking(false)}
        title="Add exercise"
        wide
      >
        <ExerciseSearch onPick={(exercise) => void addExercise(exercise)} autoFocus />
      </Modal>
    </div>
  );
}

function ExerciseBlock({
  session,
  exercise,
  state,
  superset,
  defaultRest,
  canMoveUp,
  canMoveDown,
  onMove,
  onRemove,
  onSkip,
  onSwap,
  busy,
}: {
  session: SessionDetail;
  exercise: SessionExercise;
  /** Spec 025: done exercises collapse; the current one is marked. Finished workouts are all idle. */
  state: 'done' | 'current' | 'idle';
  superset?: SupersetPlace;
  defaultRest: number;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onMove: (by: -1 | 1) => void;
  onRemove: () => void;
  onSkip: (skipped: boolean) => void;
  onSwap: (exercise: ExerciseListItem) => void;
  busy: boolean;
}) {
  const measure = exercise.snapshot.measure;
  const [editing, setEditing] = useState<{ set: WorkoutSet; remove: () => Promise<void> } | null>(null);
  /** The exercise's details (how it is done, progress, rank, history), opened on a tab. */
  const [detail, setDetail] = useState<ExerciseDetailTab | null>(null);
  const [swapping, setSwapping] = useState(false);
  const [choosingOption, setChoosingOption] = useState(false);
  const options = exercise.planned?.options;
  const optionIndex = Math.max(0, options?.findIndex((option) => option.exerciseId === exercise.exerciseId) ?? 0);
  const [editingRest, setEditingRest] = useState(false);
  /** A done exercise opened again, to look at it or add a set. Stays open until closed. */
  const [expanded, setExpanded] = useState(false);
  const unit = useWeightUnit();
  const estimate = exercise.oneRepMax && describeOneRepMax(exercise.oneRepMax, unit);
  /** A workout logged before #14 may name a machine; it is history, shown but never edited. */
  const machineLabel = [exercise.snapshot.machineName, exercise.snapshot.machineBrand].filter(Boolean).join(' · ');
  const done = exercise.sets.length;
  const fromPlan = Boolean(exercise.planned);
  const canSwap = fromPlan && done === 0 && session.status === 'open';

  // Spec 028: kept on the device and shown as a logged set at once, with the id it will keep.
  const log = (value: SetFormValue) => void trainingWrites.logSet(session.id, exercise, value);

  const group = exerciseGroup(exercise.snapshot.primaryMuscles, measure);
  const style = GROUP_STYLES[group];
  const targetCount = setGoal(exercise);
  const complete = targetCount > 0 && done >= targetCount;
  const iconButton = 'flex h-9 w-9 items-center justify-center rounded-lg text-ink-faint transition-colors hover:bg-surface hover:text-ink disabled:opacity-30 press';
  const isDone = state === 'done';
  const collapsed = isDone && !expanded;
  const rest = exerciseRest(exercise);
  const allSets = exercise.sets;

  return (
    <section
      className={clsx(
        'card border-l-4 p-4 transition-[color,background-color,border-color,box-shadow,padding] duration-200 motion-reduce:transition-none',
        isDone ? 'border-l-success-solid bg-success-solid/[0.06]' : style.edge,
        state === 'current' && 'ring-2 ring-train-pull/60',
        exercise.skipped && 'opacity-70',
        collapsed && 'py-3',
      )}
      aria-current={state === 'current' ? 'step' : undefined}
      data-scroll-anchor
    >
      <header
        className={clsx('flex items-start gap-3', isDone && 'cursor-pointer')}
        onClick={isDone ? () => setExpanded((value) => !value) : undefined}
      >
        {isDone ? (
          <span className={clsx('flex shrink-0 items-center justify-center rounded-xl bg-success-solid text-white shadow-sm', collapsed ? 'h-9 w-9' : 'h-12 w-12')} aria-hidden>
            <Check className="h-5 w-5" />
          </span>
        ) : (
          <ExerciseTile muscles={exercise.snapshot.primaryMuscles} measure={measure} className="h-12 w-12 rounded-xl" />
        )}
        <div className="min-w-0 flex-1">
          <h3 className="flex items-center gap-1.5 text-sm font-bold">
            {superset && (
              <span
                className="shrink-0 rounded-md bg-train-pull-solid px-1.5 py-0.5 text-[11px] font-bold leading-none text-white"
                title={`Superset ${superset.label}, exercise ${superset.position} of ${superset.size}`}
              >
                {superset.label}
                {superset.position}
              </span>
            )}
            <button
              type="button"
              className="truncate text-left underline decoration-ink-faint/50 decoration-dotted underline-offset-4 hover:decoration-ink"
              onClick={(event) => {
                event.stopPropagation();
                setDetail('about');
              }}
              aria-label={`${exercise.snapshot.name}: details, progress and rank`}
            >
              {exercise.snapshot.name}
            </button>
            {/* Spec 056: a slot with alternatives: which option this is, and a tap to switch. */}
            {options && options.length > 1 && (
              <button
                type="button"
                data-press
                className={clsx('shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums', style.tint, style.text)}
                onClick={(event) => {
                  event.stopPropagation();
                  setChoosingOption(true);
                }}
                aria-label={`Option ${optionIndex + 1} of ${options.length}. Switch exercise`}
              >
                {optionIndex + 1} of {options.length}
              </button>
            )}
            {state === 'current' && (
              <span className="shrink-0 rounded-full bg-train-pull-solid px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">
                Now
              </span>
            )}
          </h3>
          {collapsed ? (
            <p className="truncate text-xs text-ink-muted">
              {allSets.map((set) => describeSet(set, measure, unit)).join(', ')}
            </p>
          ) : (
          <p className="truncate text-xs">
            <span className={clsx('font-semibold', style.text)}>
              {exercise.snapshot.primaryMuscles.map(humanise).join(', ') || style.label}
            </span>
            <span className="text-ink-faint"> · {humanise(exercise.snapshot.equipmentType)}</span>
          </p>
          )}
        </div>
        {targetCount > 0 && !exercise.skipped && (
          <span role="img"
            className={clsx(
              'flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold tabular-nums',
              complete ? 'bg-success-solid/15 text-success' : clsx(style.tint, style.text),
            )}
            aria-label={`${Math.min(done, targetCount)} of ${targetCount} planned sets done`}
          >
            {complete && <Check className="h-3.5 w-3.5" />}
            {Math.min(done, targetCount)}/{targetCount}
          </span>
        )}
        {isDone && (
          <span className="-mr-1 flex h-7 w-7 shrink-0 items-center justify-center text-ink-faint" aria-hidden>
            {expanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </span>
        )}
      </header>
      {isDone && (
        <button type="button" className="sr-only" aria-expanded={expanded} onClick={() => setExpanded((value) => !value)}>
          {expanded ? `Collapse ${exercise.snapshot.name}` : `Show ${exercise.snapshot.name} and add sets`}
        </button>
      )}
      <Collapsible open={!collapsed}>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-1">
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
          {machineLabel && <span className="text-xs text-ink-faint">On {machineLabel}</span>}
          <button
            type="button"
            className="inline-flex items-center gap-1 text-xs text-ink-muted underline decoration-dotted underline-offset-2 hover:text-ink"
            onClick={() => setEditingRest(true)}
            disabled={busy}
            aria-label={`Rest after ${exercise.snapshot.name}: ${formatDuration(rest ?? defaultRest)}. Change it`}
          >
            <Timer className="h-3.5 w-3.5" /> Rest {formatDuration(rest ?? defaultRest)}
          </button>
        </div>
        <div className="-mr-2 flex items-center">
          {canSwap && (
            <button type="button" className={iconButton} disabled={busy} onClick={() => setSwapping(true)} aria-label={`Swap ${exercise.snapshot.name}`} title="Swap for another exercise">
              <Repeat className="h-4 w-4" />
            </button>
          )}
          {fromPlan && session.status === 'open' && (
            <button
              type="button"
              className={clsx(iconButton, exercise.skipped && 'text-warning')}
              disabled={busy}
              onClick={() => onSkip(!exercise.skipped)}
              aria-label={exercise.skipped ? `Do ${exercise.snapshot.name} after all` : `Skip ${exercise.snapshot.name}`}
              title={exercise.skipped ? 'Un-skip' : 'Skip'}
            >
              <SkipForward className="h-4 w-4" />
            </button>
          )}
          <button type="button" className={iconButton} onClick={() => setDetail('progress')} aria-label={`${exercise.snapshot.name} progress and history`} title="Progress, rank and history">
            <HistoryIcon className="h-4 w-4" />
          </button>
          <button type="button" className={iconButton} disabled={!canMoveUp || busy} onClick={() => onMove(-1)} aria-label="Move up">
            <ArrowUp className="h-4 w-4" />
          </button>
          <button type="button" className={iconButton} disabled={!canMoveDown || busy} onClick={() => onMove(1)} aria-label="Move down">
            <ArrowDown className="h-4 w-4" />
          </button>
          <button type="button" className={clsx(iconButton, 'hover:text-danger')} disabled={busy} onClick={onRemove} aria-label="Remove exercise">
            <Trash2 className="h-4 w-4" />
          </button>
        </div>
      </div>
      <Modal open={choosingOption} onClose={() => setChoosingOption(false)} title="Switch exercise">
        <div className="space-y-1.5">
          {options?.map((option, index) => {
            const current = option.exerciseId === exercise.exerciseId;
            return (
              <button
                key={option.exerciseId}
                type="button"
                data-haptic
                disabled={current || !canSwap || busy}
                onClick={() => {
                  setChoosingOption(false);
                  void optionAsExercise(option, exercise).then(onSwap);
                }}
                className={clsx(
                  'flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-left text-sm disabled:cursor-default',
                  current ? 'border-accent-solid bg-accent-solid/10 font-semibold' : 'border-border',
                )}
              >
                <span className="truncate">{option.name}</span>
                <span className="shrink-0 text-xs text-ink-faint">{current ? 'now' : `${index + 1} of ${options.length}`}</span>
              </button>
            );
          })}
          {!canSwap && <p className="pt-1 text-xs text-ink-muted">An exercise with logged sets can’t be switched. Add the other one instead.</p>}
        </div>
      </Modal>
      <Modal open={swapping} onClose={() => setSwapping(false)} title={`Swap ${exercise.snapshot.name}`} wide>
        <ExerciseSearch
          autoFocus
          onPick={(replacement) => {
            setSwapping(false);
            onSwap(replacement);
          }}
        />
      </Modal>
      {editingRest && (
        <RestEditor session={session} exercise={exercise} defaultSeconds={defaultRest} onClose={() => setEditingRest(false)} />
      )}
      {exercise.loadNote && <p className="mt-1 text-xs text-ink-faint">Weight: {exercise.loadNote}</p>}
      {/* The rows are the plan's sets; only the plan's note is said here. */}
      {exercise.planned?.note && <p className="mb-2 mt-1 text-xs text-ink-faint">{exercise.planned.note}</p>}
      {exercise.previous && (
        <p className="mb-2 text-xs text-ink-faint">
          Last time ({formatDay(exercise.previous.day)}):{' '}
          {exercise.previous.sets.map((set) => describeSet(set, measure, unit)).join(', ')}
        </p>
      )}
      <SetTable
        exercise={exercise}
        onLog={log}
        onEdit={(set, remove) => setEditing({ set, remove })}
      />
      {estimate && (
        <p className="mt-2 px-2 text-xs">
          <span className="font-medium">{estimate.value}</span>
          <span className="text-ink-faint"> · {estimate.basis}</span>
        </p>
      )}
      {exercise.skipped && (
        <p className="mt-2 text-sm text-ink-faint">
          Skipped.{' '}
          <button type="button" className="underline" disabled={busy} onClick={() => onSkip(false)}>
            Do it after all
          </button>
        </p>
      )}
      </Collapsible>
      {detail && <ExerciseDetail id={exercise.exerciseId} initialTab={detail} onClose={() => setDetail(null)} />}
      {editing && (
        <EditSet sessionId={session.id} set={editing.set} measure={measure} onRemove={editing.remove} onClose={() => setEditing(null)} />
      )}
    </section>
  );
}

function EditSet({
  sessionId,
  set,
  measure,
  onRemove,
  onClose,
}: {
  sessionId: string;
  set: WorkoutSet;
  onRemove: () => Promise<void>;
  measure: SessionExercise['snapshot']['measure'];
  onClose: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const act = async (fn: () => Promise<unknown>) => {
    setPending(true);
    setError(null);
    try {
      await fn();
      onClose();
    } catch (caught) {
      setError(message(caught));
    } finally {
      setPending(false);
    }
  };
  const save = (value: SetFormValue) => {
    // Every field the measure allows is sent, `null` for an emptied one, so clearing works.
    const body: Record<string, unknown> = { type: value.type, rpe: value.rpe ?? null };
    for (const field of setFieldsFor(measure).allowed) body[field] = value[field] ?? null;
    return act(() => trainingWrites.patchSet(sessionId, set, body));
  };
  return (
    <Modal open onClose={onClose} title="Edit set" error={error}>
      <SetForm measure={measure} initial={set} submitLabel="Save" onSubmit={save} pending={pending} />
      <button
        type="button"
        className="btn-danger"
        disabled={pending}
        onClick={() => void act(onRemove)}
      >
        <Trash2 className="h-4 w-4" /> Delete set
      </button>
    </Modal>
  );
}

/** The workout as it is once finished, for its recap before the server's copy arrives (#25). */
function finishedCopy(session: SessionDetail, endedAt: string | undefined, elapsedSeconds?: number): SessionDetail {
  const end = endedAt ?? new Date().toISOString();
  return {
    ...session,
    status: 'finished',
    endedAt: end,
    durationSeconds: elapsedSeconds ?? workoutElapsedSeconds({ ...session, endedAt: end }, Date.parse(end)),
    // Unlogged planned exercises are dropped on finish, as the server does.
    exercises: session.exercises.filter((exercise) => exercise.sets.length > 0),
  };
}

