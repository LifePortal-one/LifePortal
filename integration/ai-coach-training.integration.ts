/**
 * LP-119/120/121: the AI coach reads the person's training and proposes training and meal plans,
 * through the real API and Mongo with a scripted model. Its tools read only the person's own
 * training; a plan is saved only when the person taps Save, as one of their own plans.
 */
import { randomUUID } from 'node:crypto';
import type { AiChatMessage, AiChatSendResult, AiChatView, AiExerciseCard, AiMealPlanCard, AiProgrammeCard, AiRecipeCard, AiTargetsCard, AiTrainingPlanCard, AiWeighInCard, PlanDetail, PlanList } from '@life-portal/shared-types';
import { CONFIG } from '../apps/api/src/config/configuration';
import { AiChatService } from '../apps/api/src/ai/ai-chat';
import type { ChatProvider } from '../apps/api/src/ai/chat-providers';
import { LiveHub } from '../apps/api/src/live/live';
import { startApi, type Account, type TestApi } from './harness';

let api: TestApi;
let script: (execute: (name: string, input: unknown) => Promise<string>) => Promise<string>;
const contexts: string[] = [];

beforeAll(async () => {
  api = await startApi();
  Object.assign(api.app.get(CONFIG), { anthropicApiKey: 'test-key', openaiApiKey: 'test-key' });
  for (const name of ['anthropic', 'openai'] as const) {
    const provider = api.app.get(AiChatService).provider(name) as ChatProvider & { available: boolean };
    Object.defineProperty(provider, 'available', { value: true, configurable: true });
    provider.turn = async (_model, turn, execute) => {
      contexts.push(turn.context);
      return { text: await script(execute), usage: { inputTokens: 2000, outputTokens: 100, costMicros: 250 } };
    };
  }
});
afterAll(() => api?.close());

const today = () => new Date().toISOString().slice(0, 10);
const send = async (who: Account, text: string) => (await api.call<AiChatSendResult>(who, 'POST', `/ai/chat/messages?today=${today()}`, { text })).body;

async function workout(who: Account, exerciseId: string, kg: number) {
  const started = (await api.call<{ id: string }>(who, 'POST', '/training/sessions', { requestId: randomUUID(), day: today() })).body;
  const row = (await api.call<{ id: string }>(who, 'POST', `/training/sessions/${started.id}/exercises`, { requestId: randomUUID(), exerciseId })).body;
  for (let set = 0; set < 3; set++) await api.call(who, 'POST', `/training/sessions/${started.id}/exercises/${row.id}/sets`, { requestId: randomUUID(), reps: 8, weightGrams: kg * 1000 });
  await api.call(who, 'POST', `/training/sessions/${started.id}/finish`, { endedAt: new Date().toISOString() });
  return started.id;
}

