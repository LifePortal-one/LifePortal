'use client';

import { useState } from 'react';
import clsx from 'clsx';
import { ClipboardList, Play, SkipForward } from 'lucide-react';
import type { PlanList, PlanListItem } from '@life-portal/shared-types';
import { relativeDays } from '@life-portal/shared-domain';
import { ErrorNote } from '../ui';
import { api, ApiError } from '../../lib/api';
import { revalidate, useApi } from '../../lib/hooks';
import { PLANS_KEY, useWorkoutDay } from '../../lib/training';
import { StartCancelled, trainingWrites } from '../../lib/training-offline';
import { GROUP_STYLES, planGroup } from '../../lib/training-colors';

/** `last done 3 days ago`, `last done today`, or `not done yet`. Display only. */
export function lastDoneLabel(lastDoneDay: string | undefined, today: string): string {
  return lastDoneDay ? `last done ${relativeDays(today, lastDoneDay)}` : 'not done yet';
}

/**
 * LP-530: the current plan (the one last switched to), or undefined. One plan at a time: the
 * server derives it, and Home's Play starts the same one.
 */
export function useCurrentPlan(): PlanListItem | undefined {
  const today = useWorkoutDay()();
  return useApi<PlanListItem[]>(`/training/plans/suggested?today=${today}`).data?.[0];
}

/**
 * The Workout tab with nothing open (spec 023 US3): the current plan's next workout in one tap.
 * Nothing shows for someone who has not used a plan in the last 28 days.
 */
export function SuggestedPlans() {
  const workoutDay = useWorkoutDay();
  const today = workoutDay();
  const current = useCurrentPlan();
  const [starting, setStarting] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { data: list } = useApi<PlanList>(PLANS_KEY);
  // LP-556: the workout just skipped, for Undo.
  const [skipped, setSkipped] = useState<{ planId: string; id: string; name: string } | null>(null);
  const [moving, setMoving] = useState(false);

  const setNext = async (planId: string, workout: { id: string; name: string }, skip: boolean) => {
    setMoving(true);
    setError(null);
    try {
      await api.put(`/training/plans/${planId}/next?today=${workoutDay()}`, { workoutId: workout.id, ...(skip ? { skip } : {}) });
      setSkipped(skip ? { planId, id: workout.id, name: workout.name } : null);
      await Promise.all([revalidate('/training/plans'), revalidate('/training/summary'), revalidate('/dashboard')]);
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not reach the server. Try again.');
    } finally {
      setMoving(false);
    }
  };

  const start = async (plan: PlanListItem) => {
    if (!plan.nextWorkout) return;
    setStarting(plan.id);
    setError(null);
    try {
      // Spec 028: started on the device from the cached plan; sent when there is a connection.
      await trainingWrites.start(workoutDay(), { planId: plan.id, planWorkoutId: plan.nextWorkout.id });
    } catch (caught) {
      if (caught instanceof StartCancelled) return;
      setError(caught instanceof Error ? caught.message : 'Could not start the workout.');
    } finally {
      setStarting(null);
    }
  };

  const plans = current?.nextWorkout ? [current] : [];
  if (!plans.length) return null;
  return (
    <section>
      <h2 className="mb-2 px-1 text-sm font-bold">Next from your plan</h2>
      <ul className="space-y-2">
        {plans.map((plan) => {
          const style = GROUP_STYLES[planGroup(plan.id, list?.shared.findIndex((item) => item.id === plan.id))];
          return (
            <li key={plan.id} className={clsx('relative overflow-hidden rounded-2xl bg-gradient-to-br p-4 text-white shadow-md', style.gradient)}>
              <div aria-hidden className="pointer-events-none absolute -right-8 -top-10 h-28 w-28 rounded-full bg-white/10" />
              <div className="relative flex items-center gap-3">
                <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/20">
                  <ClipboardList className="h-5 w-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-base font-bold">{plan.nextWorkout?.name}</span>
                  <span className="block truncate text-xs text-white/85">
                    {plan.name} · {lastDoneLabel(plan.lastDoneDay, today)}
                  </span>
                </span>
                {plan.nextWorkout && plan.workoutCount > 1 && (
                  <button
                    type="button"
                    data-haptic
                    className="-mx-2 grid h-11 w-10 shrink-0 place-items-center text-white/85 transition-colors hover:text-white disabled:opacity-60"
                    disabled={moving || starting !== null}
                    onClick={() => plan.nextWorkout && void setNext(plan.id, plan.nextWorkout, true)}
                    aria-label={`Skip ${plan.nextWorkout.name}`}
                    title="Skip"
                  >
                    <SkipForward className="h-5 w-5" />
                  </button>
                )}
                <button
                  type="button"
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-white px-3 py-2 text-sm font-bold text-slate-900 shadow transition-colors hover:bg-white/90 disabled:opacity-60"
                  disabled={starting !== null || moving}
                  onClick={() => void start(plan)}
                  aria-label={`Start ${plan.nextWorkout?.name} from ${plan.name}`}
                >
                  <Play className="h-4 w-4" /> {starting === plan.id ? 'Starting…' : 'Start'}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
      {skipped && skipped.planId === current?.id && (
        <p role="status" className="mt-1 flex items-center gap-1 px-1 text-xs text-ink-muted">
          <span className="truncate">Skipped {skipped.name}.</span>
          <button type="button" className="min-h-9 shrink-0 px-1 font-semibold text-accent disabled:opacity-60" disabled={moving} onClick={() => void setNext(skipped.planId, skipped, false)}>
            Undo
          </button>
        </p>
      )}
      {error && <div className="mt-2"><ErrorNote message={error} /></div>}
    </section>
  );
}
