import type { SpendCategory, SpendPayment, SpendProject } from '@life-portal/shared-types';
import { addDays } from './dates';
import { findSubscriptions } from './subscriptions';
import { forProject, projectReader, readCategories, readShops, shopLines, shopsPrompt, sortedOf, spentByProject, type ShopRule } from './spend-categories';

const APP: SpendProject = { id: '1'.repeat(24), name: 'My app' };
const SHOP: SpendProject = { id: '2'.repeat(24), name: 'The shop' };
const HOSTING: SpendCategory = { id: 'a'.repeat(24), name: 'Hosting' };
const CAR: SpendCategory = { id: 'b'.repeat(24), name: 'Car', projectId: APP.id };
const FUEL: SpendCategory = { id: 'c'.repeat(24), name: 'Fuel', groupId: CAR.id };
const categories = [HOSTING, CAR, FUEL];
const projects = [APP, SHOP];
const fx = () => ({ displayCurrency: 'GEL' as const, rates: {} });
let next = 0;
const pay = (over: Partial<SpendPayment> = {}): SpendPayment => ({ id: `p${(next += 1)}`, userId: 'u', amountCents: 5000, currency: 'GEL', merchant: 'Cloud Co', shop: 'cloud co', at: over.day ?? '2026-09-10', day: '2026-09-10', direction: 'out', source: 'sms', status: 'recorded', createdAt: '', updatedAt: '', ...over });
const rule = (over: ShopRule) => new Map<string, ShopRule>([['cloud co', over]]);
const read = (payment: SpendPayment, rules = new Map<string, ShopRule>()) => projectReader(rules, { projects, categories })({ ...payment, ...sortedOf(payment, rules, new Set(categories.map((each) => each.id))) });

describe('projects (LP-618)', () => {
  it('reads the payment’s own answer, then its amount at the shop, then the shop, then the category’s, then the guess', () => {
    const sums = [{ currency: 'GEL' as const, cents: 5000, projectId: APP.id }, { currency: 'GEL' as const, cents: 9000 }];
    const all = rule({ project: { all: { projectId: SHOP.id }, sums }, guess: { categoryId: HOSTING.id, confidence: 90, projectId: SHOP.id } });
    expect(read(pay({ projectAnswer: { projectId: SHOP.id } }), all).project).toEqual({ id: SHOP.id, by: 'person' });
    expect(read(pay({ amountCents: 5300 }), all).project).toEqual({ id: APP.id, by: 'person' });
    expect(read(pay({ amountCents: 9100 }), all).project).toEqual({ by: 'person' });
    expect(read(pay({ amountCents: 20_000 }), all).project).toEqual({ id: SHOP.id, by: 'person' });
    expect(read(pay(), rule({ answer: { categoryId: FUEL.id }, guess: { confidence: 1, projectId: SHOP.id } })).project).toEqual({ id: APP.id, by: 'person' });
    expect(read(pay(), rule({ guess: { categoryId: HOSTING.id, confidence: 90, projectId: SHOP.id } }))).toMatchObject({ project: { id: SHOP.id, by: 'ai' }, sorted: { parts: [{ projectId: SHOP.id }] } });
  });

  it('asks where a shop is told apart by amount and this one is new, and forgets a project that is gone', () => {
    const sums = [{ currency: 'GEL' as const, cents: 5000, projectId: APP.id }];
    expect(read(pay({ amountCents: 7000 }), rule({ project: { sums }, answer: { categoryId: FUEL.id } }))).toMatchObject({ askProject: true });
    expect(read(pay({ currency: 'USD' }), rule({ project: { sums } })).askProject).toBe(true);
    expect(read(pay(), rule({ project: { sums: [{ ...sums[0], projectId: 'gone' }] } }))).not.toHaveProperty('askProject');
    expect(read(pay({ projectAnswer: { projectId: 'gone' } }))).not.toHaveProperty('project');
  });

  it('adds up a payment split between two projects once for each, in one category', () => {
    const split = read(pay({ amountCents: 1000, decision: { kind: 'sorted', parts: [{ categoryId: HOSTING.id, projectId: APP.id }, { categoryId: HOSTING.id, amountCents: 300, projectId: SHOP.id }], decidedAt: '' } }));
    expect(Object.fromEntries(spentByProject([split, read(pay({ amountCents: 50 }))], fx))).toEqual({ [APP.id]: { cents: 700, count: 1 }, [SHOP.id]: { cents: 300, count: 1 }, '': { cents: 50, count: 1 } });
    expect(forProject(split, SHOP.id)?.sorted?.parts).toEqual([{ categoryId: HOSTING.id, cents: 300, projectId: SHOP.id }]);
    expect(forProject(split, '')).toBeUndefined();
  });

  it('asks before taking a name apart, and never moves a bill into daily life', () => {
    const mixed = [...categories, { id: 'd'.repeat(24), name: 'Infra - My app', lineIds: ['bill'] }];
    const apart = (name: string) => readCategories({ add: [], joins: [], apart: [{ category: 'C4', name, project: 'My app' }] }, mixed, [])?.apart;
    expect(apart('Infra')).toEqual([{ categoryId: 'd'.repeat(24), name: 'Infra', project: 'My app' }]);
    expect(apart('Hosting')).toEqual([]);
    expect(apart('infra - my app')).toEqual([]);
  });

  it('tells the AI the projects and reads the one it chose', () => {
    const shops = shopLines([pay()], rule({ answer: { categoryId: HOSTING.id }, project: { all: { projectId: SHOP.id } } }), fx);
    expect(shopsPrompt([], shops, categories, [], projects)).toContain('P1 My app\nP2 The shop\n\nShops they have sorted:\nCloud Co => C1 P2');
    expect(readShops({ shops: [{ shop: 'S1', category: 'C1', confidence: 80, second: '', project: 'P1' }] }, shops, categories, projects)?.get('cloud co')).toEqual({ categoryId: HOSTING.id, confidence: 80, projectId: APP.id });
    expect(readShops({ shops: [{ shop: 'S1', category: 'C1', confidence: 80, second: '', project: 'P9' }] }, shops, categories, projects)?.get('cloud co')).toEqual({ categoryId: HOSTING.id, confidence: 80 });
  });
});

