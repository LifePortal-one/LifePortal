/** LP-530: one current training plan: switching to a plan ends the one before it. */
import { randomUUID } from 'node:crypto';
import type { ExerciseListItem, PlanDetail, PlanListItem, SessionDetail } from '@life-portal/shared-types';
import { startApi, type Account, type TestApi } from './harness';

let api: TestApi;
beforeAll(async () => {
  api = await startApi();
});
afterAll(() => api?.close());

const today = new Date().toISOString().slice(0, 10);
const offered = async (who: Account) =>
  (await api.call<PlanListItem[]>(who, 'GET', `/training/plans/suggested?today=${today}`)).body.map((plan) => plan.name);
const use = (who: Account, id: string) => api.call(who, 'PUT', `/training/plans/${id}/use?today=${today}`);

it('offers the plan last switched to, by a workout or by choosing it, and only that one', async () => {
  const ana = await api.account('ana');
  const beka = await api.account('beka');
  const [exercise] = (await api.call<ExerciseListItem[]>(ana, 'GET', '/training/exercises?limit=100')).body.filter((each) => each.measure === 'weight_reps');
  const make = async (name: string) =>
    (await api.call<PlanDetail>(ana, 'POST', '/training/plans', {
      requestId: randomUUID(),
      name,
      workouts: ['A', 'B'].map((day) => ({ name: day, exercises: [{ exerciseId: exercise.id, targets: [{ type: 'working', reps: 8 }] }] })),
    })).body;
  const old = await make('Old');
  const fresh = await make('New');
  expect(await offered(ana)).toEqual([]);

  const train = async (plan: PlanDetail, workout: number) => {
    const session = (await api.call<SessionDetail>(ana, 'POST', '/training/sessions', { requestId: randomUUID(), day: today, planId: plan.id, planWorkoutId: plan.workouts[workout].id })).body;
    await api.call(ana, 'POST', `/training/sessions/${session.id}/exercises/${session.exercises[0].id}/sets`, { requestId: randomUUID(), reps: 8, weightGrams: 40_000 });
    expect((await api.call(ana, 'POST', `/training/sessions/${session.id}/finish`, {})).status).toBeLessThan(300);
  };
  await train(old, 0);
  expect(await offered(ana)).toEqual(['Old']);

  expect((await use(ana, fresh.id)).status).toBe(200);
  expect(await offered(ana)).toEqual(['New']);
  const summary = (await api.call<{ nextPlanWorkout?: { planId: string } }>(ana, 'GET', `/training/summary?today=${today}`)).body;
  expect(summary.nextPlanWorkout?.planId).toBe(fresh.id);
  // The old one keeps its place and its history, and can be taken up again.
  const before = (await api.call<PlanDetail>(ana, 'GET', `/training/plans/${old.id}`)).body;
  expect(before.uses).toEqual([{ from: today, to: today, workouts: 1 }]);
  expect(before.workouts[1].isNext).toBe(true);
  await train(old, 1);
  expect(await offered(ana)).toEqual(['Old']);

  // A ready-made plan can be the current one too; another person's plan cannot, and nobody else changes.
  const ready = (await api.call<{ shared: PlanListItem[] }>(ana, 'GET', '/training/plans')).body.shared[0];
  expect((await use(ana, ready.id)).status).toBe(200);
  expect(await offered(ana)).toEqual([ready.name]);
  expect((await use(beka, old.id)).status).toBe(404);
  expect(await offered(beka)).toEqual([]);

  // LP-556: skipping goes on to the workout after it, once however often it is sent, and can be undone.
  // A ready-made plan's skip is the person's own, and leaves the plan itself alone.
  const next = async (who: Account) => (await api.call<PlanListItem[]>(who, 'GET', `/training/plans/suggested?today=${today}`)).body[0].nextWorkout?.id;
  const setNext = (who: Account, id: string, body: object) => api.call(who, 'PUT', `/training/plans/${id}/next?today=${today}`, body);
  const days = (await api.call<PlanDetail>(ana, 'GET', `/training/plans/${ready.id}`)).body.workouts.map((workout) => workout.id);
  expect(await next(ana)).toBe(days[0]);
  for (let i = 0; i < 2; i += 1) expect((await setNext(ana, ready.id, { workoutId: days[0], skip: true })).status).toBe(200);
  expect(await next(ana)).toBe(days[1]);
  expect((await api.call<PlanDetail>(ana, 'GET', `/training/plans/${ready.id}`)).body.workouts.find((workout) => workout.isNext)?.id).toBe(days[1]);
  expect((await api.call<PlanDetail>(beka, 'GET', `/training/plans/${ready.id}`)).body.workouts[0].isNext).toBe(true);
  expect((await setNext(ana, ready.id, { workoutId: days[0] })).status).toBe(200);
  expect(await next(ana)).toBe(days[0]);
  expect((await setNext(ana, ready.id, { workoutId: 'gone', skip: true })).status).toBe(404);
  expect((await use(ana, fresh.id)).status).toBe(200);
  expect((await setNext(ana, fresh.id, { workoutId: fresh.workouts[0].id, skip: true })).status).toBe(200);
  expect(await next(ana)).toBe(fresh.workouts[1].id);
  expect((await api.call<{ nextPlanWorkout?: { workoutName: string } }>(ana, 'GET', `/training/summary?today=${today}`)).body.nextPlanWorkout?.workoutName).toBe('B');
  await train(fresh, 1);
  expect(await next(ana)).toBe(fresh.workouts[0].id);
  expect((await setNext(beka, fresh.id, { workoutId: fresh.workouts[0].id })).status).toBe(404);

  // Deleting the current plan goes back to the one used before it.
  expect((await use(ana, fresh.id)).status).toBe(200);
  await api.call(ana, 'DELETE', `/training/plans/${fresh.id}`);
  expect(await offered(ana)).toEqual(['Old']);
});
