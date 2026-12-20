/**
 * Spec 056: exercise rotation, through the real API and Mongo. A plan slot with alternatives
 * rotates from the option last done (derived from finished workouts), honours the device's
 * choice, swaps to an option with that option's targets, is not proposed as a plan change, and
 * the page assistant writes the same plans.
 */
import { randomUUID } from 'node:crypto';
import type { PlanDetail, PlanDayUpdatePreview, SessionDetail } from '@life-portal/shared-types';
import { startApi, type Account, type TestApi } from './harness';

let api: TestApi;
beforeAll(async () => {
  api = await startApi();
});
afterAll(() => api?.close());

const today = new Date().toISOString().slice(0, 10);

async function exercise(who: Account, name: string, measure = 'weight_reps'): Promise<string> {
  const made = await api.call<{ id: string }>(who, 'POST', '/training/exercises', { name, primaryMuscles: ['chest'], equipmentType: 'machine', measure });
  expect(made.status).toBeLessThan(300);
  return made.body.id;
}

async function startDay(who: Account, plan: PlanDetail, choices?: Record<string, string>): Promise<SessionDetail> {
  const started = await api.call<SessionDetail>(who, 'POST', '/training/sessions', {
    requestId: randomUUID(),
    day: today,
    planId: plan.id,
    planWorkoutId: plan.workouts[0].id,
    ...(choices ? { choices } : {}),
  });
  expect(started.status).toBeLessThan(300);
  return started.body;
}

async function finishWithSet(who: Account, session: SessionDetail, index = 0) {
  const row = session.exercises[index];
  const logged = await api.call(who, 'POST', `/training/sessions/${session.id}/exercises/${row.id}/sets`, { requestId: randomUUID(), reps: 8, weightGrams: 50_000 });
  expect(logged.status).toBeLessThan(300);
  const finished = await api.call(who, 'POST', `/training/sessions/${session.id}/finish`, { endedAt: new Date().toISOString() });
  expect(finished.status).toBeLessThan(300);
}

