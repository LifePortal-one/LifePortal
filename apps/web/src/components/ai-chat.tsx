'use client';

import clsx from 'clsx';
import Link from 'next/link';
import { DropOverlay, useFileDrop } from '../lib/file-drop';
import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ArrowLeft, Brain, CalendarCheck, Check, ChevronDown, Globe, ImageOff, ImagePlus, Images, Repeat, Sparkles, Trash2, X } from 'lucide-react';
import {
  AI_CHAT_MAX_LENGTH,
  AI_COACH_LABELS,
  AI_COACHES,
  MAX_COACH_PHOTOS,
  type AiCoach,
  type AiChatMessage,
  type AiChatProgress,
  type AiChatSendResult,
  type AiChatView,
  type AiUsageMe,
  type AiFoodCard,
  type AiLogCard,
  type AiMealPlanCard,
  type AiTrainingPlanCard,
  type MealScan,
  type MealScansPage,
  type MyPlan,
  type PlanDetail,
  type PortalState,
} from '@life-portal/shared-types';
import { FoodThumb } from './food-thumb';
import { coachTagIn, mgToG, tagCoachIn, trainingDaysText } from '@life-portal/shared-domain';
import { api, ApiError, NetworkError } from '../lib/api';
import { revalidate, useApi } from '../lib/hooks';
import { actingPageId } from '../lib/identity';
import { todayLocal } from '../lib/local-day';
import { useLiveConnected, useLiveEvents } from '../lib/live';
import { PROVIDER_NAME } from '../lib/meal-guess';
import { coachPhoto, type CoachPhoto } from '../lib/coach-photos';
import { coachTurn, forgetCoachTurn, sendToCoach, turnLabel, useCoachTurn } from '../lib/coach-turn';
import { ChatPhotoViewer } from './chat-photo-viewer';
import { ChooseChat, Composer, DESK_CHAT_FRAME } from './messages';
import { useKeyboardFrame } from '../lib/keyboard-frame';
import { NativeGlassButton } from './native-glass-button';
import { CHAT_GLASS_BUTTON } from '../lib/chat-chrome';
import { OlderMessages, useChatScroll } from '../lib/chat-scroll';
import { withMessageReplaced, withServerMessages } from '../lib/ai-chat-messages';
import { ErrorNote, Modal, Spinner } from './ui';
import { PlusInvite } from './plus-invite';
import { BuyCreditsButton, CreditsSheet, CreditsSummary } from './coach-credits';
import { ChatMarkdown } from './chat-markdown';
import { CoachMoreCard, PlanRuleList, targetsText } from './coach-cards';
import { setScreenNav } from '../lib/screen-nav';
import { useRouter } from 'next/navigation';
import { StartCancelled, trainingWrites, useCurrentSession } from '../lib/training-offline';
import { planKey, useWorkoutDay } from '../lib/training';
import { openTrainingPlan } from '../lib/training-workout';

export const AI_CHAT_PATH = '/messages/ai';

const SLOT_LABEL: Record<string, string> = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snack', uncategorized: 'Other' };

function AiMark({ size = 36 }: { size?: number }) {
  return (
    <span className="flex shrink-0 items-center justify-center rounded-full bg-accent-solid/15 text-accent" style={{ width: size, height: size }} aria-hidden>
      <Sparkles size={Math.round(size * 0.5)} />
    </span>
  );
}

/**
 * LP-54: the AI conversation, pinned at the top of Messages for anyone with Food on (not when
 * acting as a page: the chat reads one person's diary).
 */
export function AiChatRow() {
  const portal = useApi<PortalState>('/portal').data;
  if (!portal?.access.nutrition || actingPageId()) return null;
  return (
    <Link href={AI_CHAT_PATH} className="-mx-2 mb-1 flex items-center gap-3 rounded-xl px-2 py-2 active:bg-surface-raised hover:bg-surface-raised">
      <AiMark size={52} />
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium">AI coach</span>
        <span className="block truncate text-sm text-ink-muted">Ask about your day, or say what you ate</span>
      </span>
    </Link>
  );
}

