import type { SpendCategory, SpendPayment } from '@life-portal/shared-types';
import { categoriesPrompt, categoryPath, categoryTree, forProject, groupKey, groupOf, needsPerson, oldAnswer, partCents, readCategories, readShops, shopKey, shopLines, shopsPrompt, shopSplits, sortedOf, sortGroups, spentByCategory, splitsFor, type ShopRule, withInside } from './spend-categories';
import { isSpending } from './spend-kinds';

const FOOD: SpendCategory = { id: 'a'.repeat(24), name: 'Groceries' };
const OUT: SpendCategory = { id: 'b'.repeat(24), name: 'Eating out' };
const RENT: SpendCategory = { id: 'c'.repeat(24), name: 'Rent', lineIds: ['line-rent'] };
const categories = [FOOD, OUT, RENT];
const known = new Set(categories.map((each) => each.id));
const fx = () => ({ displayCurrency: 'GEL' as const, rates: { USD_GEL: 2.7 } });

let next = 0;
const pay = (over: Partial<SpendPayment> = {}): SpendPayment => ({ id: `p${(next += 1)}`, userId: 'u', amountCents: 1000, currency: 'GEL', merchant: 'Green Market', at: '2026-09-10', day: '2026-09-10', direction: 'out', source: 'sms', status: 'recorded', createdAt: '', updatedAt: '', ...over });
const sorted = (payment: SpendPayment, rules = new Map<string, ShopRule>()) => ({ ...payment, ...sortedOf(payment, rules, known) });

describe('shopKey', () => {
  it.each([
    ['GREEN MARKET', 'green market'],
    ['Green  Market LLC', 'green market'],
    ['LLC Green Market', 'green market'],
    ['Green Market 12', 'green market'],
    ['GREENAPP *X7K2P9Q', 'greenapp'],
    ['Green Market LT', 'green market'],
    ['7 24', '7'],
    ['404', '404'],
    ['Studio 54 Cafe', 'studio 54 cafe'],
    [undefined, ''],
  ])('%s is %s', (merchant, key) => expect(shopKey(merchant)).toBe(key));
});

describe('groupKey', () => {
  it('groups a shop, a person, an amount and cash, and nothing that is not spending', () => {
    expect(groupKey(pay())).toBe('green market');
    expect(groupKey(pay({ kind: 'transfer', merchant: 'Some Person' }))).toBe('to:some person');
    expect(groupKey(pay({ kind: 'transfer', merchant: undefined, amountCents: 90_000 }))).toBe('sum:GEL:90000');
    expect(groupKey(pay({ kind: 'cash' }))).toBe('cash');
    expect(groupKey(pay({ kind: 'own' }))).toBeUndefined();
    expect(groupKey(pay({ kind: 'exchange' }))).toBeUndefined();
    expect(groupKey(pay({ direction: 'in' }))).toBeUndefined();
  });
});

describe('sortedOf', () => {
  const guess = new Map<string, ShopRule>([['green market', { guess: { categoryId: FOOD.id, confidence: 91 } }]]);

  it('reads the guess, the shop’s answer over it, and the payment’s own answer over both', () => {
    expect(sortedOf(pay(), guess, known).sorted).toEqual({ parts: [{ categoryId: FOOD.id, cents: 1000 }], by: 'ai', confidence: 91 });
    const said = new Map<string, ShopRule>([['green market', { guess: { categoryId: FOOD.id, confidence: 91 }, answer: { categoryId: OUT.id } }]]);
    expect(sortedOf(pay(), said, known).sorted).toEqual({ parts: [{ categoryId: OUT.id, cents: 1000 }], by: 'person' });
    const own = pay({ decision: { kind: 'sorted', parts: [{ categoryId: RENT.id }], decidedAt: '2026-09-10' } });
    expect(sortedOf(own, said, known).sorted).toEqual({ parts: [{ categoryId: RENT.id, cents: 1000 }], by: 'person' });
  });

  it('never lets a guess stand where the person said it differs', () => {
    const rules = new Map<string, ShopRule>([['green market', { guess: { categoryId: FOOD.id, confidence: 99 }, answer: { differs: true } }]]);
    expect(sorted(pay(), rules).sorted?.confidence).toBe(69);
    expect(needsPerson(sorted(pay(), rules))).toBe(true);
  });

  it('leaves out of spending what the person said is not', () => {
    const rules = new Map<string, ShopRule>([['green market', { answer: { notSpending: true } }]]);
    expect(isSpending(sorted(pay(), rules))).toBe(false);
    expect(needsPerson(sorted(pay(), rules))).toBe(false);
  });

  it('counts a transfer once the person said what it is, and only up to the day they said it of', () => {
    const rules = new Map<string, ShopRule>([['sum:GEL:90000', { answer: { categoryId: RENT.id, through: '2026-09-30' } }]]);
    const rent = (day: string) => sorted(pay({ kind: 'transfer', merchant: undefined, amountCents: 90_000, day }), rules);
    expect(isSpending(rent('2026-09-05'))).toBe(true);
    expect(isSpending(rent('2026-10-05'))).toBe(false);
  });

  it('ignores a category that is gone, and a guess for a transfer', () => {
    expect(sortedOf(pay(), new Map([['green market', { answer: { categoryId: 'gone' } }]]), known).sorted).toBeUndefined();
    expect(sortedOf(pay({ kind: 'transfer', merchant: 'Some Person' }), new Map([['to:some person', { guess: { categoryId: FOOD.id, confidence: 99 } }]]), known).sorted).toBeUndefined();
  });

  it('gives the first part what the others leave, so a corrected amount still adds up', () => {
    const parts = [{ categoryId: FOOD.id }, { categoryId: OUT.id, amountCents: 300 }];
    expect(partCents(parts, 1000)).toEqual([{ categoryId: FOOD.id, cents: 700 }, { categoryId: OUT.id, cents: 300 }]);
    expect(partCents(parts, 800)[0].cents).toBe(500);
    expect(partCents(parts, 200)).toEqual([{ categoryId: FOOD.id, cents: 0 }, { categoryId: OUT.id, cents: 200 }]);
  });
});

