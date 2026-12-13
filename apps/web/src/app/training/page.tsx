'use client';

import clsx from 'clsx';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Camera, ChevronLeft, ChevronRight, ClipboardList, Dumbbell, History as HistoryIcon, Library, type LucideIcon } from 'lucide-react';
import type { ExternalWorkout, SessionListItem, SessionPage, TrainingSummary } from '@life-portal/shared-types';
import { addDays, diffDays, formatDay, mergeExternalWorkouts, weekdayOf } from '@life-portal/shared-domain';
import { ExternalWorkoutRow } from '../../components/training/external-workout-row';
import { AppShell } from '../../components/app-shell';
import { ExerciseLibrary } from '../../components/training/exercise-library';
import { Plans } from '../../components/training/plans';
import { hasUnsavedPlanEdit } from '../../components/training/plan-editor';
import { GlassPill } from '../../components/glass-pill';
import { TrainingHero } from '../../components/training/training-hero';
import { HistoryRow } from '../../components/training/history-row';
import { HistoryCalendar, HistoryLayoutSwitch, HistoryTiles, keepHistoryLayout, readHistoryLayout, type HistoryLayout } from '../../components/training/history-views';
import { TrainingSettingsButton, TrainingSettingsModal } from '../../components/training/training-settings';
import { CurrentWorkout, WorkoutSession } from '../../components/training/workout-session';
import { ErrorNote, Spinner } from '../../components/ui';
import { api } from '../../lib/api';
import { useApi } from '../../lib/hooks';
import { formatDuration, useWorkoutDay } from '../../lib/training';
import { useHistoryPage, useSessionDetail } from '../../lib/training-offline';
import { OPEN_PLAN_EVENT, OPEN_WORKOUT_EVENT, WIDGET_START_EVENT, setWorkoutOnScreen, takeWidgetStart } from '../../lib/training-workout';
import { useCurrentSession, useStartWorkout } from '../../lib/training-offline';

const TABS: readonly { id: 'workout' | 'plans' | 'history' | 'exercises'; label: string; icon: LucideIcon }[] = [
  { id: 'workout', label: 'Workout', icon: Dumbbell },
  { id: 'plans', label: 'Plans', icon: ClipboardList },
  { id: 'history', label: 'History', icon: HistoryIcon },
  { id: 'exercises', label: 'Exercises', icon: Library },
];
type Tab = (typeof TABS)[number]['id'];

export default function TrainingPage() {
  return (
    <AppShell>
      <Training />
    </AppShell>
  );
}

