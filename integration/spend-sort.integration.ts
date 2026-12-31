/**
 * LP-577 and LP-578 through the real API and Mongo. The model is stubbed: what it is sent is read
 * here, and it answers every payment with the first budget line.
 */
import type { BankImportResult, SpendPayment, SpendSortView } from '@life-portal/shared-types';
import { CONFIG } from '../apps/api/src/config/configuration';
import { AnthropicGuesser, type PhotoTask } from '../apps/api/src/nutrition/meal-guess';
import { startApi, type TestApi } from './harness';

let api: TestApi;
const asked: PhotoTask[] = [];
let hold: Promise<void> | undefined;

beforeAll(async () => {
  api = await startApi();
  Object.assign(api.app.get(CONFIG), { anthropicApiKey: 'test-key' });
  const claude = api.app.get(AnthropicGuesser, { strict: false });
  claude.ask = async (_model, photos, task) => {
    expect(photos).toEqual([]);
    asked.push(task);
    await hold;
    const payments = [...task.prompt.split('New payments:')[1].matchAll(/^(P\d+) .*\| ([\d.]+) GEL$/gm)].map(([, payment, amount]) => ({ payment, parts: [{ line: 'L1', amount: Number(amount), firstDay: '', lastDay: '' }], other: '', confidence: 92 }));
    return { json: { payments }, refused: false, usage: { inputTokens: 900, outputTokens: 60, costMicros: 4800, ms: 5 } };
  };
});
afterAll(() => api?.close());

const bog = (amount: string, shop: string, date: string) => `გადახდა: GEL${amount}\nCard:***1111\n${shop}\n${date}`;
const TODAY = '2026-12-07';

async function until<T>(read: () => Promise<T>, ready: (value: T) => boolean): Promise<T> {
  for (let i = 0; i < 100; i += 1) {
    const value = await read();
    if (ready(value)) return value;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error('Never got there');
}

it('imports pasted messages once, tests the AI on the confirmed ones, and leaves them as they were', async () => {
  const ana = await api.account('ana');
  const paste = [...Array.from({ length: 15 }, (_, i) => bog('5.00', 'Corner Cafe', `${String(i + 1).padStart(2, '0')}.03.2026`)), bog('5.00', 'Corner Cafe', '15.03.2026'), 'Transfer to someone'].join('\n');
  const send = async (save: boolean) => (await api.call<BankImportResult>(ana, 'POST', '/spending/import', { text: paste, save })).body;
  expect(await send(false)).toMatchObject({ found: 16, already: 0, saved: 0, unread: [], skipped: 1 });
  expect((await api.call<SpendPayment[]>(ana, 'GET', '/spending/payments')).body).toHaveLength(0);
  expect(await send(true)).toMatchObject({ found: 16, saved: 16 });
  expect(await send(true)).toMatchObject({ found: 16, already: 16, saved: 0 });

  const line = async (label: string) => (await api.call<{ id: string }>(ana, 'POST', '/cashflow/expenses', { label, amountCents: 1000, currency: 'GEL', category: 'other', kind: 'recurring', recurrence: { cadence: 'daily', interval: 1, startDate: '2026-01-01' } })).body.id;
  const coffee = await line('Coffee');
  const gifts = await line('Gifts');
  const payments = (await api.call<SpendPayment[]>(ana, 'GET', '/spending/payments')).body.sort((a, b) => a.day.localeCompare(b.day) || a.id.localeCompare(b.id));
  expect(payments[0]).toMatchObject({ day: '2026-03-01', source: 'sms', amountCents: 500 });
  // The last one was something the AI cannot know.
  for (const [index, payment] of payments.entries()) {
    const decided = await api.call(ana, 'PUT', `/spending/payments/${payment.id}/decision?today=${TODAY}`, { kind: 'confirmed', allocations: [{ expenseId: index === 15 ? gifts : coffee, amountCents: 500 }] });
    expect(decided.status).toBe(200);
  }
  const before = (await api.call<SpendPayment[]>(ana, 'GET', '/spending/payments')).body;

  const view = async () => (await api.call<SpendSortView>(ana, 'GET', '/spending/sort-tests')).body;
  expect(await view()).toEqual({ payments: 6, available: true, tests: [] });
  let release = () => undefined as void;
  hold = new Promise((resolve) => (release = resolve));
  const started = await api.call<SpendSortView>(ana, 'POST', `/spending/sort-tests?today=${TODAY}`, { model: 'claude-opus-5-6' });
  expect(started.body.tests[0]).toMatchObject({ status: 'running', total: 6 });
  expect((await api.call(ana, 'POST', `/spending/sort-tests?today=${TODAY}`, { model: 'claude-haiku-5-5' })).status).toBe(409);

  // Stopped, then carried on: what was answered is kept and nothing is asked twice over.
  await until(async () => asked.length, (count) => count === 1);
  expect((await api.call<SpendSortView>(ana, 'POST', `/spending/sort-tests/${started.body.tests[0].id}/stop`)).body.tests[0].status).toBe('stopped');
  release();
  hold = undefined;
  await new Promise((resolve) => setTimeout(resolve, 200));
  await api.call(ana, 'POST', `/spending/sort-tests?today=${TODAY}`, { model: 'claude-opus-5-6' });
  const { tests } = await until(view, (now) => now.tests[0].status === 'done');
  expect(tests).toHaveLength(1);
  expect(tests[0]).toMatchObject({ done: 6, total: 6, costMicros: 4800, sameShop: { answered: 6, right: 5 } });
  expect(tests[0].levels.find((level) => level.atLeast === 90)).toEqual({ atLeast: 90, payments: 6, right: 5, close: 0 });
  expect(tests[0].cases.filter((each) => each.verdict === 'wrong')).toMatchObject([{ was: expect.stringContaining('Gifts'), said: expect.stringContaining('Coffee') }]);

  for (const task of asked) {
    expect(`${task.system}${task.prompt}`).not.toMatch(/1111|Card|ana|გადახდა/);
  }
  expect((await api.call<SpendPayment[]>(ana, 'GET', '/spending/payments')).body).toEqual(before);

  const ben = await api.account('ben');
  expect((await api.call(ben, 'POST', `/spending/sort-tests/${tests[0].id}/stop`)).status).toBe(404);
  expect((await api.call<SpendSortView>(ben, 'GET', '/spending/sort-tests')).body).toMatchObject({ payments: 0, tests: [] });
});
