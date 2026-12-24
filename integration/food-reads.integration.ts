/**
 * LP-378: the Food day without its lists, what it and the badges cost whatever is in the diary,
 * and that sums made by the database are the sums the app makes.
 */
import type { MealEntry, NutritionDay, NutritionLibrary, NutritionOverview } from '@life-portal/shared-types';
import { addDays, entryTotals } from '@life-portal/shared-domain';
import { NutritionService } from '../apps/api/src/nutrition/nutrition.service';
import { startApi, type Account, type TestApi } from './harness';

let api: TestApi;
beforeAll(async () => {
  api = await startApi();
});
afterAll(() => api?.close());

const today = new Date().toISOString().slice(0, 10);
/** Food's own commands: what the sign-in check keeps in memory may run out in between. */
const own = (commands: string[]) => commands.filter((command) => !command.endsWith('.createIndexes') && !/^(users|auth|feature|acc)/.test(command));

const food = async (who: Account, name: string, energyKcal = 400) =>
  (await api.call<{ id: string }>(who, 'POST', '/nutrition/foods', { name, unit: 'g', servingSize: 100, entryMode: 'per_100', energyKcal, proteinMg: 33_333, fatMg: 5_000, carbMg: 40_000 })).body.id;
const eat = async (who: Account, foodId: string, day: string, amount: number) =>
  (await api.call<MealEntry>(who, 'POST', '/nutrition/entries', { day, slot: 'lunch', foodId, amount })).body;

/** `days` days of meals, two foods, a recipe and a weigh-in. */
async function diary(name: string, days: number) {
  const who = await api.account(name);
  const foods = [await food(who, 'Oats', 1), await food(who, 'Shake', 333)];
  for (let back = 0; back < days; back += 1) for (const [index, id] of foods.entries()) await eat(who, id, addDays(today, -back), 50 + back * 7 + index);
  await api.call(who, 'POST', '/nutrition/meals', { name: 'Both', components: foods.map((foodId) => ({ foodId, amount: 100 })) });
  await api.call(who, 'PUT', '/nutrition/profile', { sex: 'female', heightCm: 170, birthDate: '1995-01-01' });
  await api.call(who, 'PUT', '/nutrition/weigh-ins', { day: addDays(today, -30), weightGrams: 90_000 });
  await api.call(who, 'PUT', '/nutrition/weigh-ins', { day: today, weightGrams: 80_000 });
  return { who, foods };
}

it('answers the day apart from its lists, the same day for the same cost', async () => {
  const few = await diary('food-few', 2);
  const many = await diary('food-many', 20);
  const costs: number[] = [];
  for (const { who } of [few, many]) {
    const path = `/nutrition?today=${today}&day=${today}`;
    await api.call(who, 'GET', path);
    const day = await api.counted(() => api.call<NutritionDay>(who, 'GET', `${path}&library=0`));
    expect(day.result.body).not.toHaveProperty('foods');
    expect(day.result.body).not.toHaveProperty('savedMeals');
    expect(day.result.body).not.toHaveProperty('weighIns');
    expect(day.result.body.targets.weightGrams).toBe(80_000);
    // An app from before this still gets everything at once, and the parts add up to it.
    const whole = (await api.call<NutritionOverview>(who, 'GET', path)).body;
    const library = (await api.call<NutritionLibrary>(who, 'GET', '/nutrition/library')).body;
    expect({ ...day.result.body, ...library }).toEqual(whole);
    expect(library.foods.map((each) => each.useCount)).toEqual(who === few.who ? [2, 2] : [20, 20]);
    expect(library.savedMeals[0]).toMatchObject({ name: 'Both', loggable: true });
    costs.push(own(day.commands).length);
  }
  expect(costs[1]).toBe(costs[0]);
  expect(costs[0]).toBeLessThanOrEqual(12);
});

it('shows a past day, its week and the recent meals from their own ranges', async () => {
  const { who, foods } = await diary('food-past', 3);
  const past = addDays(today, -60);
  await eat(who, foods[1], past, 100);
  await eat(who, foods[0], addDays(past, -3), 120);
  const day = (await api.call<NutritionDay>(who, 'GET', `/nutrition?today=${today}&day=${past}&library=0`)).body;
  expect(day.dayTotals).toMatchObject({ day: past, entryCount: 1 });
  // LP-428: the week is the viewed day's, in which no day is today.
  expect(day.week.days.filter((each) => each.logged).map((each) => each.day)).toContain(past);
  expect(day.week.days.some((each) => each.isToday)).toBe(false);
  expect(day.recentMeals.map((meal) => meal.day)).toEqual([0, 1, 2].map((back) => addDays(today, -back)));
  expect(day.suggestions.map((each) => each.foodId)).toEqual([foods[0]]);
});

