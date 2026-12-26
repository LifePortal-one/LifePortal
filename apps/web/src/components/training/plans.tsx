'use client';

import { OPEN_PLAN_EVENT } from '../../lib/training-workout';
import { actingPageId } from '../../lib/identity';
import { useEffect, useRef, useState } from 'react';
import { mutate } from '../../lib/mutate';
import { Check, ChevronLeft, ChevronRight, Copy, Pencil, Play, Plus, Repeat, Trash2 } from 'lucide-react';
import type { PlanDetail as PlanDetailData, PlanList, PlanListItem, PlanTarget, WeightUnit } from '@life-portal/shared-types';
import clsx from 'clsx';
import { nextOption, planUseText, supersetRuns, trainingDaysText } from '@life-portal/shared-domain';
import { EmptyState, ErrorNote, Spinner } from '../ui';
import { GROUP_STYLES, planGroup, usePlanStyle } from '../../lib/training-colors';
import { api, ApiError } from '../../lib/api';
import { revalidate, useApi } from '../../lib/hooks';
import {
  PLANS_KEY,
  describeTarget,
  formatDuration,
  planKey,
  useWeightUnit,
  useWorkoutDay,
} from '../../lib/training';
import { StartCancelled, trainingWrites, useCurrentSession } from '../../lib/training-offline';
import { hasUnsavedPlanEdit, PlanEditor } from './plan-editor';
import { lastDoneLabel, useCurrentPlan } from './plan-suggestions';
import { ShareTrainingLink } from './share-training';

type View = { kind: 'list' } | { kind: 'plan'; id: string } | { kind: 'edit'; id?: string };

/**
 * The Plans tab (spec 023): ready-made plans and the person's own, and one plan's workouts with
 * a Start for each. Starting opens the Workout tab with the plan's sets as suggestions. Own plans
 * are created, copied, edited and deleted here (US2).
 */
export function Plans({ onStarted }: { onStarted: () => void }) {
  // LP-177: a plan and its editor are steps in the browser's history (`?plan=`, `?editPlan=`), so
  // the header's back arrow, iOS's swipe and Android's back go back one step (editor → plan →
  // list) instead of leaving Training with a half-edited plan.
  const [view, setView] = useState<View>(() => viewFromUrl());
  /** Steps this screen added to the history, so "back" can go back to them instead of adding more. */
  const pushed = useRef(0);
  /** The editor's address while it is open, to put back when the person keeps editing. */
  const editingUrl = useRef<string | null>(null);
  useEffect(() => {
    editingUrl.current = view.kind === 'edit' ? urlFor(view) : null;
  }, [view]);
  useEffect(() => {
    const onPop = () => {
      const next = viewFromUrl();
      // LP-178: leaving the editor with unsaved changes asks first; "no" puts its step back.
      if (next.kind !== 'edit' && editingUrl.current && hasUnsavedPlanEdit() && !window.confirm('Discard your changes to this plan?')) {
        window.history.pushState(null, '', editingUrl.current);
        return;
      }
      pushed.current = Math.max(0, pushed.current - 1);
      setView(next);
    };
    window.addEventListener('popstate', onPop);
    // LP-120: already on Plans when the coach's "Open plan" changed the address.
    const openPlan = () => setView(viewFromUrl());
    window.addEventListener(OPEN_PLAN_EVENT, openPlan);
    return () => {
      window.removeEventListener('popstate', onPop);
      window.removeEventListener(OPEN_PLAN_EVENT, openPlan);
    };
  }, []);
  const go = (next: View, mode: 'push' | 'replace' = 'push') => {
    if (typeof window !== 'undefined') {
      const url = urlFor(next);
      if (mode === 'push') {
        window.history.pushState(null, '', url);
        pushed.current += 1;
      } else window.history.replaceState(null, '', url);
    }
    setView(next);
  };
  /** Back one step when this screen was opened from the list here; otherwise straight to `next`. */
  const back = (next: View) => {
    if (pushed.current > 0) {
      window.history.back();
      return;
    }
    go(next, 'replace');
  };
  const toList = () => back({ kind: 'list' });
  if (view.kind === 'edit') {
    // After a save: an edited plan goes back to its page; a new one replaces the editor with it.
    const done = (id?: string) => (view.id ? back({ kind: 'plan', id: view.id }) : id ? go({ kind: 'plan', id }, 'replace') : back({ kind: 'list' }));
    return view.id ? <EditPlan id={view.id} onDone={done} /> : <PlanEditor onDone={done} />;
  }
  if (view.kind === 'plan') {
    return (
      <PlanView
        id={view.id}
        onBack={toList}
        onStarted={onStarted}
        onEdit={(id) => go({ kind: 'edit', id })}
        onDeleted={() => go({ kind: 'list' }, 'replace')}
      />
    );
  }
  return <PlansList onOpen={(id) => go({ kind: 'plan', id })} onNew={() => go({ kind: 'edit' })} />;
}

