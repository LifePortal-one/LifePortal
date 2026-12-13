import type { FinishedWorkout, SavedSet, SessionDetail, WorkoutLift } from '@life-portal/shared-types';
import { sentFromHere } from './api';
import { giveAnswer } from './given-answers';
import { mutate } from './mutate';
import { overlaySession, type TrainingWriteMeta } from './offline/training-overlay';
import { keepAnswer } from './offline/reads';
import { refetchSoon } from './refetch-soon';
import { CURRENT_KEY, planUpdateKey, recapKey, revalidateTraining, sessionKey } from './training';

/**
 * What the screens hold once the server has a workout write (LP-374). The write is put into the
 * copy they read, the way it was already drawn over it, with the server's own row where it sent
 * one; then the open workout is read once, 1.5 s after the last write, for what only the server
 * works out (records, estimates). Before, every set read every training screen again: 14 requests.
 *
 * LP-403: a set's own answer says those figures too, for every set of its lift in the workout, so
 * logging or correcting one reads nothing; and a finish brings its recap and its plan's changes.
 */

/** Screens whose figures move when a workout ends, goes, or a finished one is corrected. */
const MOVED = /^\/training\/(summary|level|ranks|external-workouts|plans|sessions(\?|$)|exercises\/[^/]+\/(rank|progress|history))/;

const isDetail = (value: unknown): value is SessionDetail =>
  !!value && typeof value === 'object' && typeof (value as SessionDetail).id === 'string' && Array.isArray((value as SessionDetail).exercises);

/** One workout with an acknowledged write in it, and the set as the server saved it. Pure. */
export function withAnswer(session: SessionDetail, meta: TrainingWriteMeta, result: unknown): SessionDetail | null {
  const next = overlaySession(session, [meta]);
  const { set: saved, lift } = savedSet(meta, result) ?? {};
  if (!next || !saved?.id) return next;
  return {
    ...next,
    exercises: next.exercises.map((exercise) => {
      const withSet = exercise.sets.some((set) => set.id === saved.id)
        ? { ...exercise, sets: exercise.sets.map((set) => (set.id === saved.id ? { ...saved, order: set.order } : set)) }
        : exercise;
      return lift ? withLift(withSet, lift) : withSet;
    }),
  };
}

const savedSet = (meta: TrainingWriteMeta, result: unknown): Partial<SavedSet> | undefined =>
  meta.op === 'set.add' || meta.op === 'set.patch' ? ((result as Partial<SavedSet> | undefined) ?? undefined) : undefined;

/** An exercise with the figures of its lift: a new set can take a record from one before it. */
function withLift(exercise: SessionDetail['exercises'][number], lift: WorkoutLift): SessionDetail['exercises'][number] {
  if (!isOf(exercise, lift)) return exercise;
  const { oneRepMax: _old, ...rest } = exercise;
  return {
    ...rest,
    ...(lift.oneRepMax ? { oneRepMax: lift.oneRepMax } : {}),
    sets: exercise.sets.map((set) => {
      const { effectiveLoad: _load, ...plain } = set;
      return set.id in lift.sets ? { ...plain, ...lift.sets[set.id] } : set;
    }),
  };
}

const isOf = (exercise: SessionDetail['exercises'][number], lift: WorkoutLift) =>
  exercise.exerciseId === lift.exerciseId && exercise.snapshot.measure === lift.measure;

/**
 * Whether the answer speaks of exactly the sets held. Not when another device added or removed one,
 * or when a write sent again got its first answer, from before later sets: then the workout is read.
 */
function coversLift(session: SessionDetail, lift: WorkoutLift | undefined): boolean {
  if (!lift) return false;
  const held = session.exercises.filter((exercise) => isOf(exercise, lift)).flatMap((exercise) => exercise.sets.map((set) => set.id));
  return held.length === Object.keys(lift.sets).length && held.every((id) => id in lift.sets);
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
      if (meta.op === 'session.finish' && isDetail(result)) {
        const { recap, planUpdate, ...finished } = result as FinishedWorkout;
        giveAnswer(recapKey(id), recap);
        giveAnswer(planUpdateKey(id), planUpdate);
        await put(sessionKey(id), () => finished);
      }
      await put(CURRENT_KEY, (held) => (held?.id === id ? null : held));
      // Finished here and there: nothing is open, and the answer said so.
      if (!(meta.op === 'session.finish' && isDetail(result) && result.status === 'finished')) refetchSoon('current', (key) => key === CURRENT_KEY);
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
      if (current?.id === id) {
        if (!coversLift(current, savedSet(meta, result)?.lift)) refetchSoon('current', (key) => key === CURRENT_KEY);
        return;
      }
      refetchSoon('current', (key) => key === CURRENT_KEY);
      // A finished workout corrected: its own page and every figure that counts it.
      refetchSoon(`session:${id}`, (key) => key.startsWith(sessionKey(id)));
      refetchSoon('moved', (key) => MOVED.test(key));
      dashboardMoved();
    }
  }
}

/** Home's card: read again when Home is opened, or soon when it is the screen in front. */
const dashboardMoved = () => refetchSoon('dashboard', (key) => key === '/dashboard');

/**
 * Another device, or the phone's lock screen, changed the workout (live event `training`). LP-403:
 * not when `by` names a write of this page, which `afterTrainingWrite` has answered for.
 */
export function workoutChangedElsewhere(by?: string): void {
  if (!sentFromHere(by)) refetchSoon('current', (key) => key === CURRENT_KEY);
}
