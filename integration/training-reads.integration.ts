/**
 * LP-374: a workout's reads and writes cost the database the same whatever is in it, and say what
 * they said before: last time's sets per exercise, records, the weight's note, the recap.
 */
import { randomUUID } from 'node:crypto';
import type { ExerciseListItem, FinishedWorkout, PlanDayUpdatePreview, SavedSet, SessionDetail, TrainingSummary, WorkoutRecap } from '@life-portal/shared-types';
import { startApi, type Account, type TestApi } from './harness';

let api: TestApi;
let catalogue: ExerciseListItem[];
beforeAll(async () => {
  api = await startApi();
  const me = await api.account('catalogue');
  catalogue = (await api.call<ExerciseListItem[]>(me, 'GET', '/training/exercises?limit=100')).body.filter((each) => each.measure === 'weight_reps');
});
afterAll(() => api?.close());

const DAY = 24 * 60;
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
const today = new Date().toISOString().slice(0, 10);

const start = async (who: Account, minutes: number, extra: object = {}) =>
  (await api.call<SessionDetail>(who, 'POST', '/training/sessions', { requestId: randomUUID(), day: ago(minutes).slice(0, 10), startedAt: ago(minutes), ...extra })).body;
const add = async (who: Account, session: string, exerciseId: string) =>
  (await api.call<{ id: string }>(who, 'POST', `/training/sessions/${session}/exercises`, { requestId: randomUUID(), exerciseId })).body.id;
const log = async (who: Account, session: string, exercise: string, kilos: number, minutes: number) => {
  const answer = await api.call<SavedSet>(who, 'POST', `/training/sessions/${session}/exercises/${exercise}/sets`, {
    requestId: randomUUID(),
    reps: 5,
    weightGrams: kilos * 1000,
    loggedAt: ago(minutes),
  });
  expect(answer.status).toBeLessThan(300);
  return answer.body;
};
const finish = async (who: Account, session: string, minutes: number) =>
  (await api.call<FinishedWorkout>(who, 'POST', `/training/sessions/${session}/finish`, { endedAt: ago(minutes) })).body;

/** `count` exercises done in two earlier workouts, then an open workout with a set of each. */
async function history(name: string, count: number) {
  const who = await api.account(name);
  const exercises = catalogue.slice(0, count);
  for (const [index, days] of [6, 3].entries()) {
    const session = await start(who, days * DAY);
    // The last exercise was not done the second time: its "last time" is the first workout.
    for (const exercise of index ? exercises.slice(0, -1) : exercises)
      await log(who, session.id, await add(who, session.id, exercise.id), 60 + index * 5, days * DAY - 10);
    await finish(who, session.id, days * DAY - 40);
  }
  const open = await start(who, 30);
  const rows: string[] = [];
  for (const exercise of exercises) rows.push(await add(who, open.id, exercise.id));
  for (const row of rows) await log(who, open.id, row, 70, 20);
  return { who, exercises, open: open.id, rows };
}

/** Training's own commands: what the sign-in check keeps in memory may run out in between. */
const training = (commands: string[]) => commands.filter((command) => /^(workout|exercise|training|weigh)/.test(command));

const cost = async (who: Account, method: 'GET' | 'POST', path: string, body?: () => object) => {
  await api.call(who, method, path, body?.());
  const { result, commands } = await api.counted(() => api.call(who, method, path, body?.()));
  expect(result.status).toBeLessThan(300);
  return training(commands);
};

