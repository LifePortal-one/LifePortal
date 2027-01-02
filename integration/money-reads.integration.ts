/**
 * LP-380: the money pages read each thing once, however many figures are made from it, and the
 * figures are what they were. Payments convert one by one, at their own day's rate.
 */
import { writeFileSync } from 'node:fs';
import { startApi, type Account, type TestApi } from './harness';

let api: TestApi;
beforeAll(async () => {
  api = await startApi();
});
afterAll(() => api?.close());

const today = '2026-12-10';
const day = (back: number) => new Date(Date.parse(today) - back * 86_400_000).toISOString().slice(0, 10);
const own = (commands: string[]) => commands.filter((command) => !command.endsWith('.createIndexes') && !/^(users|auth|feature|acc)/.test(command));

async function seed(who: Account) {
  const ok = async <T = { id: string }>(method: string, path: string, body: unknown) => {
    const answer = await api.call<T>(who, method, path, body);
    expect([path, answer.status < 300 ? 'ok' : answer.body]).toEqual([path, 'ok']);
    return answer.body;
  };
  await api.db.collection('fx_rate_history').insertOne({ base: 'GEL', fetchedAt: today, points: Array.from({ length: 120 }, (_, index) => ({ date: day(119 - index), rates: { USD: 2.6 + (index % 7) / 100, EUR: 3.1 } })) });
  await ok('POST', '/money/accounts', { name: 'Card', role: 'spending', figures: [{ currency: 'GEL', amountCents: 500_000 }] });
  const monthly = { cadence: 'monthly', interval: 1, startDate: day(100) };
  await ok('POST', '/cashflow/incomes', { label: 'Salary', amountCents: 300_000, currency: 'USD', recurrence: monthly });
  await ok('POST', '/cashflow/expenses', { label: 'Rent', amountCents: 120_000, currency: 'GEL', category: 'housing', kind: 'recurring', recurrence: monthly });
  await ok('POST', '/cashflow/expenses', { label: 'Lunch', amountCents: 2_000, currency: 'GEL', category: 'food', kind: 'recurring', recurrence: { cadence: 'daily', interval: 1, startDate: day(100) } });
  await ok('POST', '/items', { name: 'Old bike', askingPriceCents: 40_000, currency: 'USD', expectedPriceCents: 35_000 });
  await api.db.collection('stock_lots').insertOne({ userId: who.id, symbol: 'EPAM', quantity: 10, pricePerShareCents: 20_000, currency: 'USD', purchaseDate: day(90), createdAt: new Date(), updatedAt: new Date() });
  for (let index = 0; index < 3; index += 1) {
    const loan = await ok('POST', '/loans', { lender: `Lender ${index}`, principalCents: 1_000_000 + index, currency: index ? 'GEL' : 'USD', startDate: day(100), priority: index + 1, targetPayoffDate: '2027-06-01' });
    await ok('POST', `/loans/${loan.id}/payments`, { amountCents: 50_000 * (index + 1), date: day(20 + index) });
    await ok('POST', `/loans/${loan.id}/payments`, { amountCents: 10_000, date: day(10) });
    await ok('POST', `/loans/${loan.id}/plans?today=${today}`, { kind: 'recurring', label: 'Monthly', amountCents: 50_000 * (index + 1), cadence: 'monthly', dayOfMonth: 5, startDate: day(60), createLinkedExpense: true });
  }
  const payments = Array.from({ length: 200 }, (_, index) => ({
    userId: who.id,
    amountCents: 333 + index * 7,
    currency: index % 3 ? 'GEL' : 'USD',
    merchant: `Shop ${index % 9}`,
    at: `${day(index % 60)}T${String(index % 23).padStart(2, '0')}:15:00+04:00`,
    day: day(index % 60),
    direction: index % 20 === 1 ? 'in' : 'out',
    source: 'sms',
    status: index % 50 === 7 ? 'unparsed' : 'recorded',
    ...(index % 11 === 0 ? { notReallySpentCents: 100 } : {}),
    createdAt: new Date(),
    updatedAt: new Date(),
  }));
  await api.db.collection('spend_payments').insertMany(payments);
}