describe('sortGroups', () => {
  it('asks once for a shop however it is spelled, the most money first', () => {
    const groups = sortGroups([pay({ merchant: 'GREEN MARKET LLC' }), pay(), pay({ day: '2026-08-01' }), pay({ merchant: 'Bike Shop', amountCents: 2000, currency: 'USD' })], new Map(), known, fx);
    expect(groups.map(({ key, name, count, cents }) => ({ key, name, count, cents }))).toEqual([{ key: 'bike shop', name: 'Bike Shop', count: 1, cents: 5400 }, { key: 'green market', name: 'Green Market', count: 3, cents: 3000 }]);
    expect(groups[1]).toMatchObject({ first: '2026-08-01', last: '2026-09-10', kind: 'shop' });
  });

  it('leaves out payments with their own answer, moves, and halves of a move', () => {
    const own = pay({ decision: { kind: 'sorted', parts: [{ categoryId: FOOD.id }], decidedAt: '2026-09-10' } });
    expect(sortGroups([own, pay({ move: { to: 'savings', by: 'person' } }), pay({ kind: 'transfer', merchant: undefined, likelyPair: { amountCents: 1, currency: 'USD' } })], new Map(), known, fx)).toEqual([]);
  });

  it('asks again about a later transfer of an answered amount', () => {
    const transfer = (day: string) => pay({ kind: 'transfer', merchant: undefined, day });
    const groups = sortGroups([transfer('2026-09-01'), transfer('2026-10-01')], new Map([['sum:GEL:1000', { answer: { categoryId: RENT.id, through: '2026-09-15' } }]]), known, fx);
    expect(groups.map((group) => [group.last, !!group.answer])).toEqual(expect.arrayContaining([['2026-09-01', true], ['2026-10-01', false]]));
  });
});

it('adds up categories with what is not sorted beside them', () => {
  const rules = new Map<string, ShopRule>([['green market', { answer: { categoryId: FOOD.id } }]]);
  const split = pay({ decision: { kind: 'sorted', parts: [{ categoryId: FOOD.id }, { categoryId: OUT.id, amountCents: 400 }], decidedAt: '2026-09-10' } });
  expect([...spentByCategory([sorted(pay(), rules), sorted(split, rules), sorted(pay({ merchant: 'Who' }), rules)], fx)]).toEqual([[FOOD.id, { cents: 1600, count: 2 }], [OUT.id, { cents: 400, count: 1 }], ['', { cents: 1000, count: 1 }]]);
});

describe('oldAnswer', () => {
  const name = (id: string) => ({ lunch: 'Lunch', rent: 'Rent' })[id];
  it('turns lines into names, the largest first and without its amount', () => {
    expect(oldAnswer({ kind: 'confirmed', allocations: [{ expenseId: 'lunch', amountCents: 300 }, { expenseId: 'rent', amountCents: 500 }, { expenseId: 'lunch', amountCents: 100 }] }, name)).toEqual([{ name: 'Rent', lineId: 'rent' }, { name: 'Lunch', lineId: 'lunch', amountCents: 400 }]);
  });
  it('keeps the person’s own words, and a name for a line that is gone', () => {
    expect(oldAnswer({ kind: 'custom', purpose: ' A  gift ' }, name)).toEqual([{ name: 'A gift' }]);
    expect(oldAnswer({ kind: 'confirmed', allocations: [{ expenseId: 'gone', amountCents: 5 }] }, name)).toEqual([{ name: 'Something else' }]);
  });
});