describe('a workout costs the same with two exercises as with nine', () => {
  it('for the open workout, a set, the recap and the summary', async () => {
    const small = await history('small', 2);
    const large = await history('large', 9);
    const read = async ({ who, open, rows }: typeof small) => ({
      current: await cost(who, 'GET', '/training/sessions/current'),
      set: await cost(who, 'POST', `/training/sessions/${open}/exercises/${rows[0]}/sets`, () => ({ requestId: randomUUID(), reps: 5, weightGrams: 60_000 })),
      summary: await cost(who, 'GET', `/training/summary?today=${today}`),
      finish: training((await api.counted(() => finish(who, open, 0))).commands),
      recap: await cost(who, 'GET', `/training/sessions/${open}/recap`),
    });
    const few = await read(small);
    const many = await read(large);
    // Seven more exercises; one command of slack for work the server finishes behind an answer.
    for (const key of Object.keys(few) as (keyof typeof few)[]) expect(`${key} ${many[key].length <= few[key].length + 1}`).toBe(`${key} true`);
    expect(many.current.length).toBeLessThanOrEqual(11);
    // LP-403: the exercise, the lift's history (3) and the set itself.
    expect(many.set.length).toBeLessThanOrEqual(5);
    expect(many.finish.length).toBeLessThanOrEqual(14);
    expect(many.recap.length).toBeLessThanOrEqual(12);
  });

  it('for starting a plan', async () => {
    const startCost = async (name: string, count: number) => {
      const who = await api.account(name);
      const plan = await api.call<{ id: string; workouts: { id: string }[] }>(who, 'POST', '/training/plans', {
        requestId: randomUUID(),
        name: 'Plan',
        workouts: [{ name: 'A', exercises: catalogue.slice(0, count).map((exercise) => ({ exerciseId: exercise.id, targets: [{ type: 'working', reps: 5 }] })) }],
      });
      expect(plan.status).toBe(201);
      const requestId = randomUUID();
      const body = { requestId, day: today, planId: plan.body.id, planWorkoutId: plan.body.workouts[0].id };
      const { result, commands } = await api.counted(() => api.call<SessionDetail>(who, 'POST', '/training/sessions', body));
      expect(result.body.exercises.map((exercise) => exercise.exerciseId)).toEqual(catalogue.slice(0, count).map((exercise) => exercise.id));
      expect(result.body.exercises.every((exercise) => exercise.openTargets.length === 1)).toBe(true);
      // A retry is the same workout, with nothing added twice.
      const again = await api.call<SessionDetail>(who, 'POST', '/training/sessions', body);
      expect(again.body.id).toBe(result.body.id);
      expect(again.body.exercises.map((exercise) => exercise.id)).toEqual(result.body.exercises.map((exercise) => exercise.id));
      return training(commands);
    };
    const few = await startCost('fewplan', 2);
    const many = await startCost('manyplan', 9);
    expect(many.length).toBeLessThanOrEqual(few.length + 1);
  });
});

