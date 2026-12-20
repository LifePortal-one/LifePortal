'use client';

import clsx from 'clsx';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ChevronDown, ChevronLeft, CopyPlus, Link2, Plus, Trash2, Unlink, X } from 'lucide-react';
import {
  PLAN_LIMITS,
  type ExerciseListItem,
  type Measure,
  type PlanDetail,
  type PlanInput,
  type PlanRotation,
  type PlanTarget,
  type PlanTargetType,
  type WeightUnit,
} from '@life-portal/shared-types';
import {
  gramsToDisplay,
  linkWithNext,
  setFieldsFor,
  supersetRuns,
  unlinkFromNext,
  validatePlan,
  type PlanProblem,
} from '@life-portal/shared-domain';
import { ErrorNote, Input, Modal, Panel, Textarea } from '../ui';
import { api, ApiError } from '../../lib/api';
import {
  PLANS_KEY,
  formatDuration,
  parseDuration,
  parseWeight,
  parseWhole,
  planKey,
  useWeightUnit,
} from '../../lib/training';
import { mutate } from '../../lib/mutate';
import { ExerciseSearch } from './exercise-picker';

/**
 * Creating and editing an own plan (spec 023 US2). The whole plan is edited here and sent in one
 * request (POST, or PUT with the ids it was given, so sessions keep pointing at their workout).
 * Reordering is up/down buttons only: no drag, so it works the same with a finger, a mouse and a
 * screen reader. Problems are checked with the same `validatePlan` the API runs.
 */

interface DraftTarget {
  type: PlanTargetType;
  /** `8` or a range, `8-12`. */
  reps: string;
  weight: string;
  assist: string;
  duration: string;
  distance: string;
}

interface DraftExercise {
  key: string;
  id?: string;
  exerciseId: string;
  name: string;
  measure: Measure;
  archived: boolean;
  rest: string;
  note: string;
  /** Spec 025: neighbours with the same key are a superset. */
  superset?: string;
  targets: DraftTarget[];
  /** Spec 056: other exercises this slot rotates through, in order. */
  alternatives: DraftAlternative[];
  rotation: PlanRotation;
}

/** Spec 056: an alternative; `own` holds its own planned sets, or null to use the slot's. */
interface DraftAlternative {
  key: string;
  exerciseId: string;
  name: string;
  measure: Measure;
  own: DraftTarget[] | null;
  /** Its own rest, `m:ss`; empty uses the slot's. */
  rest: string;
}

interface DraftWorkout {
  key: string;
  id?: string;
  /** Issue #15: sent back so a save over a newer edit of this day is refused, not applied. */
  revision?: number;
  name: string;
  exercises: DraftExercise[];
}

interface Draft {
  name: string;
  description: string;
  /** LP-480: ISO weekdays, 1 Monday … 7 Sunday; empty: no fixed days. */
  trainingDays: number[];
  workouts: DraftWorkout[];
}

/** LP-480: the week from Monday, as the chips show it. */
const WEEKDAYS = [
  { day: 1, short: 'M', name: 'Monday' },
  { day: 2, short: 'T', name: 'Tuesday' },
  { day: 3, short: 'W', name: 'Wednesday' },
  { day: 4, short: 'T', name: 'Thursday' },
  { day: 5, short: 'F', name: 'Friday' },
  { day: 6, short: 'S', name: 'Saturday' },
  { day: 7, short: 'S', name: 'Sunday' },
];

const key = () => crypto.randomUUID();

const REP_MEASURES: readonly Measure[] = ['weight_reps', 'bodyweight_reps', 'assisted_reps'];

function fromTarget(target: PlanTarget, unit: WeightUnit): DraftTarget {
  return {
    type: target.type,
    reps: target.reps == null ? '' : target.repsMax ? `${target.reps}-${target.repsMax}` : String(target.reps),
    weight: target.weightGrams != null ? String(gramsToDisplay(target.weightGrams, unit)) : '',
    assist: target.assistGrams != null ? String(gramsToDisplay(target.assistGrams, unit)) : '',
    duration: target.durationSeconds != null ? formatDuration(target.durationSeconds) : '',
    distance: target.distanceMeters != null ? String(target.distanceMeters) : '',
  };
}

function fromPlan(plan: PlanDetail, unit: WeightUnit): Draft {
  return {
    name: plan.name,
    description: plan.description ?? '',
    trainingDays: plan.trainingDays ?? [],
    workouts: plan.workouts.map((workout) => ({
      key: key(),
      id: workout.id,
      revision: workout.revision,
      name: workout.name,
      exercises: workout.exercises.map((exercise) => ({
        key: key(),
        id: exercise.id,
        exerciseId: exercise.exerciseId,
        name: exercise.exercise.name,
        measure: exercise.exercise.measure,
        archived: exercise.exercise.archived,
        rest: exercise.restSeconds != null ? formatDuration(exercise.restSeconds) : '',
        note: exercise.note ?? '',
        ...(exercise.superset ? { superset: exercise.superset } : {}),
        targets: exercise.targets.map((target) => fromTarget(target, unit)),
        alternatives: (exercise.alternatives ?? []).map((alternative) => ({
          key: key(),
          exerciseId: alternative.exerciseId,
          name: alternative.exercise.name,
          measure: alternative.exercise.measure,
          own: alternative.targets?.length ? alternative.targets.map((target) => fromTarget(target, unit)) : null,
          rest: alternative.restSeconds != null ? formatDuration(alternative.restSeconds) : '',
        })),
        rotation: exercise.rotation ?? 'rotate',
      })),
    })),
  };
}