describe('what the AI is asked', () => {
  const payments = [
    pay({ cardLast4: '9876', raw: 'SECRET TEXT', reportedBalanceCents: 777_777, decision: { kind: 'sorted', parts: [{ categoryId: FOOD.id }], decidedAt: '2026-09-10' } }),
    pay({ amountCents: 2500, day: '2026-09-20' }),
    pay({ merchant: 'Bike Shop', amountCents: 9000 }),
    pay({ kind: 'transfer', merchant: 'Some Person', amountCents: 99_000 }),
  ];
  const shops = shopLines(payments, new Map(), fx);
  const bills = [{ id: 'line-rent', label: 'Flat' }, { id: 'line-net', label: 'Internet' }];

  it('sends shops with what was said there, never a transfer, a card, a text or a balance', () => {
    const text = `${categoriesPrompt(shops, categories, bills)}\n${shopsPrompt(shops, shops, categories, bills)}`;
    expect(text).toContain('Green Market | 2× | 10.00 to 25.00 GEL | 2026-09-10 to 2026-09-20 | they said of single payments: Groceries ×1');
    expect(text).toContain('C3 Rent (pays the bill "Flat")');
    for (const secret of ['Some Person', '9876', 'SECRET', '7777', '990.00']) expect(text).not.toContain(secret);
  });

  it('shows shops the person settled as examples, except those being asked about', () => {
    const bike = shops.filter((shop) => shop.key === 'bike shop');
    // Said of one payment alone it may be the exception, such as a gift (LP-625); of two it is how they see the shop.
    expect(shopsPrompt(bike, shops, categories, bills)).toContain('Shops they have sorted:\n(none)');
    const food = { kind: 'sorted' as const, decidedAt: '', parts: [{ categoryId: FOOD.id }] };
    const twice = shopLines([pay({ decision: food }), pay({ day: '2026-09-20', decision: food }), pay({ merchant: 'Bike Shop' })], new Map(), fx);
    expect(shopsPrompt(bike, twice, categories, bills)).toContain('Shops they have sorted:\nGreen Market => C1');
    expect(shopsPrompt(shops, shops, categories, bills)).toContain('Shops they have sorted:\n(none)');
  });

  it('reads new categories and joins, and refuses what it must not do', () => {
    const json = { add: [{ name: 'groceries', bill: '' }, { name: 'Home internet', bill: 'B2' }, { name: 'Flat costs', bill: 'B1' }, { name: '  ', bill: '' }], joins: [{ name: 'Food', of: ['C1', 'C2', 'C9'] }, { name: 'Home', of: ['C1', 'C3'] }] };
    expect(readCategories(json, categories, bills)).toEqual({ add: [{ name: 'Home internet', lineId: 'line-net' }, { name: 'Flat costs' }], joins: [{ name: 'Food', of: [FOOD.id, OUT.id] }], apart: [] });
    expect(readCategories({ add: [], joins: [{ name: 'Home', of: ['C1', 'C3'] }] }, categories, bills)?.joins).toEqual([]);
    expect(readCategories('no', categories, bills)).toBeNull();
  });

  it('gives every shop a guess, and "found nothing" where there is no usable one', () => {
    const read = readShops({ shops: [{ shop: 'S1', category: 'C2', confidence: 140, second: 'C2' }] }, shops, categories);
    expect([...(read ?? [])]).toEqual([['bike shop', { categoryId: OUT.id, confidence: 100 }], ['green market', { confidence: 0 }]]);
    expect(readShops({ shops: [{ shop: 'S1', category: 'C99', confidence: 90, second: 'C1' }] }, shops, categories)?.get('bike shop')).toEqual({ confidence: 0, otherId: FOOD.id });
    expect(readShops({}, shops, categories)).toBeNull();
  });
});