describe('what a workout says', () => {
  it('gives each exercise its own last time, its note and its records, and the recap agrees', async () => {
    const { who, exercises, open, rows } = await history('lifter', 3);
    const stranger = await api.account('stranger');
    const current = (await api.call<SessionDetail>(who, 'GET', '/training/sessions/current')).body;
    expect(current.exercises.map((exercise) => exercise.previous?.sets.map((set) => set.weightGrams))).toEqual([[65_000], [65_000], [60_000]]);
    expect(current.exercises[0].previous?.day).toBe(ago(3 * DAY).slice(0, 10));
    expect(current.exercises[2].previous?.day).toBe(ago(6 * DAY).slice(0, 10));
    expect(current.exercises.every((exercise) => exercise.sets[0].records?.includes('heaviest_weight' as never) || (exercise.sets[0].records?.length ?? 0) > 0)).toBe(true);
    expect(current.exercises.every((exercise) => exercise.oneRepMax)).toBe(true);
    for (const [index, exercise] of current.exercises.entries()) expect(exercise.loadNote).toBe(exercises[index].loadNote);
    expect(catalogue.some((exercise) => exercise.loadNote)).toBe(true);

    expect((await api.call(stranger, 'GET', `/training/sessions/${open}`)).status).toBe(404);
    expect((await api.call(stranger, 'POST', `/training/sessions/${open}/exercises/${rows[0]}/sets`, { requestId: randomUUID(), reps: 5, weightGrams: 1000 })).status).toBe(404);
    expect((await api.call(stranger, 'POST', `/training/sessions/${open}/pause`, {})).status).toBe(404);
    expect((await api.call(stranger, 'POST', '/training/live-workout/key', { sessionId: open })).status).toBe(404);

    const finished = await finish(who, open, 0);
    expect(finished).toMatchObject({ status: 'finished' });
    expect((await api.call(who, 'POST', '/training/live-workout/key', { sessionId: open })).status).toBe(404);
    const recap = (await api.call<WorkoutRecap>(who, 'GET', `/training/sessions/${open}/recap`)).body;
    // LP-403: the finish says what the three routes say.
    expect(finished).toEqual({
      ...(await api.call<SessionDetail>(who, 'GET', `/training/sessions/${open}`)).body,
      recap,
      planUpdate: (await api.call<PlanDayUpdatePreview>(who, 'GET', `/training/sessions/${open}/plan-update`)).body,
    });
    expect(recap.totals.sets).toBe(3);
    expect(new Set(recap.records.map((record) => record.exerciseId)).size).toBe(3);
    const summary = (await api.call<TrainingSummary>(who, 'GET', `/training/summary?today=${today}`)).body;
    expect(summary.latestRecord).toBeDefined();
  });

  it('LP-403: a saved set says everything the open workout says about its lift', async () => {
    const { who, exercises, open, rows } = await history('setter', 2);
    const bodyweight = (await api.call<ExerciseListItem[]>(who, 'GET', '/training/exercises?limit=100')).body.find((each) => each.measure === 'bodyweight_reps')!;
    expect((await api.call(who, 'PUT', '/nutrition/weigh-ins', { day: ago(7 * DAY).slice(0, 10), weightGrams: 80_000 })).status).toBe(200);
    // The same lift twice in one workout, and one that needs the body weight.
    rows.push(await add(who, open, exercises[0].id), await add(who, open, bodyweight.id));
    const check = async (saved: SavedSet) => {
      const current = (await api.call<SessionDetail>(who, 'GET', '/training/sessions/current')).body;
      const same = current.exercises.filter((exercise) => exercise.exerciseId === saved.lift.exerciseId);
      expect(Object.keys(saved.lift.sets).sort()).toEqual(same.flatMap((exercise) => exercise.sets.map((set) => set.id)).sort());
      for (const exercise of same) {
        expect(exercise.oneRepMax).toEqual(saved.lift.oneRepMax);
        for (const set of exercise.sets) {
          const { records, ...load } = saved.lift.sets[set.id];
          expect([set.records, set.effectiveLoad]).toEqual([records, load.effectiveLoad]);
        }
      }
      expect(same.flatMap((exercise) => exercise.sets).find((set) => set.id === saved.set.id)).toEqual(saved.set);
      return saved;
    };
    await check(await log(who, open, rows[0], 80, 15));
    const heavier = await check(await log(who, open, rows[2], 90, 12));
    expect(heavier.records.length).toBeGreaterThan(0);
    const lowered = await api.call<SavedSet>(who, 'PATCH', `/training/sets/${heavier.set.id}`, { weightGrams: 20_000, baseVersion: 0 });
    expect((await check(lowered.body)).records).not.toEqual(heavier.records);
    const pullUp = await api.call<SavedSet>(who, 'POST', `/training/sessions/${open}/exercises/${rows[3]}/sets`, { requestId: randomUUID(), reps: 8 });
    expect(pullUp.status).toBe(201);
    expect((await check(pullUp.body)).set.effectiveLoad?.grams).toBe(80_000);

    // Sent twice: one set. Somebody's id: refused, and nothing is saved.
    const again = { requestId: randomUUID(), reps: 3, weightGrams: 50_000 };
    const path = `/training/sessions/${open}/exercises/${rows[1]}/sets`;
    const [one, two] = [await api.call<SavedSet>(who, 'POST', path, again), await api.call<SavedSet>(who, 'POST', path, again)];
    expect(two.body).toEqual(one.body);
    expect(one.body.set.order).toBe(1);
    const taken = await api.call<{ code: string }>(who, 'POST', path, { ...again, requestId: randomUUID(), id: one.body.set.id });
    expect([taken.status, taken.body.code]).toEqual([409, 'ID_TAKEN']);
    expect((await api.call<SessionDetail>(who, 'GET', '/training/sessions/current')).body.exercises[1].sets).toHaveLength(2);
  });

  it('LP-403: a finished plan workout brings its recap and what it would change in the plan', async () => {
    const who = await api.account('planner');
    const plan = (
      await api.call<{ id: string; workouts: { id: string }[] }>(who, 'POST', '/training/plans', {
        requestId: randomUUID(),
        name: 'Plan',
        workouts: [{ name: 'A', exercises: catalogue.slice(0, 2).map((exercise) => ({ exerciseId: exercise.id, targets: [{ type: 'working', reps: 5 }] })) }],
      })
    ).body;
    const session = await start(who, 30, { planId: plan.id, planWorkoutId: plan.workouts[0].id });
    await log(who, session.id, session.exercises[0].id, 60, 20);
    await log(who, session.id, await add(who, session.id, catalogue[3].id), 40, 10);
    const finished = await finish(who, session.id, 0);
    // The planned exercise nobody did is gone from the workout, not from the plan.
    expect(finished.exercises.map((exercise) => exercise.exerciseId)).toEqual([catalogue[0].id, catalogue[3].id]);
    expect(finished.planUpdate?.changes.map((change) => change.kind).sort()).toEqual(['added']);
    const get = async (path: string) => (await api.call<object>(who, 'GET', `/training/sessions/${session.id}${path}`)).body;
    expect(finished).toEqual({ ...(await get('')), recap: await get('/recap'), planUpdate: await get('/plan-update') });
    // Finished again (a retry, another device): the same answer.
    expect(await finish(who, session.id, 0)).toEqual(finished);
  });

  it('answers a change of notes or day with what changed, and a stale one with the whole workout', async () => {
    const who = await api.account('notes');
    const session = await start(who, 20);
    const changed = await api.call<{ id: string; version?: number; notes?: string }>(who, 'PATCH', `/training/sessions/${session.id}`, { notes: 'Good', baseVersion: 0 });
    expect(changed.body).toEqual({ id: session.id, version: 1, day: session.day, notes: 'Good' });
    const stale = await api.call<{ code: string; current: SessionDetail }>(who, 'PATCH', `/training/sessions/${session.id}`, { notes: 'Old', baseVersion: 0 });
    expect(stale.status).toBe(409);
    expect(stale.body).toMatchObject({ code: 'STALE_EDIT', current: { id: session.id, notes: 'Good', exercises: [] } });
  });
});
