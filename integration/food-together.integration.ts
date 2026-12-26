/**
 * LP-426 and LP-427: foods logged together are all saved or none and never twice, whatever is sent
 * again; a scanned packet is found and added in one request; a recipe costs the same however many
 * recipes and foods there are.
 */
import type { BarcodeScanResponse, Food, FoodWithUsage, LoggedFoods, MealEntry, NutritionDay, SavedMeal } from '@life-portal/shared-types';
import { addDays } from '@life-portal/shared-domain';
import { Types } from 'mongoose';
import { startApi, type Account, type TestApi } from './harness';

let api: TestApi;
beforeAll(async () => {
  api = await startApi();
});
afterAll(() => api?.close());

const today = new Date().toISOString().slice(0, 10);
const newId = () => String(new Types.ObjectId());
// `barcode_*`: the scan counts, written after the answer (LP-529), so they land in or out of the count by chance.
const own = (commands: string[]) => commands.filter((command) => !command.endsWith('.createIndexes') && !/^(users|auth|feature|acc|barcode_)/.test(command));

const food = async (who: Account, name: string, energyKcal = 100) =>
  (await api.call<Food>(who, 'POST', '/nutrition/foods', { name, unit: 'g', servingSize: 100, entryMode: 'per_100', energyKcal, proteinMg: 5_000, fatMg: 2_000, carbMg: 10_000 })).body;
const foodsOf = async (who: Account) => (await api.call<FoodWithUsage[]>(who, 'GET', '/nutrition/foods')).body;
const eaten = async (who: Account, day = today) => (await api.call<MealEntry[]>(who, 'GET', `/nutrition/entries?day=${day}`)).body;
const batch = (who: Account, body: unknown) => api.call<LoggedFoods & { code?: string }>(who, 'POST', '/nutrition/entries/batch', body);

async function product(name: string, barcode = String(Math.floor(1e12 + Math.random() * 8e12))) {
  const _id = new Types.ObjectId();
  await api.db.collection('world_foods').insertOne({
    _id, source: 'off', ref: barcode, barcode, name, unit: 'g', servingSize: 40, energyKcalPer100: 450, proteinMgPer100: 10_000, fatMgPer100: 20_000, carbMgPer100: 55_000,
    attribution: 'Source: Open Food Facts (ODbL).', words: name.toLowerCase().split(' '), uses: 0, createdAt: new Date(), updatedAt: new Date(),
  });
  return { id: String(_id), barcode };
}
const estimate = (name: string) => ({ name, unit: 'g', servingSize: 180, energyKcal: 130, proteinMg: 2_700, carbMg: 28_000, fatMg: 300, notes: 'An estimate.' });