/** A fresh exercise starts with three working sets of a sensible shape for its measure. */
function newExercise(exercise: ExerciseListItem): DraftExercise {
  const blank: DraftTarget = { type: 'working', reps: '', weight: '', assist: '', duration: '', distance: '' };
  const first: DraftTarget = REP_MEASURES.includes(exercise.measure)
    ? { ...blank, reps: '8-12' }
    : exercise.measure === 'duration'
      ? { ...blank, duration: '0:45' }
      : { ...blank, distance: '1000' };
  const count = exercise.measure === 'distance_duration' ? 1 : 3;
  return {
    key: key(),
    exerciseId: exercise.id,
    name: exercise.name,
    measure: exercise.measure,
    archived: false,
    rest: REP_MEASURES.includes(exercise.measure) ? '1:30' : '1:00',
    note: '',
    targets: Array.from({ length: count }, () => ({ ...first })),
    alternatives: [],
    rotation: 'rotate',
  };
}

/** Text that does not parse is sent as a non-number, so `validatePlan` names the field. */
const unreadable = Number.NaN;

function toTarget(measure: Measure, draft: DraftTarget, unit: WeightUnit): PlanTarget {
  const allowed = setFieldsFor(measure).allowed;
  const target: PlanTarget = { type: draft.type };
  const text = (value: string, parse: (text: string) => number | undefined) =>
    value.trim() ? (parse(value) ?? unreadable) : undefined;
  if (allowed.includes('reps') && draft.reps.trim()) {
    const [low, high] = draft.reps.split(/[-–]/).map((part) => part.trim());
    target.reps = parseWhole(low) ?? unreadable;
    if (high) target.repsMax = parseWhole(high) ?? unreadable;
  }
  if (allowed.includes('weightGrams')) target.weightGrams = text(draft.weight, (v) => parseWeight(v, unit));
  if (allowed.includes('assistGrams')) target.assistGrams = text(draft.assist, (v) => parseWeight(v, unit));
  if (allowed.includes('durationSeconds')) target.durationSeconds = text(draft.duration, parseDuration);
  if (allowed.includes('distanceMeters')) target.distanceMeters = text(draft.distance, parseWhole);
  for (const field of Object.keys(target) as (keyof PlanTarget)[]) if (target[field] === undefined) delete target[field];
  return target;
}

function toInput(draft: Draft, unit: WeightUnit): PlanInput {
  return {
    name: draft.name.trim(),
    ...(draft.description.trim() ? { description: draft.description.trim() } : {}),
    ...(draft.trainingDays.length ? { trainingDays: [...draft.trainingDays].sort((a, b) => a - b) } : {}),
    workouts: draft.workouts.map((workout) => ({
      ...(workout.id ? { id: workout.id } : {}),
      ...(workout.id && workout.revision !== undefined ? { revision: workout.revision } : {}),
      name: workout.name.trim(),
      exercises: workout.exercises.map((exercise) => {
        const rest = exercise.rest.trim() ? (parseDuration(exercise.rest) ?? unreadable) : undefined;
        return {
          ...(exercise.id ? { id: exercise.id } : {}),
          exerciseId: exercise.exerciseId,
          ...(rest !== undefined ? { restSeconds: rest } : {}),
          ...(exercise.note.trim() ? { note: exercise.note.trim() } : {}),
          ...(exercise.superset ? { superset: exercise.superset } : {}),
          targets: exercise.targets.map((target) => toTarget(exercise.measure, target, unit)),
          ...(exercise.alternatives.length
            ? {
                alternatives: exercise.alternatives.map((alternative) => {
                  const altRest = alternative.rest.trim() ? (parseDuration(alternative.rest) ?? unreadable) : undefined;
                  return {
                    exerciseId: alternative.exerciseId,
                    ...(alternative.own ? { targets: alternative.own.map((target) => toTarget(alternative.measure, target, unit)) } : {}),
                    ...(altRest !== undefined ? { restSeconds: altRest } : {}),
                  };
                }),
                rotation: exercise.rotation,
              }
            : {}),
        };
      }),
    })),
  };
}

/** `workouts.0.exercises.1.targets.2` → `Day 1 · Bench press · set 3`. */
function where(draft: Draft, path: string): string {
  const parts = path.split('.');
  const workout = parts[0] === 'workouts' && parts[1] !== undefined ? draft.workouts[Number(parts[1])] : undefined;
  const exercise = workout && parts[2] === 'exercises' && parts[3] !== undefined ? workout.exercises[Number(parts[3])] : undefined;
  const alternative = exercise && parts[4] === 'alternatives' && parts[5] !== undefined ? exercise.alternatives[Number(parts[5])] : undefined;
  const label = [
    workout ? workout.name.trim() || `Workout ${Number(parts[1]) + 1}` : null,
    exercise?.name ?? null,
    alternative ? `alternative ${alternative.name}` : null,
    exercise && parts[4] === 'targets' && parts[5] !== undefined ? `set ${Number(parts[5]) + 1}` : null,
    alternative && parts[6] === 'targets' && parts[7] !== undefined ? `set ${Number(parts[7]) + 1}` : null,
  ].filter(Boolean);
  return label.length ? label.join(' · ') : path === 'name' ? 'Plan name' : path === 'description' ? 'Description' : 'Plan';
}