const PLAN_PARAM = 'plan';
const EDIT_PARAM = 'editPlan';

function viewFromUrl(): View {
  if (typeof window === 'undefined') return { kind: 'list' };
  const query = new URLSearchParams(window.location.search);
  const edit = query.get(EDIT_PARAM);
  if (edit) return edit === 'new' ? { kind: 'edit' } : { kind: 'edit', id: edit };
  const plan = query.get(PLAN_PARAM);
  return plan ? { kind: 'plan', id: plan } : { kind: 'list' };
}

function urlFor(view: View): string {
  const url = new URL(window.location.href);
  url.searchParams.delete(PLAN_PARAM);
  url.searchParams.delete(EDIT_PARAM);
  if (view.kind === 'plan') url.searchParams.set(PLAN_PARAM, view.id);
  if (view.kind === 'edit') url.searchParams.set(EDIT_PARAM, view.id ?? 'new');
  return `${url.pathname}${url.search}${url.hash}`;
}

function EditPlan({ id, onDone }: { id: string; onDone: (id?: string) => void }) {
  const { data, error, isLoading } = useApi<PlanDetailData>(planKey(id));
  if (isLoading) return <Spinner />;
  if (error) return <ErrorNote message={(error as Error).message} />;
  if (!data) return null;
  return <PlanEditor plan={data} onDone={onDone} />;
}

function PlansList({ onOpen, onNew }: { onOpen: (id: string) => void; onNew: () => void }) {
  const { data, error, isLoading } = useApi<PlanList>(PLANS_KEY);
  if (isLoading) return <Spinner />;
  if (error) return <ErrorNote message={(error as Error).message} />;
  if (!data) return null;
  return (
    <div className="space-y-5">
      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-ink-muted">My plans</h2>
          <button type="button" className="btn-primary" onClick={onNew}>
            <Plus className="h-4 w-4" /> New plan
          </button>
        </div>
        {data.own.length ? (
          <PlanCards plans={data.own} onOpen={onOpen} />
        ) : (
          <button
            type="button"
            onClick={onNew}
            className="flex w-full items-center gap-3 rounded-2xl border-2 border-dashed border-accent/40 bg-accent/5 p-4 text-left text-sm"
          >
            <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-accent-solid text-on-accent">
              <Plus className="h-5 w-5" />
            </span>
            <span className="min-w-0">
              <span className="block font-semibold">Make your own plan</span>
              <span className="block text-xs text-ink-muted">Or copy a ready-made one below and change it.</span>
            </span>
          </button>
        )}
      </section>
      <section className="space-y-2">
        <div>
          <h2 className="text-sm font-semibold uppercase tracking-wider text-ink-muted">Ready-made plans</h2>
          <p className="text-xs text-ink-faint">Written for this app. Copy one to change it.</p>
        </div>
        {data.shared.length ? (
          <PlanCards plans={data.shared} shared onOpen={onOpen} />
        ) : (
          <EmptyState message="No ready-made plans yet." />
        )}
      </section>
    </div>
  );
}

