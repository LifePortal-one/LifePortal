/** LP-624: money friends send back, through the real API and Mongo. */
import type { MoneyQuestion, MoneySpending, RepaidOption, SortingView, SpendCategory, SpendPayment } from '@life-portal/shared-types';
import { startApi, type TestApi } from './harness';

let api: TestApi;
beforeAll(async () => {
  api = await startApi();
  await api.db.collection('fx_rate_history').deleteMany({});
  await api.db.collection('fx_rate_history').insertOne({ base: 'GEL', points: [{ date: '2026-11-01', rates: { USD: 2.5 } }] });
});
afterAll(() => api?.close());

type Person = Awaited<ReturnType<TestApi['account']>>;
const q = 'today=2026-12-10';
const ok = async <T>(who: Person, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> => {
  const answer = await api.call<T>(who, method, path, body);
  if (answer.status >= 300) throw new Error(`${method} ${path}: ${answer.status} ${JSON.stringify(answer.body)}`);
  return answer.body;
};

it('counts only the person’s own part, until the answer or the payment goes', async () => {
  const who = await api.account('repaid-one');
  const other = await api.account('repaid-two');
  await ok(who, 'PUT', '/settings', { displayCurrency: 'GEL' });
  const pay = (amountCents: number, day: string, over = {}) => ok<SpendPayment>(who, 'POST', `/spending/payments?${q}`, { amountCents, currency: 'GEL', day, at: `${day}T12:00:00+04:00`, ...over });
  const one = (id: string) => ok<SpendPayment>(who, 'GET', `/spending/payments/${id}`);
  const spent = async () => (await ok<MoneySpending>(who, 'GET', `/money/spending?${q}&month=2026-12`)).totalCents;
  const incoming = { direction: 'in', kind: 'transfer' };
  const gifts = await ok<SpendCategory>(who, 'POST', '/spending/categories', { name: 'Gifts' });
  const gift = await pay(19_900, '2026-12-07', { merchant: 'Toy shop' });
  const dinner = await pay(6_000, '2026-12-05', { merchant: 'Diner' });
  await ok(who, 'PUT', `/spending/payments/${gift.id}/decision?${q}`, { kind: 'sorted', parts: [{ categoryId: gifts.id }] });
  const back = await pay(10_000, '2026-12-08', incoming);
  expect(await spent()).toBe(25_900);

  // It is recognised, offered first, and refused where it makes no sense.
  const question = (await ok<MoneyQuestion[]>(who, 'GET', `/money/questions?${q}`)).find((each) => each.payment.id === back.id);
  expect(question?.repays).toMatchObject({ paymentId: gift.id, name: 'Toy shop', fits: 'half' });
  expect((await ok<RepaidOption[]>(who, 'GET', `/money/repaid/${back.id}`)).map((each) => [each.payment.id, each.fits])).toEqual([[gift.id, 'half'], [dinner.id, undefined]]);
  const refuse = async (by: Person, id: string, body: object) => (await api.call(by, 'PUT', `/money/answers/${id}?${q}`, body)).status;
  expect([await refuse(who, back.id, { to: 'repaid' }), await refuse(who, back.id, { to: 'repaid', forIds: [back.id] }), await refuse(who, gift.id, { to: 'repaid', forIds: [dinner.id] }), await refuse(other, back.id, { to: 'repaid', forIds: [gift.id] })]).toEqual([400, 400, 400, 404]);
  expect((await api.call(other, 'GET', `/money/repaid/${back.id}`)).status).toBe(404);

  await ok(who, 'PUT', `/money/answers/${back.id}?${q}`, { to: 'repaid', forIds: [gift.id] });
  expect(await one(gift.id)).toMatchObject({ amountCents: 19_900, repaid: [{ id: back.id, day: '2026-12-08', cents: 10_000 }], sorted: { parts: [{ categoryId: gifts.id, cents: 9_900 }] } });
  expect(await spent()).toBe(15_900);
  expect((await ok<MoneyQuestion[]>(who, 'GET', `/money/questions?${q}`)).some((each) => each.payment.id === back.id)).toBe(false);
  // Nothing is written on the payment itself.
  const raw = await api.db.collection('spend_payments').findOne({ userId: who.id, merchant: 'Toy shop' });
  expect([raw?.['repaid'], raw?.['notReallySpentCents']]).toEqual([undefined, undefined]);

  // A second friend, in dollars, at the rate of the day. A split is still of all that was paid.
  const dollars = await pay(1_000, '2026-12-09', { ...incoming, currency: 'USD' });
  await ok(who, 'PUT', `/money/answers/${dollars.id}?${q}`, { to: 'repaid', forIds: [gift.id] });
  expect(await spent()).toBe(13_400);
  await ok(who, 'PUT', `/spending/payments/${gift.id}/decision?${q}`, { kind: 'sorted', parts: [{ categoryId: gifts.id }, { newCategory: 'Cards', amountCents: 15_000 }] });
  expect((await one(gift.id)).sorted?.parts.reduce((sum, part) => sum + part.cents, 0)).toBe(7_400);

  // One transfer for two things; then taken back; then what it was for is deleted.
  await ok(who, 'PUT', `/money/answers/${back.id}?${q}`, { to: 'repaid', forIds: [gift.id, dinner.id] });
  expect((await one(back.id)).move?.for?.reduce((sum, each) => sum + each.cents, 0)).toBe(10_000);
  expect(await spent()).toBe(13_400);
  await ok(who, 'PUT', `/money/answers/${back.id}?${q}`, { to: 'none' });
  expect(await spent()).toBe(23_400);
  await ok(who, 'PUT', `/money/answers/${back.id}?${q}`, { to: 'repaid', forIds: [dinner.id] });
  expect(await spent()).toBe(17_400);
  await ok(who, 'DELETE', `/spending/payments/${dinner.id}`);
  expect((await one(back.id)).move).toBeUndefined();
  expect(await spent()).toBe(17_400);
});

it('keeps old transfers out of the questions, and shops in', async () => {
  const who = await api.account('repaid-old');
  const pay = (amountCents: number, day: string, over = {}) => ok<SpendPayment>(who, 'POST', `/spending/payments?${q}`, { amountCents, currency: 'GEL', day, at: `${day}T12:00:00+04:00`, ...over });
  await pay(70_000, '2026-08-01', { kind: 'transfer' });
  await pay(80_000, '2026-12-01', { kind: 'transfer' });
  await pay(5_000, '2026-08-01', { merchant: 'Old shop' });
  const view = await ok<SortingView>(who, 'GET', `/spending/sorting?${q}`);
  expect(view.questions.map((each) => each.cents).sort()).toEqual([5_000, 80_000]);
  expect(view.older.map((each) => each.cents)).toEqual([70_000]);
  const after = await ok<SortingView>(who, 'PUT', `/spending/sorting/answers?${q}`, { answers: [{ key: view.older[0].key, newCategory: 'Rent' }] });
  expect([after.older.length, after.answered.length]).toEqual([0, 1]);
});