/** The web pages an answer drew on, under it, so the person can check them. */
function AnswerSources({ sources }: { sources: { url: string; title: string }[] }) {
  const host = (url: string) => {
    try {
      return new URL(url).hostname.replace(/^www\./, '');
    } catch {
      return url;
    }
  };
  return (
    <div className="mt-1 max-w-[85%] text-[11px] text-ink-faint">
      <span className="flex items-center gap-1">
        <Globe size={11} aria-hidden /> From the web
      </span>
      <ol className="mt-0.5 space-y-0.5">
        {sources.map((source, index) => (
          <li key={source.url} className="truncate">
            {index + 1}.{' '}
            <a href={source.url} target="_blank" rel="noreferrer noopener" className="text-accent underline-offset-2 hover:underline">
              {source.title}
            </a>{' '}
            <span>· {host(source.url)}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function errorText(caught: unknown, fallback: string) {
  if (caught instanceof NetworkError) return 'The AI needs a connection. Your message was not sent.';
  return caught instanceof Error ? caught.message : fallback;
}

/** LP-519: what became of a card, with Undo when the coach did it because it was asked to. */
export function CardDone({ card, pending, onUndo, done, not }: { card: { status: string; direct?: true; undone?: true }; pending: boolean; onUndo: () => void; done: string; not: string }) {
  if (card.status !== 'logged') return <p className="mt-2 text-xs font-medium text-ink-muted">{card.undone ? 'Undone' : not}</p>;
  return (
    <div className="mt-2 flex items-center justify-between gap-3">
      <p className="flex items-center gap-1 text-xs font-medium text-ink-muted">
        <Check size={14} className="text-success" aria-hidden /> {done}
      </p>
      {card.direct && (
        <button type="button" className="btn-ghost" disabled={pending} onClick={onUndo}>
          {pending ? 'Undoing…' : 'Undo'}
        </button>
      )}
    </div>
  );
}

function LogCard({ message, card, onChange }: { message: AiChatMessage; card: AiLogCard; onChange: (next: AiChatMessage) => void }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const total = card.items.reduce((sum, item) => sum + item.energyKcal, 0);
  const protein = card.items.reduce((sum, item) => sum + item.proteinMg, 0);
  const act = (what: 'log' | 'dismiss' | 'undo') => {
    setPending(true);
    setError(null);
    api
      .post<AiChatMessage>(`/ai/chat/messages/${message.id}/cards/${card.id}/${what}`)
      .then((next) => {
        onChange(next);
        if (what !== 'dismiss') void revalidate('/nutrition');
      })
      .catch((caught: unknown) => setError(errorText(caught, 'That could not be logged.')))
      .finally(() => setPending(false));
  };
  return (
    <div className={clsx('mt-2 w-full max-w-sm rounded-2xl border border-border bg-surface p-3 text-sm text-ink', card.status === 'dismissed' && 'opacity-60')}>
      <p className="text-xs font-semibold uppercase tracking-wide text-ink-faint">
        {SLOT_LABEL[card.slot] ?? card.slot}
        {card.day !== todayLocal() ? ` · ${new Date(`${card.day}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}` : ''}
      </p>
      <ul className="mt-1.5 space-y-1">
        {card.items.map((item, index) => (
          <li key={index} className="flex items-center gap-2.5">
            <FoodThumb name={item.name} imageUrl={item.look?.imageUrl} brand={item.look?.brand} macros={item.look?.macros ?? { proteinMg: item.proteinMg, carbMg: 0, fatMg: 0 }} size={36} />
            <span className="min-w-0 flex-1">
              <span className="block truncate">{item.name}</span>
              <span className="tabular block text-xs text-ink-faint">
                {item.amount} {item.unit}
              </span>
            </span>
            <span className="tabular shrink-0 text-ink-muted">{item.energyKcal.toLocaleString()} kcal</span>
          </li>
        ))}
      </ul>
      <p className="mt-1.5 border-t border-border pt-1.5 text-xs text-ink-muted">
        {total.toLocaleString()} kcal · protein {mgToG(protein, 1)} g
      </p>
      {error && <p className="mt-2 text-xs text-danger">{error}</p>}
      {card.status === 'proposed' ? (
        <div className="mt-2 flex gap-2">
          <button type="button" className="btn-primary" disabled={pending} onClick={() => act('log')}>
            {pending ? 'Logging…' : 'Log'}
          </button>
          <button type="button" className="btn-ghost" disabled={pending} onClick={() => act('dismiss')}>
            Not now
          </button>
        </div>
      ) : (
        <CardDone card={card} pending={pending} onUndo={() => act('undo')} done="Logged" not="Not logged" />
      )}
    </div>
  );
}

/** LP-100: a new food the coach proposes, with the amount to log when there is one. */
function FoodCard({ message, card, onChange }: { message: AiChatMessage; card: AiFoodCard; onChange: (next: AiChatMessage) => void }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { food, log } = card;
  const act = (what: 'log' | 'dismiss' | 'undo') => {
    setPending(true);
    setError(null);
    api
      .post<AiChatMessage>(`/ai/chat/messages/${message.id}/cards/${card.id}/${what}`)
      .then((next) => {
        onChange(next);
        if (what !== 'dismiss') void revalidate('/nutrition');
      })
      .catch((caught: unknown) => setError(errorText(caught, 'That food could not be added.')))
      .finally(() => setPending(false));
  };
  return (
    <div className={clsx('mt-2 w-full max-w-sm rounded-2xl border border-border bg-surface p-3 text-sm text-ink', card.status === 'dismissed' && 'opacity-60')}>
      <p className="text-xs font-semibold uppercase tracking-wide text-ink-faint">New food</p>
      <div className="mt-1 flex items-center gap-2.5">
        <FoodThumb name={food.name} imageUrl={card.look?.imageUrl} brand={food.brand} macros={food.per100} size={36} />
        <p className="min-w-0 font-medium">
          {food.name}
          {food.brand && <span className="font-normal text-ink-muted"> · {food.brand}</span>}
        </p>
      </div>
      <p className="tabular mt-0.5 text-xs text-ink-muted">
        Per 100 {food.unit}: {food.per100.energyKcal.toLocaleString()} kcal · P {mgToG(food.per100.proteinMg, 1)} g · C {mgToG(food.per100.carbMg, 1)} g · F {mgToG(food.per100.fatMg, 1)} g
      </p>
      <p className={clsx('mt-0.5 text-[11px]', food.source === 'label' ? 'text-ink-faint' : 'text-warning')}>
        {food.source === 'label' ? 'Copied from your photo: check the numbers.' : 'The AI’s estimate, not from a label.'}
      </p>
      {log && (
        <p className="mt-1.5 flex justify-between gap-3 border-t border-border pt-1.5">
          <span className="min-w-0 truncate">
            Log {log.amount} {food.unit} <span className="text-ink-faint">· {SLOT_LABEL[log.slot] ?? log.slot}{log.day !== todayLocal() ? `, ${shortDay(log.day)}` : ''}</span>
          </span>
          <span className="tabular shrink-0 text-ink-muted">{log.energyKcal.toLocaleString()} kcal</span>
        </p>
      )}
      {error && <p className="mt-2 text-xs text-danger">{error}</p>}
      {card.status === 'proposed' ? (
        <div className="mt-2 flex gap-2">
          <button type="button" className="btn-primary" disabled={pending} onClick={() => act('log')}>
            {pending ? 'Adding…' : log ? 'Add and log' : 'Add to my foods'}
          </button>
          <button type="button" className="btn-ghost" disabled={pending} onClick={() => act('dismiss')}>
            Not now
          </button>
        </div>
      ) : (
        <CardDone card={card} pending={pending} onUndo={() => act('undo')} done={log ? 'Added and logged' : 'Added to your foods'} not="Not added" />
      )}
    </div>
  );
}

/** LP-120/121: a training plan or meal plan the coach proposes; Save makes it one of the person's own. */
function PlanCard({ message, card, onChange }: { message: AiChatMessage; card: AiTrainingPlanCard | AiMealPlanCard; onChange: (next: AiChatMessage) => void }) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<'started' | 'following' | null>(null);
  const training = card.kind === 'trainingPlan';
  const router = useRouter();
  const workoutDay = useWorkoutDay();
  const { data: openWorkout } = useCurrentSession();
  const savedId = card.kind === 'trainingPlan' ? card.planId : card.mealPlanId;
  /** Save if not yet saved, then the next step; the saved plan's id either way. */
  const save = async (): Promise<string | undefined> => {
    if (savedId) return savedId;
    const next = await api.post<AiChatMessage>(`/ai/chat/messages/${message.id}/cards/${card.id}/log`);
    onChange(next);
    void revalidate(training ? '/training/plans' : '/nutrition/meal-plans');
    if (training) void revalidate('/dashboard');
    const saved = next.cards?.find((each) => each.id === card.id);
    return saved?.kind === 'trainingPlan' ? saved.planId : saved?.kind === 'mealPlan' ? saved.mealPlanId : undefined;
  };
  /** LP-120: the plan's next workout (the first of a new one), started like Training → Plans → Start does. */
  const start = () => {
    setPending(true);
    setError(null);
    void (async () => {
      try {
        if (openWorkout) {
          setError('A workout is already open: finish it first, or open Training.');
          return;
        }
        const planId = await save();
        if (!planId) throw new Error('That plan could not be saved.');
        const plan = await api.get<PlanDetail>(planKey(planId));
        const first = plan.workouts.find((each) => each.isNext) ?? plan.workouts[0];
        if (!first) throw new Error('That plan has no workouts.');
        await trainingWrites.start(workoutDay(), { planId, planWorkoutId: first.id });
        setDone('started');
        router.push('/training');
      } catch (caught) {
        if (caught instanceof StartCancelled) return;
        setError(errorText(caught, 'The workout could not be started.'));
      } finally {
        setPending(false);
      }
    })();
  };
  /** LP-121: follow the meal plan from today, like Food → Meal plans → Follow. */
  const follow = () => {
    setPending(true);
    setError(null);
    void (async () => {
      try {
        const id = await save();
        if (!id) throw new Error('That plan could not be saved.');
        await api.put(`/nutrition/meal-plans/${id}/follow`, { today: todayLocal() });
        await Promise.all([revalidate('/nutrition/meal-plans'), revalidate('/nutrition')]);
        setDone('following');
      } catch (caught) {
        setError(errorText(caught, 'That plan could not be followed.'));
      } finally {
        setPending(false);
      }
    })();
  };
  const act = (what: 'log' | 'dismiss') => {
    setPending(true);
    setError(null);
    api
      .post<AiChatMessage>(`/ai/chat/messages/${message.id}/cards/${card.id}/${what}`)
      .then((next) => {
        onChange(next);
        if (what === 'log') void revalidate(training ? '/training' : '/nutrition/meal-plans');
        if (what === 'log' && training) void revalidate('/dashboard');
      })
      .catch((caught: unknown) => setError(errorText(caught, 'That plan could not be saved.')))
      .finally(() => setPending(false));
  };
  return (
    <div className={clsx('mt-2 w-full max-w-sm rounded-2xl border border-border bg-surface p-3 text-sm text-ink', card.status === 'dismissed' && 'opacity-60')}>
      <p className="text-xs font-semibold uppercase tracking-wide text-ink-faint">
        {card.replaces ? `Changes to ${card.replaces.name}` : training ? 'Training plan' : 'Meal plan'}
      </p>
      {/* LP-197: a card that changes one of their plans says what changed above the plan as it would be. */}
      {card.changes && <p className="mt-1 rounded-lg bg-accent-solid/10 px-2 py-1 text-xs text-ink">{card.changes}</p>}
      <p className="mt-1 font-semibold">{card.plan.name}</p>
      {card.plan.description && <p className="mt-0.5 text-xs text-ink-muted">{card.plan.description}</p>}
      {/* LP-521: its weekdays and the workout that comes next, when the coach sets them. */}
      {card.kind === 'trainingPlan' && (card.plan.trainingDays || card.plan.next !== undefined) && (
        <p className="mt-1 text-xs text-ink-muted">
          {[
            ...(card.plan.trainingDays ? [card.plan.trainingDays.length ? `Trains ${trainingDaysText(card.plan.trainingDays)}` : 'No fixed days'] : []),
            ...(card.plan.next !== undefined && card.plan.workouts[card.plan.next] ? [`Next: ${card.plan.workouts[card.plan.next].name}`] : []),
          ].join(' · ')}
        </p>
      )}
      {/* LP-199: a meal plan's rules, as the plan editor words them. */}
      {card.kind === 'mealPlan' && card.plan.rules?.length ? (
        <div className="mt-2 border-t border-border pt-1.5">
          <p className="text-xs font-semibold">{card.replaces ? 'Rules (every day)' : 'Every day'}</p>
          <PlanRuleList rules={card.plan.rules} />
        </div>
      ) : null}
      <div className="mt-2 space-y-2">
        {card.kind === 'trainingPlan'
          ? card.plan.workouts.map((workout, at) => (
              <div key={at} className="border-t border-border pt-1.5">
                <p className="text-xs font-semibold">{workout.name}</p>
                <ul className="mt-0.5 space-y-0.5">
                  {workout.exercises.map((exercise, index) => (
                    <li key={index} className="text-xs">
                      <span className="flex justify-between gap-3">
                        <span className="min-w-0 break-words">{exercise.name}</span>
                        <span className="tabular shrink-0 text-ink-muted">{targetsText(exercise.targets)}</span>
                      </span>
                      {/* LP-522: what can take its place, as Training → Plans shows it. */}
                      {exercise.alternatives && (
                        <span className="mb-1 mt-0.5 block border-l-2 border-border pl-2 text-ink-muted">
                          <span className="flex items-center gap-1 text-[11px] text-ink-faint">
                            <Repeat size={11} className="shrink-0" aria-hidden />
                            {!exercise.alternatives.length ? 'Alternatives removed' : exercise.rotation === 'pick' ? 'Or, you choose each time' : 'Takes turns with'}
                          </span>
                          {exercise.alternatives.map((alt) => (
                            <span key={alt.exerciseId} className="flex justify-between gap-3">
                              <span className="min-w-0 break-words">{alt.name}</span>
                              <span className="tabular shrink-0">{targetsText(alt.targets ?? exercise.targets)}</span>
                            </span>
                          ))}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))
          : card.plan.days.map((day, at) => (
              <div key={at} className="border-t border-border pt-1.5">
                <p className="flex justify-between text-xs font-semibold">
                  <span>{day.name}</span>
                  <span className="tabular text-ink-muted">
                    {day.entries.reduce((sum, entry) => sum + entry.energyKcal, 0).toLocaleString()} kcal · P {mgToG(day.entries.reduce((sum, entry) => sum + entry.proteinMg, 0), 0)} g
                  </span>
                </p>
                {day.rules?.length ? <PlanRuleList rules={day.rules} /> : null}
                <ul className="mt-0.5 space-y-0.5">
                  {day.entries.map((entry, index) => (
                    <li key={index} className="flex justify-between gap-3 text-xs">
                      <span className="min-w-0 truncate">
                        {entry.name} <span className="text-ink-faint">· {SLOT_LABEL[entry.slot] ?? entry.slot}</span>
                      </span>
                      <span className="tabular shrink-0 text-ink-muted">
                        {entry.amount ? `${entry.amount} ${entry.unit}` : `${entry.energyKcal.toLocaleString()} kcal`}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
      </div>
      {error && <p className="mt-2 text-xs text-danger">{error}</p>}
      {card.status === 'proposed' || card.status === 'logged' ? (
        <>
          {card.status === 'logged' && (
            <p className="mt-2 flex items-center gap-1 text-xs font-medium text-ink-muted">
              <Check size={14} className="text-success" aria-hidden />
              {done === 'started' ? 'Saved, and its next workout started' : done === 'following' ? 'Saved, and followed from today' : card.replaces ? 'Your plan is changed' : 'Saved to your plans'}
            </p>
          )}
          <div className="mt-3 flex flex-wrap gap-2">
            {training ? (
              <button type="button" className="btn-primary" disabled={pending} onClick={start}>
                {pending ? 'Starting…' : card.status === 'logged' ? 'Start next workout' : 'Save and start'}
              </button>
            ) : (
              <button type="button" className="btn-primary" disabled={pending || done === 'following'} onClick={follow}>
                {pending ? 'Saving…' : card.status === 'logged' ? 'Follow from today' : 'Save and follow'}
              </button>
            )}
            {card.status === 'proposed' ? (
              <>
                <button type="button" className="btn-ghost" disabled={pending} onClick={() => act('log')}>
                  {card.replaces ? 'Save changes' : 'Save only'}
                </button>
                <button type="button" className="btn-ghost" disabled={pending} onClick={() => act('dismiss')}>
                  Not now
                </button>
              </>
            ) : (
              training && savedId ? (
                <button type="button" className="btn-ghost" onClick={() => openTrainingPlan((path) => router.push(path), savedId)}>
                  Open plan
                </button>
              ) : (
                <Link href="/nutrition" className="btn-ghost">
                  Open Food
                </Link>
              )
            )}
          </div>
        </>
      ) : (
        <p className="mt-2 text-xs font-medium text-ink-muted">Not saved</p>
      )}
    </div>
  );
}

/** Spec 058: "resting until 1 Jan", or "resting for now" when no day is known. */
function restingText(resting: { until?: string }): string {
  return resting.until ? `resting until ${shortDay(resting.until)}` : 'resting for now';
}

const COACH_ABOUT: Record<AiCoach, string> = {
  assistant: 'Logging and quick questions.',
  head: 'Plans and bigger questions.',
};
/** The assistant answers first (LP-516), so it is listed first. */
const COACHES_LISTED = [...AI_COACHES].reverse();
const COACH_INITIALS: Record<AiCoach, string> = { head: 'HC', assistant: 'AC' };

/**
 * Spec 058: a coach drawn like a person you chat with: initials on their own tint and, when
 * `status` is given, a presence dot (available, or resting).
 */
function CoachAvatar({ coach, size = 36, status }: { coach: AiCoach; size?: number; status?: 'available' | 'resting' }) {
  return (
    <span className="relative inline-flex shrink-0" style={{ width: size, height: size }} aria-hidden>
      <span
        className={clsx(
          'flex h-full w-full items-center justify-center rounded-full font-semibold tracking-tight',
          coach === 'head' ? 'bg-accent-solid text-on-accent' : 'bg-info-solid/15 text-info',
        )}
        style={{ fontSize: Math.round(size * 0.36) }}
      >
        {COACH_INITIALS[coach]}
      </span>
      {status && (
        <span
          className={clsx('absolute bottom-0 right-0 rounded-full ring-2 ring-surface', status === 'available' ? 'bg-success-solid' : 'bg-warning-solid')}
          style={{ width: Math.max(8, Math.round(size * 0.28)), height: Math.max(8, Math.round(size * 0.28)) }}
        />
      )}
    </span>
  );
}

/**
 * Spec 058: the header of the coach's chat, like a chat with a person: who answers next, with a
 * presence dot. Tapping it drops the coaches and the credits down from the header (portalled to
 * <body>, grown from the header). LP-516: the assistant answers first and passes on what matters;
 * tapping a coach there tags them (`@Head coach`) in the message being written, for that message only.
 */
function CoachHeader({ coach, header, onTag }: { coach?: AiChatView['coach']; header: React.RefObject<HTMLDivElement | null>; onTag: (coach: AiCoach) => void }) {
  const [open, setOpen] = useState<HTMLElement | null>(null);
  const [buying, setBuying] = useState(false);
  if (!coach) {
    return (
      <>
        <AiMark />
        <span className="min-w-0 flex-1 break-words font-semibold leading-tight">AI coach</span>
      </>
    );
  }
  const answering: AiCoach = coach.headResting ? 'assistant' : coach.picked;
  const status = coach.headResting ? `Head coach ${restingText(coach.headResting)}` : 'AI coach · available';
  const body = (
    <>
      <CoachAvatar coach={answering} status="available" />
      <span className="min-w-0 flex-1 text-left">
        <span className="flex items-center gap-1 font-semibold leading-tight">
          {/* LP-550: lines break between words only; a word wider than the line ends in "…". */}
          <span className="line-clamp-2 leading-tight">
            {AI_COACH_LABELS[answering].split(' ').map((word, index) => (
              <Fragment key={index}>
                {index > 0 && ' '}
                <span className="inline-block max-w-full truncate align-bottom">{word}</span>
              </Fragment>
            ))}
          </span>
          <ChevronDown size={16} className={clsx('shrink-0 text-ink-faint transition-transform duration-200', open && 'rotate-180')} aria-hidden />
        </span>
        <span className="block truncate text-xs text-ink-muted">{status}</span>
      </span>
    </>
  );
  return (
    <>
      <button
        type="button"
        className="flex min-w-0 flex-1 items-center gap-3 rounded-xl"
        aria-haspopup="dialog"
        aria-expanded={!!open}
        aria-label={coach.choosable ? 'Choose the coach' : 'Your coach'}
        onClick={() => setOpen(open ? null : header.current)}
      >
        {body}
      </button>
      {open && (
        <CoachMenu
          coach={coach}
          anchor={open}
          onClose={() => setOpen(null)}
          onTag={onTag}
          onBuy={() => {
            setOpen(null);
            setBuying(true);
          }}
        />
      )}
      <CreditsSheet open={buying} onClose={() => setBuying(false)} />
    </>
  );
}

/**
 * Dropped down under the header: the two coaches like a list of people (Plus), then this month's
 * credits with "Get more credits" and the way to all of AI this month, so the chat answers "how
 * much is left" without leaving it.
 */
function CoachMenu({ coach, anchor, onClose, onTag, onBuy }: { coach: AiChatView['coach']; anchor: HTMLElement; onClose: () => void; onTag: (coach: AiCoach) => void; onBuy: () => void }) {
  // LP-265: the whole screen dims and blurs; the header stays sharp above it as a copy where it was
  // (a veil from the header down left the desktop's columns sharp beside it).
  const [below] = useState(() => anchor.getBoundingClientRect());
  const copy = useCallback(
    (host: HTMLDivElement | null) => {
      if (!host || host.firstChild) return;
      const clone = anchor.cloneNode(true) as HTMLElement;
      clone.removeAttribute('id');
      clone.setAttribute('aria-hidden', 'true');
      host.append(clone);
    },
    [anchor],
  );
  const usage = useApi<AiUsageMe>(`/ai/usage?today=${todayLocal()}`);
  const credits = usage.data?.credits;
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setShown(true));
    const esc = (event: KeyboardEvent) => event.key === 'Escape' && close();
    document.addEventListener('keydown', esc);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('keydown', esc);
    };
  }, []);
  const close = () => {
    setShown(false);
    setTimeout(onClose, 180);
  };
  // In the tap itself, or iOS would not bring the keyboard up.
  const tag = (next: AiCoach) => {
    onTag(next);
    close();
  };
  return createPortal(
    // Everything dims; the header is drawn sharp where it was, and the list drops out of it.
    <div className="fixed inset-0 z-[55]" data-no-tab-swipe>
      <button
        type="button"
        aria-label="Close"
        className={clsx('absolute inset-0 bg-surface/50 backdrop-blur-md transition-opacity duration-200', shown ? 'opacity-100' : 'opacity-0')}
        onClick={close}
      />
      <div
        ref={copy}
        className="absolute cursor-pointer [&>*]:pointer-events-none"
        style={{ left: below.left, top: below.top, width: below.width, height: below.height }}
        onClick={close}
      />
      <div
        role="dialog"
        aria-label={coach.choosable ? 'Your coaches' : 'Your coach'}
        className={clsx(
          'card absolute inset-x-3 mx-auto max-w-2xl origin-top overflow-y-auto overscroll-contain rounded-3xl p-2 shadow-2xl transition-[transform,opacity] duration-200 ease-out',
          shown ? 'translate-y-0 scale-100 opacity-100' : '-translate-y-3 scale-y-75 opacity-0',
        )}
        style={{ top: below.bottom + 6, maxHeight: `calc(100dvh - ${below.bottom + 6}px - 0.75rem)` }}
      >
        {coach.choosable && (
          <div>
        <p className="px-3 pb-1 pt-2 text-xs font-medium uppercase tracking-wide text-ink-faint">Your coaches</p>
        {COACHES_LISTED.map((each) => {
          const resting = each === 'head' && coach.headResting;
          return (
            <button
              key={each}
              type="button"
              aria-label={`Ask the ${AI_COACH_LABELS[each].toLowerCase()}`}
              className="flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition-colors active:bg-ink/5"
              onClick={() => tag(each)}
            >
              <CoachAvatar coach={each} size={48} status={resting ? 'resting' : 'available'} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{AI_COACH_LABELS[each]}</span>
                <span className={clsx('block truncate text-xs font-medium', resting ? 'text-warning' : 'text-success')}>{resting ? restingText(resting).replace('resting', 'Resting') : 'Available'}</span>
                <span className="block truncate text-xs text-ink-muted">{COACH_ABOUT[each]}</span>
              </span>
              <span className="shrink-0 text-xs font-medium text-accent">Tag</span>
            </button>
          );
        })}
        <p className="px-3 pb-2 pt-1 text-[11px] text-ink-faint">The assistant coach answers first and passes what matters to the head coach. To ask one of them yourself, tap them or type @ in your message.</p>
          </div>
        )}
        <div className={clsx('space-y-3 px-3 pb-3 pt-3', coach.choosable && 'mt-1 border-t border-border')}>
          {credits ? <CreditsSummary credits={credits} compact /> : usage.error ? <p className="text-xs text-ink-muted">Your credits could not be loaded.</p> : <Spinner />}
          <div className="flex flex-wrap items-center gap-2">
            {credits?.canBuy && <BuyCreditsButton onOpen={onBuy} className="px-3 py-1.5 text-sm" />}
            <Link href="/settings/ai-usage" className="btn-ghost px-3 py-1.5 text-sm" onClick={close}>
              All of AI this month
            </Link>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** LP-547: `@` in the message box offers the coaches, by name. */
const COACH_TAGGING = {
  label: 'Coaches to tag',
  choices: COACHES_LISTED.map((coach) => ({ id: coach as string, username: coach as string, name: AI_COACH_LABELS[coach], hint: COACH_ABOUT[coach], avatar: <CoachAvatar coach={coach} size={28} /> })),
  tagIn: coachTagIn,
  put: (text: string, id: string, typed: { start: number; end: number }) => tagCoachIn(text, AI_COACH_LABELS[id as AiCoach], typed),
};

/** Your own message as typed, the coach it tags in bold. */
function OwnWords({ text }: { text: string }) {
  const tag = coachTagIn(text);
  if (!tag) return text;
  const end = tag.start + tag.length;
  return (
    <>
      <span className="font-semibold">{text.slice(tag.start, end)}</span>
      {text.slice(end)}
    </>
  );
}

function Bubble({ message, onChange, onAllowed }: { message: AiChatMessage; onChange: (next: AiChatMessage) => void; onAllowed: () => void }) {
  const mine = message.role === 'user';
  const [viewing, setViewing] = useState<{ index: number; from: DOMRect } | null>(null);
  const photos = message.photos ?? (message.photo ? [message.photo] : []);
  const thumbs = photos.flatMap((each, at) => (each.thumbUrl ? [{ id: String(at), thumbUrl: each.thumbUrl, url: each.photoUrl ?? each.thumbUrl }] : []));
  // LP-123: the app asked for the weekly look-back; the person did not write it.
  if (message.review) {
    return (
      <p className="flex items-center justify-center gap-1.5 py-1 text-xs font-medium text-ink-faint">
        <CalendarCheck size={14} aria-hidden /> Weekly look-back · {new Date(message.createdAt).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}
      </p>
    );
  }
  return (
    <div className={clsx('flex flex-col', mine ? 'items-end' : 'items-start')}>
      {photos.length > 0 && (
        thumbs.length ? (
          <div className={clsx('mb-1 grid gap-1 overflow-hidden rounded-2xl', photos.length > 1 ? 'w-64 max-w-[85%] grid-cols-2' : 'grid-cols-1')}>
            {thumbs.map((item, at) => (
              <button
                key={item.id}
                type="button"
                aria-label="Open the photo"
                className={photos.length === 1 ? 'h-40 w-40' : thumbs.length % 2 === 1 && at === 0 ? 'col-span-2 aspect-[2/1]' : 'aspect-square'}
                onClick={(event) => setViewing({ index: at, from: event.currentTarget.getBoundingClientRect() })}
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- a signed, expiring link. */}
                <img src={item.thumbUrl} alt="Your photo" className="h-full w-full object-cover" />
              </button>
            ))}
          </div>
        ) : (
          <span className="mb-1 flex items-center gap-1 text-[11px] text-ink-faint">
            <ImageOff size={12} aria-hidden /> {photos.length > 1 ? `${photos.length} photos` : 'Photo'} (kept 90 days)
          </span>
        )
      )}
      {/* LP-499: opened like a photo in any chat, not in a dialog card. */}
      {viewing && (
        <ChatPhotoViewer
          photos={thumbs.map(({ id, url }) => ({ id, url }))}
          start={viewing.index}
          origin={viewing.from}
          title="You"
          when={new Date(message.createdAt).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
          onClose={() => setViewing(null)}
        />
      )}
      {!mine && message.coach && (
        <span className="mb-1 ml-0.5 flex items-center gap-1.5 text-[11px] font-medium text-ink-faint">
          <CoachAvatar coach={message.coach} size={18} />
          {AI_COACH_LABELS[message.coach]}
        </span>
      )}
      {message.passedOn && <span className="mb-1 ml-0.5 max-w-[85%] text-[12px] text-ink-muted">The assistant coach passed this on.</span>}
      {message.headResting && (
        <span className="mb-1 max-w-[85%] text-[12px] text-ink-muted">
          The head coach is {restingText(message.headResting)}.{' '}
          <Link href="/settings/ai-usage" className="font-medium text-info underline">
            Credits
          </Link>
        </span>
      )}
      <span
        className={clsx(
          'max-w-[85%] break-words px-3.5 py-2 text-[15px]',
          mine ? 'whitespace-pre-wrap rounded-2xl rounded-br-md bg-info-solid text-white' : 'rounded-2xl rounded-bl-md bg-surface-raised text-ink',
        )}
        title={new Date(message.createdAt).toLocaleString()}
      >
        {/* LP-198: the coach's answers show their Markdown; your own words stay as typed. */}
        {mine ? <OwnWords text={message.text} /> : <ChatMarkdown text={message.text} />}
      </span>
      {message.cards?.map((card) =>
        card.kind === 'food' ? (
          <FoodCard key={card.id} message={message} card={card} onChange={onChange} />
        ) : card.kind === 'trainingPlan' || card.kind === 'mealPlan' ? (
          <PlanCard key={card.id} message={message} card={card} onChange={onChange} />
        ) : card.kind !== 'log' && card.kind !== undefined ? (
          <CoachMoreCard key={card.id} message={message} card={card} onChange={onChange} onAllowed={onAllowed} />
        ) : (
          <LogCard key={card.id} message={message} card={card} onChange={onChange} />
        ),
      )}
      <ApplyAll message={message} onChange={onChange} />
      {message.sources?.length ? <AnswerSources sources={message.sources} /> : null}
    </div>
  );
}

/**
 * LP-322: with two or more cards still to do, one tap applies them all, in their order (a swap
 * removes the old entry before logging the new). Each is the same save as its own button, so the
 * server's claim still logs a card once; the first failure stops and says which. Each card keeps
 * its own buttons for doing them one by one.
 */
function ApplyAll({ message, onChange }: { message: AiChatMessage; onChange: (next: AiChatMessage) => void }) {
  const [pending, setPending] = useState(false);
  // LP-323: the note stays while the card that failed is still to do, even when fewer than two
  // cards are left (the last open card failing is the most common case) and the button is gone.
  const [error, setError] = useState<{ cardId: string; text: string } | null>(null);
  const cards = message.cards ?? [];
  // LP-521: letting the coach see progress photos is agreed to on its own card, never in a batch.
  const open = cards.filter((card) => card.status === 'proposed' && card.kind !== 'progressAccess');
  const note = error && open.some((card) => card.id === error.cardId) ? error.text : null;
  if (open.length < 2 && !note) return null;
  const applyAll = () => {
    setPending(true);
    setError(null);
    void (async () => {
      let done = 0;
      let current = open[0];
      try {
        for (const card of open) {
          current = card;
          onChange(await api.post<AiChatMessage>(`/ai/chat/messages/${message.id}/cards/${card.id}/log`));
          done += 1;
        }
      } catch (caught) {
        // LP-323: the count and the cause together; errorText alone drops the count for any Error.
        // The card is named by its place on screen, which counts the cards already done.
        const cause = errorText(caught, 'That could not be saved.');
        const place = cards.findIndex((card) => card.id === current.id) + 1;
        setError({
          cardId: current.id,
          text: done ? `${done} of ${open.length} saved. Card ${place} could not be: ${cause}` : cause,
        });
      } finally {
        setPending(false);
        await Promise.all(['/nutrition', '/training', '/programmes'].map((key) => revalidate(key)));
      }
    })();
  };
  return (
    <div className="mt-2 w-full max-w-sm">
      {open.length >= 2 && (
        <button type="button" className="btn-primary w-full" disabled={pending} onClick={applyAll}>
          {pending ? 'Saving…' : `Apply all ${open.length}`}
        </button>
      )}
      {note && <p className="mt-1 text-xs text-danger">{note}</p>}
    </div>
  );
}

/**
 * The conversation: consent first (the diary goes to a provider with every message), then the
 * messages, cards (done when asked for, or waiting for a tap), and what the AI remembers, which they can delete.
 */
export function AiConversation({ draft, scan }: { draft?: string; scan?: string }) {
  // LP-110: always a fixed box the size of what is visible, like the post composer; the
  // keyboard only makes it shorter (lib/keyboard-frame.ts).
  const frame = useKeyboardFrame();
  const frameList = useRef<HTMLDivElement>(null);
  // LP-107: kept as the distance from the newest message, across the keyboard and older pages.
  const scroll = useChatScroll(frameList);
  const today = todayLocal();
  const view = useApi<AiChatView>(`/ai/chat?today=${today}`);
  const [messages, setMessages] = useState<AiChatMessage[] | null>(null);
  // LP-558: what is being sent outlives this screen (lib/coach-turn.ts), and the server says what it is
  // answering when the app itself was closed meanwhile.
  const turn = useCoachTurn();
  const [turnOnOpening] = useState(() => coachTurn()?.requestId);
  const failed = turn?.state === 'failed' ? turn : null;
  // Once ours has ended, a copy of the chat read before that still says it is being answered.
  const ended = useRef<string>(undefined);
  const answering = view.data?.answering;
  const elsewhere = turn?.state === 'sending' || answering?.requestId === (turn?.requestId ?? ended.current) ? undefined : answering;
  const pending = turn?.state === 'sending' ? turnLabel({ ...turn, photos: turn.photos.length }) : elsewhere ? turnLabel(elsewhere) : null;
  const [scanFailed, setScanFailed] = useState<{ scanId: string; error: string } | null>(null);
  const [memoriesOpen, setMemoriesOpen] = useState(false);
  const [scansOpen, setScansOpen] = useState(false);
  // LP-83: a photo waiting to go with the next message (re-drawn on the phone: no location).
  // LP-499: up to five, picked, dropped or pasted.
  const [attachments, setAttachments] = useState<CoachPhoto[]>([]);
  const [photoNote, setPhotoNote] = useState<string | null>(null);
  const attachPhotos = async (files: File[]) => {
    const room = MAX_COACH_PHOTOS - attachments.length;
    setPhotoNote(files.length > room ? `A message can have up to ${MAX_COACH_PHOTOS} photos.` : null);
    const made = await Promise.allSettled(files.slice(0, room).map(coachPhoto));
    if (made.some((each) => each.status === 'rejected')) setPhotoNote(files.length > 1 ? 'Some photos could not be opened.' : 'That photo could not be opened.');
    setAttachments((now) => [...now, ...made.flatMap((each) => (each.status === 'fulfilled' ? [each.value] : []))].slice(0, MAX_COACH_PHOTOS));
  };
  // LP-265: a photo dragged in from the computer goes with the next message, like a picked one.
  // Before the early returns below: hooks after them crash the page.
  const dropping = useFileDrop((files) => {
    const photos = files.filter((file) => file.type.startsWith('image/'));
    if (photos.length) void attachPhotos(photos);
  }, !pending);
  const photoInput = useRef<HTMLInputElement>(null);
  // LP-61: a draft from a meal photo that was not kept as a scan.
  const [composerDraft] = useState<{ text?: string; key: number }>({ text: draft, key: 0 });
  // LP-516: a coach tapped in the header menu goes in front of what is typed, in place of another.
  const [tagged, setTagged] = useState<{ key: number; apply: (text: string) => string }>();
  const tagCoach = (coach: AiCoach) => setTagged((now) => ({ key: (now?.key ?? 0) + 1, apply: (text) => tagCoachIn(text, AI_COACH_LABELS[coach]).text }));
  const [clearOpen, setClearOpen] = useState(false);
  const headerRef = useRef<HTMLDivElement>(null);
  const router = useRouter();
  const [hasMore, setHasMore] = useState(false);

  useEffect(() => {
    if (!view.data) return;
    const fresh = view.data;
    // LP-321: every copy from the server, not just the first (a cached one from the last visit).
    setMessages((list) => {
      if (list === null) setHasMore(fresh.hasMore);
      return withServerMessages(list, fresh.messages);
    });
  }, [view.data]);
  useEffect(() => {
    if (turn?.state !== 'answered' || messages === null) return;
    const answered = turn.messages ?? [];
    ended.current = turn.requestId;
    setMessages((list) => withServerMessages(list, answered));
    forgetCoachTurn();
  }, [turn, messages === null]);
  // A message that could not be sent has its photos offered again rather than lost, once.
  const offeredAgain = useRef<string>(undefined);
  useEffect(() => {
    if (!failed?.photos.length || offeredAgain.current === failed.requestId) return;
    offeredAgain.current = failed.requestId;
    setAttachments((now) => (now.length ? now : failed.photos));
  }, [failed]);
  // Being answered, but not asked from here: look until the answer is in the chat.
  const awaited = elsewhere?.requestId;
  useEffect(() => {
    if (!awaited) return;
    const timer = setInterval(() => document.visibilityState === 'visible' && void view.mutate(), 4000);
    return () => clearInterval(timer);
  }, [awaited]);
  // To the newest when it changes (first open, a reply, your own message); never for older pages.
  const lastId = messages?.at(-1)?.id;
  useLayoutEffect(() => {
    if (messages !== null) scroll.toBottom();
  }, [lastId, pending, messages === null]);
  // LP-102: a meal photo brought in ("Ask in chat instead", or Ask on a scan) arrives as your
  // photo and what the AI saw, once per scan; then you just carry on.
  const [bringing, setBringing] = useState<string | undefined>(scan);
  const bringScan = (scanId: string) => {
    setBringing(undefined);
    setScanFailed(null);
    api
      .post<AiChatSendResult>(`/ai/chat/scans/${scanId}`)
      .then((result) => setMessages((list) => [...(list ?? []).filter((each) => !result.messages.some((next) => next.id === each.id)), ...result.messages]))
      .catch((caught: unknown) => setScanFailed({ scanId, error: errorText(caught, 'That meal photo could not be brought in.') }));
  };
  useEffect(() => {
    if (bringing && messages !== null) {
      bringScan(bringing);
      // Not again on a refresh or a way back to this page.
      window.history.replaceState(null, '', AI_CHAT_PATH);
    }
  }, [bringing, messages === null]);

  if (view.error) return <ErrorNote message={errorText(view.error, 'The AI chat could not be loaded.')} />;
  if (!view.data || messages === null) return <Spinner />;
  const data = view.data;

  const replace = (next: AiChatMessage) => {
    setMessages((list) => withMessageReplaced(list ?? [], next));
    // LP-321: the cached read too, or a quick return (inside SWR's dedupe) shows the card open.
    // A message the cached copy does not hold yet (just sent) is read again instead.
    const cached = view.data?.messages.some((each) => each.id === next.id) ?? false;
    void view.mutate((current) => current && { ...current, messages: withMessageReplaced(current.messages, next) }, { revalidate: !cached });
  };
  /** The same photos as the failed message: it is that message again, not a new one. */
  const retryId = (photos: CoachPhoto[]) => {
    const same = failed && photos.length === failed.photos.length && photos.every((photo, index) => photo.id === failed.photos[index].id);
    return same ? { requestId: failed.requestId } : {};
  };
  const send = (text: string, withPhotos = attachments, again: { requestId?: string } = {}) => {
    setScanFailed(null);
    setAttachments([]);
    setPhotoNote(null);
    void sendToCoach({ text, photos: withPhotos, ...again });
  };
  /** LP-123: the weekly look-back, now. */
  const lookBack = (requestId?: string) => void sendToCoach({ kind: 'review', requestId });
  const loadOlder = async () => {
    const first = messages[0];
    if (!first) return;
    const page = await api.get<AiChatView>(`/ai/chat?today=${today}&before=${first.id}`).catch(() => null);
    if (!page) return;
    scroll.hold();
    setMessages((list) => [...page.messages, ...(list ?? [])]);
    setHasMore(page.hasMore);
  };

  return (
    <div data-kb-frame className={clsx('relative mx-auto flex max-w-2xl flex-col overflow-hidden bg-surface px-4', DESK_CHAT_FRAME)} style={frame.style}>
      {/* Owner, 2026-12-07: no bar, as in people's chats: round glass buttons (drawn by iOS in the
          app), the coach in a glass pill, the messages scrolling under a fading veil. */}
      <div className="chat-header pointer-events-none absolute inset-x-0 top-0 z-30">
        <div aria-hidden className="chat-header-veil absolute inset-0" />
        <div ref={headerRef} className="pointer-events-auto relative flex items-center gap-2 px-3 pb-3 pt-[var(--chat-top)]">
          <NativeGlassButton id="coach-back" symbol="chevron.left" label="Back to messages" size={44} onTap={() => (setScreenNav('back'), router.push('/messages'))}>
            <Link href="/messages" className={clsx(CHAT_GLASS_BUTTON, 'desk:hidden')} aria-label="Back to messages" data-nav="back">
              <ArrowLeft size={20} />
            </Link>
          </NativeGlassButton>
          <div className="min-w-0 flex-1">
            <div className="chat-glass inline-flex max-w-full items-center gap-2.5 rounded-full py-1 pl-1 pr-4">
              <CoachHeader coach={data.enabled ? data.coach : undefined} header={headerRef} onTag={tagCoach} />
            </div>
          </div>
          <NativeGlassButton id="coach-scans" symbol="photo.on.rectangle" label="Your scans" size={44} onTap={() => setScansOpen(true)}>
            <button type="button" className={CHAT_GLASS_BUTTON} onClick={() => setScansOpen(true)} aria-label="Your scans">
              <Images size={19} />
            </button>
          </NativeGlassButton>
          <NativeGlassButton id="coach-memories" symbol="brain" label="What the AI remembers" size={44} onTap={() => setMemoriesOpen(true)}>
            <button type="button" className={CHAT_GLASS_BUTTON} onClick={() => setMemoriesOpen(true)} aria-label="What the AI remembers">
              <Brain size={19} />
            </button>
          </NativeGlassButton>
        </div>
      </div>

      <div ref={frameList} className="min-h-0 flex-1 space-y-2 overflow-y-auto overscroll-contain pb-3 pt-[calc(var(--chat-top)+3.75rem)]">
        <OlderMessages hasMore={hasMore} load={loadOlder} root={frameList.current} />
        {!messages.length && !pending && (
          <div className="space-y-2 py-8 text-center text-sm text-ink-muted">
            <p>Ask about your day, your protein, what to eat tonight, or say what you ate and it will offer to log it.</p>
            <p className="text-xs text-ink-faint">It coaches; it is not a doctor. Tell it to log something and it does, with Undo; ask, and it only suggests.</p>
          </div>
        )}
        {messages.map((message) => (
          <Bubble key={message.id} message={message} onChange={replace} onAllowed={() => send('You can look at my progress photos now.', [])} />
        ))}
        {pending && (
          <>
            <div className="flex justify-end">
              <span className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-info-solid/60 px-3.5 py-2 text-[15px] text-white">{pending}</span>
            </div>
            <CoachProgress resumed={!!elsewhere || turn?.requestId === turnOnOpening} />
          </>
        )}
        {scanFailed && (
          <button type="button" className="ml-auto block max-w-[85%] rounded-2xl border border-danger-solid/50 bg-danger-solid/10 px-3.5 py-2 text-left text-sm text-danger" onClick={() => bringScan(scanFailed.scanId)}>
            {scanFailed.error} Tap to try again.
          </button>
        )}
        {failed && !pending && (
          <div className="flex flex-col items-end gap-1">
            <button
              type="button"
              className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md border border-danger-solid/50 bg-danger-solid/10 px-3.5 py-2 text-left text-[15px] text-danger"
              onClick={() => (failed.kind === 'review' ? lookBack(failed.requestId) : send(failed.text, attachments, retryId(attachments)))}
            >
              {turnLabel({ ...failed, photos: failed.photos.length })}
              <span className="mt-0.5 block text-[11px] opacity-80">{failed.error} Tap to try again.</span>
            </button>
          </div>
        )}
      </div>

      <div className={clsx('-mx-4 shrink-0 border-t border-border bg-surface px-4 pt-3', frame.keyboard ? 'pb-3' : 'pb-[calc(0.75rem+env(safe-area-inset-bottom))]')}>
        {!data.enabled ? (
          <>
            {data.creditsOut ? <CreditsWall out={data.creditsOut} /> : <p className="py-2 text-center text-sm text-ink-muted">{data.limitMessage}</p>}
            {data.offerPlus && <ChatPlusOffer />}
          </>
        ) : !data.consented && data.provider ? (
          <Consent provider={data.provider} onAgreed={() => void view.mutate()} />
        ) : (
          <>
            {attachments.length > 0 && (
              <div className="mb-2">
                <ul className="flex gap-2 overflow-x-auto pt-1" aria-label="To send" data-no-tab-swipe>
                  {attachments.map((item) => (
                    <li key={item.id} className="relative shrink-0">
                      {/* eslint-disable-next-line @next/next/no-img-element -- a local object URL. */}
                      <img src={item.previewUrl} alt="Photo to send" className="h-14 w-14 rounded-xl object-cover" />
                      <button
                        type="button"
                        aria-label="Remove the photo"
                        className="absolute -right-1 -top-1 flex h-5 w-5 items-center justify-center rounded-full bg-surface text-ink shadow"
                        onClick={() => {
                          setAttachments((now) => now.filter((each) => each.id !== item.id));
                          setPhotoNote(null);
                        }}
                      >
                        <X size={12} />
                      </button>
                    </li>
                  ))}
                </ul>
                <p className="mt-1 text-xs text-ink-muted">
                  {attachments.length > 1 ? `They go with your next message and count as ${attachments.length} of your photos.` : 'It goes with your next message and counts as one of your photos.'}
                </p>
              </div>
            )}
            {photoNote && <p role="status" className="mb-2 text-xs text-warning">{photoNote}</p>}
            {dropping && <DropOverlay label="Drop to add photos" />}
            <div className="flex items-end gap-2">
              <input
                ref={photoInput}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={(event) => {
                  const files = [...(event.target.files ?? [])];
                  event.target.value = '';
                  if (files.length) void attachPhotos(files);
                }}
              />
              <button type="button" className="btn-ghost h-11 w-11 shrink-0 justify-center p-0" aria-label="Add photos" disabled={!!pending || attachments.length >= MAX_COACH_PHOTOS} onClick={() => photoInput.current?.click()}>
                <ImagePlus size={20} />
              </button>
              <div className="min-w-0 flex-1">
                <Composer key={composerDraft.key} onSend={(text) => send(text)} initial={composerDraft.text} rewrite={tagged} tagging={data.coach?.choosable ? COACH_TAGGING : undefined} placeholder="Ask the AI…" maxLength={AI_CHAT_MAX_LENGTH} disabled={!!pending} canSendEmpty={attachments.length > 0} onPasteImages={pending ? undefined : (images) => void attachPhotos(images)} />
              </div>
            </div>
          </>
        )}
      </div>

      <ScansSheet
        open={scansOpen}
        onClose={() => setScansOpen(false)}
        onAsk={(scan) => {
          setScansOpen(false);
          bringScan(scan.id);
        }}
      />
      <Modal open={memoriesOpen} onClose={() => setMemoriesOpen(false)} title="What the AI remembers">
        {/* LP-123: the Monday look-back, on Plus. Optional here: an API deployed before it has none. */}
        {data.weeklyReview?.available && (
          <div className="mb-4 rounded-xl border border-border p-3">
            <label className="flex items-center justify-between gap-3">
              <span className="min-w-0">
                <span className="block text-sm font-medium">Weekly look-back</span>
                <span className="block text-xs text-ink-muted">Every Monday morning the coach looks at your week and suggests a change, if one helps. Nothing changes until you tap.</span>
              </span>
              <input
                type="checkbox"
                className="h-5 w-5 shrink-0 accent-accent"
                checked={data.weeklyReview.on}
                onChange={(event) => void api.put('/ai/chat/review', { on: event.target.checked }).then(() => view.mutate())}
              />
            </label>
            <button
              type="button"
              className="btn-ghost mt-2 text-accent"
              disabled={pending !== null}
              onClick={() => {
                setMemoriesOpen(false);
                lookBack();
              }}
            >
              Look back at my week now
            </button>
          </div>
        )}
        {/* LP-521: allowed once on the coach's card; taken back here. */}
        {data.progressPhotos && (
          <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-border p-3">
            <span className="min-w-0">
              <span className="block text-sm font-medium">Progress photos</span>
              <span className="block text-xs text-ink-muted">The coach may look at them when you ask about them.</span>
            </span>
            <button type="button" className="btn-ghost shrink-0" onClick={() => void api.delete('/ai/chat/progress-photos').then(() => view.mutate())}>
              Stop
            </button>
          </div>
        )}
        {data.memories.length === 0 ? (
          <p className="text-sm text-ink-muted">Nothing yet. When you tell it something worth keeping (a diet, an allergy, a routine), it saves it here, and you can delete it.</p>
        ) : (
          <ul className="divide-y divide-border text-sm">
            {data.memories.map((memory) => (
              <li key={memory.id} className="flex items-center justify-between gap-2 py-2">
                <span className="min-w-0 break-words">{memory.text}</span>
                <button
                  type="button"
                  className="btn-ghost shrink-0 px-2"
                  aria-label={`Forget: ${memory.text}`}
                  onClick={() => void api.delete(`/ai/chat/memories/${memory.id}`).then(() => view.mutate())}
                >
                  <Trash2 size={16} />
                </button>
              </li>
            ))}
          </ul>
        )}
        {messages.length > 0 && (
          <button type="button" className="btn-ghost mt-3 text-danger" onClick={() => setClearOpen(true)}>
            Clear the conversation
          </button>
        )}
      </Modal>
      <Modal
        open={clearOpen}
        onClose={() => setClearOpen(false)}
        title="Clear the conversation?"
        submitLabel="Clear"
        onSubmit={() => {
          setClearOpen(false);
          setMemoriesOpen(false);
          void api.delete('/ai/chat').then(() => {
            setMessages([]);
            setHasMore(false);
          });
        }}
      >
        <p className="text-sm text-ink-muted">Every message is deleted. What it remembers stays until you delete it, and nothing you logged changes.</p>
      </Modal>
    </div>
  );
}

function Consent({ provider, onAgreed }: { provider: 'anthropic' | 'openai'; onAgreed: () => void }) {
  const [pending, setPending] = useState(false);
  return (
    <div className="space-y-2 py-1 text-sm">
      <p className="text-ink-muted">
        Each message you send goes to {PROVIDER_NAME[provider]} with what the AI needs to answer: your targets, what you logged, your weigh-ins and workouts when it looks them up, the facts it remembers, and any photo you add. Not your name or email. Photos you add are kept 90 days in your own private storage. {PROVIDER_NAME[provider]} does not train on it.
      </p>
      <button
        type="button"
        className="btn-primary w-full justify-center"
        disabled={pending}
        onClick={() => {
          setPending(true);
          void api
            .post('/ai/chat/consent', { provider })
            .then(onAgreed)
            .finally(() => setPending(false));
        }}
      >
        Agree and start
      </button>
    </div>
  );
}

const shortDay = (day: string) => new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });

/**
 * LP-81: every meal photo the person scanned, newest first, in the coach's header. A scan opens
 * to its photo (kept 90 days), what the AI saw and what was logged, with "Ask about this" (LP-102:
 * the photo and what was seen come into the conversation) and Delete.
 */
function ScansSheet({ open, onClose, onAsk }: { open: boolean; onClose: () => void; onAsk: (scan: MealScan) => void }) {
  const [pages, setPages] = useState<MealScansPage[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<MealScan | null>(null);
  // LP-85: a scan sent into a chat: a copy of its photo with what the AI saw.
  const [sharing, setSharing] = useState<string | null>(null);
  const load = (before?: string) => {
    setLoading(true);
    setError(null);
    api
      .get<MealScansPage>(`/nutrition/meal-scans${before ? `?before=${before}` : ''}`)
      .then((page) => setPages((now) => (before ? [...now, page] : [page])))
      .catch((caught: unknown) => setError(errorText(caught, 'Your scans could not be loaded.')))
      .finally(() => setLoading(false));
  };
  useEffect(() => {
    if (open) {
      setChosen(null);
      load();
    }
  }, [open]); // Reloaded each time it opens.
  const scans = pages.flatMap((page) => page.scans);
  const last = pages.at(-1);

  return (
    <Modal open={open} onClose={chosen ? () => setChosen(null) : onClose} title={chosen ? `Scan · ${shortDay(chosen.day)}` : 'Your scans'}>
      {error && <ErrorNote message={error} />}
      {chosen ? (
        <div className="space-y-3">
          {chosen.photoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element -- a signed, expiring link.
            <img src={chosen.photoUrl} alt="Your meal" className="max-h-72 w-full rounded-2xl object-cover" />
          ) : (
            <p className="flex items-center gap-2 rounded-xl bg-ink/5 px-3 py-2 text-xs text-ink-muted">
              <ImageOff size={14} aria-hidden /> The photo is kept 90 days; this one is gone.
            </p>
          )}
          <ul className="divide-y divide-border text-sm">
            {chosen.items.map((item, index) => (
              <li key={index} className="flex items-center justify-between gap-3 py-1.5">
                <span className="min-w-0">
                  <span className="block truncate">{item.name}</span>
                  <span className="block text-xs text-ink-faint">
                    {item.amount} {item.unit} · {item.kind === 'own' ? 'your food' : item.kind === 'world' ? item.matchName : item.fromLabel ? 'from the label' : 'AI estimate'}
                  </span>
                </span>
                <span className="flex shrink-0 items-center gap-1 text-xs text-ink-muted">
                  <span className="tabular">{item.energyKcal.toLocaleString()} kcal</span>
                  {item.logged ? <Check size={14} className="text-success" aria-label="Logged" /> : <span className="text-ink-faint">· not logged</span>}
                </span>
              </li>
            ))}
          </ul>
          {chosen.answers?.length ? <p className="text-xs text-ink-muted">Your answers: {chosen.answers.join(' · ')}</p> : null}
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-primary" onClick={() => onAsk(chosen)}>
              Ask about this
            </button>
            <button type="button" className="btn-ghost" onClick={() => setSharing(chosen.id)}>
              Send to a friend
            </button>
            <button
              type="button"
              className="btn-ghost text-danger"
              onClick={() => {
                if (!window.confirm('Delete this scan and its photo? Anything you logged from it stays.')) return;
                void api.delete(`/nutrition/meal-scans/${chosen.id}`).then(() => {
                  setPages((now) => now.map((page) => ({ ...page, scans: page.scans.filter((scan) => scan.id !== chosen.id) })));
                  setChosen(null);
                });
              }}
            >
              Delete
            </button>
          </div>
        </div>
      ) : scans.length === 0 && !loading ? (
        <p className="text-sm text-ink-muted">No scans yet. Photograph a meal with the camera (the button in the middle of the bar) and it appears here.</p>
      ) : (
        <>
          <ul className="grid grid-cols-3 gap-2" aria-label="Scans">
            {scans.map((scan) => (
              <li key={scan.id}>
                <button type="button" className="w-full text-left" onClick={() => setChosen(scan)} aria-label={`Scan from ${shortDay(scan.day)}: ${scan.items.map((item) => item.name).join(', ')}`}>
                  {scan.thumbUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element -- a signed, expiring link.
                    <img src={scan.thumbUrl} alt="" className="aspect-square w-full rounded-xl object-cover" />
                  ) : (
                    <span className="flex aspect-square w-full items-center justify-center rounded-xl bg-ink/5 text-ink-faint">
                      <ImageOff size={20} aria-hidden />
                    </span>
                  )}
                  <span className="mt-1 block truncate text-[11px] text-ink-muted">
                    {shortDay(scan.day)} · {scan.items[0]?.name ?? 'nothing found'}
                  </span>
                  {scan.status === 'logged' && <span className="block text-[11px] text-success">Logged</span>}
                </button>
              </li>
            ))}
          </ul>
          {loading && <Spinner />}
          {last?.hasMore && !loading && (
            <button type="button" className="btn-ghost mt-2 w-full justify-center" onClick={() => load(scans.at(-1)?.id)}>
              Show older scans
            </button>
          )}
        </>
      )}
      <ChooseChat
        open={!!sharing}
        title="Send this scan to"
        onClose={() => setSharing(null)}
        onPick={(conversationId) => api.post(`/messages/conversations/${conversationId}/scans`, { requestId: crypto.randomUUID(), scanId: sharing })}
      />
    </Modal>
  );
}

/**
 * LP-124: a Free person who used up the coach is offered Plus where they ran out: the free week
 * while it is unused, else Plus (the same card as Menu's). Starting the week reloads the chat.
 */
/**
 * Spec 058: both coaches out of credits. Said as people resting, with when they are back and, on
 * Plus, more credits to buy (never in the Android app).
 */
function CreditsWall({ out }: { out: NonNullable<AiChatView['creditsOut']> }) {
  const [buying, setBuying] = useState(false);
  return (
    <div className="flex flex-col items-center gap-2 py-2 text-center">
      <span className="flex -space-x-2" aria-hidden>
        <CoachAvatar coach="head" size={32} status="resting" />
        <CoachAvatar coach="assistant" size={32} status="resting" />
      </span>
      <p className="text-sm text-ink-muted">Both coaches are resting until {shortDay(out.resetsOn)}.</p>
      {out.canBuy && <BuyCreditsButton onOpen={() => setBuying(true)} />}
      <CreditsSheet open={buying} onClose={() => setBuying(false)} />
    </div>
  );
}

function ChatPlusOffer() {
  const plan = useApi<MyPlan>(`/ai/plan?today=${todayLocal()}`);
  if (!plan.data) return null;
  return (
    <div className="mb-1 mt-1">
      <PlusInvite plan={plan.data} />
    </div>
  );
}

/**
 * LP-198: what the coach is doing while you wait, like "Reading your training" → "Finding bench
 * press, row" → "Building Push/Pull". The server tells each step over the live connection; only
 * while that is down does it ask `GET /ai/chat/progress` (LP-380), after 1 s, 2 s, then every 4 s
 * and only while the page is shown. Finished steps get a tick, the current one pulses.
 * `resumed` (LP-558): the answer was already being written when the chat opened, so the steps told
 * before are asked for once.
 */
export function CoachProgress({ resumed = false }: { resumed?: boolean }) {
  const [steps, setSteps] = useState<string[]>([]);
  const live = useLiveConnected();
  const keep = (next: string[]) => setSteps((before) => (next.length >= before.length ? next : before));
  useLiveEvents((event) => {
    if (event.type === 'coachStep') keep(event.steps);
  });
  useEffect(() => {
    if (resumed) void api.get<AiChatProgress>('/ai/chat/progress').then((now) => keep(now.steps), () => undefined);
  }, []);
  useEffect(() => {
    if (live) return;
    let alive = true;
    let asked = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const poll = async () => {
      if (document.visibilityState === 'visible') {
        const now = await api.get<AiChatProgress>('/ai/chat/progress').catch(() => null);
        if (alive && now) keep(now.steps);
      }
      asked += 1;
      if (alive) timer = setTimeout(() => void poll(), asked === 1 ? 1000 : 4000);
    };
    timer = setTimeout(() => void poll(), 1000);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [live]);
  const shown = steps.slice(-4);
  return (
    <div className="space-y-1 px-1 text-sm text-ink-muted" role="status" aria-live="polite">
      {shown.map((step, index) => (
        <p key={`${steps.length - shown.length + index}`} className="flex items-center gap-2">
          <Check size={14} className="shrink-0 text-success" aria-hidden />
          <span className="min-w-0 truncate">{step}</span>
        </p>
      ))}
      <p className="flex items-center gap-2">
        <Sparkles size={16} className="shrink-0 animate-pulse text-accent" aria-hidden />
        {steps.length ? 'Working on it…' : 'Thinking…'}
      </p>
    </div>
  );
}

