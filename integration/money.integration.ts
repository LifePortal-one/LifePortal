/** Spec 065 through the real API and Mongo: balances, pots, the payday plan and the future. */
import type { Loan, LoanDetail, MoneyAccount, MoneyCoachView, MoneyOverview, MoneyReview, PaydayView, SavingsOverview, SavingsPot, SpendCategory, SpendPayment } from '@life-portal/shared-types';
import { AnthropicChat, type ChatTurn } from '../apps/api/src/ai/chat-providers';
import { MoneyModule } from '../apps/api/src/money/money.module';
import { MoneyReviewService } from '../apps/api/src/money/money-review';
import { AnthropicGuesser } from '../apps/api/src/nutrition/meal-guess';
import { NotificationsService } from '../apps/api/src/notifications/notifications.service';
import { CONFIG } from '../apps/api/src/config/configuration';
import { startApi, type TestApi } from './harness';

let api: TestApi;
beforeAll(async () => {
  api = await startApi();
  await api.db.collection('fx_rate_history').deleteMany({});
  await api.db.collection('fx_rate_history').insertOne({ base: 'GEL', points: [{ date: '2026-11-01', rates: { USD: 2.5, EUR: 3 } }] });
});
afterAll(() => api?.close());

type Person = Awaited<ReturnType<TestApi['account']>>;
const TODAY = '2026-12-10';
const q = `today=${TODAY}`;

