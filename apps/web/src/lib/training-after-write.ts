import type { SessionDetail, WorkoutSet } from '@life-portal/shared-types';
import { mutate } from './mutate';
import { overlaySession, type TrainingWriteMeta } from './offline/training-overlay';
import { keepAnswer } from './offline/reads';
import { refetchSoon } from './refetch-soon';
import { CURRENT_KEY, revalidateTraining, sessionKey } from './training';

/**
 * What the screens hold once the server has a workout write (LP-374). The write is put into the
 * copy they read, the way it was already drawn over it, with the server's own row where it sent
 * one; then the open workout is read once, 1.5 s after the last write, for what only the server
 * works out (records, estimates). Before, every set read every training screen again: 14 requests.
 */

/** Screens whose figures move when a workout ends, goes, or a finished one is corrected. */
const MOVED = /^\/training\/(summary|level|ranks|external-workouts|plans|sessions(\?|$)|exercises\/[^/]+\/(rank|progress|history))/;

const isDetail = (value: unknown): value is SessionDetail =>
  !!value && typeof value === 'object' && typeof (value as SessionDetail).id === 'string' && Array.isArray((value as SessionDetail).exercises);

/** One workout with an acknowledged write in it, and the set as the server saved it. Pure. */
export function withAnswer(session: SessionDetail, meta: TrainingWriteMeta, result: unknown): SessionDetail | null {
  const next = overlaySession(session, [meta]);
  const saved = meta.op === 'set.add' || meta.op === 'set.patch' ? (result as { set?: WorkoutSet } | undefined)?.set : undefined;
  if (!next || !saved?.id) return next;
  return {
    ...next,
    exercises: next.exercises.map((exercise) =>
      exercise.sets.some((set) => set.id === saved.id)
        ? { ...exercise, sets: exercise.sets.map((set) => (set.id === saved.id ? { ...saved, order: set.order } : set)) }
        : exercise,
    ),
  };
}

type Held = SessionDetail | null | undefined;

/** Puts `change` into a kept read, if it has been read at all, on screen and on the device. */
async function put(key: string, change: (held: Held) => Held): Promise<Held> {
  const next = await mutate<Held>(key, (held: Held) => change(held), { revalidate: false });
  // With no connection the screens fall back to the device's copy: it must have this write too.
  if (next !== undefined) keepAnswer(key, next);
  return next;
}

export async function afterTrainingWrite(meta: TrainingWriteMeta, result: unknown): Promise<void> {
  const id = meta.sessionId;
  switch (meta.op) {
    case 'start':
      // Sent by the phone itself while the app was closed: the answer is not here.
      if (!isDetail(result)) return void (await revalidateTraining());
      await put(sessionKey(id), () => result);
      if (result.status === 'open') await put(CURRENT_KEY, () => result);
      // The week counts an open workout, on the hero as on Home's card (LP-400).
      refetchSoon('summary', (key) => key.startsWith('/training/summary'));
      return dashboardMoved();
    case 'session.finish':
    case 'session.remove':
      if (meta.op === 'session.finish' && isDetail(result)) await put(sessionKey(id), () => result);
      await put(CURRENT_KEY, (held) => (held?.id === id ? null : held));
      refetchSoon('current', (key) => key === CURRENT_KEY);
      refetchSoon('moved', (key) => MOVED.test(key));
      return dashboardMoved();
    case 'plan-update':
    case 'weighin.put':
    case 'photo.put':
    case 'progress.put':
      return void (await revalidateTraining());
    default: {
      const change = (held: Held) => (held?.id === id ? withAnswer(held, meta, result) : held);
      const current = await put(CURRENT_KEY, change);
      await put(sessionKey(id), change);
      refetchSoon('current', (key) => key === CURRENT_KEY);
      if (current?.id === id) return;
      // A finished workout corrected: its own page and every figure that counts it.
      refetchSoon(`session:${id}`, (key) => key.startsWith(sessionKey(id)));
      refetchSoon('moved', (key) => MOVED.test(key));
      dashboardMoved();
    }
  }
}

/** Home's card: read again when Home is opened, or soon when it is the screen in front. */
const dashboardMoved = () => refetchSoon('dashboard', (key) => key === '/dashboard');

/** Another device, or the phone's lock screen, changed the workout (live event `training`). */
export const workoutChangedElsewhere = () => refetchSoon('current', (key) => key === CURRENT_KEY);
