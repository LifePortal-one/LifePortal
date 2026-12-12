'use client';

import clsx from 'clsx';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { workoutElapsedSeconds } from '@life-portal/shared-domain';
import { ChevronRight, Dumbbell, Timer } from 'lucide-react';
import type { SessionDetail } from '@life-portal/shared-types';
import { API_URL, api } from '../../lib/api';
import { workoutChangedElsewhere } from '../../lib/training-after-write';
import { describeSet, formatDuration, useTrainingProfile } from '../../lib/training';
import { useCurrentSession } from '../../lib/training-offline';
import {
  OPEN_WORKOUT_EVENT,
  restLeft,
  sessionFocus,
  setGoal,
  useRestControls,
  useWorkoutOnScreen,
} from '../../lib/training-workout';
import { useDraftsVersion } from '../../lib/training-drafts';
import { trainingWrites } from '../../lib/training-offline';
import { LOCK_SCREEN_EXTRA_REST, LpLiveWorkout, WIDGET_REST_STEP, liveWorkoutAvailable, liveWorkoutState } from '../../lib/live-workout';
import { nextPlannedSet } from './set-table';
import { lockScreenSteps, stepIds } from './lock-screen-steps';

/**
 * Spec 025: a slim bar under the app header while a workout is open, on every page: how long it
 * has been going, the current exercise, and the rest countdown while one runs. Tapping it opens
 * the workout. It hides while the workout itself is on screen (the Training page's Workout tab),
 * which already shows all of this.
 *
 * It lives inside the header, so `--header-offset` includes it and the rest timer still sticks
 * right under it. Display only: everything is derived from the open session.
 */
export function WorkoutBar({ enabled, push = false }: { enabled: boolean; push?: boolean }) {
  // Spec 028: the open workout as this device sees it, including one started offline.
  const { data, none } = useCurrentSession(enabled);
  const onScreen = useWorkoutOnScreen();
  const open = data?.status === 'open' ? data : undefined;
  if (enabled && none) return <LiveWorkoutClear />;
  if (!enabled || !open) return null;
  return (
    <>
      {push && <RestAlarmSync session={open} />}
      <LiveWorkoutSync session={open} />
      {!onScreen && <Bar session={open} />}
    </>
  );
}

/**
 * LP-324: the server says no workout is open, so nothing may stay on the home-screen widget or
 * the lock screen. `LiveWorkoutSync` clears them only when a workout it showed closes; one left
 * behind (the app closed mid-workout, a workout finished elsewhere) stayed there for good.
 */
function LiveWorkoutClear() {
  useEffect(() => {
    if (liveWorkoutAvailable()) void LpLiveWorkout.end({}).catch(() => undefined);
  }, []);
  return null;
}

/**
 * Spec 025: keeps the server's rest alarm in step with the rest shown here, so a push says "Rest
 * over" when it ends, even with the phone locked. Sent after each set, ±15 s and Skip; a rest
 * of 0 (mid-superset) or a skipped one cancels it. Renders nothing. Mounted with the header, so
 * it works on every page, not only on Training.
 */
function RestAlarmSync({ session }: { session: SessionDetail }) {
  const profile = useTrainingProfile();
  useDraftsVersion();
  const focus = sessionFocus(session, [], profile.defaultRestSeconds);
  const controls = useRestControls(session.lastSetAt);
  const total = focus.restSeconds + controls.addSeconds;
  const due = session.lastSetAt && !controls.skipped && total > 0 ? Date.parse(session.lastSetAt) + total * 1000 : null;
  const sent = useRef<number | null | undefined>(undefined);
  useEffect(() => {
    // Nothing set from here yet and nothing to set: no request on every page load.
    if (due === sent.current || (due === null && sent.current === undefined)) return;
    if (due !== null && due <= Date.now()) return;
    sent.current = due;
    api
      .put(`/training/sessions/${session.id}/rest-alarm`, { at: due === null ? null : new Date(due).toISOString() })
      .catch(() => {
        // The in-app timer still works; try again on the next change.
        sent.current = undefined;
      });
  }, [due, session.id]);
  return null;
}

/**
 * LP-135/136: the open workout on the lock screen (a Live Activity on an iPhone, an ongoing
 * notification on Android), kept in step with what the bar shows, and its buttons: Set done logs
 * the next set as planned through the offline outbox, +30 s lengthens this rest (the same control
 * as the timer's), Open opens the workout. Ends when the workout closes. Nothing without the plugin.
 */