/** A short superset key: it only needs to be unique within one workout. */
const supersetKey = () => crypto.randomUUID().slice(0, 8);

/** `Push` → `Push (2)`, or the next free number, within the name limit. */
function copyName(name: string, taken: readonly string[]): string {
  const base = name.trim().replace(/ \(\d+\)$/, '') || 'Workout';
  for (let n = 2; ; n++) {
    const suffix = ` (${n})`;
    const candidate = `${base.slice(0, PLAN_LIMITS.name - suffix.length)}${suffix}`;
    if (!taken.includes(candidate)) return candidate;
  }
}

/**
 * Spec 025: a copy of a workout, placed right after it. Everything is copied (exercises, targets,
 * rest, notes, supersets) but no ids, so the server gives it new ones and past sessions keep
 * pointing at the original.
 */
function duplicateWorkout(workout: DraftWorkout, taken: readonly string[]): DraftWorkout {
  return {
    key: key(),
    name: copyName(workout.name, taken),
    exercises: workout.exercises.map(({ id: _id, ...exercise }) => ({
      ...exercise,
      key: key(),
      targets: exercise.targets.map((target) => ({ ...target })),
      alternatives: exercise.alternatives.map((alternative) => ({
        ...alternative,
        key: key(),
        own: alternative.own ? alternative.own.map((target) => ({ ...target })) : null,
      })),
    })),
  };
}

function move<T>(items: T[], index: number, by: -1 | 1): T[] {
  const to = index + by;
  if (to < 0 || to >= items.length) return items;
  const next = [...items];
  [next[index], next[to]] = [next[to], next[index]];
  return next;
}

/** LP-178: whether the editor on screen has changes that leaving would lose. Read by `Plans` on back. */
let unsavedPlanEdit: () => boolean = () => false;
export const hasUnsavedPlanEdit = () => unsavedPlanEdit();

