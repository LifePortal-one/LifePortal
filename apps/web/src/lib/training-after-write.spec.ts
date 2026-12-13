import type { SessionDetail } from '@life-portal/shared-types';

const mutate = jest.fn();
jest.mock('./mutate', () => ({ mutate: (...args: unknown[]) => mutate(...args) }));
const keepAnswer = jest.fn();
jest.mock('./offline/reads', () => ({ keepAnswer: (...args: unknown[]) => keepAnswer(...args) }));
const revalidateTraining = jest.fn().mockResolvedValue(undefined);
jest.mock('./training', () => ({
  CURRENT_KEY: '/training/sessions/current',
  sessionKey: (id: string) => `/training/sessions/${id}`,
  recapKey: (id: string) => `/training/sessions/${id}/recap`,
  planUpdateKey: (id: string) => `/training/sessions/${id}/plan-update`,
  revalidateTraining: () => revalidateTraining(),
}));

import { REFETCH_AFTER_MS } from './refetch-soon';
import { request, tokens } from './api';
import { readGiven } from './given-answers';
import { afterTrainingWrite, workoutChangedElsewhere } from './training-after-write';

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
  expect(reads).toEqual([['/training/sessions', '/training/summary?today=2026-12-12', '/training/level?today=2026-12-12', '/training/plans', '/dashboard']]);
});

it('LP-403: a set that says what it did to its lift is on screen whole, and reads nothing', async () => {
  const two = open();
  const set = (id: string, weightGrams: number, records: string[]) => ({ id, workoutExerciseId: 'e1', exerciseId: 'x1', order: 0, type: 'working', reps: 5, weightGrams, loggedAt: '2026-12-12T10:01:00.000Z', records });
  two.exercises[0] = { ...two.exercises[0], oneRepMax: { grams: 70_000 } as never, sets: [set('a', 60_000, ['heaviest'])] as never };
  // The same lift again later in the workout, and another one: only the first two are told.
  two.exercises.push({ ...two.exercises[0], id: 'e2', order: 1, sets: [set('b', 50_000, [])] as never }, { ...two.exercises[0], id: 'e3', exerciseId: 'x2', order: 2, sets: [set('c', 10_000, ['heaviest'])] as never });
  held = { [CURRENT]: two };
  await afterTrainingWrite(add('d'), {
    set: set('d', 65_000, ['heaviest']),
    records: ['heaviest'],
    lift: { exerciseId: 'x1', measure: 'weight_reps', oneRepMax: { grams: 75_000 }, sets: { a: { records: [] }, b: { records: ['most_reps'] }, d: { records: ['heaviest'] } } },
  });
  const now = held[CURRENT] as SessionDetail;
  expect(now.exercises.map((exercise) => exercise.sets.map((each) => [each.id, each.records]))).toEqual([[['a', []], ['d', ['heaviest']]], [['b', ['most_reps']]], [['c', ['heaviest']]]]);
  expect(now.exercises.map((exercise) => (exercise.oneRepMax as unknown as { grams: number }).grams)).toEqual([75_000, 75_000, 70_000]);
  jest.advanceTimersByTime(REFETCH_AFTER_MS);
  expect(reads).toEqual([]);
});

it('LP-403: reads the workout after an answer that does not speak of exactly the sets here', async () => {
  const saved = (id: string, sets: string[]) => ({ set: { id, records: [] }, records: [], lift: { exerciseId: 'x1', measure: 'weight_reps', sets: Object.fromEntries(sets.map((each) => [each, { records: [] }])) } });
  // The first set: known whole. Then one another device logged, then a first answer sent again.
  for (const [id, sets, asks] of [['a', ['a'], 0], ['b', ['a', 'b', 'theirs'], 1], ['c', ['c'], 2]] as const) {
    await afterTrainingWrite(add(id), saved(id, [...sets]));
    jest.advanceTimersByTime(REFETCH_AFTER_MS);
    expect(reads).toHaveLength(asks);
  }
});

it('LP-403: hands the recap and the plan update that came with a finish to who asks, once, and not past a change', async () => {
  global.fetch = jest.fn(async () => ({ ok: true, status: 204, json: async () => undefined })) as unknown as typeof fetch;
  const done = { ...open(), status: 'finished' } as SessionDetail;
  const finish = () => afterTrainingWrite({ op: 'session.finish', sessionId: 's1', endedAt: '2026-12-12T11:00:00.000Z' }, { ...done, recap: { totals: { sets: 1 } }, planUpdate: { changes: [] } });
  await finish();
  expect(held['/training/sessions/s1']).toEqual(done);
  // Clearing the rest alarm and asking for badges change neither.
  await request('/training/sessions/s1/rest-alarm', { method: 'PUT', body: {}, anonymous: true });
  await request('/badges/check', { method: 'POST', body: {}, anonymous: true });
  await expect(readGiven('/training/sessions/s1/recap')).resolves.toEqual({ totals: { sets: 1 } });
  expect(readGiven('/training/sessions/s1/recap')).toBeUndefined();
  await request('/training/sets/a', { method: 'PATCH', body: {}, anonymous: true });
  expect(readGiven('/training/sessions/s1/plan-update')).toBeUndefined();
  await finish();
  jest.advanceTimersByTime(60_000);
  expect(readGiven('/training/sessions/s1/recap')).toBeUndefined();
});

it('LP-403: reads the workout for another device’s change, not for this page’s own', async () => {
  tokens.clear();
  global.fetch = jest.fn(async () => ({ ok: true, status: 204, json: async () => undefined })) as unknown as typeof fetch;
  await request('/training/sessions/s1/exercises/e1/sets', { method: 'POST', body: {}, anonymous: true, headers: { 'Idempotency-Key': 'mine' } });
  workoutChangedElsewhere('mine');
  jest.advanceTimersByTime(REFETCH_AFTER_MS);
  expect(reads).toEqual([]);
  for (const by of ['theirs', undefined]) {
    workoutChangedElsewhere(by);
    jest.advanceTimersByTime(REFETCH_AFTER_MS);
  }
  expect(reads).toEqual([[CURRENT], [CURRENT]]);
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