it('the same figures from a fraction of the reads', async () => {
  const who = await api.account('money-reads');
  await seed(who);
  const read = async (path: string) => {
    const { result, commands } = await api.counted(() => api.call<never>(who, 'GET', `${path}?today=${today}`));
    expect([path, result.status]).toEqual([path, 200]);
    return { body: result.body as Record<string, never>, cost: own(commands).length, commands };
  };
  const answers: Record<string, Awaited<ReturnType<typeof read>>> = {};
  for (const path of ['/cashflow', '/loans', '/money', '/money/spending', '/money/payday', '/spending/sorting']) answers[path] = await read(path);

  // To compare with another version of the code: the answers without ids and times of writing.
  if (process.env['MONEY_ANSWERS']) {
    const ids = new Map<string, string>();
    const plain = JSON.stringify(Object.fromEntries(Object.entries(answers).map(([path, { body }]) => [path, body])), null, 1)
      .replace(/\b[0-9a-f]{24}\b/g, (id) => ids.get(id) ?? ids.set(id, `id${ids.size}`).get(id)!)
      .replace(/"(createdAt|updatedAt)": "[^"]+"/g, '"$1": "…"');
    writeFileSync(process.env['MONEY_ANSWERS'], `${JSON.stringify(Object.fromEntries(Object.entries(answers).map(([path, { cost }]) => [path, cost])))}\n${plain}`);
    return;
  }
  const cost = (path: string) => answers[path].cost;
  expect(['/cashflow', cost('/cashflow') <= 6, answers['/cashflow'].commands]).toEqual(['/cashflow', true, expect.anything()]);
  expect(['/loans', cost('/loans') <= 12, answers['/loans'].commands]).toEqual(['/loans', true, expect.anything()]);
  // LP-618: one more, the person's projects.
  for (const path of ['/money', '/money/spending', '/money/payday', '/spending/sorting']) expect([path, cost(path) <= 24, answers[path].commands]).toEqual([path, true, expect.anything()]);

  // Three loans, each with its own payments and the repayment the cash flow owns.
  const loans = answers['/loans'].body as unknown as { loan: { lender: string; principalCents: number }; payments: unknown[]; plans: unknown[]; paidCents: number; remainingCents: number }[];
  const list = Array.isArray(loans) ? loans : (loans as unknown as { loans: typeof loans }).loans;
  expect(list.map((each) => [each.loan.lender, each.payments.length, each.plans.length, each.paidCents, each.loan.principalCents - each.remainingCents])).toEqual([0, 1, 2].map((index) => [`Lender ${index}`, 2, 1, 50_000 * (index + 1) + 10_000, 50_000 * (index + 1) + 10_000]));
});

it('the list of every payment comes a few days at a time', async () => {
  const who = await api.account('money-days');
  await api.db.collection('spend_payments').insertMany([0, 0, 3, 9, 30].map((back, index) => ({ userId: who.id, amountCents: 100 + index, currency: 'GEL', at: `${day(back)}T1${index}:00:00+04:00`, day: day(back), direction: 'out', source: 'sms', status: 'recorded', createdAt: new Date(), updatedAt: new Date() })));
  const days = async (query: string) => (await api.call<{ day: string }[]>(who, 'GET', `/spending/payments${query}`)).body.map((payment) => payment.day);
  expect(await days('?days=2')).toEqual([day(0), day(0), day(3)]);
  expect(await days('?days=15')).toEqual(await days(''));
  expect(await days('')).toHaveLength(5);
});

it('a day with only a message that could not be read is not one of the days asked for', async () => {
  const who = await api.account('money-unread');
  const row = (back: number, status: string) => ({ userId: who.id, amountCents: status === 'unparsed' ? 0 : 100, currency: 'GEL', at: `${day(back)}T10:00:00+04:00`, day: day(back), direction: 'out', source: 'sms', status, createdAt: new Date(), updatedAt: new Date() });
  await api.db.collection('spend_payments').insertMany([row(0, 'unparsed'), row(2, 'unparsed'), ...[1, 3, 4, 5].map((back) => row(back, 'recorded'))]);
  const shown = (await api.call<{ day: string; status: string }[]>(who, 'GET', '/spending/payments?days=3')).body.filter((payment) => payment.status !== 'unparsed');
  expect(shown.map((payment) => payment.day)).toEqual([day(1), day(3), day(4)]);
});