export function PlanEditor({
  plan,
  onDone,
}: {
  /** The plan to edit; a new plan when absent. */
  plan?: PlanDetail;
  onDone: (id?: string) => void;
}) {
  const unit = useWeightUnit();
  const [draft, setDraft] = useState<Draft>(() =>
    plan ? fromPlan(plan, unit) : { name: '', description: '', trainingDays: [], workouts: [{ key: key(), name: 'Workout A', exercises: [] }] },
  );
  // LP-178: what was loaded, to tell whether anything would be lost by leaving.
  const [loaded] = useState(() => JSON.stringify(toInput(draft, unit)));
  const dirty = JSON.stringify(toInput(draft, unit)) !== loaded;
  /** Set once saved: the editor is on its way out and has nothing left to lose. */
  const saved = useRef(false);
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty && !saved.current;
  const confirmDiscard = () => !dirtyRef.current || window.confirm('Discard your changes to this plan?');
  // Back asks first too: the Plans screen, which owns the history steps, reads this
  // (`setUnsavedPlanEdit`). Reloading or closing the page asks as well.
  useEffect(() => {
    unsavedPlanEdit = () => dirtyRef.current;
    const onUnload = (event: BeforeUnloadEvent) => {
      if (!dirtyRef.current) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onUnload);
    return () => {
      unsavedPlanEdit = () => false;
      window.removeEventListener('beforeunload', onUnload);
    };
  }, []);
  // One id per editor, so a retried save never makes a second plan.
  const [requestId] = useState(() => crypto.randomUUID());
  const [picking, setPicking] = useState<number | null>(null);
  /** Spec 056: the slot an alternative is being picked for. */
  const [pickingAlternative, setPickingAlternative] = useState<{ w: number; e: number } | null>(null);
  const [saving, setSaving] = useState(false);
  const [tried, setTried] = useState(false);
  const [serverError, setServerError] = useState<string[] | null>(null);

  const measures = useMemo(
    // Spec 056: the alternatives' measures too, or every alternative reads as "not available".
    () =>
      new Map(
        draft.workouts.flatMap((w) =>
          w.exercises.flatMap((e) => [[e.exerciseId, e.measure] as const, ...e.alternatives.map((a) => [a.exerciseId, a.measure] as const)]),
        ),
      ),
    [draft],
  );
  const problems: PlanProblem[] = useMemo(
    () => validatePlan(toInput(draft, unit), (id) => measures.get(id)),
    [draft, unit, measures],
  );

  const update = (change: (draft: Draft) => Draft) => {
    setDraft(change);
    setServerError(null);
  };
  const updateWorkout = (w: number, change: (workout: DraftWorkout) => DraftWorkout) =>
    update((d) => ({ ...d, workouts: d.workouts.map((workout, i) => (i === w ? change(workout) : workout)) }));
  const updateExercise = (w: number, e: number, change: (exercise: DraftExercise) => DraftExercise) =>
    updateWorkout(w, (workout) => ({
      ...workout,
      exercises: workout.exercises.map((exercise, i) => (i === e ? change(exercise) : exercise)),
    }));

  const save = async () => {
    setTried(true);
    if (problems.length) return;
    setSaving(true);
    setServerError(null);
    try {
      const body = toInput(draft, unit);
      const result = plan
        ? await api.put<PlanDetail>(`/training/plans/${plan.id}`, body)
        : await api.post<PlanDetail>('/training/plans', { requestId, ...body });
      await Promise.all([mutate(PLANS_KEY), mutate(planKey(result.id), result, { revalidate: false })]);
      // Saved: nothing to lose, so leaving does not ask.
      saved.current = true;
      dirtyRef.current = false;
      onDone(result.id);
    } catch (caught) {
      setServerError(
        caught instanceof ApiError ? (caught.details ?? [caught.message]) : ['Could not reach the server. Try again.'],
      );
    } finally {
      setSaving(false);
    }
  };

  const atLimit = draft.workouts.length >= PLAN_LIMITS.workouts;
  // The day being edited: one at a time, chosen from the tabs (a plan of six days is six screens,
  // not one long page).
  const [active, setActive] = useState(0);
  const day = Math.min(active, Math.max(0, draft.workouts.length - 1));
  const workout = draft.workouts[day];
  // Exercises open for editing; the rest are one line each. A new plan's exercises open as added.
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  const toggle = (exerciseKey: string, value?: boolean) =>
    setOpen((current) => {
      const next = new Set(current);
      if (value ?? !next.has(exerciseKey)) next.add(exerciseKey);
      else next.delete(exerciseKey);
      return next;
    });
  const allOpen = !!workout?.exercises.length && workout.exercises.every((exercise) => open.has(exercise.key));
  /** A problem's place: switch to its day, open its exercise and bring it into view. */
  const goTo = (path: string) => {
    const parts = path.split('.');
    if (parts[0] !== 'workouts' || parts[1] === undefined) return;
    const w = Number(parts[1]);
    setActive(w);
    const target = parts[2] === 'exercises' && parts[3] !== undefined ? draft.workouts[w]?.exercises[Number(parts[3])] : undefined;
    if (target) {
      toggle(target.key, true);
      window.setTimeout(() => document.getElementById(`plan-exercise-${target.key}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 60);
    }
  };
  const addDay = () => {
    update((d) => ({
      ...d,
      workouts: [...d.workouts, { key: key(), name: `Workout ${String.fromCharCode(65 + (d.workouts.length % 26))}`, exercises: [] }],
    }));
    setActive(draft.workouts.length);
  };
  const shownProblems = tried ? problems : [];
  /** Which Save was pressed: its problems are listed beside it, where the person is looking. */
  const [pressed, setPressed] = useState<'top' | 'bottom'>('bottom');
  const actions = (place: 'top' | 'bottom') => (
    <div className="space-y-2">
      {pressed === place && (shownProblems.length > 0 || serverError) && (
        <div className="space-y-1 rounded-xl border border-danger-solid/40 p-3 text-sm" role="alert">
          {shownProblems.slice(0, 6).map((problem) => (
            <button key={problem.path} type="button" className="block w-full text-left" onClick={() => goTo(problem.path)}>
              <span className="text-ink-muted">{where(draft, problem.path)}:</span> <span className="text-danger">{problem.message}</span>
            </button>
          ))}
          {shownProblems.length > 6 && <p className="text-ink-faint">…and {shownProblems.length - 6} more</p>}
          {serverError?.map((text) => <ErrorNote key={text} message={text} />)}
        </div>
      )}
      <div className="flex items-center justify-end gap-2">
        <button type="button" className="btn-ghost" onClick={() => {
            if (!confirmDiscard()) return;
            // Confirmed: the step back that follows must not ask again.
            saved.current = true;
            dirtyRef.current = false;
            onDone(plan?.id);
          }}>
          Cancel
        </button>
        <button
          type="button"
          className="btn-primary px-5"
          disabled={saving}
          onClick={() => {
            setPressed(place);
            void save();
          }}
        >
          {saving ? 'Saving…' : plan ? 'Save changes' : 'Create plan'}
        </button>
      </div>
    </div>
  );

  return (
    <div className="space-y-3 pb-8">
      <Panel>
        <div className="space-y-3">
          <label className="block">
            <span className="label">Plan name</span>
            <Input
              value={draft.name}
              maxLength={PLAN_LIMITS.name}
              onChange={(event) => update((d) => ({ ...d, name: event.target.value }))}
              placeholder="e.g. My upper / lower"
            />
          </label>
          <label className="block">
            <span className="label">Description (optional)</span>
            <Textarea
              rows={2}
              value={draft.description}
              maxLength={PLAN_LIMITS.description}
              onChange={(event) => update((d) => ({ ...d, description: event.target.value }))}
            />
          </label>
          {/* LP-480: optional training days; the workouts keep rotating in order on them. */}
          <fieldset>
            <legend className="label">Training days (optional)</legend>
            <div className="flex gap-1.5">
              {WEEKDAYS.map(({ day, short, name }) => {
                const on = draft.trainingDays.includes(day);
                return (
                  <button
                    key={day}
                    type="button"
                    aria-pressed={on}
                    aria-label={name}
                    title={name}
                    className={clsx(
                      'flex h-10 flex-1 items-center justify-center rounded-xl border text-sm font-semibold transition active:scale-95',
                      on ? 'border-accent-solid bg-accent-solid text-on-accent' : 'border-border bg-surface text-ink-muted hover:text-ink',
                    )}
                    onClick={() =>
                      update((d) => ({ ...d, trainingDays: on ? d.trainingDays.filter((each) => each !== day) : [...d.trainingDays, day] }))
                    }
                  >
                    {short}
                  </button>
                );
              })}
            </div>
            <p className="mt-1.5 text-xs text-ink-faint">
              {draft.trainingDays.length
                ? 'The workouts go in order on these days. Miss one and it waits for the next training day.'
                : 'No set days: the next workout is ready whenever you go.'}
            </p>
          </fieldset>
          {actions('top')}
        </div>
      </Panel>

      {/* The days, as tabs. Scrolls sideways when there are many. */}
      <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1" role="tablist" aria-label="Workouts in this plan" data-no-tab-swipe>
        {draft.workouts.map((item, w) => (
          <button
            key={item.key}
            type="button"
            role="tab"
            aria-selected={w === day}
            onClick={() => setActive(w)}
            className={clsx(
              'shrink-0 rounded-full border px-3.5 py-1.5 text-sm font-medium',
              w === day ? 'border-accent-solid bg-accent-solid/10 text-accent' : 'border-border text-ink-muted',
            )}
          >
            {item.name.trim() || `Workout ${w + 1}`}
            <span className="ml-1.5 text-xs tabular-nums opacity-70">{item.exercises.length}</span>
          </button>
        ))}
        <button
          type="button"
          className="flex shrink-0 items-center gap-1 rounded-full border border-dashed border-border px-3 py-1.5 text-sm text-ink-muted disabled:opacity-40"
          disabled={atLimit}
          title={atLimit ? `A plan has at most ${PLAN_LIMITS.workouts} workouts` : undefined}
          onClick={addDay}
        >
          <Plus className="h-4 w-4" /> Day
        </button>
      </div>

      {workout ? (
        <Panel>
          <div className="flex items-end gap-2">
            <label className="min-w-0 flex-1">
              <span className="label">Workout name</span>
              <Input
                value={workout.name}
                maxLength={PLAN_LIMITS.name}
                onChange={(event) => updateWorkout(day, (current) => ({ ...current, name: event.target.value }))}
              />
            </label>
            <IconButton label="Move workout earlier" disabled={day === 0} onClick={() => { update((d) => ({ ...d, workouts: move(d.workouts, day, -1) })); setActive(day - 1); }}>
              <ArrowLeft className="h-4 w-4" />
            </IconButton>
            <IconButton
              label="Move workout later"
              disabled={day === draft.workouts.length - 1}
              onClick={() => { update((d) => ({ ...d, workouts: move(d.workouts, day, 1) })); setActive(day + 1); }}
            >
              <ArrowRight className="h-4 w-4" />
            </IconButton>
            <IconButton
              label={`Duplicate ${workout.name || 'workout'}`}
              disabled={atLimit}
              onClick={() => {
                update((d) => {
                  const workouts = [...d.workouts];
                  workouts.splice(day + 1, 0, duplicateWorkout(d.workouts[day], d.workouts.map((item) => item.name.trim())));
                  return { ...d, workouts };
                });
                setActive(day + 1);
              }}
            >
              <CopyPlus className="h-4 w-4" />
            </IconButton>
            <IconButton
              label="Remove workout"
              onClick={() => {
                if (workout.exercises.length && !window.confirm(`Remove ${workout.name || 'this workout'} and its exercises?`)) return;
                update((d) => ({ ...d, workouts: d.workouts.filter((_, i) => i !== day) }));
                setActive(Math.max(0, day - 1));
              }}
            >
              <Trash2 className="h-4 w-4" />
            </IconButton>
          </div>

          {workout.exercises.length > 0 && (
            <div className="mb-2 mt-4 flex items-center justify-between text-xs text-ink-faint">
              <span>
                {workout.exercises.length} {workout.exercises.length === 1 ? 'exercise' : 'exercises'}
              </span>
              <button
                type="button"
                className="font-medium text-ink-muted hover:text-ink"
                onClick={() => setOpen(allOpen ? new Set() : new Set(workout.exercises.map((exercise) => exercise.key)))}
              >
                {allOpen ? 'Collapse all' : 'Expand all'}
              </button>
            </div>
          )}

          {workout.exercises.length === 0 ? (
            <button
              type="button"
              className="mt-4 flex w-full flex-col items-center gap-1 rounded-xl border-2 border-dashed border-border py-8 text-sm text-ink-muted"
              onClick={() => setPicking(day)}
            >
              <Plus className="h-5 w-5" /> Add the first exercise
            </button>
          ) : (
            <ol>
              {workout.exercises.map((exercise, e) => {
                const w = day;
                const runs = supersetRuns(workout.exercises.map((item) => ({ id: item.key, superset: item.superset })));
                const place = runs.get(exercise.key);
                const next = workout.exercises[e + 1];
                const linked = Boolean(place && next && runs.get(next.key)?.ids === place.ids);
                const keys = workout.exercises.map((item) => item.superset);
                const setKeys = (changed: (string | undefined)[]) =>
                  updateWorkout(w, (current) => ({
                    ...current,
                    exercises: current.exercises.map((item, i) => ({ ...item, superset: changed[i] })),
                  }));
                const isOpen = open.has(exercise.key);
                const hasProblem = shownProblems.some((problem) => problem.path.startsWith(`workouts.${w}.exercises.${e}.`) || problem.path === `workouts.${w}.exercises.${e}`);
                return (
                  <li key={exercise.key} id={`plan-exercise-${exercise.key}`}>
                    <div
                      className={clsx(
                        'rounded-xl border',
                        hasProblem ? 'border-danger-solid/60' : place ? 'border-train-pull/50 bg-train-pull/5' : 'border-border',
                      )}
                    >
                      <div className="flex items-center gap-1 py-1 pl-3 pr-1">
                        <button
                          type="button"
                          className="flex min-w-0 flex-1 items-center gap-2 py-1.5 text-left"
                          aria-expanded={isOpen}
                          onClick={() => toggle(exercise.key)}
                        >
                          {place && (
                            <span
                              className="shrink-0 rounded-md bg-train-pull-solid px-1.5 py-0.5 text-[11px] font-bold text-white"
                              title={`Superset ${place.label}, exercise ${place.position} of ${place.size}`}
                            >
                              {place.label}
                              {place.position}
                            </span>
                          )}
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium">
                              {exercise.name}
                              {exercise.archived && <span className="ml-2 text-xs font-normal text-ink-faint">archived</span>}
                            </span>
                            {!isOpen && <span className="block truncate text-xs text-ink-faint">{summary(exercise)}</span>}
                          </span>
                          <ChevronDown className={clsx('h-4 w-4 shrink-0 text-ink-faint transition-transform', isOpen && 'rotate-180')} aria-hidden />
                        </button>
                        <IconButton
                          label={`Move ${exercise.name} up`}
                          disabled={e === 0}
                          onClick={() => updateWorkout(w, (current) => ({ ...current, exercises: move(current.exercises, e, -1) }))}
                        >
                          <ArrowUp className="h-4 w-4" />
                        </IconButton>
                        <IconButton
                          label={`Move ${exercise.name} down`}
                          disabled={e === workout.exercises.length - 1}
                          onClick={() => updateWorkout(w, (current) => ({ ...current, exercises: move(current.exercises, e, 1) }))}
                        >
                          <ArrowDown className="h-4 w-4" />
                        </IconButton>
                      </div>

                      {isOpen && (
                        <div className="border-t border-border px-3 pb-3 pt-3">
                          <TargetRows
                            measure={exercise.measure}
                            unit={unit}
                            targets={exercise.targets}
                            onChange={(targets) => updateExercise(w, e, (current) => ({ ...current, targets }))}
                          />

                          <div className="mt-2 flex flex-wrap items-end gap-2">
                            <label className="w-20 shrink-0">
                              <span className="label">Rest</span>
                              <Input
                                inputMode="text"
                                value={exercise.rest}
                                placeholder="m:ss"
                                onChange={(event) => updateExercise(w, e, (current) => ({ ...current, rest: event.target.value }))}
                                aria-label="Rest, minutes:seconds"
                              />
                            </label>
                            <label className="min-w-[10rem] flex-1">
                              <span className="label">Note</span>
                              <Input
                                value={exercise.note}
                                maxLength={PLAN_LIMITS.note}
                                placeholder="e.g. pause at the bottom"
                                onChange={(event) => updateExercise(w, e, (current) => ({ ...current, note: event.target.value }))}
                              />
                            </label>
                          </div>

                          <Alternatives
                            exercise={exercise}
                            unit={unit}
                            onChange={(change) => updateExercise(w, e, change)}
                            onAdd={() => setPickingAlternative({ w, e })}
                          />

                          <div className="mt-3 flex justify-end border-t border-border pt-2">
                            <button
                              type="button"
                              className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 text-xs font-medium text-danger hover:bg-danger-solid/10"
                              onClick={() => updateWorkout(w, (current) => ({ ...current, exercises: current.exercises.filter((_, i) => i !== e) }))}
                            >
                              <Trash2 className="h-3.5 w-3.5" /> Remove {exercise.name}
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                    {next && (
                      <div className="flex justify-center py-1">
                        <button
                          type="button"
                          className={clsx(
                            'inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-medium transition-colors',
                            linked ? 'text-train-pull hover:bg-train-pull/10' : 'text-ink-faint hover:bg-surface hover:text-ink',
                          )}
                          onClick={() => setKeys(linked ? unlinkFromNext(keys, e, supersetKey) : linkWithNext(keys, e, supersetKey))}
                          aria-label={linked ? `Split the superset after ${exercise.name}` : `Superset ${exercise.name} with ${next.name}`}
                        >
                          {linked ? <Unlink className="h-3.5 w-3.5" /> : <Link2 className="h-3.5 w-3.5" />}
                          {linked ? 'Unlink' : 'Superset with next'}
                        </button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
          {workout.exercises.length > 0 && (
            <button
              type="button"
              className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-border py-3 text-sm font-medium text-ink-muted disabled:opacity-40"
              disabled={workout.exercises.length >= PLAN_LIMITS.exercises}
              onClick={() => setPicking(day)}
            >
              <Plus className="h-4 w-4" /> Add exercise
            </button>
          )}
        </Panel>
      ) : (
        <button type="button" className="btn-ghost w-full" onClick={addDay}>
          <Plus className="h-4 w-4" /> Add a workout day
        </button>
      )}

      <Panel>{actions('bottom')}</Panel>

      <Modal open={pickingAlternative !== null} onClose={() => setPickingAlternative(null)} title="Add an alternative" wide>
        <ExerciseSearch
          autoFocus
          onPick={(picked) => {
            if (pickingAlternative) {
              updateExercise(pickingAlternative.w, pickingAlternative.e, (current) =>
                current.exerciseId === picked.id || current.alternatives.some((alternative) => alternative.exerciseId === picked.id)
                  ? current
                  : {
                      ...current,
                      alternatives: [
                        ...current.alternatives,
                        {
                          key: key(),
                          exerciseId: picked.id,
                          name: picked.name,
                          measure: picked.measure,
                          // Measured differently, the slot's sets do not fit: it starts with its own.
                          own: picked.measure === current.measure ? null : newExercise(picked).targets,
                          rest: '',
                        },
                      ],
                    },
              );
            }
            setPickingAlternative(null);
          }}
        />
      </Modal>
      <Modal open={picking !== null} onClose={() => setPicking(null)} title="Add exercise" wide>
        <ExerciseSearch
          autoFocus
          onPick={(exercise) => {
            if (picking !== null) {
              const added = newExercise(exercise);
              updateWorkout(picking, (current) => ({ ...current, exercises: [...current.exercises, added] }));
              // A new exercise opens, ready to set its sets, and comes into view.
              toggle(added.key, true);
              window.setTimeout(() => document.getElementById(`plan-exercise-${added.key}`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 80);
            }
            setPicking(null);
          }}
        />
      </Modal>
    </div>
  );
}

/** A closed exercise in one line: its sets, rest and alternatives. */
function summary(exercise: DraftExercise): string {
  const first = exercise.targets.find((target) => target.type === 'working') ?? exercise.targets[0];
  const what = !first
    ? 'no sets'
    : first.reps.trim()
      ? `${exercise.targets.length} × ${first.reps.trim()}${first.weight.trim() ? ` @ ${first.weight.trim()}` : ''}`
      : first.duration.trim()
        ? `${exercise.targets.length} × ${first.duration.trim()}`
        : first.distance.trim()
          ? `${exercise.targets.length} × ${first.distance.trim()} m`
          : `${exercise.targets.length} ${exercise.targets.length === 1 ? 'set' : 'sets'}`;
  return [
    what,
    exercise.rest.trim() ? `rest ${exercise.rest.trim()}` : null,
    exercise.alternatives.length ? `↻ ${exercise.alternatives.length + 1} options` : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** The planned sets of one exercise: the fields its measure allows, plus a warm-up toggle. */
function TargetRows({
  measure,
  unit,
  targets,
  onChange,
}: {
  measure: Measure;
  unit: WeightUnit;
  targets: DraftTarget[];
  onChange: (targets: DraftTarget[]) => void;
}) {
  const allowed = setFieldsFor(measure).allowed;
  const set = (index: number, change: Partial<DraftTarget>) =>
    onChange(targets.map((target, i) => (i === index ? { ...target, ...change } : target)));
  const field = (index: number, name: keyof DraftTarget, label: string, props: { inputMode: 'numeric' | 'decimal' | 'text'; placeholder: string; width: string }) => (
    <label className={clsx(props.width, 'shrink-0')}>
      <span className="label">{label}</span>
      <Input
        inputMode={props.inputMode}
        value={targets[index][name]}
        placeholder={props.placeholder}
        onChange={(event) => set(index, { [name]: event.target.value })}
        aria-label={`Set ${index + 1} ${label}`}
      />
    </label>
  );
  const weightLabel = measure === 'weight_reps' ? unit : `+${unit}`;
  return (
    <div className="space-y-2">
      {targets.map((target, index) => (
        <div key={index} className="flex flex-wrap items-end gap-2">
          <button
            type="button"
            className={clsx(
              'mb-1 w-8 shrink-0 rounded-md border px-1 py-1 text-center text-xs tabular-nums',
              target.type === 'warmup' ? 'border-warning-solid/50 text-warning' : 'border-border text-ink-faint',
            )}
            onClick={() => set(index, { type: target.type === 'warmup' ? 'working' : 'warmup' })}
            aria-label={target.type === 'warmup' ? `Set ${index + 1} is a warm-up; make it a working set` : `Set ${index + 1} is a working set; make it a warm-up`}
            title="Tap to switch warm-up / working"
          >
            {target.type === 'warmup' ? 'W' : index + 1}
          </button>
          {allowed.includes('reps') && field(index, 'reps', 'Reps', { inputMode: 'text', placeholder: '8-12', width: 'w-20' })}
          {allowed.includes('weightGrams') &&
            field(index, 'weight', weightLabel, { inputMode: 'decimal', placeholder: 'any', width: 'w-20' })}
          {allowed.includes('assistGrams') &&
            field(index, 'assist', `−${unit}`, { inputMode: 'decimal', placeholder: 'any', width: 'w-20' })}
          {allowed.includes('distanceMeters') &&
            field(index, 'distance', 'Metres', { inputMode: 'numeric', placeholder: '0', width: 'w-24' })}
          {allowed.includes('durationSeconds') &&
            field(index, 'duration', 'Time', { inputMode: 'text', placeholder: 'm:ss', width: 'w-20' })}
          <IconButton
            label={`Remove set ${index + 1}`}
            disabled={targets.length <= PLAN_LIMITS.targetsMin}
            onClick={() => onChange(targets.filter((_, i) => i !== index))}
          >
            <X className="h-4 w-4" />
          </IconButton>
        </div>
      ))}
      <button
        type="button"
        className="btn-ghost text-xs"
        disabled={targets.length >= PLAN_LIMITS.targetsMax}
        onClick={() => onChange([...targets, { ...(targets[targets.length - 1] ?? { type: 'working', reps: '', weight: '', assist: '', duration: '', distance: '' }), type: 'working' }])}
      >
        <Plus className="h-3.5 w-3.5" /> Add set
      </button>
    </div>
  );
}

/**
 * Spec 056: a slot's alternatives. Each is done in turn on the next workout ("Next in turn") or
 * chosen when starting ("Ask me"). One measured like the slot uses its sets unless given its own;
 * one measured differently always has its own.
 */
function Alternatives({
  exercise,
  unit,
  onChange,
  onAdd,
}: {
  exercise: DraftExercise;
  unit: WeightUnit;
  onChange: (change: (exercise: DraftExercise) => DraftExercise) => void;
  onAdd: () => void;
}) {
  const setAlternatives = (change: (alternatives: DraftAlternative[]) => DraftAlternative[]) =>
    onChange((current) => ({ ...current, alternatives: change(current.alternatives) }));
  const full = exercise.alternatives.length >= PLAN_LIMITS.alternatives;
  if (!exercise.alternatives.length) {
    return (
      <button type="button" className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-ink-muted hover:text-ink" onClick={onAdd}>
        <Plus className="h-3.5 w-3.5" /> Alternative
      </button>
    );
  }
  return (
    <div className="mt-3 space-y-2 border-t border-border pt-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="label mb-0">Alternatives</span>
        <div className="flex rounded-full bg-ink/5 p-0.5 text-xs font-semibold" role="radiogroup" aria-label="Which one each workout">
          {(['rotate', 'pick'] as const).map((value) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={exercise.rotation === value}
              className={clsx('rounded-full px-2.5 py-1', exercise.rotation === value ? 'bg-surface shadow-sm' : 'text-ink-muted')}
              onClick={() => onChange((current) => ({ ...current, rotation: value }))}
            >
              {value === 'rotate' ? 'Next in turn' : 'Ask me'}
            </button>
          ))}
        </div>
      </div>
      <p className="text-xs text-ink-faint">
        {exercise.rotation === 'rotate'
          ? `Each workout does the next one: ${[exercise.name, ...exercise.alternatives.map((alternative) => alternative.name)].join(', then ')}.`
          : 'Starting this workout asks which one to do.'}
      </p>
      <ol className="space-y-2">
        {exercise.alternatives.map((alternative, a) => {
          const other = alternative.measure !== exercise.measure;
          return (
            <li key={alternative.key} className="rounded-lg bg-ink/5 p-2">
              <div className="flex items-center gap-1">
                <span className="min-w-0 flex-1 truncate text-sm">
                  <span className="mr-1.5 text-xs font-semibold tabular-nums text-ink-faint">{a + 2}</span>
                  {alternative.name}
                </span>
                <IconButton label={`Move ${alternative.name} up`} disabled={a === 0} onClick={() => setAlternatives((items) => move(items, a, -1))}>
                  <ArrowUp className="h-4 w-4" />
                </IconButton>
                <IconButton label={`Move ${alternative.name} down`} disabled={a === exercise.alternatives.length - 1} onClick={() => setAlternatives((items) => move(items, a, 1))}>
                  <ArrowDown className="h-4 w-4" />
                </IconButton>
                <IconButton label={`Remove ${alternative.name}`} onClick={() => setAlternatives((items) => items.filter((_, i) => i !== a))}>
                  <X className="h-4 w-4" />
                </IconButton>
              </div>
              <label className="mt-1 flex items-center gap-2 text-xs text-ink-muted">
                <input
                  type="checkbox"
                  className="h-5 w-5 shrink-0 accent-accent-solid"
                  checked={alternative.own !== null}
                  disabled={other}
                  onChange={(event) =>
                    setAlternatives((items) =>
                      items.map((item, i) => (i === a ? { ...item, own: event.target.checked ? exercise.targets.map((target) => ({ ...target })) : null } : item)),
                    )
                  }
                />
                {other ? 'Its own planned sets (measured differently)' : 'Its own planned sets'}
              </label>
              <label className="mt-2 flex items-center gap-2 text-xs text-ink-muted">
                <span className="shrink-0">Rest</span>
                <Input
                  className="w-20"
                  inputMode="text"
                  value={alternative.rest}
                  placeholder={exercise.rest || 'm:ss'}
                  onChange={(event) => setAlternatives((items) => items.map((item, i) => (i === a ? { ...item, rest: event.target.value } : item)))}
                  aria-label={`Rest after ${alternative.name}, minutes:seconds`}
                />
                <span className="text-ink-faint">{alternative.rest.trim() ? '' : 'same as above'}</span>
              </label>
              {alternative.own && (
                <div className="mt-2">
                  <TargetRows
                    measure={alternative.measure}
                    unit={unit}
                    targets={alternative.own}
                    onChange={(own) => setAlternatives((items) => items.map((item, i) => (i === a ? { ...item, own } : item)))}
                  />
                </div>
              )}
            </li>
          );
        })}
      </ol>
      <button type="button" className="inline-flex items-center gap-1 text-xs font-medium text-ink-muted hover:text-ink disabled:opacity-40" disabled={full} onClick={onAdd}>
        <Plus className="h-3.5 w-3.5" /> Alternative
      </button>
    </div>
  );
}

function IconButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      className="btn-ghost shrink-0 px-2 disabled:opacity-30"
      disabled={disabled}
      onClick={onClick}
      aria-label={label}
      title={label}
    >
      {children}
    </button>
  );
}
