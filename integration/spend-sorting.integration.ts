/**
 * LP-615 through the real API and Mongo: a history is imported, sorted by shop, asked about, and
 * answered in bulk. The model is stubbed: what it is sent is read here.
 */
import type { BankImportResult, MoneySpending, SortingView, SpendCategory, SpendPayment, SubscriptionsView } from '@life-portal/shared-types';
import { CONFIG } from '../apps/api/src/config/configuration';
import { AnthropicGuesser, type PhotoTask } from '../apps/api/src/nutrition/meal-guess';
import { SpendingService } from '../apps/api/src/spending/spending.service';
import { startApi, type TestApi } from './harness';

let api: TestApi;
type Person = Awaited<ReturnType<TestApi['account']>>;
const asked: { model: string; task: PhotoTask }[] = [];
/** What the stub thinks of a shop: the category's name and how sure it is. */
const THINKS: Record<string, [string, number]> = { 'Green Market': ['Groceries', 95], 'Corner Cafe': ['Eating out', 90], 'Mystery Ltd Trade': ['Groceries', 40], 'Wire Net': ['Home internet', 97], 'New Cafe': ['Eating out', 88] };
let fail = false;

beforeAll(async () => {
  api = await startApi();
  Object.assign(api.app.get(CONFIG), { anthropicApiKey: 'test-key' });
  const claude = api.app.get(AnthropicGuesser, { strict: false });
  claude.ask = async (model, photos, task) => {
    expect(photos).toEqual([]);
    asked.push({ model: model.id, task });
    if (fail) throw new Error('down');
    const usage = { inputTokens: 900, outputTokens: 60, costMicros: 100, ms: 5 };
    if (task.name === 'categories') {
      const internet = /^(B\d+) Internet$/m.exec(task.prompt)?.[1] ?? '';
      const ref = (name: string) => new RegExp(`^(C\\d+) ${name}`, 'm').exec(task.prompt)?.[1] ?? '';
      return { json: { add: [{ name: 'Groceries', group: '', bill: '' }, { name: 'Home internet', group: 'Home', bill: internet }], groups: [], joins: [{ name: 'Eating out', of: [ref('Coffee'), ref('Lunch')] }] }, refused: false, usage };
    }
    const category = (name: string) => new RegExp(`^(C\\d+) ${name}`, 'm').exec(task.prompt)?.[1] ?? '';
    const shops = [...task.prompt.matchAll(/^(S\d+) ([^|]+) \|/gm)].map(([, shop, name]) => {
      const [wanted, confidence] = THINKS[name] ?? ['', 0];
      return { shop, category: category(wanted) || category('Coffee'), confidence, second: category('Coffee') };
    });
    return { json: { shops }, refused: false, usage };
  };
});
afterAll(() => api?.close());