describe('a plate logged together', () => {
  it('saves your food, a database food and new ones at once, and nothing more when sent again', async () => {
    const ana = await api.account('together');
    const bread = await food(ana, 'Bread', 250);
    const bar = await product('Plate bar');
    const body = {
      day: today,
      slot: 'lunch',
      items: [
        { id: newId(), foodId: bread.id, amount: 50, note: 'From a photo' },
        { id: newId(), worldId: bar.id, amount: 40 },
        { id: newId(), foodId: newId(), food: estimate('Rice'), amount: 180 },
        { id: newId(), foodId: newId(), food: estimate('Salad'), amount: 60 },
      ],
    };
    const first = await api.counted(() => batch(ana, body));
    expect(first.result.status).toBe(201);
    const { entries, foods } = first.result.body;
    expect(entries.map((entry) => [entry.id, entry.facts.name, entry.amount, entry.totals.energyKcal])).toEqual([
      [body.items[0].id, 'Bread', 50, 125],
      [body.items[1].id, 'Plate bar', 40, 180],
      [body.items[2].id, 'Rice', 180, 234],
      [body.items[3].id, 'Salad', 60, 78],
    ]);
    expect(entries[0].note).toBe('From a photo');
    expect(foods.map((each) => each.name)).toEqual(['Plate bar', 'Rice', 'Salad']);
    expect(foods[1]).toMatchObject({ id: body.items[2].foodId, notes: 'An estimate.', useCount: 0, perServing: { energyKcal: 234 } });
    expect(own(first.commands).length).toBeLessThanOrEqual(11);

    // No key this time, as when the server died before keeping its answer: the same meals and foods.
    const again = await batch(ana, body);
    expect(again.status).toBe(201);
    expect(again.body.entries.map((entry) => entry.id)).toEqual(body.items.map((item) => item.id));
    expect(again.body.foods.map((each) => each.name)).toEqual(['Plate bar', 'Rice', 'Salad']);
    expect(await eaten(ana)).toHaveLength(4);
    expect((await foodsOf(ana)).map((each) => [each.name, each.useCount]).sort()).toEqual([['Bread', 1], ['Plate bar', 1], ['Rice', 1], ['Salad', 1]]);
  });

  it('finishes a plate that was cut off halfway', async () => {
    const ana = await api.account('together-half');
    const items = ['Rice', 'Salad'].map((name) => ({ id: newId(), foodId: newId(), food: estimate(name), amount: 100 }));
    await batch(ana, { day: today, slot: 'lunch', items });
    // As if only the first meal had been written.
    await api.db.collection('meal_entries').deleteOne({ _id: new Types.ObjectId(items[1].id) });
    expect((await batch(ana, { day: today, slot: 'lunch', items })).body.entries.map((entry) => entry.facts.name)).toEqual(['Rice', 'Salad']);
    expect(await eaten(ana)).toHaveLength(2);
    expect(await foodsOf(ana)).toHaveLength(2);
  });

  it('saves nothing at all when one of its foods is gone, or is somebody else’s', async () => {
    const ana = await api.account('together-gone');
    const bo = await api.account('together-bo');
    const theirs = await food(bo, 'Theirs');
    const mine = await food(ana, 'Mine');
    for (const foodId of [newId(), theirs.id]) {
      const refused = await batch(ana, {
        day: today,
        slot: 'dinner',
        items: [{ id: newId(), foodId: newId(), food: estimate('Never kept'), amount: 100 }, { id: newId(), foodId: mine.id, amount: 100 }, { id: newId(), foodId, amount: 100 }],
      });
      expect([refused.status, refused.body.code]).toEqual([404, 'FOOD_GONE']);
    }
    expect(await eaten(ana)).toEqual([]);
    expect((await foodsOf(ana)).map((each) => each.name)).toEqual(['Mine']);
  });

  it('refuses an id another person has, and an item that is no food or two', async () => {
    const ana = await api.account('together-ids');
    const bo = await api.account('together-ids-bo');
    const [mine, theirs] = [await food(ana, 'Mine'), await food(bo, 'Theirs')];
    const meal = { id: newId(), foodId: theirs.id, amount: 100 };
    await batch(bo, { day: today, slot: 'lunch', items: [meal] });
    const taken = await batch(ana, { day: today, slot: 'lunch', items: [{ id: meal.id, foodId: mine.id, amount: 10 }] });
    expect([taken.status, taken.body.code]).toEqual([409, 'ID_TAKEN']);
    const food2 = await batch(ana, { day: today, slot: 'lunch', items: [{ id: newId(), foodId: theirs.id, food: estimate('Mine now'), amount: 10 }] });
    expect([food2.status, food2.body.code]).toEqual([409, 'ID_TAKEN']);
    expect((await eaten(bo)).map((entry) => entry.amount)).toEqual([100]);
    for (const wrong of [{}, { foodId: mine.id, worldId: newId() }, { food: estimate('No id') }])
      expect((await batch(ana, { day: today, slot: 'lunch', items: [{ id: newId(), amount: 10, ...wrong }] })).status).toBe(400);
    expect((await batch(ana, { day: today, slot: 'lunch', items: [] })).status).toBe(400);
    // One meal's own id, taken the same way.
    const one = await api.call<{ code?: string }>(ana, 'POST', '/nutrition/entries', { id: meal.id, day: today, slot: 'lunch', foodId: mine.id, amount: 10 });
    expect([one.status, one.body.code]).toEqual([409, 'ID_TAKEN']);
  });

  it('marks the scan it came from, and is saved even when that scan is gone', async () => {
    const ana = await api.account('together-scan');
    const mine = await food(ana, 'Mine');
    const scan = new Types.ObjectId();
    await api.db.collection('meal_scans').insertOne({ _id: scan, userId: ana.id, day: today, items: [{ name: 'A' }, { name: 'B' }], status: 'open', createdAt: new Date() });
    const item = () => ({ id: newId(), foodId: mine.id, amount: 10 });
    const logged = await batch(ana, { day: today, slot: 'lunch', items: [item()], scan: { id: String(scan), items: [1, 7] } });
    expect(await api.db.collection('meal_scans').findOne({ _id: scan })).toMatchObject({ status: 'logged', entryIds: logged.body.entries.map((entry) => entry.id), items: [{ name: 'A' }, { name: 'B', logged: true }] });
    expect((await batch(ana, { day: today, slot: 'lunch', items: [item()], scan: { id: newId(), items: [0] } })).status).toBe(201);
  });
});