describe('groups (LP-617)', () => {
  const CAR: SpendCategory = { id: 'd'.repeat(24), name: 'Car' };
  const FUEL: SpendCategory = { id: 'e'.repeat(24), name: 'Fuel', groupId: CAR.id };
  const WASH: SpendCategory = { id: 'f'.repeat(24), name: 'Car wash', groupId: CAR.id };
  const all = [FOOD, OUT, CAR, FUEL, WASH];
  const every = new Set(all.map((each) => each.id));
  const split = (parts: string[], over: Partial<SpendPayment> = {}) => pay({ decision: { kind: 'sorted', parts: parts.map((categoryId, index) => ({ categoryId, ...(index ? { amountCents: 300 } : {}) })), decidedAt: '2026-09-10' }, ...over });
  const read = (payment: SpendPayment) => ({ ...payment, ...sortedOf(payment, new Map(), every) });

  it('names and lists them', () => {
    expect(categoryPath(all, FUEL.id)).toBe('Car: Fuel');
    expect(categoryPath(all, CAR.id)).toBe('Car');
    expect(categoryPath(all, 'gone')).toBeUndefined();
    expect(categoryTree(all).map(({ category, inside }) => [category.name, inside.map((each) => each.name)])).toEqual([['Groceries', []], ['Eating out', []], ['Car', ['Fuel', 'Car wash']]]);
  });

  it('adds a group up with what is filed under it alone, and counts a split payment once', () => {
    const payments = [read(split([FUEL.id, WASH.id])), read(split([FUEL.id, OUT.id])), read(split([CAR.id]))];
    expect([...spentByCategory(payments, fx, groupOf(all))]).toEqual([[CAR.id, { cents: 2700, count: 3 }], [OUT.id, { cents: 300, count: 1 }]]);
  });

  it('offers the splits of the same shop first, then of others that were mostly the same', () => {
    const splits = shopSplits([split([FUEL.id, OUT.id], { merchant: 'Pump One', at: '2026-09-01' }), split([FUEL.id, OUT.id], { merchant: 'Pump One', at: '2026-09-02' }), split([FUEL.id, FOOD.id], { merchant: 'Pump Two', at: '2026-09-03' }), split([FUEL.id, 'gone'], { at: '2026-09-04' }), split([FUEL.id])], every);
    const parts = (...ids: string[]) => ids.map((categoryId) => ({ categoryId }));
    expect(splits).toEqual([{ shop: 'pump two', parts: parts(FUEL.id, FOOD.id) }, { shop: 'pump one', parts: parts(FUEL.id, OUT.id) }]);
    expect(splitsFor({ shop: 'pump one' }, splits)).toEqual([parts(FUEL.id, OUT.id)]);
    const fuel = { parts: [{ categoryId: FUEL.id, cents: 1 }], by: 'ai' as const };
    expect(splitsFor({ shop: 'pump one', sorted: fuel }, splits)).toEqual([parts(FUEL.id, OUT.id), parts(FUEL.id, FOOD.id)]);
    expect(splitsFor({ shop: 'pump nine', sorted: fuel }, splits)).toHaveLength(2);
    expect(splitsFor({ shop: 'bakery' }, splits)).toEqual([]);
  });

  it('tells the AI what is in which group', () => {
    expect(categoriesPrompt([], all, [])).toContain('C3 Car\nC4 Fuel (in Car)');
  });

  it('adds groups before what goes in them, never a third level', () => {
    const add = (name: string, group = '') => ({ name, group, bill: '' });
    expect(readCategories({ add: [add('Taxi', 'Transport'), add('Bus', 'transport'), add('Parking', 'Car'), add('Tyres', 'Fuel'), add('Transport', 'Car')], joins: [] }, all, [])?.add).toEqual([{ name: 'Tyres' }, { name: 'Transport' }, { name: 'Taxi', group: 'Transport' }, { name: 'Bus', group: 'transport' }, { name: 'Parking', group: 'Car' }]);
  });

  it('asks before putting their own in a group', () => {
    const groups = (name: string, of: string[], add: object[] = []) => readCategories({ add, joins: [], groups: [{ name, of }] }, all, [])?.joins;
    expect(groups('Food', ['C1', 'C2', 'C4', 'C3'])).toEqual([{ name: 'Food', of: [FOOD.id, OUT.id], group: true }]);
    expect(groups('Car', ['C1'])).toEqual([{ name: 'Car', of: [FOOD.id], group: true }]);
    expect(groups('Food', ['C1'])).toEqual([]);
    expect(groups('Fuel', ['C1', 'C2'])).toEqual([]);
  });
});

it('adds up a group of names, with what was for the group as a whole (LP-626)', () => {
  const names = [{ id: 'friends', name: 'Friends', group: true as const }, { id: 'tom', name: 'Tom', groupId: 'friends' }, { id: 'car', name: 'Car' }];
  const friends = withInside(names, 'friends');
  expect([...friends]).toEqual(['friends', 'tom']);
  expect([...withInside(names, 'tom')]).toEqual(['tom']);
  const split = { amountCents: 1000, currency: 'GEL', sorted: { by: 'person', parts: [{ categoryId: 'a', cents: 600, projectId: 'tom' }, { categoryId: 'a', cents: 300, projectId: 'friends' }, { categoryId: 'a', cents: 100 }] } } as unknown as SpendPayment;
  expect(forProject(split, friends)?.sorted?.parts.map((part) => part.cents)).toEqual([600, 300]);
  expect(forProject(split, withInside(names, 'car'))).toBeUndefined();
  expect(categoryPath(names, 'tom')).toBe('Friends: Tom');
});