function Training() {
  // LP-120: opened at a plan (the coach's "Open plan"): the Plans tab.
  const [tab, setTabNow] = useState<Tab>('workout');
  const tabRef = useRef(tab);
  tabRef.current = tab;
  // LP-230: leaving Plans while its editor holds unsaved changes asks first, as Back does (LP-178).
  const setTab = useCallback((next: Tab) => {
    if (next !== tabRef.current && tabRef.current === 'plans' && hasUnsavedPlanEdit() && !window.confirm('Discard your changes to this plan?')) {
      return false;
    }
    setTabNow(next);
    return true;
  }, []);
  useEffect(() => {
    // LP-231: the plan editor's address (`?editPlan=`) opens Plans too, on a reload or a link.
    const query = new URLSearchParams(window.location.search);
    if (query.has('plan') || query.has('editPlan')) setTab('plans');
    const open = () => setTab('plans');
    window.addEventListener(OPEN_PLAN_EVENT, open);
    return () => window.removeEventListener(OPEN_PLAN_EVENT, open);
  }, [setTab]);
  // LP-143: Start on the phone's workout widget: the workout starts here, once per tap.
  const { start: startWorkout } = useStartWorkout();
  const { data: openSession } = useCurrentSession();
  const latest = useRef({ openSession, startWorkout });
  latest.current = { openSession, startWorkout };
  useEffect(() => {
    // Taken once: a request is never acted on twice.
    const fromWidget = () => {
      const from = takeWidgetStart();
      if (!from) return;
      setTab('workout');
      // A workout already open is the one to carry on with.
      if (!latest.current.openSession) void latest.current.startWorkout(from);
    };
    fromWidget();
    window.addEventListener(WIDGET_START_EVENT, fromWidget);
    return () => window.removeEventListener(WIDGET_START_EVENT, fromWidget);
  }, [setTab]);
  const [settings, setSettings] = useState(false);
  const today = useWorkoutDay()();
  // The same summary the hero reads. On the Workout tab an open workout's header replaces the hero,
  // at once when one starts here: the summary is read again only a moment later (LP-400).
  const summary = useApi<TrainingSummary>(`/training/summary?today=${today}`);
  const heroHidden = tab === 'workout' && (openSession?.status === 'open' || !!summary.data?.openSessionId);
  // Spec 025: the pinned workout bar hides while the workout itself is on screen, and its tap
  // brings this page back to the Workout tab.
  useEffect(() => {
    setWorkoutOnScreen(tab === 'workout');
    return () => setWorkoutOnScreen(false);
  }, [tab]);
  useEffect(() => {
    const open = () => {
      if (setTab('workout')) window.scrollTo({ top: 0 });
    };
    window.addEventListener(OPEN_WORKOUT_EVENT, open);
    return () => window.removeEventListener(OPEN_WORKOUT_EVENT, open);
  }, [setTab]);
  // Issue #30 (correcting #26): Training has no visible title row in any tab or state. The tab
  // strip already says where you are, and the row cost about 60 px on a phone. The heading stays
  // for screen readers. Training's settings gear is at the top right of the hero; where
  // the hero is hidden it is the strip's last cell instead, so exactly one is on screen
  // everywhere, one tap away with or without a workout.
  return (
    // LP-265: on a desktop a column of a readable width, centred.
    <div className="desk:mx-auto desk:max-w-5xl">
      <h1 className="sr-only">Training</h1>
      <TrainingHero
        hidden={heroHidden}
        action={<TrainingSettingsButton placement="hero" onClick={() => setSettings(true)} />}
      />
      <div
        className="glass-tabs mb-4 flex items-stretch gap-1 rounded-2xl border p-1"
        data-no-tab-swipe
      >
        <div role="tablist" aria-label="Training" className="relative grid min-w-0 flex-1 grid-cols-4 gap-1">
          <GlassPill />
          {TABS.map((item) => {
            const Icon = item.icon;
            const selected = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={selected}
                className={clsx(
                  'flex min-h-[3rem] flex-col items-center justify-center gap-0.5 rounded-xl border border-transparent px-1 py-1.5 text-xs font-semibold transition-colors',
                  selected ? 'glass-tab-on' : 'text-ink-muted hover:bg-ink/5 hover:text-ink',
                )}
                onClick={() => setTab(item.id)}
              >
                <Icon className="h-4 w-4" aria-hidden />
                <span className="max-w-full text-center">{item.label}</span>
              </button>
            );
          })}
        </div>
        {heroHidden && <TrainingSettingsButton placement="tabs" onClick={() => setSettings(true)} />}
      </div>
      {tab === 'workout' && <CurrentWorkout onBrowsePlans={() => setTab('plans')} />}
      {tab === 'plans' && <Plans onStarted={() => setTab('workout')} />}
      {tab === 'history' && <History />}
      {tab === 'exercises' && <ExerciseLibrary />}
      <TrainingSettingsModal open={settings} onClose={() => setSettings(false)} />
    </div>
  );
}

/** Past sessions, newest day first, 20 at a time; one opens for reading and editing. */
function History() {
  const [openId, setOpenId] = useState<string | null>(null);
  const [older, setOlder] = useState<SessionListItem[]>([]);
  const [cursor, setCursor] = useState<string | undefined>();
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  // LP-116: a list, a grid of photos, or a calendar.
  const [layout, setLayout] = useState<HistoryLayout>('list');
  useEffect(() => setLayout(readHistoryLayout()), []);
  // Spec 028: with workouts kept on this device (started or changed offline) applied.
  const { data, error, isLoading } = useHistoryPage();
  const today = useWorkoutDay()();
  // LP-153: other apps' workouts over the same span as the workouts loaded (two months at least).
  const loaded = [...(data?.sessions ?? []), ...older];
  const from = loaded.reduce((min, session) => (session.day < min ? session.day : min), addDays(today, -60));
  const external = useApi<ExternalWorkout[]>(data ? `/training/external-workouts?from=${from}&to=${today}` : null);

  if (openId) return <SessionView id={openId} onBack={() => setOpenId(null)} />;
  if (isLoading) return <Spinner />;
  if (error) return <ErrorNote message={(error as Error).message} />;
  if (!data) return null;

  const sessions = [...data.sessions, ...older.filter((s) => !data.sessions.some((d) => d.id === s.id))];
  const next = older.length ? cursor : data.nextCursor;
  const loadMore = async () => {
    if (!next) return;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const page = await api.get<SessionPage>(`/training/sessions?cursor=${encodeURIComponent(next)}`);
      setOlder((current) => [...current, ...page.sessions]);
      setCursor(page.nextCursor);
    } catch (caught) {
      setMoreError((caught as Error).message);
    } finally {
      setLoadingMore(false);
    }
  };

  const { attached, standalone } = mergeExternalWorkouts(sessions, external.data ?? []);

  if (!sessions.length && !standalone.length) {
    return (
      <div className="card flex flex-col items-center gap-2 p-8 text-center">
        <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-train-pull/10 text-train-pull">
          <HistoryIcon className="h-6 w-6" />
        </span>
        <p className="text-sm font-semibold">No workouts yet</p>
        <p className="text-xs text-ink-faint">Start one on the Workout tab and it shows up here.</p>
        <ProgressPhotosLink />
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <ProgressPhotosLink />
      <HistoryLayoutSwitch
        value={layout}
        onChange={(next) => {
          setLayout(next);
          keepHistoryLayout(next);
        }}
      />
      {layout === 'tiles' && <HistoryTiles sessions={sessions} onOpen={setOpenId} />}
      {layout === 'calendar' && <HistoryCalendar sessions={sessions} today={today} onOpen={setOpenId} />}
      {layout === 'list' && groupByWeek(sessions, today, standalone).map((week) => (
        <section key={week.start}>
          <header className="mb-2 flex items-baseline justify-between gap-3 px-1">
            <h2 className="text-sm font-bold">{week.label}</h2>
            <p className="shrink-0 text-xs tabular-nums text-ink-faint">
              {week.sessions.length > 0 && (
                <>
                  {week.sessions.length} {week.sessions.length === 1 ? 'workout' : 'workouts'} · {week.sets} {week.sets === 1 ? 'set' : 'sets'} ·{' '}
                  {formatDuration(week.seconds)}
                </>
              )}
              {week.others.length > 0 && `${week.sessions.length ? ' · +' : ''}${week.others.length} from other apps`}
            </p>
          </header>
          <ul className="space-y-2">
            {week.rows.map((row) =>
              'setCount' in row ? (
                <li key={row.id}>
                  <HistoryRow session={row} onOpen={() => setOpenId(row.id)} alongside={attached.get(row.id)} />
                </li>
              ) : (
                <li key={`external-${row.id}`}>
                  <ExternalWorkoutRow workout={row} />
                </li>
              ),
            )}
          </ul>
        </section>
      ))}
      {moreError && <ErrorNote message={moreError} />}
      {next && (
        <button type="button" className="btn-ghost w-full" disabled={loadingMore} onClick={() => void loadMore()}>
          {loadingMore ? 'Loading…' : 'Older workouts'}
        </button>
      )}
    </div>
  );
}