it('an earlier meal comes with what is needed to log it again, and repeats after its food is deleted', async () => {
  const ana = await api.account('repeat');
  const [kept, archived, deleted] = [await food(ana, 'Kept'), await food(ana, 'Archived'), await food(ana, 'Deleted')];
  const yesterday = addDays(today, -1);
  for (const each of [kept, archived, deleted]) await api.call(ana, 'POST', '/nutrition/entries', { day: yesterday, slot: 'lunch', foodId: each.id, amount: 50, note: each.name });
  await api.call(ana, 'PATCH', `/nutrition/foods/${archived.id}`, { archived: true });
  await api.db.collection('foods').deleteOne({ _id: new Types.ObjectId(deleted.id) });

  const [meal] = (await api.call<NutritionDay>(ana, 'GET', `/nutrition?today=${today}&day=${today}&library=0`)).body.recentMeals;
  expect(meal.items).toEqual([
    { entryId: meal.entryIds[0], foodId: kept.id, amount: 50, unit: 'g', note: 'Kept' },
    { entryId: meal.entryIds[1], foodId: archived.id, amount: 50, unit: 'g', note: 'Archived', facts: expect.objectContaining({ name: 'Archived' }) },
    { entryId: meal.entryIds[2], foodId: deleted.id, amount: 50, unit: 'g', note: 'Deleted', facts: expect.objectContaining({ name: 'Deleted' }) },
  ]);
  // Today's numbers for a food still there, the meal's own for the deleted one.
  await api.call(ana, 'PATCH', `/nutrition/foods/${kept.id}`, { entryMode: 'per_100', servingSize: 100, energyKcal: 200, proteinMg: 5_000, fatMg: 2_000, carbMg: 10_000 });
  const items = meal.items!.map((item) => ({ id: newId(), foodId: item.foodId, amount: item.amount, note: item.note, repeats: item.entryId }));
  const again = await batch(ana, { day: today, slot: 'lunch', items });
  expect(again.body.entries.map((entry) => [entry.facts.name, entry.totals.energyKcal, entry.note])).toEqual([['Kept', 100, 'Kept'], ['Archived', 50, 'Archived'], ['Deleted', 50, 'Deleted']]);
  // A deleted food is only as good as the meal that had it.
  const wrong = await batch(ana, { day: today, slot: 'lunch', items: [{ id: newId(), foodId: deleted.id, amount: 50, repeats: meal.entryIds[0] }] });
  expect([wrong.status, wrong.body.code]).toEqual([404, 'FOOD_GONE']);
  // The versions of the app from before still ask the server to repeat.
  expect((await api.call<MealEntry[]>(ana, 'POST', '/nutrition/entries/repeat', { sourceDay: yesterday, sourceSlot: 'lunch', day: today, slot: 'snack' })).body).toHaveLength(3);
});

it('a scanned packet is looked up and added in one request, and only once', async () => {
  const ana = await api.account('scan');
  const bar = await product('Scan bar');
  // LP-543: the private-sharing baseline runs once after a start (ensurePrivateSharing), so another
  // account pays for it here, not this count, even when this test runs on its own.
  await api.call(await api.account('scan-warm'), 'GET', '/nutrition/profile');
  const first = await api.counted(() => api.call<BarcodeScanResponse>(ana, 'POST', '/nutrition/foods/scan', { code: bar.barcode }));
  expect(first.result.body).toMatchObject({ available: true, result: { worldId: bar.id }, food: { name: 'Scan bar', barcode: bar.barcode, useCount: 0, perServing: { energyKcal: 180 } } });
  // LP-543: at most 6, and a failure names every command counted.
  expect(own(first.commands).length <= 6 || own(first.commands)).toBe(true);
  const { food: added } = first.result.body;
  await api.call(ana, 'POST', '/nutrition/entries', { day: today, slot: 'snack', foodId: added!.id, amount: 40 });
  const second = (await api.call<BarcodeScanResponse>(ana, 'POST', '/nutrition/foods/scan', { code: bar.barcode })).body;
  expect(second.food).toMatchObject({ id: added!.id, useCount: 1, lastUsedDay: today });
  expect(await foodsOf(ana)).toHaveLength(1);
});

it('a recipe is logged for the same cost whatever else there is, with its own ids', async () => {
  const ana = await api.account('recipe-cost');
  const foods = await Promise.all(['A', 'B', 'C'].map((name) => food(ana, name)));
  const recipe = (await api.call<SavedMeal>(ana, 'POST', '/nutrition/meals', { name: 'Bowl', components: foods.map(({ id }) => ({ foodId: id, amount: 100 })) })).body;
  expect(recipe).toMatchObject({ name: 'Bowl', loggable: true, components: [{ name: 'A' }, { name: 'B' }, { name: 'C' }], totals: { energyKcal: 300 } });
  const ids = foods.map(newId);
  const logged = await api.counted(() => api.call<MealEntry[]>(ana, 'POST', `/nutrition/meals/${recipe.id}/log`, { day: today, slot: 'lunch', ids }));
  expect(logged.result.body.map((entry) => entry.id)).toEqual(ids);
  expect(own(logged.commands)).toHaveLength(3);
  const again = await api.call<{ code?: string }>(ana, 'POST', `/nutrition/meals/${recipe.id}/log`, { day: today, slot: 'lunch', ids });
  expect([again.status, again.body.code]).toEqual([409, 'ID_TAKEN']);
  expect(await eaten(ana)).toHaveLength(3);
  // A food used anywhere is archived, not deleted: the recipe says so instead of logging without it.
  await api.call(ana, 'DELETE', `/nutrition/foods/${foods[0].id}`);
  expect((await api.call(ana, 'POST', `/nutrition/meals/${recipe.id}/log`, { day: today, slot: 'lunch' })).status).toBe(400);
  expect((await api.call(ana, 'POST', `/nutrition/meals/${newId()}/log`, { day: today, slot: 'lunch' })).status).toBe(404);
});