/** Plans as colourful cards: ready-made ones take colours in order, own ones from their id. */
function PlanCards({ plans, shared = false, onOpen }: { plans: PlanListItem[]; shared?: boolean; onOpen: (id: string) => void }) {
  const today = useWorkoutDay()();
  const currentId = useCurrentPlan()?.id;
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      {plans.map((plan, index) => {
        const style = GROUP_STYLES[planGroup(plan.id, shared ? index : undefined)];
        const Icon = style.icon;
        return (
          <li key={plan.id}>
            <button
              type="button"
              onClick={() => onOpen(plan.id)}
              className={clsx(
                'relative flex h-full w-full flex-col overflow-hidden rounded-2xl bg-gradient-to-br p-4 text-left text-white shadow-md',
                style.gradient,
              )}
            >
              <span aria-hidden className="pointer-events-none absolute -right-6 -top-8 h-24 w-24 rounded-full bg-white/10" />
              <span className="relative flex items-start gap-3">
                <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white/20">
                  <Icon className="h-5 w-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold">{plan.name}</span>
                  <span className="block truncate text-xs text-white/80">
                    {plan.workoutCount} {plan.workoutCount === 1 ? 'workout' : 'workouts'} · {plan.exerciseCount} {plan.exerciseCount === 1 ? 'exercise' : 'exercises'}
                    {plan.trainingDays?.length ? ` · ${trainingDaysText(plan.trainingDays)}` : ''}
                  </span>
                </span>
                <ChevronRight className="h-5 w-5 shrink-0 text-white/80" />
              </span>
              {plan.description && !plan.lastDoneDay && plan.id !== currentId && (
                <span className="relative mt-2 line-clamp-2 text-xs text-white/85">{plan.description}</span>
              )}
              {(plan.lastDoneDay || plan.id === currentId) && (
                <span className="relative mt-3 flex flex-wrap items-center gap-2 text-xs">
                  {plan.id === currentId && <CurrentMark />}
                  {plan.nextWorkout && (
                    <span className="max-w-full truncate rounded-full bg-white/25 px-2 py-0.5 font-semibold">
                      Next: {plan.nextWorkout.name}
                    </span>
                  )}
                  <span className="text-white/85">{lastDoneLabel(plan.lastDoneDay, today)}</span>
                </span>
              )}
              {plan.uses?.[0] && (
                <span className="relative mt-2 text-xs text-white/85">{planUseText(plan.uses[0], today, plan.id === currentId)}</span>
              )}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** LP-530: the one plan being followed. */
function CurrentMark() {
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-white px-2 py-0.5 text-xs font-semibold text-slate-900">
      <Check className="h-3 w-3 shrink-0" aria-hidden /> Current plan
    </span>
  );
}

function PlanView({
  id,
  onBack,
  onStarted,
  onEdit,
  onDeleted,
}: {
  id: string;
  onBack: () => void;
  onStarted: () => void;
  onEdit: (id: string) => void;
  onDeleted: () => void;
}) {
  const { data, error, isLoading } = useApi<PlanDetailData>(planKey(id));
  const [busy, setBusy] = useState<'copy' | 'delete' | 'use' | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // A copy is for changing, so it opens straight in the editor.
  const copy = async () => {
    setBusy('copy');
    setActionError(null);
    try {
      const created = await api.post<PlanDetailData>(`/training/plans/${id}/copy`, { requestId: crypto.randomUUID() });
      await Promise.all([mutate(PLANS_KEY), mutate(planKey(created.id), created, { revalidate: false })]);
      onEdit(created.id);
    } catch (caught) {
      setActionError(caught instanceof ApiError ? caught.message : 'Could not reach the server. Try again.');
    } finally {
      setBusy(null);
    }
  };

  // LP-530: switching to this plan ends the one before it.
  const currentPlan = useCurrentPlan();
  const isCurrent = currentPlan?.id === id;
  const use = async () => {
    setBusy('use');
    setActionError(null);
    try {
      await api.put(`/training/plans/${id}/use?today=${workoutDay()}`);
      await Promise.all([revalidate('/training/plans'), revalidate('/training/summary'), revalidate('/dashboard')]);
    } catch (caught) {
      setActionError(caught instanceof ApiError ? caught.message : 'Could not reach the server. Try again.');
    } finally {
      setBusy(null);
    }
  };

  const remove = async () => {
    if (!data || !window.confirm(`Delete ${data.name}? Workouts you did from it stay in your history.`)) return;
    setBusy('delete');
    setActionError(null);
    try {
      await api.delete(`/training/plans/${id}`);
      await mutate(PLANS_KEY);
      onDeleted();
    } catch (caught) {
      setActionError(caught instanceof ApiError ? caught.message : 'Could not reach the server. Try again.');
      setBusy(null);
    }
  };
  const unit = useWeightUnit();
  const workoutDay = useWorkoutDay();
  const style = usePlanStyle(id);
  const PlanIcon = style.icon;
  const [starting, setStarting] = useState<string | null>(null);
  const [startError, setStartError] = useState<string | null>(null);
  const [inProgress, setInProgress] = useState<string | null>(null);
  const { data: current } = useCurrentSession();
  // Spec 040: a page keeps plans to publish; it never starts a workout.
  const asPage = !!actingPageId();

  const start = async (planWorkoutId: string) => {
    setStarting(planWorkoutId);
    setStartError(null);
    setInProgress(null);
    try {
      // One open workout per person: a start while one is open resumes it instead (FR-017).
      if (current) {
        setInProgress(current.plan ? `${current.plan.workoutName} · ${current.plan.planName}` : 'Another workout');
        return;
      }
      // Spec 028: started on the device from the cached plan; sent when there is a connection.
      await trainingWrites.start(workoutDay(), { planId: id, planWorkoutId });
      onStarted();
    } catch (caught) {
      // Spec 056: backing out of the pick sheet starts nothing and is not an error.
      if (caught instanceof StartCancelled) return;
      setStartError(caught instanceof Error ? caught.message : 'Could not start the workout.');
    } finally {
      setStarting(null);
    }
  };

  return (
    <div className="space-y-3">
      <button type="button" className="btn-ghost" onClick={onBack}>
        <ChevronLeft className="h-4 w-4" /> All plans
      </button>
      {isLoading && <Spinner />}
      {error && <ErrorNote message={(error as Error).message} />}
      {data && (
        <>
          <section
            className={clsx(
              'relative overflow-hidden rounded-2xl bg-gradient-to-br p-4 text-white shadow-lg sm:p-5',
              style.gradient,
            )}
          >
            <div aria-hidden className="pointer-events-none absolute -right-10 -top-12 h-40 w-40 rounded-full bg-white/10" />
            <div className="relative">
              <div className="flex items-start gap-3">
                <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-white/20">
                  <PlanIcon className="h-6 w-6" />
                </span>
                <div className="min-w-0 flex-1">
                  <h2 className="text-lg font-bold leading-tight">{data.name}</h2>
                  <p className="mt-0.5 text-xs text-white/80">
                    {data.workouts.length} {data.workouts.length === 1 ? 'workout' : 'workouts'}
                    {data.trainingDays?.length ? ` · ${trainingDaysText(data.trainingDays)}` : ''}
                    {data.copiedFrom ? ` · based on ${data.copiedFrom.name}` : ''}
                    {data.sharedBy ? ` · ${data.sharedBy.label}` : ''}
                  </p>
                </div>
              </div>
              {data.description && <p className="mt-3 text-sm text-white/90">{data.description}</p>}
              {isCurrent && <p className="mt-3"><CurrentMark /></p>}
              <div className="mt-4 flex flex-wrap items-center gap-2">
                {!asPage && !isCurrent && data.workouts.length > 0 && (
                  <button
                    type="button"
                    className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-white px-3 text-sm font-semibold text-slate-900 hover:bg-white/90 disabled:opacity-60"
                    disabled={busy !== null}
                    onClick={() => void use()}
                  >
                    <Check className="h-4 w-4" /> {busy === 'use' ? 'Switching…' : 'Use this plan'}
                  </button>
                )}
                <button
                  type="button"
                  className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-white/20 px-3 text-sm font-medium hover:bg-white/30 disabled:opacity-60"
                  disabled={busy !== null}
                  onClick={() => void copy()}
                >
                  <Copy className="h-4 w-4" /> {busy === 'copy' ? 'Copying…' : 'Copy'}
                </button>
                {data.isOwn && (
                  <>
                    {data.workouts.length > 0 && (
                      <ShareTrainingLink
                        selection={{ kind: 'plan', planId: id }}
                        title={data.name}
                        className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-white/20 px-3 text-sm font-medium hover:bg-white/30"
                      />
                    )}
                    <button
                      type="button"
                      className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-white/20 px-3 text-sm font-medium hover:bg-white/30 disabled:opacity-60"
                      disabled={busy !== null}
                      onClick={() => onEdit(id)}
                    >
                      <Pencil className="h-4 w-4" /> Edit
                    </button>
                    <button
                      type="button"
                      className="inline-flex h-10 w-10 items-center justify-center rounded-lg bg-white/20 hover:bg-white/30 disabled:opacity-60"
                      disabled={busy !== null}
                      onClick={() => void remove()}
                      aria-label="Delete plan"
                      title="Delete plan"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </>
                )}
              </div>
            </div>
          </section>
          {actionError && <ErrorNote message={actionError} />}
          {inProgress && (
            <div className="space-y-2 rounded-lg border border-warning-solid/40 bg-warning-solid/10 p-3 text-sm text-ink">
              <p>{inProgress} is still in progress. Finish or discard it before starting another.</p>
              <button type="button" className="btn-ghost" onClick={onStarted}>
                Open it
              </button>
            </div>
          )}
          {startError && <ErrorNote message={startError} />}
          {!inProgress && !startError && !asPage && (
            <p className="px-1 text-xs text-ink-faint">
              Start a workout and its sets appear as suggestions. Weights come from your last time, or stay empty
              for you to fill in.
            </p>
          )}
          {data.uses?.length ? (
            <section className="card p-4">
              <h3 className="text-sm font-semibold">When you used it</h3>
              <ul className="mt-1 space-y-1 text-sm text-ink-muted">
                {data.uses.map((each, index) => (
                  <li key={each.from}>{planUseText(each, workoutDay(), isCurrent && index === 0)}</li>
                ))}
              </ul>
            </section>
          ) : null}
          {data.workouts.map((workout, index) => {
            const next = workout.isNext && data.workouts.length > 1;
            return (
              <section
                key={workout.id}
                className={clsx('card border-l-4 p-4', style.edge, next && 'ring-2 ring-accent/40')}
              >
                <div className="flex items-start gap-3">
                  <span
                    className={clsx(
                      'grid h-10 w-10 shrink-0 place-items-center rounded-xl text-lg font-bold',
                      style.solid,
                    )}
                    aria-hidden
                  >
                    {String.fromCharCode(65 + (index % 26))}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="truncate font-semibold">{workout.name}</h3>
                      {next && (
                        <span className="rounded-full bg-accent-solid px-2 py-0.5 text-[11px] font-semibold text-on-accent">
                          Next
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-ink-faint">
                      {workout.exercises.length} {workout.exercises.length === 1 ? 'exercise' : 'exercises'} · {lastDoneLabel(workout.lastDoneDay, workoutDay())}
                      {workout.sharedBy ? ` · ${workout.sharedBy.label}` : ''}
                    </p>
                  </div>
                  {data.isOwn && workout.exercises.length > 0 && (
                    <ShareTrainingLink
                      selection={{ kind: 'plan', planId: id, workoutIds: [workout.id] }}
                      label={`Share ${workout.name}`}
                      title={workout.name}
                      iconOnly
                      className="flex h-10 w-9 shrink-0 items-center justify-center rounded-lg text-ink-muted hover:bg-surface hover:text-ink"
                    />
                  )}
                  {!asPage && <button
                    type="button"
                    className="btn-primary shrink-0"
                    disabled={starting !== null || !workout.exercises.length}
                    title={workout.exercises.length ? undefined : 'This workout has no exercises yet'}
                    onClick={() => void start(workout.id)}
                  >
                    <Play className="h-4 w-4" /> {starting === workout.id ? 'Starting…' : 'Start'}
                  </button>}
                </div>
                {workout.exercises.length ? (
                  <ol className="mt-3 space-y-2">
                    {workout.exercises.map((exercise, position) => {
                      const place = supersetRuns(workout.exercises).get(exercise.id);
                      return (
                      <li key={exercise.id} className="flex gap-3 text-sm">
                        <span
                          className={clsx(
                            'grid h-6 w-6 shrink-0 place-items-center rounded-full text-[11px] font-semibold',
                            place ? 'bg-train-pull-solid text-white' : clsx(style.tint, style.text),
                          )}
                          title={place ? `Superset ${place.label}` : undefined}
                        >
                          {place ? `${place.label}${place.position}` : position + 1}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="block font-medium">
                            {exercise.exercise.name}
                            {exercise.exercise.archived && <span className="ml-2 text-xs text-ink-faint">archived</span>}
                          </span>
                          <span className="block text-xs text-ink-faint">
                            {summariseTargets(exercise.targets.map((target) => describeTarget(exercise.exercise.measure, target, unit)))}
                            {exercise.restSeconds != null ? ` · rest ${formatDuration(exercise.restSeconds)}` : ''}
                            {exercise.note ? ` · ${exercise.note}` : ''}
                          </span>
                          {exercise.alternatives?.length ? <PlanOptions exercise={exercise} unit={unit} /> : null}
                        </span>
                      </li>
                      );
                    })}
                  </ol>
                ) : (
                  <p className="mt-3 text-sm text-ink-faint">No exercises in this workout yet.</p>
                )}
              </section>
            );
          })}
        </>
      )}
    </div>
  );
}

/**
 * Spec 056: a slot's options under it, like the contents of a folder: each with its own sets and
 * rest where it has them, "Next" on the one the next start will use (in rotate mode), "You choose"
 * in pick mode.
 */
function PlanOptions({ exercise, unit }: { exercise: PlanDetailData['workouts'][number]['exercises'][number]; unit: WeightUnit }) {
  const options = [
    { exerciseId: exercise.exerciseId, name: exercise.exercise.name, measure: exercise.exercise.measure, targets: undefined as PlanTarget[] | undefined, restSeconds: undefined as number | undefined },
    ...(exercise.alternatives ?? []).map((alternative) => ({
      exerciseId: alternative.exerciseId,
      name: alternative.exercise.name,
      measure: alternative.exercise.measure,
      targets: alternative.targets,
      restSeconds: alternative.restSeconds,
    })),
  ];
  const pick = exercise.rotation === 'pick';
  const next = pick ? undefined : nextOption(options.map((option) => option.exerciseId), exercise.lastDoneExerciseId);
  return (
    <span className="mt-1.5 block border-l-2 border-border pl-2.5">
      <span className="mb-0.5 flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-ink-faint">
        <Repeat className="h-3 w-3" aria-hidden /> {pick ? 'You choose each time' : 'Takes turns'}
      </span>
      {options.map((option, index) => (
        <span key={option.exerciseId} className="flex items-baseline gap-2 py-0.5">
          <span className="w-3 shrink-0 text-[11px] tabular-nums text-ink-faint">{index + 1}</span>
          <span className="min-w-0 flex-1">
            <span className={clsx('text-sm', option.exerciseId === next ? 'font-semibold' : 'text-ink-muted')}>{option.name}</span>
            {index > 0 && (option.targets?.length || option.restSeconds != null) ? (
              <span className="block text-xs text-ink-faint">
                {option.targets?.length ? summariseTargets(option.targets.map((target) => describeTarget(option.measure, target, unit))) : 'same sets'}
                {option.restSeconds != null ? ` · rest ${formatDuration(option.restSeconds)}` : ''}
              </span>
            ) : null}
          </span>
          {option.exerciseId === next && <span className="shrink-0 rounded-full bg-accent-solid/15 px-2 py-0.5 text-[10px] font-semibold text-accent">Next</span>}
          {pick && option.exerciseId === exercise.lastDoneExerciseId && <span className="shrink-0 text-[10px] text-ink-faint">last time</span>}
        </span>
      ))}
    </span>
  );
}

/** `['8–12 reps', '8–12 reps', '8–12 reps']` → `3 × 8–12 reps`; mixed sets are listed in order. */
export function summariseTargets(parts: string[]): string {
  const groups: { text: string; count: number }[] = [];
  for (const text of parts) {
    const last = groups[groups.length - 1];
    if (last && last.text === text) last.count++;
    else groups.push({ text, count: 1 });
  }
  return groups.map((group) => (group.count > 1 ? `${group.count} × ${group.text}` : group.text)).join(', ');
}