describe('findSubscriptions', () => {
  const TODAY = '2026-12-20';
  /** Payments so many days before today. */
  const series = (ago: number[], sums: number | number[] = 5000, over: Partial<SpendPayment> = {}) => ago.map((days, index) => pay({ day: addDays(TODAY, -days), amountCents: Array.isArray(sums) ? sums[index] : sums, ...over }));
  const find = (payments: SpendPayment[], rules = new Map<string, ShopRule>()) => findSubscriptions(payments, rules, TODAY, fx).map(({ every, cents, stopped, paymentIds, by }) => [every, cents, !!stopped, paymentIds.length, by]);

  it('sees a monthly one whose price moves, and says when the next comes', () => {
    const payments = series([70, 40, 9], [5000, 5000, 5400]);
    expect(find(payments)).toEqual([['month', 5400, false, 3, 'pattern']]);
    expect(findSubscriptions(payments, new Map(), TODAY, fx)[0]).toMatchObject({ last: '2026-12-11', next: '2027-01-10', monthly: [{ projectId: '', cents: 5133 }] });
  });
  it('sees a monthly bill that is never the same, after four', () => {
    expect(find(series([101, 70, 40, 9], [2000, 9000, 4000, 7000]))).toHaveLength(1);
    expect(find(series([70, 40, 9], [2000, 9000, 4000]))).toEqual([]);
  });
  it('tells two at one shop apart', () => {
    expect(find([...series([75, 45, 14], 5000), ...series([68, 38, 7], 12_000)])).toEqual([['month', 12_000, false, 3, 'pattern'], ['month', 5000, false, 3, 'pattern']]);
  });
  it('sees yearly ones, and what has stopped', () => {
    expect(find(series([400, 35], 12_000))).toEqual([['year', 12_000, false, 2, 'pattern']]);
    expect(find(series([140, 110, 80]))).toEqual([['month', 5000, true, 3, 'pattern']]);
  });
  it('takes a daily or weekly habit for what it is', () => {
    expect(find(series([20, 17, 16, 11, 9, 3, 1], 600))).toEqual([]);
    expect(find(series([28, 21, 14, 7, 0], [4000, 9000, 6100, 3000, 7000]))).toEqual([]);
  });
  it('follows the person: none of it, or one from the first payment', () => {
    expect(find(series([70, 40, 9]), rule({ repeats: false }))).toEqual([]);
    expect(find(series([9]), rule({ repeats: true }))).toEqual([['month', 5000, false, 1, 'person']]);
    expect(find(series([369, 3]), rule({ repeats: true }))).toEqual([['year', 5000, false, 2, 'person']]);
  });
});
