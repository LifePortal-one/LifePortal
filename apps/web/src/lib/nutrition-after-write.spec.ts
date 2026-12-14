import { dayTotals, decorateEntry } from '@life-portal/shared-domain';
import type { FoodWithUsage, MealEntry, NutritionDay, NutritionLibrary } from '@life-portal/shared-types';

const mutate = jest.fn();
jest.mock('./mutate', () => ({ mutate: (...args: unknown[]) => mutate(...args) }));
const keepAnswer = jest.fn();
jest.mock('./offline/reads', () => ({ keepAnswer: (...args: unknown[]) => keepAnswer(...args) }));

import { afterFoodAdded, afterFoodWrite } from './nutrition-after-write';
import type { LocalEntry } from './offline/nutrition-overlay';
import { REFETCH_AFTER_MS } from './refetch-soon';

const DAY = '2026-12-12';
const KEY = `/nutrition?today=${DAY}&day=${DAY}`;
const YESTERDAY = `/nutrition?today=${DAY}&day=2026-12-11`;
const LIBRARY = '/nutrition/library';
const facts = { name: 'Matsoni', servingSize: 200, energyKcalPer100: 60, proteinMgPer100: 3_000, fatMgPer100: 3_200, carbMgPer100: 4_000 };
const local = (id: string, amount = 100, day = DAY): LocalEntry => ({ id, day, slot: 'breakfast', foodId: 'f1', amount, unit: 'g', facts });
/** As the server saves it: its own numbers for the food, and when it was written down. */
const saved = (id: string, amount = 100, day = DAY, energyKcalPer100 = 70): MealEntry =>
  decorateEntry({ ...local(id, amount, day), facts: { ...facts, energyKcalPer100 }, userId: 'u', createdAt: `2026-12-12T10:0${id.length}:00.000Z`, updatedAt: '', version: 1 });
const emptyDay = (day: string) =>
  ({
    today: DAY,
    day,
    dayTotals: dayTotals(day, []),
    week: { eatenKcal: 0, daysLogged: 0, bankedKcal: 0, days: [{ day, eatenKcal: 0, logged: false, isToday: day === DAY }] },
  }) as unknown as NutritionDay;
const library = () =>
  ({ foods: ['f0', 'f1'].map((id) => ({ id, favourite: false, useCount: 1, lastUsedDay: '2026-12-10', createdAt: id === 'f0' ? '2' : '1' })) as FoodWithUsage[], savedMeals: [], weighIns: [] }) as NutritionLibrary;

let held: Record<string, unknown>;
let reads: string[][];
const OTHER = ['/nutrition/brands', '/nutrition/profile', `/nutrition/meal-plans/following?today=${DAY}&day=${DAY}`, '/dashboard'];

beforeEach(() => {
  jest.useFakeTimers();
  held = { [KEY]: emptyDay(DAY), [YESTERDAY]: emptyDay('2026-12-11'), [LIBRARY]: library() };
  reads = [];
  keepAnswer.mockClear();
  mutate.mockReset().mockImplementation(async (key: string | ((key: string) => boolean), change?: (value: unknown) => unknown, options?: { revalidate?: boolean }) => {
    if (typeof key === 'function') {
      const matched = [...Object.keys(held), ...OTHER].filter(key);
      if (options?.revalidate !== false) reads.push(matched);
      return;
    }
    return (held[key] = change?.(held[key]));
  });
});
afterEach(() => jest.useRealTimers());

const shown = (key: string) => (held[key] as NutritionDay).dayTotals.slots.flatMap((slot) => slot.entries);

it('puts each meal on screen with the server’s own numbers and reads the day once, after the last', async () => {
  for (const id of ['a', 'bb', 'ccc']) {
    await afterFoodWrite({ op: 'entry.add', entry: local(id) }, saved(id));
    jest.advanceTimersByTime(REFETCH_AFTER_MS - 500);
  }
  expect(shown(KEY).map((entry) => [entry.id, entry.totals.energyKcal, entry.version])).toEqual([['a', 70, 1], ['bb', 70, 1], ['ccc', 70, 1]]);
  expect((held[KEY] as NutritionDay).week.eatenKcal).toBe(210);
  expect(shown(YESTERDAY)).toEqual([]);
  expect(keepAnswer).toHaveBeenCalledWith(KEY, held[KEY]);
  expect(reads).toEqual([]);
  jest.advanceTimersByTime(REFETCH_AFTER_MS);
  expect(reads).toEqual([[KEY, YESTERDAY, `/nutrition/meal-plans/following?today=${DAY}&day=${DAY}`, '/dashboard']]);
});

