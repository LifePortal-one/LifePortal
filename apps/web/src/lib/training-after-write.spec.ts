import type { SessionDetail } from '@life-portal/shared-types';

const mutate = jest.fn();
jest.mock('./mutate', () => ({ mutate: (...args: unknown[]) => mutate(...args) }));
const keepAnswer = jest.fn();
jest.mock('./offline/reads', () => ({ keepAnswer: (...args: unknown[]) => keepAnswer(...args) }));
const revalidateTraining = jest.fn().mockResolvedValue(undefined);
jest.mock('./training', () => ({
  CURRENT_KEY: '/training/sessions/current',
  sessionKey: (id: string) => `/training/sessions/${id}`,
  revalidateTraining: () => revalidateTraining(),
}));

import { REFETCH_AFTER_MS } from './refetch-soon';
import { afterTrainingWrite } from './training-after-write';

const CURRENT = '/training/sessions/current';
const open = (): SessionDetail =>
  ({
    id: 's1',
    day: '2026-12-12',
    status: 'open',
    startedAt: '2026-12-12T10:00:00.000Z',
    durationSeconds: 0,
    isStale: false,
    exercises: [{ id: 'e1', sessionId: 's1', exerciseId: 'x1', order: 0, snapshot: { name: 'Squat', measure: 'weight_reps', equipmentType: 'barbell', primaryMuscles: [] }, sets: [], openTargets: [], skipped: false }],
  }) as unknown as SessionDetail;
const add = (setId: string) =>
  ({ op: 'set.add', sessionId: 's1', workoutExerciseId: 'e1', setId, loggedAt: '2026-12-12T10:05:00.000Z', value: { reps: 5, weightGrams: 60_000 } }) as const;

/** The screens' copies, and the reads a run of writes asked for. */
let held: Record<string, unknown>;
let reads: string[][];
const KEYS = [CURRENT, '/training/sessions/s1', '/training/sessions', '/training/summary?today=2026-12-12', '/training/level?today=2026-12-12', '/training/plans', '/training/exercises/offline', '/training/profile', '/dashboard', '/training/sessions/s1/recap'];

beforeEach(() => {
  jest.useFakeTimers();
  held = { [CURRENT]: open() };
  reads = [];
  keepAnswer.mockClear();
  revalidateTraining.mockClear();
  mutate.mockReset().mockImplementation(async (key: string | ((key: string) => boolean), change?: (value: unknown) => unknown) => {
    if (typeof key === 'function') return void reads.push(KEYS.filter(key));
    const next = change?.(held[key]);
    if (next !== undefined) held[key] = next;
    return next;
  });
});
afterEach(() => jest.useRealTimers());

it('puts each set on screen at once and reads the open workout once, after the last', async () => {
  for (const id of ['a', 'b', 'c']) {
    await afterTrainingWrite(add(id), { set: { id, reps: 5, weightGrams: 60_000, records: ['heaviest'], version: undefined }, records: ['heaviest'] });
    jest.advanceTimersByTime(REFETCH_AFTER_MS - 500);
  }
  const sets = (held[CURRENT] as SessionDetail).exercises[0].sets;
  expect(sets.map((set) => set.id)).toEqual(['a', 'b', 'c']);
  expect(sets.map((set) => set.order)).toEqual([0, 1, 2]);
  expect(sets[0].records).toEqual(['heaviest']);
  expect(keepAnswer).toHaveBeenLastCalledWith(CURRENT, held[CURRENT]);
  expect(reads).toEqual([]);
  jest.advanceTimersByTime(REFETCH_AFTER_MS);
  expect(reads).toEqual([[CURRENT]]);
});

it('keeps the answer to a start and reads only the week it counts in (LP-400)', async () => {
  held = { [CURRENT]: null };
  await afterTrainingWrite({ op: 'start', sessionId: 's1', day: '2026-12-12', startedAt: '2026-12-12T10:00:00.000Z', rows: [] }, open());
  expect(held[CURRENT]).toEqual(open());
  expect(held['/training/sessions/s1']).toEqual(open());
  jest.advanceTimersByTime(REFETCH_AFTER_MS);
  expect(reads).toEqual([['/training/summary?today=2026-12-12', '/dashboard']]);
  expect(revalidateTraining).not.toHaveBeenCalled();
});

it('reads everything after a start whose answer this page never saw', async () => {
  await afterTrainingWrite({ op: 'start', sessionId: 's1', day: '2026-12-12', startedAt: '2026-12-12T10:00:00.000Z', rows: [] }, undefined);
  expect(revalidateTraining).toHaveBeenCalledTimes(1);
});

it('closes a finished workout and reads only the figures it moved', async () => {
  const done = { ...open(), status: 'finished' } as SessionDetail;
  await afterTrainingWrite({ op: 'session.finish', sessionId: 's1', endedAt: '2026-12-12T11:00:00.000Z' }, done);
  expect(held[CURRENT]).toBeNull();
  expect(held['/training/sessions/s1']).toEqual(done);
  jest.advanceTimersByTime(REFETCH_AFTER_MS);
  expect(reads).toEqual([[CURRENT, '/training/sessions', '/training/summary?today=2026-12-12', '/training/level?today=2026-12-12', '/training/plans', '/dashboard']]);
});

it('never closes another workout that is open', async () => {
  await afterTrainingWrite({ op: 'session.remove', sessionId: 's0' }, { id: 's0', deleted: true });
  expect((held[CURRENT] as SessionDetail).id).toBe('s1');
});

it('reads a finished workout, its recap and the figures after a correction in History', async () => {
  held = { [CURRENT]: null, '/training/sessions/s1': { ...open(), status: 'finished' } };
  await afterTrainingWrite(add('a'), { set: { id: 'a' }, records: [] });
  expect((held['/training/sessions/s1'] as SessionDetail).exercises[0].sets).toHaveLength(1);
  jest.advanceTimersByTime(REFETCH_AFTER_MS);
  expect(reads[0]).toEqual(expect.arrayContaining(['/training/sessions/s1', '/training/sessions/s1/recap', '/training/summary?today=2026-12-12', '/dashboard']));
  expect(reads[0]).not.toContain('/training/profile');
});
