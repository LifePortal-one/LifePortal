import type { Food, RecentMeal } from '@life-portal/shared-types';

jest.mock('./offline/runtime', () => ({ enqueueWrite: jest.fn(), outbox: {}, outboxItems: () => [], useOutbox: () => ({ items: [] }), onWriteDone: jest.fn() }));
jest.mock('./hooks', () => ({ useApi: jest.fn() }));
jest.mock('./nutrition-after-write', () => ({ afterFoodWrite: jest.fn(), LIBRARY_KEY: '/nutrition/library' }));

import { foodsOf, foodWrites } from './nutrition-offline';
import { enqueueWrite } from './offline/runtime';

const facts = { name: 'Gone', servingSize: 100, energyKcalPer100: 50, proteinMgPer100: 0, fatMgPer100: 0, carbMgPer100: 0 };
const oats = { id: 'f1', name: 'Oats', unit: 'g', servingSize: 40, energyKcalPer100: 380, proteinMgPer100: 1, fatMgPer100: 2, carbMgPer100: 3 } as Food;
const meal = (items: RecentMeal['items']): RecentMeal => ({ day: '2026-12-13', slot: 'lunch', label: '2 items', entryIds: ['e1', 'e2'], items, totals: {} as never });
const listed = { entryId: 'e1', foodId: 'f1', amount: 40, unit: 'g' as const, note: 'warm' };

it('an earlier meal is logged again with today’s food, or its own numbers when the food is gone', async () => {
  const foods = foodsOf(meal([listed, { entryId: 'e2', foodId: 'f2', amount: 10, unit: 'g', facts }]), [oats]);
  expect(foods).toEqual([
    { own: oats, amount: 40, note: 'warm', repeats: 'e1' },
    { gone: { foodId: 'f2', unit: 'g', facts }, amount: 10, repeats: 'e2' },
  ]);
  await foodWrites.logFoods(foods!, { day: '2026-12-14', slot: 'lunch', label: 'Lunch again' });
  const [write] = (enqueueWrite as jest.Mock).mock.calls[0];
  expect(write).toMatchObject({ kind: 'nutrition.entry.batch', method: 'POST', path: '/nutrition/entries/batch', label: 'Meal · Lunch again' });
  // Never the numbers: the server takes its own (the snapshot rule).
  expect(JSON.stringify(write.body)).not.toContain('Per100');
  expect(write.body.items).toEqual([
    { id: write.meta.entries[0].id, foodId: 'f1', amount: 40, note: 'warm', repeats: 'e1' },
    { id: write.meta.entries[1].id, foodId: 'f2', amount: 10, repeats: 'e2' },
  ]);
  expect(write.meta.entries).toMatchObject([{ day: '2026-12-14', foodId: 'f1', facts: { name: 'Oats', energyKcalPer100: 380 } }, { facts }]);
});

it('a meal this device cannot rebuild is left to the server', () => {
  expect(foodsOf(meal(undefined), [oats])).toBeUndefined();
  expect(foodsOf(meal([listed, { entryId: 'e2', foodId: 'f2', amount: 10, unit: 'g' }]), [oats])).toBeUndefined();
});