it('counts the food as just eaten in the list, without asking for the list', async () => {
  await afterFoodWrite({ op: 'entry.add', entry: local('a') }, saved('a'));
  expect((held[LIBRARY] as NutritionLibrary).foods.map((food) => [food.id, food.useCount, food.lastUsedDay])).toEqual([['f1', 2, DAY], ['f0', 1, '2026-12-10']]);
});

it('moves a corrected meal to its new day and removes a deleted one', async () => {
  await afterFoodWrite({ op: 'entry.add', entry: local('a') }, saved('a'));
  await afterFoodWrite({ op: 'entry.add', entry: local('bb') }, saved('bb'));
  await afterFoodWrite({ op: 'entry.patch', entryId: 'a', patch: { day: '2026-12-11', amount: 200 } }, saved('a', 200, '2026-12-11'));
  expect(shown(KEY).map((entry) => entry.id)).toEqual(['bb']);
  expect(shown(YESTERDAY).map((entry) => [entry.id, entry.totals.energyKcal])).toEqual([['a', 140]]);
  await afterFoodWrite({ op: 'entry.remove', entryId: 'bb' }, { deleted: true });
  expect(shown(KEY)).toEqual([]);
});

it('a weigh-in also reads what is worked out from the weight', async () => {
  await afterFoodWrite({ op: 'weighin.put', day: DAY, weightGrams: 80_000 }, {});
  expect((held[LIBRARY] as NutritionLibrary).weighIns).toMatchObject([{ day: DAY, weightGrams: 80_000 }]);
  jest.advanceTimersByTime(REFETCH_AFTER_MS);
  expect(reads[0]).toContain('/nutrition/profile');
  expect(reads[0]).not.toContain('/nutrition/brands');
});

it('leaves a day not read yet alone', async () => {
  delete held[KEY];
  await afterFoodWrite({ op: 'entry.add', entry: local('a') }, undefined);
  expect(held[KEY]).toBeUndefined();
  expect(shown(YESTERDAY)).toEqual([]);
});

describe('foods logged together (LP-426)', () => {
  const added = { id: 'new', name: 'Rice', archived: false, favourite: false, useCount: 0, createdAt: '3' } as FoodWithUsage;
  const entries = [local('a'), { ...local('bb'), foodId: '' }];
  const answer = { entries: [saved('a'), { ...saved('bb'), foodId: 'new' }], foods: [added] };

  it('puts every meal and every new food on screen from the one answer', async () => {
    await afterFoodWrite({ op: 'entry.batch', entries }, answer);
    expect(shown(KEY).map((entry) => [entry.id, entry.foodId, entry.version])).toEqual([['a', 'f1', 1], ['bb', 'new', 1]]);
    expect((held[LIBRARY] as NutritionLibrary).foods.map((food) => [food.id, food.useCount, food.lastUsedDay])).toEqual([['new', 1, DAY], ['f1', 2, DAY], ['f0', 1, '2026-12-10']]);
    jest.advanceTimersByTime(REFETCH_AFTER_MS);
    expect(reads).toEqual([[KEY, YESTERDAY, '/nutrition/brands', `/nutrition/meal-plans/following?today=${DAY}&day=${DAY}`, '/dashboard']]);
  });

  it('adds no food twice, and leaves the other lists alone when no food is new', async () => {
    await afterFoodWrite({ op: 'entry.batch', entries: [local('a')] }, { entries: [saved('a')], foods: [] });
    await afterFoodAdded(added);
    await afterFoodAdded(added);
    expect((held[LIBRARY] as NutritionLibrary).foods.map((food) => food.id)).toEqual(['f1', 'f0', 'new']);
    jest.advanceTimersByTime(REFETCH_AFTER_MS);
    expect(reads[0]).not.toContain(LIBRARY);
  });
});