it('adds up the diary in the database exactly as the app does', async () => {
  const who = await api.account('food-sums');
  const nutrition = api.app.get(NutritionService);
  // 1 and 3 kcal per 100 g at 50 g are halves: a half goes up, on every entry by itself.
  const foods = [await food(who, 'One', 1), await food(who, 'Three', 3), await food(who, 'Odd', 333)];
  const expected = new Map<string, { kcal: number; proteinMg: number; entries: number }>();
  for (const [index, foodId] of [...foods, ...foods, ...foods].entries()) {
    const day = addDays(today, -(index % 4));
    const entry = await eat(who, foodId, day, [50, 150, 37][index % 3] + index);
    const totals = entryTotals(entry.amount, entry.facts);
    const sum = expected.get(day) ?? { kcal: 0, proteinMg: 0, entries: 0 };
    expected.set(day, { kcal: sum.kcal + totals.energyKcal, proteinMg: sum.proteinMg + totals.proteinMg, entries: sum.entries + 1 });
  }
  const half = await eat(who, foods[0], today, 50);
  expect(half.totals.energyKcal).toBe(1);
  expected.get(today)!.kcal += 1;
  expected.get(today)!.proteinMg += half.totals.proteinMg;
  expected.get(today)!.entries += 1;

  const { days } = await nutrition.badgeInputs(who.id, today);
  expect(days.map(({ day, eatenKcal }) => [day, eatenKcal])).toEqual([...expected].map(([day, { kcal }]) => [day, kcal]).sort());
  const scored = (await nutrition.challengeDays([who.id], addDays(today, -9), today)).get(who.id) ?? [];
  expect(scored.map(({ day, eatenKcal, proteinG, entries }) => ({ day, eatenKcal, proteinG, entries }))).toEqual(
    [...expected].sort().map(([day, sum]) => ({ day, eatenKcal: sum.kcal, proteinG: Math.round(sum.proteinMg / 1000), entries: sum.entries })),
  );
});

it('scores five people with the reads of two, each against their own targets', async () => {
  const people = await Promise.all(['a', 'b', 'c', 'd', 'e'].map((name) => diary(`food-score-${name}`, 2)));
  await api.call(people[1].who, 'PUT', '/nutrition/profile', { energyOverrideKcal: 1800 });
  const nutrition = api.app.get(NutritionService);
  const score = (count: number) => api.counted(() => nutrition.challengeDays(people.slice(0, count).map(({ who }) => who.id), addDays(today, -6), today));
  await score(2);
  const two = await score(2);
  const five = await score(5);
  expect(five.commands).toHaveLength(two.commands.length);
  expect(five.result.size).toBe(5);
  for (const { who } of people) expect(five.result.get(who.id)).toEqual((await nutrition.challengeDays([who.id], addDays(today, -6), today)).get(who.id));
});

it('reads no diary to show meal plans, and the plan once to open the camera', async () => {
  const { who, foods } = await diary('food-plans', 2);
  const body = { name: 'Plan', rules: [], days: [{ name: 'A', entries: [{ slot: 'lunch', foodId: foods[0], amount: 100 }] }] };
  const made = await api.counted(() => api.call<{ id: string; days: { entries: { name: string }[] }[] }>(who, 'POST', '/nutrition/meal-plans', body));
  expect(made.result.body.days[0].entries[0].name).toBe('Oats');
  const plans = await api.counted(() => api.call<unknown[]>(who, 'GET', '/nutrition/meal-plans'));
  expect(plans.result.body).toHaveLength(1);
  for (const { commands } of [made, plans]) expect(commands.filter((command) => command.startsWith('meal_entries'))).toEqual([]);
  expect(own(plans.commands).length).toBeLessThanOrEqual(4);

  await api.call(who, 'GET', '/nutrition/meal-guess');
  const camera = await api.counted(() => api.call(who, 'GET', '/nutrition/meal-guess'));
  expect(camera.commands.filter((command) => /^entitlements|^ai_usage\./.test(command)).length).toBeLessThanOrEqual(2);
});

it('never answers with an unlimited stretch of the diary', async () => {
  const { who, foods } = await diary('food-range', 1);
  await eat(who, foods[0], addDays(today, -40), 100);
  const entries = async (query: string) => api.call<MealEntry[]>(who, 'GET', `/nutrition/entries${query}`);
  expect((await entries(`?today=${today}`)).body).toHaveLength(2);
  expect((await entries(`?today=${today}&from=${addDays(today, -60)}&to=${today}`)).body).toHaveLength(3);
  expect((await entries(`?today=${today}&from=${addDays(today, -730)}`)).status).toBe(400);
});

// LP-511: an emptied time zone was stored as '' and every read of the targets, Home included, was a 500.
it('answers Home and Food with an empty time zone, and never stores one', async () => {
  const { who } = await diary('food-zone', 1);
  const profiles = api.db.collection('nutrition_profiles');
  const reads = async () => {
    const answers = await Promise.all([`/widgets/today?today=${today}`, `/nutrition/summary?today=${today}`, `/nutrition?today=${today}&day=${today}`].map((path) => api.call(who, 'GET', path)));
    return answers.map((answer) => answer.status);
  };
  expect((await profiles.updateOne({ userId: who.id }, { $set: { timeZone: '' } })).matchedCount).toBe(1);
  expect(await reads()).toEqual([200, 200, 200]);

  await api.call(who, 'PUT', '/nutrition/profile', { timeZone: 'Asia/Tbilisi' });
  expect((await profiles.findOne({ userId: who.id }))?.['timeZone']).toBe('Asia/Tbilisi');
  expect((await api.call(who, 'PUT', '/nutrition/profile', { timeZone: ' ' })).status).toBe(200);
  expect(await profiles.findOne({ userId: who.id })).not.toHaveProperty('timeZone');
  expect(await reads()).toEqual([200, 200, 200]);
});