async function person(name: string) {
  const who = await api.account(name);
  const { token } = (await api.call<{ token: string }>(who, 'POST', '/spending/tokens', { label: 'Phone', expiresAt: '2030-01-01' })).body;
  const text = async (raw: string, at: string) => (await api.call<{ status: string; paymentId: string }>(null, 'POST', '/spending/ingest', { source: 'notification', raw, at }, { 'x-ingest-token': token })).body;
  return { who, text };
}
const ok = async <T>(who: Person, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> => {
  const answer = await api.call<T>(who, method, path, body);
  if (answer.status >= 300) throw new Error(`${method} ${path}: ${answer.status} ${JSON.stringify(answer.body)}`);
  return answer.body;
};
const refused = async (person: Person, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body: unknown, status: number) => expect([path, (await api.call(person, method, path, body)).status]).toEqual([path, status]);
const payment = async (who: Person, id: string) => (await ok<SpendPayment[]>(who, 'GET', '/spending/payments')).find((each) => each.id === id) as SpendPayment;

it('divides a salary, and ticks off each move when its text arrives', async () => {
  const { who, text } = await person('ana');
  // A salary of 8,000, rent of 2,600, daily life of 77 a day, and a loan with 1,000 a month agreed.
  await ok(who, 'POST', '/cashflow/incomes', { label: 'Salary', amountCents: 800_000, currency: 'GEL', active: true, recurrence: { cadence: 'monthly', interval: 1, dayOfMonth: 7, startDate: '2026-01-07' } });
  const line = (label: string, amountCents: number, cadence: string, over = {}) => ({ label, amountCents, currency: 'GEL', category: 'food', kind: 'recurring', recurrence: { cadence, interval: 1, startDate: '2026-01-15', ...(cadence === 'monthly' ? { dayOfMonth: 15 } : {}) }, active: true, ...over });
  await ok(who, 'POST', '/cashflow/expenses', line('Rent', 260_000, 'monthly', { category: 'housing', settlement: 'manual' }));
  await ok(who, 'POST', '/cashflow/expenses', line('Food', 7_700, 'daily'));
  const loan = await ok<Loan>(who, 'POST', '/loans', { lender: 'Bank loan', principalCents: 500_000, currency: 'GEL', startDate: '2026-06-01', interestRate: 0.16 });
  await ok(who, 'POST', `/loans/${loan.id}/plans`, { kind: 'recurring', label: 'Monthly', amountCents: 100_000, currency: 'GEL', cadence: 'monthly', dayOfMonth: 8, createLinkedExpense: true });

  const main = await ok<MoneyAccount>(who, 'POST', '/money/accounts', { name: 'Main card', bank: 'tbc', role: 'spending', cards: ['1111'] });
  const savings = await ok<MoneyAccount>(who, 'POST', '/money/accounts', { name: 'My savings', bank: 'tbc', role: 'savings', figures: [{ currency: 'GEL', amountCents: 800_000 }] });
  const trip = await ok<SavingsPot>(who, 'POST', `/money/pots?${q}`, { name: 'Trip', targetCents: 350_000, by: '2027-05-01', startCents: 150_000 });
  const safety = await ok<SavingsPot>(who, 'POST', `/money/pots?${q}`, { name: 'Safety', targetMonths: 3, startCents: 600_000 });
  const plan = [{ id: 'a', to: 'debt', targetId: loan.id, give: 'agreed' }, { id: 'b', to: 'pot', targetId: trip.id, give: 'byDate' }, { id: 'c', to: 'pot', targetId: safety.id, give: 'fixed', cents: 80_000 }, { id: 'd', to: 'stocks', give: 'percent', pct: 10 }];
  const set = (await ok<{ payday: PaydayView }>(who, 'PUT', `/money/plan?${q}`, { lines: plan })).payday;
  // 31 days from 7 December: 2,387 of daily life, so 3,013 is left to divide.
  expect(set).toMatchObject({ from: '2026-12-07', until: '2027-01-07', arrived: false, incomeCents: 800_000, billsCents: 260_000, lifeCents: 238_700, shortCents: 0 });
  expect(set.parts.map((part) => part.cents)).toEqual([100_000, 40_000, 80_000, 30_100]);
  expect(set.leftCents).toBe(301_300 - 250_100);
  expect(set.steps.map((step) => [step.to, step.cents, step.done])).toEqual([['debt', 100_000, false], ['savings', 120_000, false], ['stocks', 30_100, false]]);

  // The salary arrives a little different, and is known for what it is.
  const salary = await text('Charicxva: 8100.00 GEL\nTBC CARD\n07/12/2026', '2026-12-07T10:00:00+04:00');
  expect((await payment(who, salary.paymentId)).move).toMatchObject({ to: 'salary', by: 'salary' });
  // To the loan: the same amount as one open move.
  const repaid = await text('Gadaricxva:\n1000.00 GEL\nTBC CARD\n08/12/2026', '2026-12-08T10:00:00+04:00');
  expect((await payment(who, repaid.paymentId)).move).toEqual({ to: 'debt', targetId: loan.id, by: 'plan' });
  const detail = async () => (await ok<{ loans: LoanDetail[] }>(who, 'GET', `/loans?${q}`)).loans.find((each) => each.loan.id === loan.id) as LoanDetail;
  expect((await detail()).remainingCents).toBe(400_000);
  // To savings: divided between the pots as the plan divides it.
  const saved = await text('Sakutar angarishebze gadaricxva:\n1200.00 GEL\n09/12/2026', '2026-12-09T10:00:00+04:00');
  expect((await payment(who, saved.paymentId)).move).toEqual({ to: 'savings', targetId: savings.id, by: 'plan' });
  const pots = async () => (await ok<SavingsOverview>(who, 'GET', `/money/savings?${q}`)).pots.map((pot) => pot.savedCents);
  expect(await pots()).toEqual([190_000, 680_000]);

  const payday = (await ok<{ payday: PaydayView }>(who, 'GET', `/money/payday?${q}`)).payday;
  expect(payday).toMatchObject({ arrived: true, incomeCents: 810_000 });
  // The parts are the same as before the moves: a pot filling up does not change its own plan.
  expect(payday.parts.slice(0, 3).map((part) => part.cents)).toEqual([100_000, 40_000, 80_000]);
  expect(payday.steps.map((step) => step.done)).toEqual([true, true, false]);

  // Another amount is asked about, with no guess invented, and an answer can be taken back.
  const odd = await text('Gadaricxva:\n55.00 GEL\nTBC CARD\n09/12/2026', '2026-12-09T10:00:00+04:00');
  expect((await payment(who, odd.paymentId)).move).toBeUndefined();
  const overview = async () => ok<MoneyOverview>(who, 'GET', `/money?${q}`);
  expect((await overview()).questions.map((each) => [each.payment.id, each.guess])).toEqual([[odd.paymentId, undefined]]);
  await ok(who, 'PUT', `/money/answers/${odd.paymentId}?${q}`, { to: 'debt', targetId: loan.id });
  expect((await detail()).remainingCents).toBe(394_500);
  // LP-621: the debt has it already, so it is a payment to the debt that takes nothing off.
  await ok(who, 'PUT', `/money/answers/${odd.paymentId}?${q}`, { to: 'debt', targetId: loan.id, counted: true });
  expect((await detail()).remainingCents).toBe(400_000);
  expect((await payment(who, odd.paymentId)).move).toEqual({ to: 'debt', targetId: loan.id, by: 'person' });
  expect((await api.call(who, 'PUT', `/money/answers/${odd.paymentId}?${q}`, { to: 'savings', counted: true })).status).toBe(400);
  await ok(who, 'PUT', `/money/answers/${odd.paymentId}?${q}`, { to: 'savings', pot: trip.id });
  expect((await detail()).remainingCents).toBe(400_000);
  expect(await pots()).toEqual([195_500, 680_000]);
  // Saying what it was for instead makes it spending, and takes it out of the pot again.
  await ok(who, 'PUT', `/spending/payments/${odd.paymentId}/decision?${q}`, { kind: 'sorted', parts: [{ newCategory: 'A gift' }] });
  expect((await payment(who, odd.paymentId)).move).toBeUndefined();
  expect(await pots()).toEqual([190_000, 680_000]);
  expect((await overview()).waiting).toBe(0);

  // A payment's text states the card's balance, and that is what there is to spend.
  await text('10.00GEL\n(*1111)\nCorner Cafe\nNashti: 4200.00GEL\n10/12/26 12:10', '2026-12-10T12:10:00+04:00');
  const now = await overview();
  expect(now).toMatchObject({ spendCents: 420_000, billsLeftCents: 260_000, owedCents: 400_000, nextSalary: '2027-01-07', daysLeft: 28 });
  expect(now.accounts.find((account) => account.id === main.id)?.balances).toMatchObject([{ currency: 'GEL', cents: 420_000, about: false, from: 'text' }]);
  // Daily life comes before what the plan still puts away.
  expect(now.freeCents + now.toPutAwayCents + now.billsLeftCents).toBe(now.spendCents);
  expect(now.toPutAwayCents).toBe(0);
  expect(now.worthInYearCents).toBeGreaterThan(now.worthCents);
  const future = async (more = '') => ok<{ now: { debtFree: string }; then: { debtFree: string; interestCents: number }; basis: string }>(who, 'GET', `/money/future?${q}${more}`);
  expect((await future()).now.debtFree).toBe('2027-05'); // four of 1,000, and the interest in a fifth
  expect((await future('&extra=200000')).then.debtFree).toBe('2027-02');

  // Deleting the payment takes back what it did.
  await api.call(who, 'DELETE', `/spending/payments/${saved.paymentId}`);
  expect(await pots()).toEqual([150_000, 600_000]);
});

it('keeps currencies and people apart, and refuses what does not add up', async () => {
  const { who, text } = await person('ben');
  const other = (await person('cat')).who;
  const card = await ok<MoneyAccount>(who, 'POST', '/money/accounts', { name: 'Card', bank: 'bog', role: 'spending', cards: ['3333'], figures: [{ currency: 'GEL', amountCents: 10_000 }, { currency: 'USD', amountCents: 20_000 }] });
  const overview = async () => ok<MoneyOverview>(who, 'GET', '/money');
  expect(await overview()).toMatchObject({ spendCents: 60_000, about: false, spendByCurrency: [{ currency: 'GEL', cents: 10_000 }, { currency: 'USD', cents: 20_000 }], waiting: 0 });
  const figure = await ok<MoneyAccount>(who, 'PUT', `/money/accounts/${card.id}/figure`, { currency: 'GEL', amountCents: 5_000 });
  expect(figure.figures).toHaveLength(2);
  expect((await overview()).spendCents).toBe(55_000);
  expect((await ok<{ payday: PaydayView | null }>(who, 'GET', '/money/payday')).payday).toBeNull();

  await refused(who, 'POST', '/money/accounts', { name: 'Again', role: 'spending', cards: ['3333'] }, 409);
  await refused(other, 'PUT', `/money/accounts/${card.id}/figure`, { currency: 'GEL', amountCents: 1 }, 404);
  await refused(other, 'DELETE', `/money/accounts/${card.id}`, undefined, 404);
  await refused(who, 'POST', '/money/accounts', { name: 'x', role: 'spending', cards: ['12345678'] }, 400);

  const pot = await ok<SavingsPot>(who, 'POST', '/money/pots', { name: 'House', currency: 'USD', startCents: 10_000 });
  await refused(other, 'PATCH', `/money/pots/${pot.id}`, { name: 'Mine' }, 404);
  await refused(other, 'PUT', '/money/plan', { lines: [{ id: 'a', to: 'pot', targetId: pot.id, give: 'rest' }] }, 404);
  await refused(who, 'POST', '/money/pots/move', { fromPotId: pot.id, amountCents: 30_000, currency: 'GEL' }, 400);
  await refused(who, 'POST', '/money/pots/move', { fromPotId: pot.id, toPotId: pot.id, amountCents: 1, currency: 'GEL' }, 400);
  await refused(who, 'POST', '/money/pots/move', { amountCents: 1, currency: 'GEL' }, 400);
  await ok(who, 'POST', '/money/pots/move', { fromPotId: pot.id, amountCents: 25_000, currency: 'GEL' });
  const trimmed = await ok<SavingsPot>(who, 'PATCH', `/money/pots/${pot.id}`, { targetCents: 50_000, by: '2027-06-01' });
  expect(trimmed).toMatchObject({ targetCents: 50_000, by: '2027-06-01' });
  const cleared = await ok<SavingsPot>(who, 'PATCH', `/money/pots/${pot.id}`, { by: null });
  expect(cleared).toMatchObject({ targetCents: 50_000 });
  expect(cleared.by).toBeUndefined();

  // The first move to savings makes the account; a sign-in code is noted, never kept.
  const today = new Date().toISOString();
  const sent = await text('გასავალი: GEL20.00\nGE00***0000GEL', today);
  await refused(other, 'PUT', `/money/answers/${sent.paymentId}`, { to: 'savings' }, 404);
  await refused(who, 'PUT', `/money/answers/${sent.paymentId}`, { to: 'salary' }, 400);
  await refused(who, 'PUT', `/money/answers/${sent.paymentId}`, { to: 'debt' }, 400);
  await ok(who, 'PUT', `/money/answers/${sent.paymentId}`, { to: 'savings', pot: 'none' });
  const savings = await ok<SavingsOverview>(who, 'GET', '/money/savings');
  expect(savings).toMatchObject({ totalCents: 2_000, looseCents: 2_000, questions: [] });
  expect((await overview()).accounts.find((account) => account.id === card.id)?.balances[0]).toMatchObject({ cents: 3_000, about: true });

  expect((await text('TBC SMS\nCode: 987654 for your investment account', today)).status).toBe('kept');
  const kept = await api.db.collection('bank_texts').find({ userId: who.id }).toArray();
  expect(kept).toHaveLength(1);
  expect(JSON.stringify(kept)).not.toContain('987654');
});

it('takes money back from savings, keeps own categories, and a plan keeps its currency', async () => {
  const { who, text } = await person('dato');
  await ok(who, 'POST', '/cashflow/incomes', { label: 'Salary', amountCents: 800_000, currency: 'GEL', active: true, recurrence: { cadence: 'monthly', interval: 1, dayOfMonth: 7, startDate: '2026-01-07' } });
  const at = '2026-12-09T00:00:00Z';
  await ok(who, 'POST', '/money/accounts', { name: 'Main card', bank: 'tbc', role: 'spending', cards: ['1111'] });
  await ok(who, 'POST', '/money/accounts', { name: 'My savings', bank: 'tbc', role: 'savings', figures: [{ currency: 'USD', amountCents: 100_000 }] });
  await api.db.collection('money_accounts').updateMany({ userId: who.id, role: 'savings' }, { $set: { 'figures.0.at': at } });
  const trip = await ok<SavingsPot>(who, 'POST', `/money/pots?${q}`, { name: 'Trip', currency: 'USD', startCents: 60_000 });
  await text('10.00GEL\n(*1111)\nCorner Cafe\nNashti: 5.00GEL\n09/12/26 12:10', '2026-12-09T12:10:00+04:00');
  const taken = await text('Sakutar angarishebze gadaricxva:\n200.00 USD\n10/12/2026', '2026-12-10T10:00:00+04:00');
  const answer = (body: object) => ok<SpendPayment>(who, 'PUT', `/money/answers/${taken.paymentId}?${q}`, body);
  const overview = () => ok<MoneyOverview>(who, 'GET', `/money?${q}`);
  const pot = async () => (await ok<SavingsOverview>(who, 'GET', `/money/savings?${q}`)).pots[0].savedCents;

  expect((await answer({ to: 'savings', back: true, short: true, pot: trip.id })).move).toMatchObject({ to: 'savings', back: true, short: true });
  const short = await overview();
  expect(short.overspent).toEqual({ cents: 50_000, from: '2026-12-07' });
  expect(short).toMatchObject({ spendCents: 50_500, savedCents: 200_000, waiting: 0 });
  expect(short.spendByCurrency).toEqual(expect.arrayContaining([{ currency: 'GEL', cents: 500 }, { currency: 'USD', cents: 20_000 }]));
  expect(await pot()).toBe(100_000);
  // As planned it is no overspending; a category of their own puts everything back.
  await answer({ to: 'savings', back: true, pot: trip.id });
  expect((await overview()).overspent).toBeUndefined();
  await answer({ to: 'own', label: ' For the trip ' });
  expect(await pot()).toBe(150_000);
  expect((await overview()).categories).toEqual({ own: ['For the trip'], in: [] });
  await refused(who, 'PUT', `/money/answers/${taken.paymentId}`, { to: 'savings', short: true }, 400);
  await refused(who, 'PUT', `/money/answers/${taken.paymentId}`, { to: 'debt', back: true }, 400);

  // 800 lari stay 800 lari when dollars are shown, and a lari text still ticks the move off.
  await ok(who, 'PUT', `/money/plan?${q}`, { lines: [{ id: 'a', to: 'pot', targetId: trip.id, give: 'fixed', cents: 80_000 }] });
  await ok(who, 'PUT', '/settings', { displayCurrency: 'USD' });
  const payday = async () => (await ok<{ payday: PaydayView }>(who, 'GET', `/money/payday?${q}`)).payday;
  expect(await payday()).toMatchObject({ currency: 'USD', parts: [{ cents: 32_000 }], steps: [{ done: false }] });
  const sent = await text('Sakutar angarishebze gadaricxva:\n800.00 GEL\n10/12/2026', '2026-12-10T11:00:00+04:00');
  expect((await payment(who, sent.paymentId)).move).toMatchObject({ to: 'savings', by: 'plan' });
  expect((await payday()).steps[0].done).toBe(true);
});

it('advises from the person’s figures, sends no names or cards, and changes nothing until a tap', async () => {
  const { who, text } = await person('coach');
  const other = (await person('other')).who;
  await ok(who, 'POST', '/cashflow/incomes', { label: 'Salary', amountCents: 500_000, currency: 'GEL', active: true, recurrence: { cadence: 'monthly', interval: 1, dayOfMonth: 7, startDate: '2026-01-07' } });
  await ok(who, 'POST', '/money/accounts', { name: 'Main card', bank: 'tbc', role: 'spending', cards: ['1111'] });
  await ok(who, 'POST', '/money/accounts', { name: 'My savings', role: 'savings', figures: [{ currency: 'GEL', amountCents: 300_000 }] });
  const safety = await ok<SavingsPot>(who, 'POST', `/money/pots?${q}`, { name: 'Safety', targetMonths: 3, startCents: 100_000 });
  await text('45.00GEL\n(*1111)\nCorner Market\nNashti: 1955.00GEL\n09/12/26 12:10', '2026-12-09T12:11:00+04:00');

  Object.assign(api.app.get(CONFIG), { anthropicApiKey: 'test-key' });
  const claude = api.app.select(MoneyModule).get(AnthropicChat, { strict: true });
  const turns: ChatTurn[] = [];
  const told: Record<string, string> = {};
  claude.turn = async (_model, turn, execute) => {
    turns.push(turn);
    told['spending'] = await execute('spending', { from: '2026-12-01', to: TODAY });
    told['backwards'] = await execute('spending', { from: TODAY, to: '2026-12-01' });
    told['ahead'] = await execute('look_ahead', { daily_life_a_month: null, extra_to_debts_a_month: null });
    told['tooMuch'] = await execute('propose_pot_move', { from_pot_id: safety.id, to_pot_id: null, amount: 5000, currency: 'GEL' });
    told['stranger'] = await execute('propose_plan', { lines: [{ to: 'pot', id: 'a'.repeat(24), how: 'rest', value: null, up_to_months: null }] });
    told['pot'] = await execute('propose_pot', { name: 'Phone', amount: 1500, currency: 'GEL', by: null });
    told['plan'] = await execute('propose_plan', { lines: [{ to: 'pot', id: safety.id, how: 'percent', value: 40, up_to_months: 1 }, { to: 'stocks', id: null, how: 'fixed', value: 300, up_to_months: null }] });
    return { text: 'Do **this**.', usage: { inputTokens: 10, outputTokens: 5, costMicros: 20 } };
  };

  expect((await api.call(who, 'POST', `/money/coach?${q}`, { text: 'Hello' })).status).toBe(403);
  expect(turns).toHaveLength(0);
  await ok(who, 'PUT', '/money/coach/consent', { given: true });
  await ok(who, 'POST', `/money/coach?${q}`, { text: 'What now?' });
  let view = await ok<MoneyCoachView>(who, 'GET', '/money/coach');
  for (let i = 0; i < 100 && view.thinking; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    view = await ok<MoneyCoachView>(who, 'GET', '/money/coach');
  }
  expect(view.messages.map(({ role, text: said }) => [role, said])).toEqual([['user', 'What now?'], ['assistant', 'Do **this**.']]);
  expect(turns[0].history).toEqual([{ role: 'user', text: 'What now?' }]);
  expect(turns[0].context).toMatch(/Main card \(spending\): .*1,955/);
  expect(turns[0].context).not.toMatch(/1111|Nashti|coach/i);
  expect(told['spending']).toMatch(/Corner Market .*45 \(1x\)|Corner Market .*45/);
  expect(told['backwards']).toMatch(/earlier first/);
  expect(told['ahead']).toMatch(/in 1 year/);
  expect(told['tooMuch']).toMatch(/holds only/);
  expect(told['stranger']).toMatch(/does not exist/);

  // Offered, not done.
  const pots = async () => (await ok<SavingsOverview>(who, 'GET', `/money/savings?${q}`)).pots.map((pot) => pot.name);
  const cards = view.messages[1].cards ?? [];
  expect(cards.map((card) => card.title)).toEqual(['New pot: Phone', 'Change the payday plan']);
  expect(await pots()).toEqual(['Safety']);
  const tap = (person_: Person, card: string) => api.call<MoneyCoachView>(person_, 'POST', `/money/coach/${view.messages[1].id}/cards/${card}?${q}`);
  expect((await tap(other, cards[0].id)).status).toBe(404);
  await Promise.all([tap(who, cards[0].id), tap(who, cards[0].id)]);
  expect(await pots()).toEqual(['Safety', 'Phone']);
  expect((await tap(who, cards[1].id)).body.messages[1].cards?.every((card) => card.doneAt)).toBe(true);
  const { payday } = await ok<{ payday: PaydayView }>(who, 'GET', `/money/payday?${q}`);
  expect(payday.plan.lines.map(({ to, give, pct, cents, upToMonths }) => ({ to, give, pct, cents, upToMonths }))).toEqual([{ to: 'pot', give: 'percent', pct: 40, upToMonths: 1 }, { to: 'stocks', give: 'fixed', cents: 30_000 }]);

  expect((await ok<MoneyCoachView>(other, 'GET', '/money/coach')).messages).toEqual([]);
  expect((await ok<MoneyCoachView>(who, 'DELETE', '/money/coach')).messages).toEqual([]);
}, 30_000);

it('sorts the day after a yes, counts nothing until approved, and reminds once at ten', async () => {
  const { who, text } = await person('evening');
  Object.assign(api.app.get(CONFIG), { anthropicApiKey: 'test-key' });
  for (const name of ['Food', 'Fun']) await ok(who, 'POST', '/spending/categories', { name });
  const pays = async (amount: string, shop: string, day: number, clock: string) => (await text(`${amount}GEL\n(*1111)\n${shop}\nNashti: 900.00GEL\n${String(day).padStart(2, '0')}/12/26 ${clock}`, `2026-12-${String(day).padStart(2, '0')}T${clock}:00+04:00`)).paymentId;
  const coffee = await pays('12.00', 'Corner Cafe', 10, '09:10');
  const kiosk = await pays('30.00', 'Kiosk', 10, '18:10');
  await pays('7.00', 'Old Shop', 9, '12:10');
  const prompts: string[] = [];
  const guesser = api.app.get(AnthropicGuesser, { strict: false });
  const models: string[] = [];
  guesser.ask = async (model, _photos, task) => {
    models.push(model.id);
    prompts.push(task.prompt);
    const usage = { inputTokens: 900, outputTokens: 60, costMicros: 100, ms: 5 };
    return { json: { shops: [...task.prompt.matchAll(/^(S\d+) ([^|]+) \|/gm)].map(([, shop, name]) => ({ shop, category: 'C1', confidence: name === 'Kiosk' ? 40 : 93, second: '' })) }, refused: false, usage };
  };
  const review = () => ok<MoneyReview>(who, 'GET', `/money/review?${q}`);
  const settled = async () => {
    for (let i = 0; i < 100; i += 1) {
      const view = await review();
      if (!view.sorting) return view;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error('Never sorted');
  };
  expect(await review()).toMatchObject({ available: true, allowed: false, sorting: false });
  await refused(who, 'POST', `/money/review/sort?${q}`, {}, 403);
  expect(prompts).toHaveLength(0);
  await ok(who, 'PUT', `/spending/sorting/allowed?${q}`, { allowed: true });
  const sorted = await settled();
  expect(models).toEqual(['claude-haiku-5-5']);
  expect(prompts[0]).not.toMatch(/1111|Nashti/);
  expect(sorted.rows.map(({ merchant, sorted: guess }) => [merchant, guess?.confidence])).toEqual([['Kiosk', 40], ['Corner Cafe', 93], ['Old Shop', 93]]);
  expect((await payment(who, coffee)).decision).toBeUndefined();
  // Sorted already, so nothing is asked again.
  await ok(who, 'POST', `/money/review/sort?${q}`, {});
  expect(prompts).toHaveLength(1);

  // The reminder: ten in the evening on their clock, once, and only while something waits.
  await api.db.collection('nutrition_profiles').updateOne({ userId: who.id }, { $set: { timeZone: 'Asia/Tbilisi' } }, { upsert: true });
  const sent: unknown[] = [];
  const notifications = api.app.get(NotificationsService, { strict: false });
  const remind = notifications.remind.bind(notifications);
  notifications.remind = async (input) => void (input.recipientId === who.id && sent.push(input));
  const evening = api.app.get(MoneyReviewService, { strict: false });
  await evening.remind(new Date('2026-12-10T17:00:00Z'));
  expect(sent).toEqual([]);
  await evening.remind(new Date('2026-12-10T18:00:00Z'));
  await evening.remind(new Date('2026-12-10T19:00:00Z'));
  expect(sent).toEqual([{ type: 'moneyReview', recipientId: who.id, targetId: '2026-12-10' }]);

  const after = await ok<MoneyReview>(who, 'POST', `/money/review/approve?${q}`, { ids: [coffee] });
  expect(after.rows.find((row) => row.id === coffee)?.sorted).toMatchObject({ by: 'person', parts: [{ cents: 1_200 }] });
  const stranger = (await person('stranger')).who;
  await refused(stranger, 'POST', `/money/review/approve?${q}`, { ids: [kiosk] }, 404);

  // The chat: the quick model when asked for, and a card that sorts two payments at once.
  const claude = api.app.select(MoneyModule).get(AnthropicChat, { strict: true });
  const told: string[] = [];
  claude.turn = async (model, _turn, execute) => {
    models.push(model.id);
    told.push(await execute('list_payments', { from: TODAY, to: TODAY }));
    told.push(await execute('propose_sorting', { payments: [{ id: kiosk, parts: [{ category: 'Food', amount: null }, { category: 'Fun', amount: null }], every_payment: false }] }));
    told.push(await execute('propose_sorting', { payments: [{ id: kiosk, parts: [{ category: 'Food', amount: null }, { category: 'Fun', amount: 20 }], every_payment: false }, { id: coffee, parts: [{ category: 'Gift', amount: null }], every_payment: true }] }));
    return { text: 'Here.', usage: { inputTokens: 10, outputTokens: 5, costMicros: 20 } };
  };
  await ok(who, 'PUT', '/money/coach/consent', { given: true });
  await refused(who, 'POST', `/money/coach?${q}`, { text: 'Hi', model: 'some-other-model' }, 400);
  await ok(who, 'POST', `/money/coach?${q}`, { text: 'Kiosk was food 10 and fun 20, the coffee a gift', model: 'claude-haiku-5-5' });
  let chat = await ok<MoneyCoachView>(who, 'GET', '/money/coach');
  for (let i = 0; i < 100 && chat.thinking; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    chat = await ok<MoneyCoachView>(who, 'GET', '/money/coach');
  }
  expect(models).toEqual(['claude-haiku-5-5', 'claude-haiku-5-5']);
  expect(told[0]).toContain(kiosk);
  expect(told[1]).toMatch(/amount above zero/);
  const [card] = chat.messages[1].cards ?? [];
  expect(card).toMatchObject({ title: 'What these 2 were for' });
  await ok(who, 'POST', `/money/coach/${chat.messages[1].id}/cards/${card.id}?${q}`);
  expect((await payment(who, kiosk)).sorted?.parts.map((part) => part.cents)).toEqual([1_000, 2_000]);
  const gift = (await ok<SpendCategory[]>(who, 'GET', '/spending/categories')).find((each) => each.name === 'Gift')?.id;
  expect((await payment(who, coffee)).sorted).toMatchObject({ by: 'person', parts: [{ categoryId: gift }] });
  // Each permission is its own.
  await ok(who, 'PUT', '/money/coach/consent', { given: false });
  expect((await review()).allowed).toBe(true);
  await ok(who, 'PUT', `/spending/sorting/allowed?${q}`, { allowed: false });
  expect((await review()).allowed).toBe(false);
  notifications.remind = remind;
}, 30_000);