describe('spec 056: exercise rotation', () => {
  it('saves alternatives, rotates on each start from what was logged, and honours a choice', async () => {
    const me = await api.account('rotator');
    const bench = await exercise(me, 'E2E bench');
    const press = await exercise(me, 'E2E chest press');
    const plank = await exercise(me, 'E2E plank', 'duration');

    // A different measure needs its own planned sets.
    const refused = await api.call(me, 'POST', '/training/plans', {
      requestId: randomUUID(),
      name: 'PPL',
      workouts: [{ name: 'Push', exercises: [{ exerciseId: bench, targets: [{ type: 'working', reps: 8 }], alternatives: [{ exerciseId: plank }] }] }],
    });
    expect(refused.status).toBe(400);

    const made = await api.call<PlanDetail>(me, 'POST', '/training/plans', {
      requestId: randomUUID(),
      name: 'PPL',
      workouts: [
        {
          name: 'Push',
          exercises: [
            {
              exerciseId: bench,
              targets: [{ type: 'working', reps: 8 }],
              restSeconds: 150,
              alternatives: [{ exerciseId: press }, { exerciseId: plank, targets: [{ type: 'working', durationSeconds: 45 }], restSeconds: 60 }],
            },
          ],
        },
      ],
    });
    expect(made.status).toBeLessThan(300);
    const slot = made.body.workouts[0].exercises[0];
    expect(slot).toMatchObject({ exerciseId: bench, rotation: 'rotate', alternatives: [{ exerciseId: press, exercise: { name: 'E2E chest press' } }, { exerciseId: plank, targets: [{ type: 'working', durationSeconds: 45 }] }] });
    expect(slot.lastDoneExerciseId).toBeUndefined();

    // First start: the slot's own exercise, with every option frozen into the workout.
    const first = await startDay(me, made.body);
    expect(first.exercises[0].exerciseId).toBe(bench);
    expect(first.exercises[0].planned?.options?.map((option) => option.name)).toEqual(['E2E bench', 'E2E chest press', 'E2E plank']);
    await finishWithSet(me, first);

    // Done on bench: the plan says so, and the next start is the chest press.
    const read = (await api.call<PlanDetail>(me, 'GET', `/training/plans/${made.body.id}`)).body;
    expect(read.workouts[0].exercises[0].lastDoneExerciseId).toBe(bench);
    const second = await startDay(me, read);
    expect(second.exercises[0].exerciseId).toBe(press);
    expect(second.exercises[0].planned?.targets).toEqual([{ type: 'working', reps: 8 }]);

    // Switching to the plank takes the plank's own sets, and the list stays for another switch.
    const swapped = await api.call<SessionDetail['exercises'][number]>(me, 'POST', `/training/sessions/${second.id}/exercises/${second.exercises[0].id}/swap`, { requestId: randomUUID(), exerciseId: plank });
    expect(swapped.status).toBeLessThan(300);
    expect(swapped.body.planned?.targets).toEqual([{ type: 'working', durationSeconds: 45 }]);
    // Its own rest goes with it; the chest press rested the slot's.
    expect(second.exercises[0].planned?.restSeconds).toBe(150);
    expect(swapped.body.planned?.restSeconds).toBe(60);
    expect(swapped.body.planned?.options).toHaveLength(3);
    const done = (await api.call<SessionDetail>(me, 'GET', `/training/sessions/${second.id}`)).body;
    const row = done.exercises[0];
    expect((await api.call(me, 'POST', `/training/sessions/${second.id}/exercises/${row.id}/sets`, { requestId: randomUUID(), durationSeconds: 45 })).status).toBeLessThan(300);
    expect((await api.call(me, 'POST', `/training/sessions/${second.id}/finish`, { endedAt: new Date().toISOString() })).status).toBeLessThan(300);

    // Doing one of the slot's own options is not a change to propose to the plan.
    const update = await api.call<PlanDayUpdatePreview>(me, 'GET', `/training/sessions/${second.id}/plan-update`);
    expect(update.status).toBe(200);
    expect((update.body as { changes?: unknown[] }).changes ?? []).toEqual([]);

    // The plank was done last: the rotation wraps to bench. A choice wins over it; one that is
    // not an option is ignored.
    const third = await startDay(me, (await api.call<PlanDetail>(me, 'GET', `/training/plans/${made.body.id}`)).body, { [slot.id]: press });
    expect(third.exercises[0].exerciseId).toBe(press);
    await api.call(me, 'DELETE', `/training/sessions/${third.id}`);
    const fourth = await startDay(me, read, { [slot.id]: 'not-an-option' });
    expect(fourth.exercises[0].exerciseId).toBe(bench);
  });

  it('a skipped slot does not move the rotation', async () => {
    const me = await api.account('skipper');
    const bench = await exercise(me, 'E2E bench');
    const press = await exercise(me, 'E2E chest press');
    const fly = await exercise(me, 'E2E fly');
    const made = (
      await api.call<PlanDetail>(me, 'POST', '/training/plans', {
        requestId: randomUUID(),
        name: 'Push only',
        workouts: [{ name: 'Push', exercises: [{ exerciseId: bench, targets: [{ type: 'working', reps: 8 }], alternatives: [{ exerciseId: press }] }, { exerciseId: fly, targets: [{ type: 'working', reps: 12 }] }] }],
      })
    ).body;
    const first = await startDay(me, made);
    expect(first.exercises[0].exerciseId).toBe(bench);
    // Only the fly is logged: the rotating slot was skipped.
    await finishWithSet(me, first, 1);
    const again = await startDay(me, made);
    expect(again.exercises[0].exerciseId).toBe(bench);
  });

  it('the page assistant writes plans with alternatives', async () => {
    const ana = await api.account('pagebot');
    expect((await api.call(ana, 'PUT', '/pages/assistant', { enabled: true })).status).toBe(200);
    const token = (await api.call<{ token: string }>(ana, 'POST', '/mcp/token')).body.token;
    const call = async (tool: string, args: Record<string, unknown>) => {
      const response = await fetch(`${api.url}/mcp/call`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token, tool, arguments: args }) });
      return { status: response.status, body: (await response.json()) as { result?: Record<string, unknown> } };
    };
    const pageId = String((await call('create_page', { name: 'Rotation coach', username: `rot-${randomUUID().slice(0, 6)}` })).body.result?.['id']);
    const make = async (name: string) =>
      String((await call('create_page_exercise', { pageId, name, primaryMuscles: ['chest'], equipmentType: 'machine', measure: 'weight_reps' })).body.result?.['id']);
    const bench = await make('Coach bench');
    const press = await make('Coach press');
    const created = await call('create_page_plan', {
      pageId,
      name: 'Coach PPL',
      // LP-480: training days, sorted and once each when stored.
      trainingDays: [5, 1, 3],
      workouts: [{ name: 'Push', exercises: [{ exerciseId: bench, targets: [{ type: 'working', reps: 8 }], alternatives: [{ exerciseId: press }], rotation: 'pick' }] }],
    });
    expect(created.status).toBeLessThan(300);
    const stored = await api.db.collection('training_plans').findOne({ userId: pageId, name: 'Coach PPL' });
    expect(stored?.['workouts'][0].exercises[0]).toMatchObject({ exerciseId: bench, alternatives: [{ exerciseId: press }], rotation: 'pick' });
    expect(stored?.['trainingDays']).toEqual([1, 3, 5]);
    // The same rules as the editor: an option appears once in a slot.
    const doubled = await call('create_page_plan', {
      pageId,
      name: 'Coach doubled',
      workouts: [{ name: 'Push', exercises: [{ exerciseId: bench, targets: [{ type: 'working', reps: 8 }], alternatives: [{ exerciseId: bench }] }] }],
    });
    expect(doubled.status).toBeGreaterThanOrEqual(400);
  });
});
