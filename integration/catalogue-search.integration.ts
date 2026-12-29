/**
 * #23: the selectorised chest press is found by the words people type, online through the real
 * search (seeded catalogue, Mongo regex, ranking, limit) and offline through the device copy.
 */
import { randomUUID } from 'node:crypto';
import { matchesExerciseSearch } from '@life-portal/shared-domain';
import type { ExerciseListItem } from '@life-portal/shared-types';
import { startApi, type TestApi } from './harness';

let api: TestApi;
beforeAll(async () => {
  api = await startApi();
});
afterAll(() => api?.close());

const TERMS = ['chest press', 'machine chest press', 'seated chest press', 'machine bench press'];

it.each(TERMS)('the picker’s search puts it first for "%s"', async (q) => {
  const me = await api.account();
  const found = await api.call<ExerciseListItem[]>(me, 'GET', `/training/exercises?${new URLSearchParams({ q, limit: '50' })}`);
  expect(found.status).toBe(200);
  expect(found.body[0]).toMatchObject({ name: 'Chest Press', equipmentType: 'machine' });
  if (q === 'chest press') expect(found.body.map((item) => item.name)).toContain('Iso-Lateral Chest Press (Plate-Loaded)');
});

it.each(['iso-lateral chest press', 'Iso lateral press', 'plate loaded iso-lateral chest press', 'hammer strength chest press', 'leverage chest press'])('finds the plate-loaded press first for "%s" (LP-562)', async (q) => {
  const me = await api.account();
  const found = await api.call<ExerciseListItem[]>(me, 'GET', `/training/exercises?${new URLSearchParams({ q, limit: '50' })}`);
  expect(found.body[0]).toMatchObject({ name: 'Iso-Lateral Chest Press (Plate-Loaded)', equipmentType: 'machine' });
  expect(found.body[0]).not.toHaveProperty('aliases');
});

it('is one row, and offline search finds it by any of those words once it is on the device', async () => {
  const me = await api.account();
  const [machine] = (await api.call<ExerciseListItem[]>(me, 'GET', '/training/exercises?q=seated%20chest%20press')).body;
  const rows = await api.db.collection('exercises').find({ seedKey: 'fedb:Machine_Bench_Press' }).toArray();
  expect(rows).toHaveLength(1);
  expect(String(rows[0]['_id'])).toBe(machine.id);

  // Used in a workout, so it is kept on the device.
  const day = new Date().toISOString().slice(0, 10);
  const session = await api.call<{ id: string }>(me, 'POST', '/training/sessions', { requestId: randomUUID(), day });
  const added = await api.call<{ id: string }>(me, 'POST', `/training/sessions/${session.body.id}/exercises`, { requestId: randomUUID(), exerciseId: machine.id });
  expect((await api.call(me, 'POST', `/training/sessions/${session.body.id}/exercises/${added.body.id}/sets`, { requestId: randomUUID(), reps: 10, weightGrams: 40_000 })).status).toBeLessThan(300);

  const saved = await api.call<ExerciseListItem[]>(me, 'GET', '/training/exercises/offline');
  const copy = saved.body.find((item) => item.id === machine.id);
  expect(copy?.searchName).toContain('machine bench press');
  for (const q of TERMS) expect(matchesExerciseSearch(copy?.searchName ?? '', q)).toBe(true);
});

it('lists only the caller’s own exercises with own=1 (LP-115: the post composer’s Training picker)', async () => {
  const me = await api.account();
  const other = await api.account();
  const mine = await api.call<{ id: string }>(me, 'POST', '/training/exercises', { name: 'My cable fly', primaryMuscles: ['chest'], equipmentType: 'cable', measure: 'weight_reps' });
  expect(mine.status).toBe(201);
  await api.call(other, 'POST', '/training/exercises', { name: 'Their cable fly', primaryMuscles: ['chest'], equipmentType: 'cable', measure: 'weight_reps' });

  const own = await api.call<ExerciseListItem[]>(me, 'GET', '/training/exercises?own=1');
  expect(own.body.map((item) => [item.name, item.isOwn])).toEqual([['My cable fly', true]]);
  // Without it, the catalogue and the caller's own, as before.
  const all = await api.call<ExerciseListItem[]>(me, 'GET', '/training/exercises?q=cable%20fly&limit=100');
  expect(all.body.some((item) => !item.isOwn)).toBe(true);
  expect(all.body.map((item) => item.name)).not.toContain('Their cable fly');
});

it('lists the highest strength ranks first with sort=rank, wherever they are in the catalogue (LP-537)', async () => {
  const me = await api.account('ranked');
  const at = (days: number, minutes = 0) => new Date(Date.now() - days * 86_400_000 + minutes * 60_000).toISOString();
  await api.call(me, 'PUT', '/training/profile', { rankStandards: 'men' });
  await api.call(me, 'PUT', '/nutrition/weigh-ins', { day: at(200).slice(0, 10), weightGrams: 80_000 });
  await api.call(me, 'PUT', '/nutrition/weigh-ins', { day: at(5).slice(0, 10), weightGrams: 80_000 });
  const today = at(0).slice(0, 10);
  const lift = async (seedKey: string, days: number, weightGrams: number) => {
    const row = await api.db.collection('exercises').findOne({ seedKey });
    const exerciseId = String(row?._id);
    const session = await api.call<{ id: string }>(me, 'POST', '/training/sessions', { requestId: randomUUID(), day: at(days).slice(0, 10), startedAt: at(days) });
    const added = await api.call<{ id: string }>(me, 'POST', `/training/sessions/${session.body.id}/exercises`, { requestId: randomUUID(), exerciseId });
    expect((await api.call(me, 'POST', `/training/sessions/${session.body.id}/exercises/${added.body.id}/sets`, { requestId: randomUUID(), reps: 5, weightGrams, loggedAt: at(days, 5) })).status).toBeLessThan(300);
    await api.call(me, 'POST', `/training/sessions/${session.body.id}/finish`, { endedAt: at(days, 10) });
    return exerciseId;
  };
  const squat = await lift('fedb:Barbell_Squat', 2, 60_000);
  const bench = await lift('fedb:Barbell_Bench_Press_-_Medium_Grip', 3, 120_000);
  const ids = async (query: string) => {
    const answer = await api.call<ExerciseListItem[]>(me, 'GET', `/training/exercises?${query}&today=${today}`);
    expect(answer.status).toBe(200);
    return answer.body.map((item) => item.id);
  };
  expect(await ids('sort=rank&limit=2')).toEqual([bench, squat]);
  expect((await ids('sort=rank&muscle=quadriceps&limit=5'))[0]).toBe(squat);
  // The usual order is by name among the recent ones, and is what everything else still gets.
  const usual = await ids('limit=50');
  const sorted = await ids('sort=rank&limit=50');
  expect(sorted.slice(2)).toEqual(usual.filter((id) => id !== bench && id !== squat).slice(0, 48));

  const without = await api.account('unranked');
  await api.db.collection('users').updateOne({ email: without.email }, { $set: { featureOverrides: { trainingRanks: false } } });
  expect((await api.call(without, 'GET', '/training/exercises?sort=rank')).status).toBe(403);
  expect((await api.call(without, 'GET', '/training/exercises')).status).toBe(200);
});