it('reads training, proposes a training plan and a meal plan, and saves each only on Save', async () => {
  const ana = await api.account('coach-ana');
  const other = await api.account('coach-other');
  const view = (await api.call<AiChatView>(ana, 'GET', `/ai/chat?today=${today()}`)).body;
  await api.call(ana, 'POST', '/ai/chat/consent', { provider: view.provider });

  const press = (await api.call<{ id: string }>(ana, 'POST', '/training/exercises', { name: 'Coach press', primaryMuscles: ['chest'], equipmentType: 'barbell', measure: 'weight_reps' })).body.id;
  const sessionId = await workout(ana, press, 60);
  // Someone else's workout is never read.
  const otherPress = (await api.call<{ id: string }>(other, 'POST', '/training/exercises', { name: 'Other press', primaryMuscles: ['chest'], equipmentType: 'barbell', measure: 'weight_reps' })).body.id;
  const otherSession = await workout(other, otherPress, 100);
  const oats = (await api.call<{ id: string }>(ana, 'POST', '/nutrition/foods', { name: 'Coach oats', unit: 'g', servingSize: 60, entryMode: 'per_100', energyKcal: 380, proteinMg: 13_000, fatMg: 7_000, carbMg: 60_000 })).body.id;

  const seen: string[] = [];
  const press562: string[] = [];
  script = async (execute) => {
    seen.push(await execute('get_training', { days: 14 }));
    seen.push(await execute('get_workout', { id: sessionId }));
    seen.push(await execute('get_workout', { id: otherSession }));
    seen.push(await execute('get_exercise', { name: 'coach press' }));
    // Several names in one call: each with its own matches.
    seen.push(await execute('search_exercises', { query: 'coach press; zzqxv', muscle: '', equipment: '' }));
    const found = await execute('search_exercises', { query: 'coach press', muscle: '', equipment: '' });
    seen.push(found);
    for (const query of ['iso-lateral chest press', 'converging iso-lateral chest press']) press562.push(await execute('search_exercises', { query, muscle: '', equipment: '' }));
    const ref = /ex:[0-9a-f]{24}/.exec(found)![0];
    seen.push(await execute('propose_workout_plan', { name: 'Coach strength', description: 'Three days a week.', workouts: [{ name: 'Day A', exercises: [{ ref, sets: 3, reps: 6, repsMax: 10, seconds: 0, weightKg: 62.5, restSeconds: 150, note: 'Slow down' }, { ref: 'ex:000000000000000000000000', sets: 3, reps: 8, repsMax: 0, seconds: 0, weightKg: 0, restSeconds: 90, note: '' }] }] }));
    seen.push(await execute('propose_meal_plan', { name: 'Coach day', description: '', days: [{ name: 'Day 1', meals: [{ slot: 'breakfast', ref: `own:${oats}`, amount: 80 }, { slot: 'lunch', ref: 'own:000000000000000000000000', amount: 100 }] }] }));
    return 'Two cards are ready: tap Save on each.';
  };
  const reply = (await send(ana, 'Make me a plan')).messages[1];

  expect(contexts.at(-1)).toContain('Training: 1 workout(s) this week');
  expect(seen[0]).toContain('Coach press');
  // LP-562: the coach sees an exercise's other names, and the closest when there is none by that name.
  expect(press562[0]).toMatch(/^ex:[0-9a-f]{24} \| Iso-Lateral Chest Press \(Plate-Loaded\) \(also called Leverage Chest Press, /);
  expect(press562[1]).toMatch(/^\(nothing by that name; the closest[^\n]*\nex:[0-9a-f]{24} \| Iso-Lateral Chest Press/);
  expect(seen[0]).not.toContain('Other press');
  expect(seen[1]).toContain('Coach press: 60 kg × 8, 60 kg × 8, 60 kg × 8');
  expect(seen[2]).toBe('No such workout.');
  expect(seen[3]).toContain('estimated 1RM');
  expect(seen[4]).toMatch(/coach press:\nex:[0-9a-f]{24} \| Coach press/);
  expect(seen[4]).toContain('zzqxv:\n(nothing found)');
  expect(seen[6]).toContain('Left out');
  const [trainingCard, mealCard] = reply.cards as [AiTrainingPlanCard, AiMealPlanCard];
  expect(trainingCard).toMatchObject({ kind: 'trainingPlan', status: 'proposed', plan: { name: 'Coach strength', workouts: [{ name: 'Day A', exercises: [{ exerciseId: press, name: 'Coach press', restSeconds: 150, note: 'Slow down' }] }] } });
  expect(trainingCard.plan.workouts[0].exercises[0].targets).toEqual([1, 2, 3].map(() => ({ type: 'working', reps: 6, repsMax: 10, weightGrams: 62_500 })));
  expect(mealCard).toMatchObject({ kind: 'mealPlan', plan: { name: 'Coach day', days: [{ name: 'Day 1', entries: [{ slot: 'breakfast', name: 'Coach oats', amount: 80, energyKcal: 304 }] }] } });

  // Nothing is saved until Save.
  const ownPlans = async () => (await api.call<PlanList>(ana, 'GET', '/training/plans')).body.own.map((plan) => plan.name);
  expect(await ownPlans()).not.toContain('Coach strength');
  // Someone else cannot save Ana's card.
  expect((await api.call(other, 'POST', `/ai/chat/messages/${reply.id}/cards/${trainingCard.id}/log`)).status).toBe(404);

  const saved = (await api.call<AiChatMessage>(ana, 'POST', `/ai/chat/messages/${reply.id}/cards/${trainingCard.id}/log`)).body;
  const savedCard = saved.cards!.find((card) => card.id === trainingCard.id) as AiTrainingPlanCard;
  expect(savedCard).toMatchObject({ status: 'logged', planId: expect.any(String) });
  expect(await ownPlans()).toContain('Coach strength');
  // Twice is once.
  await api.call(ana, 'POST', `/ai/chat/messages/${reply.id}/cards/${trainingCard.id}/log`);
  expect((await ownPlans()).filter((name) => name === 'Coach strength')).toHaveLength(1);

  const meal = (await api.call<AiChatMessage>(ana, 'POST', `/ai/chat/messages/${reply.id}/cards/${mealCard.id}/log`)).body;
  const mealSaved = meal.cards!.find((card) => card.id === mealCard.id) as AiMealPlanCard;
  expect(mealSaved.mealPlanId).toEqual(expect.any(String));
  const mealPlans = (await api.call<{ id: string; name: string }[]>(ana, 'GET', '/nutrition/meal-plans')).body;
  expect(mealPlans.map((plan) => plan.name)).toContain('Coach day');
});

it('LP-197: changes one of their plans on Save, keeping ids, rotations and recipe lines', async () => {
  const ana = await api.account('coach-edit');
  const view = (await api.call<AiChatView>(ana, 'GET', `/ai/chat?today=${today()}`)).body;
  await api.call(ana, 'POST', '/ai/chat/consent', { provider: view.provider });
  const make = async (name: string) => (await api.call<{ id: string }>(ana, 'POST', '/training/exercises', { name, primaryMuscles: ['chest'], equipmentType: 'barbell', measure: 'weight_reps' })).body.id;
  const [bench, incline, dips, fly] = [await make('Edit bench'), await make('Edit incline'), await make('Edit dips'), await make('Edit fly')];
  const target = [{ type: 'working', reps: 8 }];
  const plan = (await api.call<PlanDetail>(ana, 'POST', '/training/plans', {
    requestId: randomUUID(),
    name: 'Edit push',
    workouts: [{ name: 'Push', exercises: [{ exerciseId: bench, targets: target, alternatives: [{ exerciseId: incline }], rotation: 'pick' }, { exerciseId: dips, targets: target }] }, { name: 'Legs', exercises: [{ exerciseId: dips, targets: target }] }],
  })).body;
  const push = plan.workouts[0];

  const seen: string[] = [];
  script = async (execute) => {
    seen.push(await execute('get_training', { days: 14 }));
    seen.push(await execute('get_plan', { id: `plan:${plan.id}` }));
    // LP-198: the steps so far are readable while the turn runs, by this person only.
    seen.push(JSON.stringify((await api.call<{ steps: string[] }>(ana, 'GET', '/ai/chat/progress')).body.steps));
    seen.push(
      await execute('propose_workout_plan', {
        replacePlanId: plan.id,
        changes: 'Push: dips → fly; Legs removed',
        name: 'Edit push',
        description: '',
        workouts: [{ id: push.id, name: 'Push', exercises: [{ ref: `ex:${bench}`, sets: 1, reps: 8, repsMax: 0, seconds: 0, weightKg: 0, restSeconds: 0, note: '' }, { ref: `ex:${fly}`, sets: 3, reps: 12, repsMax: 0, seconds: 0, weightKg: 0, restSeconds: 60, note: '' }] }],
      }),
    );
    // Not theirs: no card.
    seen.push(await execute('propose_workout_plan', { replacePlanId: '000000000000000000000000', changes: '', name: 'x', description: '', workouts: [] }));
    return 'Here is the change.';
  };
  const reply = (await send(ana, 'Swap dips for fly on Push and drop Legs')).messages[1];
  expect(seen[0]).toContain(`plan:${plan.id} Edit push`);
  expect(seen[1]).toContain(`Workout ${push.id} "Push"`);
  expect(seen[1]).toContain(`ex:${dips} Edit dips`);
  expect(seen[1]).toContain(`ex:${incline} Edit incline, same sets`);
  expect(JSON.parse(seen[2])).toEqual(['Reading your training', 'Reading your plan']);
  expect(seen[3]).toContain('changes to their plan "Edit push" (1 of its workouts would be removed)');
  expect(seen[4]).toContain('No card was made');
  expect((await api.call<{ steps: string[] }>(ana, 'GET', '/ai/chat/progress')).body.steps).toEqual([]);
  const card = reply.cards![0] as AiTrainingPlanCard;
  expect(card).toMatchObject({ replaces: { id: plan.id, name: 'Edit push' }, changes: 'Push: dips → fly; Legs removed' });

  // Nothing changes until Save.
  const detail = async () => (await api.call<PlanDetail>(ana, 'GET', `/training/plans/${plan.id}`)).body;
  expect((await detail()).workouts).toHaveLength(2);
  const saved = (await api.call<AiChatMessage>(ana, 'POST', `/ai/chat/messages/${reply.id}/cards/${card.id}/log`)).body;
  expect(saved.cards![0]).toMatchObject({ status: 'logged', planId: plan.id, replaces: { id: plan.id } });
  const after = await detail();
  expect(after.workouts.map((workout) => workout.id)).toEqual([push.id]);
  const [kept, added] = after.workouts[0].exercises;
  expect(kept).toMatchObject({ id: push.exercises[0].id, exerciseId: bench, rotation: 'pick' });
  expect(kept.alternatives?.map((alt) => alt.exerciseId)).toEqual([incline]);
  expect(added).toMatchObject({ exerciseId: fly, restSeconds: 60 });
  // Still one plan of that name: changed, not copied.
  expect((await api.call<PlanList>(ana, 'GET', '/training/plans')).body.own.filter((each) => each.name === 'Edit push')).toHaveLength(1);
});

it('LP-521: sets the weekdays and the next workout, and a change keeps the days set by hand', async () => {
  const ana = await api.account('coach-days');
  const view = (await api.call<AiChatView>(ana, 'GET', `/ai/chat?today=${today()}`)).body;
  await api.call(ana, 'POST', '/ai/chat/consent', { provider: view.provider });
  const row = (await api.call<{ id: string }>(ana, 'POST', '/training/exercises', { name: 'Days row', primaryMuscles: ['chest'], equipmentType: 'cable', measure: 'weight_reps' })).body.id;
  const target = [{ type: 'working', reps: 8 }];
  const day = (name: string) => ({ name, exercises: [{ exerciseId: row, targets: target, note: 'Slow' }] });
  const plan = (await api.call<PlanDetail>(ana, 'POST', '/training/plans', { requestId: randomUUID(), name: 'Upper', trainingDays: [1, 3], workouts: [day('Push'), day('Pull'), day('Push (2)'), day('Pull (2)')] })).body;
  const detail = async () => (await api.call<PlanDetail>(ana, 'GET', `/training/plans/${plan.id}`)).body;
  const home = async () => (await api.call<{ nextPlanWorkout?: { planId: string; workoutName: string; trainingDays?: number[] } }>(ana, 'GET', `/training/summary?today=${today()}`)).body.nextPlanWorkout;
  const change = async (args: object) => {
    let said = '';
    script = async (execute) => (said = await execute('propose_workout_plan', { replacePlanId: plan.id, changes: 'x', description: '', ...args }));
    const reply = (await send(ana, 'Change my plan')).messages[1];
    expect(`${said} / ${reply.text}`).toContain('A card is shown');
    return { said, card: reply.cards![0] as AiTrainingPlanCard, save: () => api.call<AiChatMessage>(ana, 'POST', `/ai/chat/messages/${reply.id}/cards/${reply.cards![0].id}/log`) };
  };

  // The name alone: the workouts and the days they set stay.
  expect((await (await change({ name: 'Current: Upper' })).save()).status).toBe(200);
  expect(await detail()).toMatchObject({ name: 'Current: Upper', trainingDays: [1, 3], workouts: plan.workouts.map((each) => ({ id: each.id, name: each.name, exercises: [{ id: each.exercises[0].id, note: 'Slow' }] })) });
  expect(await home()).toBeUndefined();

  const { said, card, save } = await change({ name: '', trainingDays: [7, 2, 4, 6, 2, 9], nextWorkout: 'pull (2)' });
  expect(said).toContain('Training days: Tue, Thu, Sat, Sun. Next up: Pull (2).');
  expect(card.plan).toMatchObject({ name: 'Current: Upper', trainingDays: [2, 4, 6, 7], next: 3 });
  await save();
  const after = await detail();
  expect(after.trainingDays).toEqual([2, 4, 6, 7]);
  expect(after.workouts.map((each) => each.isNext)).toEqual([false, false, false, true]);
  // Never trained, but chosen: it is what Home offers next.
  expect(await home()).toMatchObject({ planId: plan.id, workoutName: 'Pull (2)', trainingDays: [2, 4, 6, 7] });
  // Trained: the order carries on.
  const started = (await api.call<{ id: string }>(ana, 'POST', '/training/sessions', { requestId: randomUUID(), day: today(), planId: plan.id, planWorkoutId: plan.workouts[3].id })).body;
  await api.call(ana, 'POST', `/training/sessions/${started.id}/finish`, { endedAt: new Date().toISOString() });
  expect((await detail()).workouts.map((each) => each.isNext)).toEqual([true, false, false, false]);

  const unknown = await change({ name: '', nextWorkout: 'Arms' });
  expect(unknown.said).toContain('no workout of the plan has that name');
  expect(unknown.card.plan.next).toBeUndefined();
});

it('LP-522: adds, keeps and removes alternative exercises', async () => {
  const ana = await api.account('coach-alternatives');
  // More messages than a day of the free plan has.
  await api.db.collection('entitlements').updateOne({ userId: ana.id }, { $set: { userId: ana.id, plus: { source: 'comp', active: true } } }, { upsert: true });
  const view = (await api.call<AiChatView>(ana, 'GET', `/ai/chat?today=${today()}`)).body;
  await api.call(ana, 'POST', '/ai/chat/consent', { provider: view.provider });
  const exercise = async (name: string) => (await api.call<{ id: string }>(ana, 'POST', '/training/exercises', { name, primaryMuscles: ['chest'], equipmentType: 'machine', measure: 'weight_reps' })).body.id;
  const [bench, machine, dumbbell, cable] = [await exercise('Alt bench'), await exercise('Alt machine'), await exercise('Alt dumbbell'), await exercise('Alt cable')];
  const propose = async (args: object) => {
    let said = '';
    script = async (execute) => (said = await execute('propose_workout_plan', { name: 'Push day', description: '', ...args }));
    const answer = await send(ana, 'My plan');
    expect(answer).toHaveProperty('messages');
    const reply = answer.messages[1];
    expect(`${said} / ${reply.text}`).toContain('A card is shown');
    const saved = await api.call<AiChatMessage>(ana, 'POST', `/ai/chat/messages/${reply.id}/cards/${reply.cards![0].id}/log`);
    expect(saved.status).toBe(200);
    return said;
  };
  const entry = (id: string, more: object = {}) => ({ ref: `ex:${id}`, sets: 3, reps: 8, repsMax: 0, seconds: 0, weightKg: 60, restSeconds: 90, note: '', ...more });
  const detail = async () => {
    const id = (await api.call<PlanList>(ana, 'GET', '/training/plans')).body.own[0].id;
    return (await api.call<PlanDetail>(ana, 'GET', `/training/plans/${id}`)).body;
  };

  // A new plan with a backup.
  expect(await propose({ workouts: [{ name: 'Push', exercises: [entry(bench, { alternatives: [{ ref: `ex:${dumbbell}` }], rotation: 'pick' })] }] })).toContain('Alternatives: Push, Alt bench: Alt dumbbell (they pick).');
  let plan = await detail();
  expect(plan.workouts[0].exercises[0]).toMatchObject({ exerciseId: bench, rotation: 'pick', alternatives: [{ exerciseId: dumbbell }] });
  // The bench's 60 kg is not the dumbbells'.
  expect(plan.workouts[0].exercises[0].alternatives![0].targets).toEqual([1, 2, 3].map(() => ({ type: 'working', reps: 8 })));
  let read = '';
  script = async (execute) => (read = await execute('get_plan', { id: `plan:${plan.id}` }));
  await send(ana, 'Show it');
  expect(read).toContain(`alternatives (they pick at each start): ex:${dumbbell} Alt dumbbell, 3 × 8`);

  // Another exercise in its place, saying nothing of alternatives: they stay.
  const change = (exercises: object[]) => propose({ replacePlanId: plan.id, changes: 'x', workouts: [{ id: plan.workouts[0].id, name: 'Push', exercises }] });
  await change([entry(machine)]);
  plan = await detail();
  expect(plan.workouts[0].exercises).toMatchObject([{ exerciseId: machine, rotation: 'pick', alternatives: [{ exerciseId: dumbbell }] }]);

  // Another list, then none.
  await change([entry(machine, { alternatives: [{ ref: `ex:${cable}`, sets: 2, reps: 15 }, { ref: `ex:${dumbbell}` }], rotation: 'rotate' })]);
  expect((await detail()).workouts[0].exercises[0]).toMatchObject({ rotation: 'rotate', alternatives: [{ exerciseId: cable, targets: [{ reps: 15 }, { reps: 15 }] }, { exerciseId: dumbbell }] });
  await change([entry(machine, { alternatives: [] })]);
  expect((await detail()).workouts[0].exercises[0].alternatives ?? []).toEqual([]);

  // Taken out with its alternatives: the coach is told.
  await change([entry(machine), entry(bench, { alternatives: [{ ref: `ex:${cable}` }] })]);
  expect(await change([entry(machine)])).toContain('Taken out together with their alternatives: Alt bench (Alt cable)');
});

it('LP-197: changes one of their meal plans, keeping day ids and a line\'s options', async () => {
  const ana = await api.account('coach-meal-edit');
  const view = (await api.call<AiChatView>(ana, 'GET', `/ai/chat?today=${today()}`)).body;
  await api.call(ana, 'POST', '/ai/chat/consent', { provider: view.provider });
  const food = async (name: string) => (await api.call<{ id: string }>(ana, 'POST', '/nutrition/foods', { name, unit: 'g', servingSize: 100, entryMode: 'per_100', energyKcal: 200, proteinMg: 10_000, fatMg: 5_000, carbMg: 20_000 })).body.id;
  const [oats, rice, eggs, yogurt] = [await food('Edit oats'), await food('Edit rice'), await food('Edit eggs'), await food('Edit yogurt')];
  const made = (await api.call<{ id: string; days: { id: string; entries: { id: string }[] }[] }>(ana, 'POST', '/nutrition/meal-plans', {
    name: 'Edit meals',
    days: [{ name: 'Day 1', entries: [{ slot: 'breakfast', foodId: oats, amount: 80, options: [{ foodId: yogurt, amount: 200 }] }, { slot: 'lunch', foodId: rice, amount: 150 }] }],
  })).body;
  const day = made.days[0];

  const seen: string[] = [];
  script = async (execute) => {
    seen.push(await execute('get_meal_plans', { id: '' }));
    seen.push(await execute('get_meal_plans', { id: made.id }));
    seen.push(
      await execute('propose_meal_plan', {
        replaceMealPlanId: made.id,
        changes: 'Lunch: rice → eggs',
        name: 'Edit meals',
        description: '',
        days: [{ id: day.id, name: 'Day 1', meals: [{ slot: 'breakfast', ref: `own:${oats}`, amount: 100 }, { slot: 'lunch', ref: `own:${eggs}`, amount: 120 }] }],
      }),
    );
    return 'Here.';
  };
  const reply = (await send(ana, 'Swap the rice for eggs')).messages[1];
  expect(seen[0]).toContain(`${made.id} "Edit meals"`);
  expect(seen[1]).toContain(`Day ${day.id} "Day 1"`);
  expect(seen[1]).toContain(`own:${oats} Edit oats 80 g`);
  expect(seen[1]).toContain('has other options');
  expect(seen[2]).toContain('changes to their meal plan "Edit meals"');
  const card = reply.cards![0] as AiMealPlanCard;
  expect(card.replaces).toEqual({ id: made.id, name: 'Edit meals' });

  const saved = (await api.call<AiChatMessage>(ana, 'POST', `/ai/chat/messages/${reply.id}/cards/${card.id}/log`)).body;
  expect(saved.cards![0]).toMatchObject({ status: 'logged', mealPlanId: made.id });
  type Row = { id: string; days: { id: string; entries: { id: string; foodId?: string; amount?: number; options?: { foodId?: string }[] }[] }[] };
  const after = (await api.call<Row[]>(ana, 'GET', '/nutrition/meal-plans')).body.find((each) => each.id === made.id)!;
  expect(after.days.map((each) => each.id)).toEqual([day.id]);
  const [breakfast, lunch] = after.days[0].entries;
  expect(breakfast).toMatchObject({ id: day.entries[0].id, foodId: oats, amount: 100 });
  expect(breakfast.options?.map((option) => option.foodId)).toEqual([yogurt]);
  expect(lunch).toMatchObject({ foodId: eggs, amount: 120 });
  expect((await api.call<{ name: string }[]>(ana, 'GET', '/nutrition/meal-plans')).body.filter((each) => each.name === 'Edit meals')).toHaveLength(1);
});

it('LP-199: proposes meal plan rules, checks them, and changes only the rules of a plan', async () => {
  const ana = await api.account('coach-rules');
  const view = (await api.call<AiChatView>(ana, 'GET', `/ai/chat?today=${today()}`)).body;
  await api.call(ana, 'POST', '/ai/chat/consent', { provider: view.provider });
  const rice = (await api.call<{ id: string }>(ana, 'POST', '/nutrition/foods', { name: 'Rules rice', unit: 'g', servingSize: 100, entryMode: 'per_100', energyKcal: 130, proteinMg: 2_700, fatMg: 300, carbMg: 28_000 })).body.id;
  const made = (await api.call<{ id: string; days: { id: string }[] }>(ana, 'POST', '/nutrition/meal-plans', { name: 'Rules base', days: [{ name: 'Day 1', entries: [{ slot: 'lunch', foodId: rice, amount: 150 }] }] })).body;

  const seen: string[] = [];
  script = async (execute) => {
    seen.push(
      await execute('propose_meal_plan', {
        name: 'High protein rules',
        description: '',
        rules: [
          { metric: 'protein', scope: 'day', kind: 'atLeast', basis: 'perKg', value: 1.8 },
          { metric: 'sugar', scope: 'snack', kind: 'atMost', basis: 'per100', value: 10, each: true },
          { metric: 'energy', scope: 'day', kind: 'between', basis: 'amount', value: 0, low: 1800, high: 2200 },
          // Not a rule the app has: sugar is checked on each food only.
          { metric: 'sugar', scope: 'day', kind: 'atMost', basis: 'amount', value: 30 },
        ],
        days: [],
      }),
    );
    seen.push(
      await execute('propose_meal_plan', {
        replaceMealPlanId: made.id,
        changes: 'Added a protein rule',
        name: 'Rules base',
        description: '',
        rules: [{ metric: 'protein', scope: 'lunch', kind: 'about', basis: 'share', value: 30, tolerancePct: 5 }],
        days: [],
      }),
    );
    return 'Here.';
  };
  const reply = (await send(ana, 'Give me high protein rules, and add one to my base plan')).messages[1];
  expect(seen[0]).toContain('At least 1.8 g protein per kg');
  expect(seen[0]).toContain('Left out: a rule (sugar day atMost amount)');
  expect(seen[1]).toContain('changes to their meal plan "Rules base"');
  const [fresh, change] = reply.cards as [AiMealPlanCard, AiMealPlanCard];
  expect(fresh.plan.rules).toHaveLength(3);
  expect(fresh.plan.rules![0]).toEqual({ metric: 'protein', scope: 'day', kind: 'atLeast', basis: 'perKg', value: 1800 });

  await api.call(ana, 'POST', `/ai/chat/messages/${reply.id}/cards/${fresh.id}/log`);
  await api.call(ana, 'POST', `/ai/chat/messages/${reply.id}/cards/${change.id}/log`);
  type Row = { id: string; name: string; rules: { metric: string; value?: number; low?: number; each?: boolean }[]; days: { id: string; entries: { foodId?: string }[] }[] };
  const plans = (await api.call<Row[]>(ana, 'GET', '/nutrition/meal-plans')).body;
  const rulesOnly = plans.find((plan) => plan.name === 'High protein rules')!;
  expect(rulesOnly.days).toEqual([]);
  expect(rulesOnly.rules.map((rule) => rule.metric)).toEqual(['protein', 'sugar', 'energy']);
  expect(rulesOnly.rules[1]).toMatchObject({ value: 10_000, each: true });
  expect(rulesOnly.rules[2]).toMatchObject({ low: 1800 });
  // Changing only the rules keeps the plan's days and foods.
  const base = plans.find((plan) => plan.id === made.id)!;
  expect(base.rules).toMatchObject([{ metric: 'protein', value: 30 }]);
  expect(base.days.map((day) => day.id)).toEqual([made.days[0].id]);
  expect(base.days[0].entries[0].foodId).toBe(rice);

  // Read back in grams, to be sent again.
  script = async (execute) => {
    seen.push(await execute('get_meal_plans', { id: rulesOnly.id }));
    return 'ok';
  };
  await send(ana, 'What are my rules?');
  expect(seen.at(-1)).toContain('At least 1.8 g protein per kg a day {"metric":"protein","scope":"day","kind":"atLeast","basis":"perKg","value":1.8}');
});

it('LP-122/200: programme, recipe, weigh-in, targets and exercise cards, each saved only on Save', async () => {
  const ana = await api.account('coach-cards');
  const view = (await api.call<AiChatView>(ana, 'GET', `/ai/chat?today=${today()}`)).body;
  await api.call(ana, 'POST', '/ai/chat/consent', { provider: view.provider });
  const squat = (await api.call<{ id: string }>(ana, 'POST', '/training/exercises', { name: 'Cards squat', primaryMuscles: ['quadriceps'], equipmentType: 'barbell', measure: 'weight_reps' })).body.id;
  const oats = (await api.call<{ id: string }>(ana, 'POST', '/nutrition/foods', { name: 'Cards oats', unit: 'g', servingSize: 60, entryMode: 'per_100', energyKcal: 380, proteinMg: 13_000, fatMg: 7_000, carbMg: 60_000 })).body.id;
  const meals = (await api.call<{ id: string }>(ana, 'POST', '/nutrition/meal-plans', { name: 'Cards meals', days: [{ name: 'Day 1', entries: [{ slot: 'breakfast', foodId: oats, amount: 80 }] }] })).body;

  const seen: string[] = [];
  script = async (execute) => {
    seen.push(
      await execute('propose_programme', {
        name: 'Cards cut',
        description: 'Eight weeks.',
        trainingPlan: { name: 'Cards legs', description: '', workouts: [{ name: 'Legs', exercises: [{ ref: `ex:${squat}`, sets: 3, reps: 5, repsMax: 0, seconds: 0, weightKg: 0, restSeconds: 180, note: '' }] }] },
        mealPlanId: meals.id,
      }),
    );
    seen.push(await execute('propose_recipe', { name: 'Cards porridge', slot: 'breakfast', servings: 2, items: [{ ref: `own:${oats}`, amount: 160 }, { ref: 'own:000000000000000000000000', amount: 10 }], ingredients: ['A pinch of salt'], steps: ['Simmer for 5 minutes.'] }));
    seen.push(await execute('propose_weigh_in', { day: today(), weightKg: 81.4 }));
    return 'Three cards.';
  };
  const first = (await send(ana, 'Set me up')).messages[1];
  expect(seen[0]).toContain('A card is shown for the programme "Cards cut"');
  expect(seen[0]).toContain('their plan "Cards meals"');
  expect(seen[1]).toContain('760 kcal a serving'.replace('760', String(Math.round((380 * 160) / 100 / 2))));
  expect(seen[1]).toContain('Left out');
  expect(seen[2]).toContain('81.4 kg');
  const [programme, recipe, weighIn] = first.cards as [AiProgrammeCard, AiRecipeCard, AiWeighInCard];
  expect(programme).toMatchObject({ kind: 'programme', mealPlanRef: { id: meals.id }, trainingPlan: { name: 'Cards legs' } });
  expect(recipe).toMatchObject({ kind: 'recipe', servings: 2, items: [{ name: 'Cards oats', amount: 160 }], steps: ['Simmer for 5 minutes.'] });
  // The cards survive the round trip through the message row.
  const reread = (await api.call<AiChatView>(ana, 'GET', `/ai/chat?today=${today()}`)).body.messages.at(-1)!;
  expect(reread.cards).toEqual(first.cards);

  // Nothing is saved before Save.
  expect((await api.call<unknown[]>(ana, 'GET', '/programmes')).body).toHaveLength(0);
  const log = async (cardId: string) => (await api.call<AiChatMessage>(ana, 'POST', `/ai/chat/messages/${first.id}/cards/${cardId}/log`)).body;
  const savedProgramme = (await log(programme.id)).cards!.find((card) => card.id === programme.id) as AiProgrammeCard;
  expect(savedProgramme).toMatchObject({ status: 'logged', programmeId: expect.any(String), planId: expect.any(String), mealPlanId: meals.id });
  const programmes = (await api.call<{ name: string; trainingPlan?: { name: string }; mealPlan?: { id: string } }[]>(ana, 'GET', '/programmes')).body;
  expect(programmes).toMatchObject([{ name: 'Cards cut', trainingPlan: { name: 'Cards legs' }, mealPlan: { id: meals.id } }]);
  // Twice is once.
  await log(programme.id);
  expect((await api.call<unknown[]>(ana, 'GET', '/programmes')).body).toHaveLength(1);

  const savedRecipe = (await log(recipe.id)).cards!.find((card) => card.id === recipe.id) as AiRecipeCard;
  const recipes = (await api.call<{ id: string; name: string; servings?: number; steps?: string[] }[]>(ana, 'GET', '/nutrition/meals')).body;
  expect(recipes.find((each) => each.id === savedRecipe.savedMealId)).toMatchObject({ name: 'Cards porridge', servings: 2, steps: ['Simmer for 5 minutes.'] });

  await log(weighIn.id);
  const weights = (await api.call<{ day: string; weightGrams: number }[]>(ana, 'GET', '/nutrition/weigh-ins')).body;
  expect(weights).toContainEqual(expect.objectContaining({ day: today(), weightGrams: 81_400 }));

  script = async (execute) => {
    seen.push(await execute('propose_weigh_in', { day: '2001-01-01', weightKg: 80 }));
    seen.push(await execute('propose_targets', { energyKcal: 2100, proteinG: 160, fatG: 0, carbG: 0, targetWeightKg: 76 }));
    seen.push(await execute('propose_exercise', { name: 'Cards sled push', primaryMuscles: ['quadriceps', 'nonsense'], secondaryMuscles: ['glutes'], equipmentType: 'other', measure: 'distance_duration', instructions: ['Drive with the legs.'] }));
    return 'Two more.';
  };
  const second = (await send(ana, 'Targets and an exercise')).messages[1];
  expect(seen[3]).toContain('No card was made');
  expect(seen[4]).toContain('→ 2100');
  const [targets, exercise] = second.cards as [AiTargetsCard, AiExerciseCard];
  expect(targets).toMatchObject({ kind: 'targets', energyKcal: 2100, proteinG: 160, targetWeightGrams: 76_000 });
  expect(targets.fatG).toBeUndefined();
  expect(exercise.exercise.primaryMuscles).toEqual(['quadriceps']);
  await api.call(ana, 'POST', `/ai/chat/messages/${second.id}/cards/${targets.id}/log`);
  const profile = (await api.call<{ profile: { energyOverrideKcal?: number; proteinOverrideG?: number; fatOverrideG?: number; targetWeightGrams?: number } }>(ana, 'GET', '/nutrition/profile')).body.profile;
  expect(profile).toMatchObject({ energyOverrideKcal: 2100, proteinOverrideG: 160, targetWeightGrams: 76_000 });
  expect(profile.fatOverrideG).toBeUndefined();
  const savedExercise = (await api.call<AiChatMessage>(ana, 'POST', `/ai/chat/messages/${second.id}/cards/${exercise.id}/log`)).body.cards!.find((card) => card.id === exercise.id) as AiExerciseCard;
  const found = (await api.call<{ items: { id: string; name: string }[] }>(ana, 'GET', '/training/exercises?q=sled')).body;
  expect(JSON.stringify(found)).toContain(savedExercise.exerciseId!);
});

it('LP-123: the weekly look-back, on Plus: asked by the app, once a week, on Monday morning where the person is', async () => {
  const free = await api.account('review-free');
  const plus = await api.account('review-plus');
  for (const who of [free, plus]) {
    const view = (await api.call<AiChatView>(who, 'GET', `/ai/chat?today=${today()}`)).body;
    await api.call(who, 'POST', '/ai/chat/consent', { provider: view.provider });
  }
  await api.db.collection('entitlements').updateOne({ userId: plus.id }, { $set: { userId: plus.id, plus: { source: 'comp', active: true } } }, { upsert: true });
  // Monday 09:30 in Tbilisi is 05:30 UTC.
  await api.call(plus, 'PUT', '/nutrition/profile', { timeZone: 'Asia/Tbilisi' });

  // Free has no look-back.
  expect((await api.call<AiChatView>(free, 'GET', `/ai/chat?today=${today()}`)).body.weeklyReview).toEqual({ available: false, on: true });
  expect((await api.call(free, 'POST', `/ai/chat/review?today=${today()}`)).status).toBe(403);

  const asked: string[] = [];
  script = async (execute) => {
    asked.push(contexts.at(-1) ?? '');
    await execute('get_training', { days: 14 });
    return '**Went well** you trained twice.';
  };
  const now = (await api.call<{ messages: AiChatMessage[] }>(plus, 'POST', `/ai/chat/review?today=${today()}`)).body;
  expect(now.messages[0]).toMatchObject({ role: 'user', review: true, text: 'Weekly look-back' });
  expect(now.messages[1]).toMatchObject({ role: 'assistant', text: '**Went well** you trained twice.' });

  const chat = api.app.get(AiChatService);
  const monday = new Date('2026-12-07T05:30:00Z');
  const before = asked.length;
  expect(await chat.weeklyReviews(new Date('2026-12-08T05:30:00Z'))).toBe(0); // Tuesday
  expect(await chat.weeklyReviews(monday)).toBe(1);
  // Once a week, however often the hour comes round.
  expect(await chat.weeklyReviews(new Date('2026-12-07T06:30:00Z'))).toBe(0);
  expect(asked.length).toBe(before + 1);

  // Turned off: none next week.
  await api.call(plus, 'PUT', '/ai/chat/review', { on: false });
  expect(await chat.weeklyReviews(new Date('2026-12-14T05:30:00Z'))).toBe(0);
  expect((await api.call<AiChatView>(plus, 'GET', `/ai/chat?today=${today()}`)).body.weeklyReview).toEqual({ available: true, on: false });
});

it('LP-380: a long answer reads the profile and the plan once, and tells its steps over the live connection', async () => {
  const ana = await api.account('coach-cost');
  const view = (await api.call<AiChatView>(ana, 'GET', `/ai/chat?today=${today()}`)).body;
  await api.call(ana, 'POST', '/ai/chat/consent', { provider: view.provider });
  const press = (await api.call<{ id: string }>(ana, 'POST', '/training/exercises', { name: 'Cost press', primaryMuscles: ['chest'], equipmentType: 'barbell', measure: 'weight_reps' })).body.id;
  const sessionId = await workout(ana, press, 60);
  const published: unknown[] = [];
  const publish = jest.spyOn(api.app.get(LiveHub), 'publish').mockImplementation((ids, event) => void published.push({ ids, event }));
  const answers: string[] = [];
  const ask = async (tools: [string, unknown][]) => {
    script = async (execute) => {
      for (const [name, input] of tools) answers.push(await execute(name, input));
      return 'Here is what I see.';
    };
    const { commands } = await api.counted(() => send(ana, 'How did my training go?'));
    return commands.filter((command) => !command.endsWith('.createIndexes'));
  };
  const plain = await ask([]);
  const busy = await ask([['get_training', { days: 14 }], ['get_workout', { id: sessionId }], ['get_exercise', { name: 'cost press' }], ['get_day', { day: today() }]]);
  publish.mockRestore();
  expect(answers.map((answer) => answer.length > 0)).toEqual([true, true, true, true]);
  expect([plain.length <= 38, plain]).toEqual([true, expect.anything()]);
  expect([busy.length <= 60, busy]).toEqual([true, expect.anything()]);
  // However many tools ask: the profile and the plan it is on once, what the app may be used for once.
  for (const each of ['training_profiles.find', 'entitlements.find', 'nutrition_profiles.find']) expect([each, busy.filter((command) => command === each).length <= 1]).toEqual([each, true]);
  const steps = published.filter((each) => (each as { event: { type: string } }).event.type === 'coachStep') as { ids: string[]; event: { steps: string[] } }[];
  expect(steps.length).toBeGreaterThanOrEqual(2);
  expect(steps.every((each) => each.ids.length === 1 && each.ids[0] === ana.id)).toBe(true);
  expect(steps[0].event.steps).toEqual(['Reading your training']);
});