const TODAY = '2026-12-07';
const bog = (amount: string, shop: string, date: string) => `გადახდა: GEL${amount}\nCard:***1111\n${shop}\n${date}`;
const ok = async <T>(who: Person, method: string, path: string, body?: object): Promise<T> => {
  const answer = await api.call<T>(who, method, path, body);
  expect([path, answer.status < 300 ? 'ok' : answer.body]).toEqual([path, 'ok']);
  return answer.body;
};
const settled = async (who: Person) => {
  for (let i = 0; i < 100; i += 1) {
    const view = await ok<SortingView>(who, 'GET', `/spending/sorting?today=${TODAY}`);
    if (!view.working) return view;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('Never sorted');
};
const names = (view: SortingView, id?: string) => view.categories.find((each) => each.id === id)?.name;

it('moves answers from before categories, once, and keeps them as they were', async () => {
  const eve = await api.account('eve');
  const line = async (label: string, over = {}) => (await ok<{ id: string }>(eve, 'POST', '/cashflow/expenses', { label, amountCents: 1000, currency: 'GEL', category: 'food', kind: 'recurring', recurrence: { cadence: 'daily', interval: 1, startDate: '2026-01-01' }, ...over })).id;
  const lunch = await line('Lunch');
  const rent = await line('Flat', { category: 'housing', settlement: 'manual', recurrence: { cadence: 'monthly', interval: 1, dayOfMonth: 1, startDate: '2026-01-01' } });
  const row = (amountCents: number, decision?: object) => ({ userId: eve.id, amountCents, currency: 'GEL', merchant: 'Shop', at: `${TODAY}T10:00:00Z`, day: TODAY, direction: 'out', source: 'sms', status: 'recorded', ...(decision ? { decision } : {}), createdAt: new Date(), updatedAt: new Date() });
  await api.db.collection('spend_payments').insertMany([
    row(900, { kind: 'confirmed', allocations: [{ expenseId: lunch, amountCents: 300 }, { expenseId: rent, amountCents: 600 }], decidedAt: TODAY }),
    row(500, { kind: 'custom', purpose: 'lunch', decidedAt: TODAY }),
    row(100),
  ]);
  const spending = api.app.get(SpendingService, { strict: false });
  expect(await spending.moveOldAnswers()).toBe(2);
  expect(await spending.moveOldAnswers()).toBe(0);
  const categories = await ok<SpendCategory[]>(eve, 'GET', '/spending/categories');
  expect(categories).toEqual([{ id: expect.any(String), name: 'Flat', lineIds: [rent] }, { id: expect.any(String), name: 'Lunch' }]);
  const payments = await ok<(SpendPayment & { decidedBefore?: unknown })[]>(eve, 'GET', '/spending/payments');
  expect(payments.find((each) => each.amountCents === 900)?.sorted).toEqual({ by: 'person', parts: [{ categoryId: categories[0].id, cents: 600 }, { categoryId: categories[1].id, cents: 300 }] });
  expect(payments.find((each) => each.amountCents === 500)?.sorted?.parts).toEqual([{ categoryId: categories[1].id, cents: 500 }]);
  expect(payments.every((each) => !each.decidedBefore)).toBe(true);
  expect(await api.db.collection('spend_payments').countDocuments({ userId: eve.id, 'decidedBefore.kind': { $in: ['confirmed', 'custom'] } })).toBe(2);
});

it('sorts a whole history by shop, asks what it is unsure of, and applies each answer to all of them', async () => {
  const ana = await api.account('ana');
  const ben = await api.account('ben');
  await ok(ana, 'POST', '/cashflow/expenses', { label: 'Internet', amountCents: 5000, currency: 'GEL', category: 'subscriptions', kind: 'recurring', settlement: 'manual', recurrence: { cadence: 'monthly', interval: 1, dayOfMonth: 5, startDate: '2026-01-01' } });
  const text = [
    ...['01.10.2026', '02.10.2026', '01.11.2026', '03.11.2026'].map((date) => bog('20.00', 'Green Market', date)),
    bog('6.00', 'Corner Cafe', '02.11.2026'), bog('6.00', 'CORNER CAFE LLC', '03.11.2026'),
    bog('50.00', 'Wire Net', '05.11.2026'), bog('70.00', 'Mystery Ltd Trade', '06.11.2026'), bog('30.00', 'Mystery Ltd Trade', '07.11.2026'),
    'გადარიცხვა: GEL500.00\nCard:***1111\n01.11.2026',
  ].join('\n');
  expect((await ok<BankImportResult>(ana, 'POST', '/spending/import', { text, save: true })).saved).toBeGreaterThanOrEqual(9);
  const first = (await ok<SpendPayment[]>(ana, 'GET', '/spending/payments')).find((each) => each.merchant === 'Corner Cafe') as SpendPayment;
  await ok(ana, 'PUT', `/spending/payments/${first.id}/decision?today=${TODAY}`, { kind: 'sorted', parts: [{ newCategory: 'Coffee' }] });
  await ok(ana, 'POST', '/spending/categories', { name: 'Lunch' });

  // Nothing leaves before a yes.
  expect(await settled(ana)).toMatchObject({ available: true, allowed: false, looked: 0, shops: 4, sure: [] });
  expect((await api.call(ana, 'POST', `/spending/sorting/again?today=${TODAY}`)).status).toBe(403);
  expect(asked).toHaveLength(0);

  fail = true;
  await ok(ana, 'PUT', `/spending/sorting/allowed?today=${TODAY}`, { allowed: true });
  expect((await settled(ana)).problem).toMatch(/could not be reached/);
  fail = false;
  asked.length = 0;
  await ok(ana, 'POST', `/spending/sorting/again?today=${TODAY}`);
  let view = await settled(ana);
  expect(view.problem).toBeUndefined();
  expect(asked.map((each) => [each.model, each.task.name])).toEqual([['claude-opus-5-6', 'categories'], ['claude-opus-5-6', 'shops']]);
  const sent = asked.map(({ task }) => `${task.system}${task.prompt}`).join('\n');
  expect(sent).toContain('they said of single payments: Coffee ×1');
  expect(sent).not.toMatch(/1111|Card:|გადა|500\.00|\bana\b/);

  // Sure of three, asks about one, and its guesses already count without becoming the person's word.
  expect(view.sure.map((each) => [each.name, names(view, each.guess?.categoryId)]).sort()).toEqual([['Green Market', 'Groceries'], ['Wire Net', 'Home internet']]);
  expect(view.questions.filter((each) => each.kind === 'shop').map((each) => [each.name, each.count, each.cents, each.guess?.confidence])).toContainEqual(['Mystery Ltd Trade', 2, 10_000, 40]);
  expect(view.categories.find((each) => each.name === 'Home internet')?.lineIds).toHaveLength(1);
  const market = async () => (await ok<SpendPayment[]>(ana, 'GET', '/spending/payments')).filter((each) => each.merchant === 'Green Market');
  expect((await market()).map((each) => [each.sorted?.by, each.decision])).toEqual(Array.from({ length: 4 }, () => ['ai', undefined]));

  // Joined only when they say so, and the payment answered before follows.
  expect(view.joins).toMatchObject([{ name: 'Eating out' }]);
  view = await ok(ana, 'PUT', `/spending/sorting/joins?today=${TODAY}`, { of: view.joins[0].of, join: true });
  expect(view.joins).toEqual([]);
  expect(view.categories.map((each) => each.name).sort()).toEqual(['Eating out', 'Groceries', 'Home', 'Home internet']);
  expect(names(view, view.categories.find((each) => each.name === 'Home internet')?.groupId)).toBe('Home');
  const categoryOf = async (id: string) => names(view, (await ok<SpendPayment[]>(ana, 'GET', '/spending/payments')).find((each) => each.id === id)?.sorted?.parts[0].categoryId);
  expect(await categoryOf(first.id)).toBe('Eating out');

  // Two shops in one go: one agreed with, one in a category that did not exist.
  view = await ok(ana, 'PUT', `/spending/sorting/answers?today=${TODAY}`, { answers: [...view.sure.filter((each) => each.name === 'Green Market').map((each) => ({ key: each.key, categoryId: each.guess?.categoryId })), { key: 'mystery ltd trade', newCategory: 'Tools' }] });
  expect(view.answered.map((each) => names(view, each.answer?.categoryId)).sort()).toEqual(['Groceries', 'Tools']);
  expect((await market()).every((each) => each.sorted?.by === 'person')).toBe(true);
  await ok(ana, 'PUT', `/spending/sorting/answers?today=${TODAY}`, { answers: [{ key: 'mystery ltd trade', clear: true }] });
  expect((await settled(ana)).questions.map((each) => each.key)).toContain('mystery ltd trade');
  await ok(ana, 'PUT', `/spending/sorting/answers?today=${TODAY}`, { answers: [{ key: 'mystery ltd trade', newCategory: 'tools' }] });

  // A new shop is looked at by itself, by the small model; a known one asks nothing.
  asked.length = 0;
  await ok(ana, 'POST', '/spending/import', { text: [bog('8.00', 'New Cafe', '06.12.2026'), bog('15.00', 'Green Market', '06.12.2026')].join('\n'), save: true });
  for (let i = 0; i < 100 && !asked.length; i += 1) await new Promise((resolve) => setTimeout(resolve, 20));
  view = await settled(ana);
  expect(asked.map((each) => [each.model, each.task.name, each.task.prompt.match(/^S\d+ /gm)?.length])).toEqual([['claude-haiku-5-5', 'shops', 1]]);
  expect(view.sure.map((each) => each.name)).toContain('New Cafe');

  // The month, and a usual month of each.
  const month = await ok<MoneySpending>(ana, 'GET', `/money/spending?today=${TODAY}&month=2026-11`);
  const cents = Object.fromEntries(month.rows.flatMap((row) => row.inside ?? [row]).map((row) => [names(view, row.categoryId) ?? '', [row.cents, row.count, !!row.bill]]));
  expect(cents).toMatchObject({ Groceries: [4_000, 2, false], 'Home internet': [5_000, 1, true], Tools: [10_000, 2, false] });
  expect(month.months).toEqual(['2026-12', '2026-11', '2026-10']);

  // Split, put right, and taken back.
  const [one] = await market();
  const groceries = view.categories.find((each) => each.name === 'Groceries')?.id;
  const tools = view.categories.find((each) => each.name === 'Tools')?.id;
  await ok(ana, 'PUT', `/spending/payments/${one.id}/decision?today=${TODAY}`, { kind: 'sorted', parts: [{ categoryId: groceries }, { categoryId: tools, amountCents: 400 }] });
  await ok(ana, 'PATCH', `/spending/payments/${one.id}`, { amountCents: 1_400 });
  expect((await market()).find((each) => each.id === one.id)?.sorted?.parts).toEqual([{ categoryId: groceries, cents: 1_000 }, { categoryId: tools, cents: 400 }]);
  expect((await api.call(ana, 'PUT', `/spending/payments/${one.id}/decision?today=${TODAY}`, { kind: 'sorted', parts: [{ categoryId: groceries }, { categoryId: tools, amountCents: 1_500 }] })).status).toBe(400);
  await ok(ana, 'PUT', `/spending/payments/${one.id}/decision?today=${TODAY}`, { kind: 'none' });

  // A category in use goes only into another one.
  expect((await api.call(ana, 'DELETE', `/spending/categories/${tools}`)).status).toBe(409);
  await ok(ana, 'DELETE', `/spending/categories/${tools}?into=${groceries}`);
  expect((await settled(ana)).answered.map((each) => each.answer?.categoryId)).toEqual([groceries, groceries]);

  // Somebody else's: not seen, not changed.
  expect(await ok<SpendCategory[]>(ben, 'GET', '/spending/categories')).toEqual([]);
  expect((await api.call(ben, 'PATCH', `/spending/categories/${groceries}`, { name: 'Mine' })).status).toBe(404);
  expect((await api.call(ben, 'PUT', `/spending/sorting/answers?today=${TODAY}`, { answers: [{ key: 'green market', categoryId: groceries }] })).status).toBe(404);

  await ok(ana, 'PUT', `/spending/sorting/allowed?today=${TODAY}`, { allowed: false });
  asked.length = 0;
  await ok(ana, 'POST', '/spending/import', { text: bog('8.00', 'Another Place', '06.12.2026'), save: true });
  await new Promise((resolve) => setTimeout(resolve, 200));
  expect(asked).toEqual([]);
}, 40_000);

it('LP-617: keeps categories in groups two levels deep, adds them up, and moves what is inside along', async () => {
  const gia = await api.account('gia');
  const add = async (name: string, groupId?: string) => (await ok<SpendCategory>(gia, 'POST', '/spending/categories', { name, groupId })).id;
  const car = await add('Car');
  const fuel = await add('Fuel', car);
  const coffee = await add('Coffee');
  const transport = await add('Transport');
  const status = async (method: string, path: string, body?: object) => (await api.call(gia, method, path, body)).status;
  const other = await api.account('hana');
  expect(await status('POST', '/spending/categories', { name: 'Diesel', groupId: fuel })).toBe(400);
  expect(await status('POST', '/spending/categories', { name: 'Fuel', groupId: transport })).toBe(409);
  expect(await status('PATCH', `/spending/categories/${car}`, { groupId: transport })).toBe(400);
  expect(await status('PATCH', `/spending/categories/${coffee}`, { groupId: coffee })).toBe(400);
  expect((await api.call(other, 'POST', '/spending/categories', { name: 'Mine', groupId: car })).status).toBe(404);

  const pay = (merchant: string, amountCents: number) => ok<SpendPayment>(gia, 'POST', '/spending/payments', { amountCents, currency: 'GEL', merchant, at: `${TODAY}T12:00:00+04:00` });
  const first = await pay('Pump One', 9_000);
  await pay('Pump One', 5_000);
  await pay('City Parking', 300);
  await ok(gia, 'PUT', `/spending/payments/${first.id}/decision?today=${TODAY}`, { kind: 'sorted', parts: [{ categoryId: fuel }, { categoryId: coffee, amountCents: 700 }] });
  let view = await ok<SortingView>(gia, 'PUT', `/spending/sorting/answers?today=${TODAY}`, { answers: [{ key: 'pump one', categoryId: fuel }, { key: 'city parking', newCategory: 'Parking', groupId: car }] });
  const parking = view.categories.find((each) => each.name === 'Parking') as SpendCategory;
  expect(parking.groupId).toBe(car);
  expect(view.splits).toEqual([{ shop: 'pump one', parts: [{ categoryId: fuel }, { categoryId: coffee }] }]);
  expect(await ok<SpendPayment[]>(gia, 'GET', '/spending/payments?shop=pump%20one')).toHaveLength(2);

  const month = () => ok<MoneySpending>(gia, 'GET', `/money/spending?today=${TODAY}`);
  let spent = await month();
  expect(spent.totalCents).toBe(14_300);
  expect(spent.rows).toEqual([
    { categoryId: car, cents: 13_600, count: 3, inside: [{ categoryId: fuel, cents: 13_300, count: 2 }, { categoryId: parking.id, cents: 300, count: 1 }] },
    { categoryId: coffee, cents: 700, count: 1 },
  ]);

  // Moved to another group, its payments go along; out of it, it stands alone.
  await ok(gia, 'PATCH', `/spending/categories/${parking.id}`, { groupId: transport });
  expect((await month()).rows.map((row) => [row.categoryId, row.cents])).toEqual([[car, 13_300], [coffee, 700], [transport, 300]]);
  await ok(gia, 'PATCH', `/spending/categories/${parking.id}`, { groupId: null });
  expect((await month()).rows.map((row) => row.categoryId)).toContain(parking.id);
  // A group joined into another takes what is inside along; removed, it leaves it alone.
  await ok(gia, 'DELETE', `/spending/categories/${car}?into=${transport}`);
  const groups = async () => Object.fromEntries((await ok<SpendCategory[]>(gia, 'GET', '/spending/categories')).map((each) => [each.name, each.groupId]));
  expect(await groups()).toEqual({ Coffee: undefined, Fuel: transport, Parking: undefined, Transport: undefined });
  await ok(gia, 'DELETE', `/spending/categories/${transport}`);
  expect(await groups()).toEqual({ Coffee: undefined, Fuel: undefined, Parking: undefined });
  spent = await month();
  expect(spent.totalCents).toBe(14_300);

  // What the AI would put together is asked first, and only of what still stands alone.
  await api.db.collection('spend_sorting').insertOne({ userId: gia.id, joins: [{ name: 'Car', of: [fuel, parking.id], group: true }] });
  view = await ok(gia, 'GET', `/spending/sorting?today=${TODAY}`);
  expect(view.joins).toEqual([{ name: 'Car', of: [fuel, parking.id], group: true }]);
  view = await ok(gia, 'PUT', `/spending/sorting/joins?today=${TODAY}`, { of: view.joins[0].of, join: true, group: true });
  expect(view.joins).toEqual([]);
  const made = view.categories.find((each) => each.name === 'Car')?.id;
  expect((await groups())['Fuel']).toBe(made);
  expect((await groups())['Parking']).toBe(made);
});

it('LP-618: a payment has a category and a project, and what repeats is found', async () => {
  const ira = await api.account('ira');
  const pay = (merchant: string, amountCents: number, day: string) => ok<SpendPayment>(ira, 'POST', '/spending/payments', { amountCents, currency: 'GEL', merchant, at: `${day}T12:00:00+04:00` });
  const cloud = [await pay('Cloud Co', 5_000, '2026-09-20'), await pay('Cloud Co', 5_000, '2026-10-20'), await pay('Cloud Co', 5_200, '2026-11-20')];
  for (const day of ['2026-09-05', '2026-10-05', '2026-11-05']) await pay('Cloud Co', 20_000, day);
  const logo = await pay('Design Desk', 30_000, '2026-11-11');
  const both = await pay('Domain Store', 1_000, '2026-11-12');
  const category = async (name: string) => (await ok<SpendCategory>(ira, 'POST', '/spending/categories', { name })).id;
  const infra = await category('Infra - My app');
  const q = `today=${TODAY}`;
  await ok(ira, 'PUT', `/spending/sorting/answers?${q}`, { answers: [{ key: 'cloud co', categoryId: infra }, { key: 'design desk', newCategory: 'Design' }] });
  await ok(ira, 'PUT', `/spending/payments/${both.id}/decision?${q}`, { kind: 'sorted', parts: [{ categoryId: infra }] });

  // Taken apart: a plain category, and the project on everything that was in it.
  await ok(ira, 'PUT', `/spending/categories/${infra}/apart`, { name: 'Hosting', newProject: 'My app' });
  let view = await ok<SortingView>(ira, 'GET', `/spending/sorting?${q}`);
  expect(view.categories.map((each) => each.name).sort()).toEqual(['Design', 'Hosting']);
  const app = view.projects[0];
  expect(app).toMatchObject({ name: 'My app', count: 7, cents: 76_200 });

  // One shop bills two projects: the large one is the other's, told by its amount.
  view = await ok(ira, 'PUT', `/spending/sorting/projects?${q}`, { key: 'cloud co', newProject: 'The shop', aboutCents: 20_000, currency: 'GEL' });
  const shop = view.projects.find((each) => each.name === 'The shop')?.id as string;
  expect(view.projects.map((each) => [each.name, each.cents])).toEqual([['The shop', 60_000], ['My app', 16_200]]);
  await ok(ira, 'PUT', `/spending/payments/${logo.id}/project`, { projectId: app.id });
  await ok(ira, 'PUT', `/spending/payments/${both.id}/decision?${q}`, { kind: 'sorted', parts: [{ categoryId: infra, projectId: app.id }, { categoryId: infra, projectId: shop, amountCents: 400 }] });

  const month = (more = '') => ok<MoneySpending>(ira, 'GET', `/money/spending?${q}&month=2026-11${more}`);
  const all = await month();
  expect([all.totalCents, all.repeatCents]).toEqual([56_200, 25_200]);
  expect(all.projects.map((each) => [each.projectId, each.cents, each.count])).toEqual([[app.id, 35_800, 3], [shop, 20_400, 2]]);
  const mine = await month(`&project=${app.id}`);
  expect([mine.totalCents, mine.repeatCents]).toEqual([35_800, 5_200]);
  expect((await month(`&project=${app.id}&repeats=yes`)).totalCents).toBe(5_200);
  expect((await month(`&project=${app.id}&repeats=no`)).rows.map((row) => row.cents)).toEqual([30_000, 600]);
  expect((await month('&project=none')).totalCents).toBe(0);
  expect((await ok<MoneySpending>(ira, 'GET', `/money/spending?${q}&month=all&project=${app.id}`)).totalCents).toBe(45_800);

  const repeating = () => ok<SubscriptionsView>(ira, 'GET', `/money/subscriptions?${q}`);
  expect((await repeating()).rows.map((each) => [each.every, each.cents, each.monthly.map((part) => part.projectId)])).toEqual([['month', 20_000, [shop]], ['month', 5_200, [app.id]]]);
  await ok(ira, 'PUT', '/spending/sorting/repeats', { key: 'cloud co', repeats: false });
  expect((await repeating()).rows).toEqual([]);
  await ok(ira, 'PUT', '/spending/sorting/repeats', { key: 'cloud co', repeats: null });
  expect((await repeating()).rows).toHaveLength(2);

  // For none, on one payment; then as its shop again. Another person's project is no answer.
  const read = () => ok<SpendPayment>(ira, 'GET', `/spending/payments/${cloud[0].id}`);
  await ok(ira, 'PUT', `/spending/payments/${cloud[0].id}/project`, { none: true });
  expect((await read()).project).toEqual({ by: 'person' });
  await ok(ira, 'PUT', `/spending/payments/${cloud[0].id}/project`, { clear: true });
  expect((await read()).project).toEqual({ id: app.id, by: 'person' });
  const jo = await api.account('jo');
  expect((await api.call(jo, 'PUT', `/spending/sorting/projects?${q}`, { key: 'x', projectId: app.id })).status).toBe(404);
  expect((await api.call(jo, 'GET', `/spending/payments/${cloud[0].id}`)).status).toBe(404);
  expect((await api.call(ira, 'PUT', `/spending/sorting/projects?${q}`, { key: 'sum:GEL:500', projectId: app.id })).status).toBe(400);

  // Only amounts known: a new one is asked about. Removed, a project holds nothing.
  await ok(ira, 'PUT', `/spending/sorting/projects?${q}`, { key: 'cloud co', clear: true });
  await ok(ira, 'PUT', `/spending/sorting/projects?${q}`, { key: 'cloud co', projectId: shop, aboutCents: 20_000, currency: 'GEL' });
  view = await ok(ira, 'GET', `/spending/sorting?${q}`);
  expect(view.unplaced.map((each) => each.id)).toEqual([...cloud].reverse().map((each) => each.id));
  await ok(ira, 'DELETE', `/spending/projects/${shop}`);
  view = await ok(ira, 'GET', `/spending/sorting?${q}`);
  expect([view.projects.map((each) => each.name), view.unplaced]).toEqual([['My app'], []]);
});