/** Spec 055: progress photos live beside History. */
function ProgressPhotosLink() {
  return (
    <Link href="/training/progress" className="card flex items-center gap-3 p-3 hover:border-accent/40">
      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-accent-solid/10 text-accent">
        <Camera className="h-5 w-5" aria-hidden />
      </span>
      <span className="min-w-0 flex-1 text-left">
        <span className="block text-sm font-semibold">Progress photos</span>
        <span className="block text-xs text-ink-faint">Private photos of your body over time</span>
      </span>
      <ChevronRight className="h-4 w-4 shrink-0 text-ink-faint" aria-hidden />
    </Link>
  );
}

interface Week {
  start: string;
  label: string;
  sessions: SessionListItem[];
  /** LP-153: other apps' workouts that week (not ours), counted apart. */
  others: ExternalWorkout[];
  /** Ours and theirs, newest first. */
  rows: (SessionListItem | ExternalWorkout)[];
  sets: number;
  seconds: number;
}

/** Monday-start weeks, newest first, with totals summed from the rows already loaded. */
function groupByWeek(sessions: SessionListItem[], today: string, others: ExternalWorkout[] = []): Week[] {
  const monday = (day: string) => addDays(day, -((weekdayOf(day) + 6) % 7));
  const thisWeek = monday(today);
  const weeks = new Map<string, Week>();
  const weekOf = (day: string) => {
    const start = monday(day);
    const ago = Math.round(diffDays(start, thisWeek) / 7);
    const week = weeks.get(start) ?? {
      start,
      label: ago <= 0 ? 'This week' : ago === 1 ? 'Last week' : `Week of ${formatDay(start)}`,
      sessions: [],
      others: [],
      rows: [],
      sets: 0,
      seconds: 0,
    };
    weeks.set(start, week);
    return week;
  };
  for (const session of sessions) {
    const week = weekOf(session.day);
    week.sessions.push(session);
    week.rows.push(session);
    week.sets += session.setCount;
    week.seconds += session.durationSeconds;
  }
  // Only within the weeks loaded so far: older ones arrive with "Older workouts".
  const oldest = sessions.reduce<string | null>((min, session) => (!min || session.day < min ? session.day : min), null);
  for (const other of others) {
    if (oldest && other.day < monday(oldest)) continue;
    const week = weekOf(other.day);
    week.others.push(other);
    week.rows.push(other);
  }
  for (const week of weeks.values()) week.rows.sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1));
  return [...weeks.values()].sort((a, b) => (a.start < b.start ? 1 : -1));
}

function SessionView({ id, onBack }: { id: string; onBack: () => void }) {
  const { data, error, isLoading } = useSessionDetail(id);
  return (
    <div className="space-y-3">
      <button type="button" className="btn-ghost" onClick={onBack}>
        <ChevronLeft className="h-4 w-4" /> All workouts
      </button>
      {isLoading && <Spinner />}
      {error && <ErrorNote message={(error as Error).message} />}
      {data && <WorkoutSession session={data} onGone={onBack} />}
    </div>
  );
}
