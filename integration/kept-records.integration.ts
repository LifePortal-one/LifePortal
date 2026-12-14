/**
 * LP-441: the records a portal and Home show are kept in memory until training is written. Here
 * they are kept as in production, and every way of changing an old or a new set shows at once.
 */
import { randomUUID } from 'node:crypto';
import type { ExerciseListItem, SessionDetail, SharedWidget, TrainingSummary } from '@life-portal/shared-types';
import { startApi, type Account, type TestApi } from './harness';

let api: TestApi;
beforeAll(async () => {
  api = await startApi({ KEEP_IN_MEMORY: 'true' });
});
afterAll(async () => {
  delete process.env['KEEP_IN_MEMORY'];
  await api?.close();
});

const today = new Date().toISOString().slice(0, 10);

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
async function ok<T>(who: Account, method: Method, path: string, body?: unknown): Promise<T> {
  const answer = await api.call<T>(who, method, path, body);
  expect([path, answer.status < 300 ? 'ok' : answer.body]).toEqual([path, 'ok']);
  return answer.body;
}

/** Someone who shares their training with friends, and how they log one set of a lift. */
async function trains(name: string, measure: string) {
  const who = await api.account(name);
  await ok(who, 'PUT', '/social/me', { username: `k${randomUUID().slice(0, 8)}`, displayName: name, bio: '', discoverable: true });
  await ok(who, 'PUT', '/training/profile', { shareWorkouts: true, shareRecords: true });
  await ok(who, 'PUT', '/portal', { moduleVisibility: { training: 'friends' } });
  const lift = (await ok<ExerciseListItem[]>(who, 'GET', '/training/exercises?limit=100')).find((each) => each.measure === measure)!;
  const workout = async (days: number, values: { reps: number; weightGrams?: number }) => {
    const at = (minutes: number) => new Date(Date.now() - days * 86_400_000 + minutes * 60_000).toISOString();
    const session = await ok<SessionDetail>(who, 'POST', '/training/sessions', { requestId: randomUUID(), day: at(0).slice(0, 10), startedAt: at(0) });
    const row = await ok<{ id: string }>(who, 'POST', `/training/sessions/${session.id}/exercises`, { requestId: randomUUID(), exerciseId: lift.id });
    const sets = `/training/sessions/${session.id}/exercises/${row.id}/sets`;
    const { set } = await ok<{ set: { id: string } }>(who, 'POST', sets, { requestId: randomUUID(), ...values, loggedAt: at(5) });
    await ok(who, 'POST', `/training/sessions/${session.id}/finish`, { endedAt: at(40) });
    return { id: session.id, sets, set: set.id };
  };
  const portal = () => ok<{ widgets: SharedWidget[] }>(who, 'GET', `/social/me?today=${today}`);
  const home = () => ok<TrainingSummary>(who, 'GET', `/training/summary?today=${today}`);
  return { who, workout, portal, home };
}

it('shows a record as soon as a set or a workout changes, and reads no history in between', async () => {
  const { who: ana, workout, portal, home } = await trains('ana', 'weight_reps');
  const heaviest = async () => {
    const [own, shown] = [await home(), await portal()];
    const records = shown.widgets.find((widget) => widget.module === 'training')?.training?.records ?? [];
    return { home: own.latestRecord?.value, portal: records.map((record) => record.value) };
  };

  const old = await workout(12, { reps: 5, weightGrams: 60_000 });
  // Long ago, so that only the write itself can say it changed: a workout started that late is refused.
  const ago = new Date(Date.now() - 100 * 86_400_000);
  await api.db.collection('workout_sessions').updateOne({ userId: ana.id }, { $set: { day: ago.toISOString().slice(0, 10), startedAt: ago, endedAt: ago } });
  expect(await heaviest()).toEqual({ home: undefined, portal: [] });
  const recent = await workout(2, { reps: 5, weightGrams: 65_000 });
  expect(await heaviest()).toEqual({ home: 65_000, portal: [expect.stringContaining('65')] });

  // Nothing written, or somebody else training: no set is read again, only counted.
  const read = async () => (await api.counted(portal)).commands.filter((command) => command === 'workout_sets.find');
  expect(await read()).toEqual([]);
  const beka = await api.account('beka');
  await ok(beka, 'POST', '/training/sessions', { requestId: randomUUID(), day: today });
  expect(await read()).toEqual([]);

  // An older set corrected to be heavier: what came after it is no record any more.
  await ok(ana, 'PATCH', `/training/sets/${old.set}`, { reps: 5, weightGrams: 70_000 });
  expect(await heaviest()).toEqual({ home: undefined, portal: [] });
  // One more set in the newer workout, then gone again.
  const { set: extra } = await ok<{ set: { id: string } }>(ana, 'POST', recent.sets, { requestId: randomUUID(), reps: 5, weightGrams: 80_000 });
  expect((await heaviest()).home).toBe(80_000);
  await ok(ana, 'DELETE', `/training/sets/${extra.id}`);
  expect(await heaviest()).toEqual({ home: undefined, portal: [] });
  // The older workout deleted: nothing to compare with. Then a new one beats the recent.
  await ok(ana, 'DELETE', `/training/sessions/${old.id}`);
  expect((await heaviest()).home).toBeUndefined();
  await workout(1, { reps: 5, weightGrams: 90_000 });
  expect(await heaviest()).toEqual({ home: 90_000, portal: [expect.stringContaining('90')] });
});

it('does not keep what a request worked out from rows it read before a write', async () => {
  const { who, workout, home } = await trains('nino', 'weight_reps');
  const old = await workout(12, { reps: 5, weightGrams: 60_000 });
  const ago = new Date(Date.now() - 100 * 86_400_000);
  await api.db.collection('workout_sessions').updateOne({ userId: who.id }, { $set: { day: ago.toISOString().slice(0, 10), startedAt: ago, endedAt: ago } });
  await workout(2, { reps: 5, weightGrams: 65_000 });

  // The old set is made heavier just after a reader has read it, and before that reader answers.
  const { ProgressService } = await import('../apps/api/src/training/progress.service');
  const progress = api.app.get(ProgressService, { strict: false });
  const load = progress.load.bind(progress);
  const late = jest.spyOn(progress, 'load').mockImplementationOnce(async (...args) => {
    const found = await load(...args);
    await ok(who, 'PATCH', `/training/sets/${old.set}`, { reps: 5, weightGrams: 70_000 });
    return found;
  });
  expect((await home()).latestRecord?.value).toBe(65_000);
  late.mockRestore();
  expect((await home()).latestRecord).toBeUndefined();
});

it('follows a weigh-in, for a lift with body weight in it', async () => {
  const { who, workout, home } = await trains('gio', 'bodyweight_reps');
  const weigh = (days: number, weightGrams: number) => {
    const day = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
    return ok(who, 'PUT', `/nutrition/weigh-ins?today=${today}`, { day, weightGrams });
  };
  await weigh(12, 70_000);
  await workout(12, { reps: 5 });
  await workout(2, { reps: 5 });
  const before = (await home()).latestRecord;
  // Heavier by the second workout, so the same five reps now lifted more than ever.
  await weigh(2, 80_000);
  const after = (await home()).latestRecord;
  expect(before).toBeUndefined();
  expect(after?.bodyWeightDay).toBeDefined();
});