function LiveWorkoutSync({ session }: { session: SessionDetail }) {
  const router = useRouter();
  const pathname = usePathname();
  const profile = useTrainingProfile();
  useDraftsVersion();
  const [available] = useState(liveWorkoutAvailable);
  const [, wake] = useState(0);
  const focus = sessionFocus(session, [], profile.defaultRestSeconds);
  const controls = useRestControls(session.lastSetAt);
  const current = focus.current;
  const next = current ? nextPlannedSet(current, profile.weightUnit) : undefined;
  // The phone logs Set done itself with this workout's key (the page sleeps while it is locked).
  const [key, setKey] = useState<{ sessionId: string; key: string } | null>(null);
  const [keyTry, retryKey] = useState(0);
  useEffect(() => {
    if (!available) return;
    let live = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    api
      .post<{ key: string }>('/training/live-workout/key', { sessionId: session.id })
      .then((answer) => live && setKey({ sessionId: session.id, key: answer.key }))
      // Offline, or a workout started offline and not sent yet: Set done goes through the page.
      .catch(() => {
        if (live) timer = setTimeout(() => retryKey((n) => n + 1), 60_000);
      });
    return () => {
      live = false;
      if (timer) clearTimeout(timer);
    };
  }, [available, session.id, keyTry]);
  const lockKey = key?.sessionId === session.id ? key.key : undefined;
  const steps = available && lockKey ? lockScreenSteps(session, profile.defaultRestSeconds, stepIds(session.id), undefined, profile.weightUnit) : [];
  const state = {
    ...liveWorkoutState({
      session,
      current: current && {
        name: current.snapshot.name,
        done: current.sets.length,
        goal: setGoal(current),
        ...(next ? { detail: describeSet(next, current.snapshot.measure, profile.weightUnit) } : {}),
      },
      restSeconds: focus.restSeconds,
      rest: controls,
      canLogSet: next !== undefined,
      now: Date.now(),
    }),
    ...(lockKey && steps.length ? { lockScreen: { url: `${API_URL}/training/live-workout/sets`, key: lockKey, steps, unit: profile.weightUnit } } : {}),
  };
  const message = JSON.stringify(state);

  useEffect(() => {
    if (!available) return;
    void LpLiveWorkout.update(JSON.parse(message)).catch(() => undefined);
    // When the rest ends, draw again so the countdown gives way to the exercise.
    const ends = state.restEndsAt ? Date.parse(state.restEndsAt) - Date.now() : -1;
    if (ends <= 0) return;
    const timer = setTimeout(() => wake((n) => n + 1), ends + 250);
    return () => clearTimeout(timer);
    // `message` holds everything `state` says.
  }, [available, message]);

  // The workout closed (finished, discarded, or signed out): off the lock screen.
  useEffect(() => {
    if (!available) return;
    return () => {
      // Gone at once: finished or discarded, nothing is left to do on the lock screen.
      void LpLiveWorkout.end({}).catch(() => undefined);
    };
  }, [available, session.id]);

  // The buttons, with what is current at the moment they are pressed.
  const latest = useRef({ current, next, controls, session, state });
  latest.current = { current, next, controls, session, state };
  useEffect(() => {
    if (!available) return;
    const handle = LpLiveWorkout.addListener('liveWorkoutAction', ({ action, sessionId }) => {
      const now = latest.current;
      if (sessionId && sessionId !== now.session.id) return;
      // +30 s only lengthens a rest that is still running, as on the lock screen.
      if (action === 'addRest') {
        if (now.state.restEndsAt && Date.parse(now.state.restEndsAt) > Date.now()) now.controls.adjust(LOCK_SCREEN_EXTRA_REST);
      }
      // LP-143: the widget's ±15 s, which the phone has already shown.
      else if (action === 'restMore' || action === 'restLess') {
        if (now.state.restEndsAt && Date.parse(now.state.restEndsAt) > Date.now()) now.controls.adjust(action === 'restMore' ? WIDGET_REST_STEP : -WIDGET_REST_STEP);
      }
      else if (action === 'setLogged') workoutChangedElsewhere();
      else if (action === 'setDone' && now.current && now.next) void trainingWrites.logSet(now.session.id, now.current, now.next).catch(() => undefined);
      else if (action === 'open') {
        if (pathname === '/training') window.dispatchEvent(new Event(OPEN_WORKOUT_EVENT));
        else router.push('/training');
      }
    });
    return () => void handle.then((h) => h.remove()).catch(() => undefined);
  }, [available, pathname, router]);
  return null;
}

function Bar({ session }: { session: SessionDetail }) {
  const router = useRouter();
  const pathname = usePathname();
  const profile = useTrainingProfile();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  useDraftsVersion();
  const focus = sessionFocus(session, [], profile.defaultRestSeconds);
  const controls = useRestControls(session.lastSetAt);
  const left = restLeft(session.lastSetAt, focus.restSeconds, controls, now);
  const resting = left !== undefined && left > 0;
  // Paused time does not count; the clock stands still while paused.
  const elapsed = workoutElapsedSeconds(session, now);

  const openWorkout = () => {
    if (pathname === '/training') window.dispatchEvent(new Event(OPEN_WORKOUT_EVENT));
    else router.push('/training');
  };

  return (
    <div className="mx-auto max-w-7xl px-3 pb-2">
      <button
        type="button"
        onClick={openWorkout}
        className="flex w-full items-center gap-3 rounded-2xl bg-gradient-to-r from-train-legs-solid to-train-pull-solid px-3 py-2 text-left text-white shadow-sm transition-opacity active:opacity-90"
        aria-label={`Workout in progress, ${formatDuration(elapsed)}. Open it`}
      >
        <span className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-white/20">
          <Dumbbell className="h-4 w-4" aria-hidden />
          <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-success-solid ring-2 ring-train-legs-solid motion-safe:animate-pulse" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block line-clamp-2 break-words text-sm font-semibold leading-tight">
            {session.isStale ? 'Unfinished workout' : (focus.current?.snapshot.name ?? 'Ready to finish')}
          </span>
          <span className="block truncate text-[11px] text-white/80">
            {[session.plan?.workoutName ?? 'Workout in progress', focus.current ? '' : 'every exercise done']
              .filter(Boolean)
              .join(' · ')}
          </span>
        </span>
        <span className="flex shrink-0 flex-col items-end tabular-nums">
          <span className={clsx('flex items-center gap-1 text-sm font-bold', resting && 'text-white/70')}>
            {!session.isStale && formatDuration(elapsed)}
          </span>
          {resting && (
            <span className="flex items-center gap-1 rounded-full bg-white/25 px-1.5 text-[11px] font-semibold">
              <Timer className="h-3 w-3" aria-hidden /> {formatDuration(left)}
            </span>
          )}
        </span>
        <ChevronRight className="h-4 w-4 shrink-0 text-white/80" aria-hidden />
      </button>
    </div>
  );
}
