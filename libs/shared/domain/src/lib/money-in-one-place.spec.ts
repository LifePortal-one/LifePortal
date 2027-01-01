import type { FxContext, IncomeSource, MoneyAccount, PlanLine, PlanStep, SpendPayment } from '@life-portal/shared-types';
import { accountBalances, accountOf, movedAt, unknownCards } from './money-accounts';
import { cameIn, overspentCents, usedCategories, guessMove, isInvestmentSignIn, isShareOrder, needsAnswer, settledStep, type GuessContext } from './money-moves';
import { averageLife, lineKind, payPeriod, paydaysUntil, projectFuture, salaryFor, splitPayday, startingPlan, usualSplit, type PlanDebt, type PlanPot } from './money-plan';

/** 2.6 lari to the dollar, 3 to the euro. */
const fxOn = (_day: string, into: string): FxContext => ({
  displayCurrency: into as never,
  rates: into === 'GEL' ? { USD_GEL: 2.6, EUR_GEL: 3, TRY_GEL: 0.05 } : into === 'USD' ? { GEL_USD: 1 / 2.6 } : {},
});
const account = (id: string, over: Partial<MoneyAccount> = {}): MoneyAccount => ({ id, userId: 'u', name: id, bank: 'tbc', role: 'spending', cards: [], figures: [], createdAt: '2026-12-01T00:00:00Z', updatedAt: '', ...over });
let next = 0;
const pay = (amountCents: number, over: Partial<SpendPayment> = {}): SpendPayment => ({ id: `p${(next += 1)}`, userId: 'u', amountCents, currency: 'GEL', at: '2026-12-10T12:00:00', day: '2026-12-10', direction: 'out', source: 'sms', bank: 'tbc', status: 'recorded', createdAt: '', updatedAt: '', ...over });
const balances = (accounts: MoneyAccount[], payments: SpendPayment[], id = accounts[0].id) => accountBalances(accounts, payments, fxOn).get(id)?.map(({ currency, cents, about }) => [currency, cents, about]);

describe('which account a movement touched', () => {
  const main = account('main', { cards: ['1111'] });
  const second = account('second', { cards: ['2222'], figures: [{ currency: 'USD', amountCents: 1, at: '2026-12-01T00:00:00Z' }] });
  it('goes by the card, then by the bank’s only spending account', () => {
    expect(accountOf(pay(1, { cardLast4: '2222' }), [main, second]).account?.id).toBe('second');
    expect(accountOf(pay(1, { kind: 'transfer' }), [main]).account?.id).toBe('main');
    expect(accountOf(pay(1, { kind: 'transfer', currency: 'USD' }), [main, second]).account?.id).toBe('second');
    expect(accountOf(pay(1, { kind: 'transfer' }), [main, second])).toEqual({ ask: true });
    expect(accountOf(pay(1, { kind: 'transfer', accountId: 'main' }), [main, second]).account?.id).toBe('main');
    expect(accountOf(pay(1, { cardLast4: '9999' }), [main, second]).account).toBeUndefined();
    expect(accountOf(pay(1, { bank: undefined }), [main])).toEqual({});
  });
  it('names each unknown card once', () => {
    expect(unknownCards([main], [pay(1, { cardLast4: '4444' }), pay(1, { cardLast4: '4444' }), pay(1, { cardLast4: '1111' }), pay(1, { cardLast4: '5555', day: '2026-01-01' })], '2026-11-01')).toEqual([{ last4: '4444', bank: 'tbc' }]);
  });
});

describe('money back from savings (LP-602)', () => {
  const main = account('main', { figures: [{ currency: 'GEL', amountCents: 10_000, at: '2026-12-10T00:00:00Z' }] });
  const saved = account('saved', { role: 'savings', figures: [{ currency: 'GEL', amountCents: 90_000, at: '2026-12-10T00:00:00Z' }] });
  const back = (over: Partial<SpendPayment> = {}) => pay(20_000, { kind: 'own', move: { to: 'savings', targetId: 'saved', by: 'person', back: true, short: true }, ...over });
  it('leaves savings and reaches the card, where the same text without it goes the other way', () => {
    expect(cameIn(back())).toBe(true);
    expect([balances([main, saved], [back()]), balances([main, saved], [back()], 'saved')]).toEqual([[['GEL', 30_000, false]], [['GEL', 70_000, false]]]);
    const there = back({ move: { to: 'savings', targetId: 'saved', by: 'person' } });
    expect([balances([main, saved], [there]), balances([main, saved], [there], 'saved')]).toEqual([[['GEL', -10_000, false]], [['GEL', 110_000, false]]]);
  });
  it('is overspending only when money ran out, within the days asked, at its own day’s rate', () => {
    const planned = back({ move: { to: 'savings', by: 'person', back: true } });
    const rows = [back(), planned, back({ day: '2026-11-30' }), back({ currency: 'USD', amountCents: 1_000 })];
    expect(overspentCents(rows, '2026-12-01', '2026-12-31', (day) => fxOn(day, 'GEL'))).toBe(22_600);
  });
  it('is never guessed: each time has its own reason', () => {
    const context = { steps: [], currency: 'GEL', accounts: [main, saved], answered: [back()], shareDays: [], debts: [] };
    expect(guessMove(pay(20_000, { kind: 'own' }), context)).toBeUndefined();
    expect(guessMove(pay(7_000, { kind: 'own' }), context)).toBeUndefined();
  });
});

it('lists the person’s own categories once each, the newest first (LP-603)', () => {
  const spent = (purpose: string, day: string, over = {}) => pay(1, { day, decision: { kind: 'custom', purpose, decidedAt: day, ...over } });
  expect(usedCategories([spent('Gifts', '2026-12-01'), spent('gifts', '2026-12-05'), spent('Vase', '2026-12-03'), spent('Budgeted', '2026-12-04', { promotedToExpenseId: 'e' }), pay(1, { kind: 'own', move: { to: 'own', by: 'person', label: 'For the trip' } }), pay(1, { kind: 'transfer', direction: 'in', move: { to: 'income', by: 'person', label: 'Sold a bike' } })])).toEqual({ spent: ['gifts', 'Vase'], own: ['For the trip'], in: ['Sold a bike'] });
});

describe('two cards on one account (LP-601)', () => {
  const at = (hour: number, cardLast4: string, cents: number, left: number, over: Partial<SpendPayment> = {}) =>
    pay(cents, { cardLast4, at: `2026-12-10T${hour}:00:00`, reportedBalanceCents: left, reportedBalanceCurrency: 'GEL', ...over });
  const same = (rows: SpendPayment[], accounts: MoneyAccount[] = []) => unknownCards(accounts, rows, '2026-11-01').map(({ last4, sameAs }) => [last4, sameAs]);
  it('are told by a balance that runs on from one card to the other, in any order of the rows', () => {
    expect(same([at(12, '5555', 500, 9_500), at(10, '4444', 1_000, 10_000)])).toEqual([['5555', ['4444']], ['4444', ['5555']]]);
    expect(same([at(10, '1111', 1_000, 10_000), at(12, '5555', 500, 9_500)], [account('main', { cards: ['1111'] })])).toEqual([['5555', ['1111']]]);
  });
  it('join a third through either, and money in counts up', () => {
    expect(same([at(10, '4444', 1_000, 10_000), at(11, '5555', 500, 9_500), at(12, '6666', 2_000, 11_500, { direction: 'in' })])[0]).toEqual(['4444', ['5555', '6666']]);
  });
  it('are not guessed when the balances do not meet, or belong to other banks or currencies', () => {
    expect(same([at(10, '4444', 1_000, 10_000), at(12, '5555', 500, 70_000)])).toEqual([['4444', undefined], ['5555', undefined]]);
    expect(same([at(10, '4444', 1_000, 10_000), at(12, '5555', 500, 9_500, { bank: 'bog' })])[1]).toEqual(['5555', undefined]);
    expect(same([at(10, '4444', 1_000, 10_000), at(12, '5555', 500, 9_500, { currency: 'USD' })])[1]).toEqual(['5555', undefined]);
  });
});

describe('what an account holds', () => {
  const main = account('main', { cards: ['1111'] });
  const stated = pay(1_000, { cardLast4: '1111', reportedBalanceCents: 50_000, reportedBalanceCurrency: 'GEL' });
  it('takes the last text’s balance and the movements after it', () => {
    expect(balances([main], [pay(7_777, { cardLast4: '1111', at: '2026-12-09T10:00:00', day: '2026-12-09' }), stated])).toEqual([['GEL', 50_000, false]]);
    const later = pay(20_000, { kind: 'transfer', at: '2026-12-11', day: '2026-12-11', rawReceivedAt: '2026-12-11T08:00:00Z' });
    expect(balances([main], [stated, later])).toEqual([['GEL', 30_000, false]]);
    expect(balances([main], [stated, { ...later, direction: 'in' }])).toEqual([['GEL', 70_000, false]]);
  });
  it('a typed figure after the text wins, and one typed earlier does not', () => {
    expect(balances([{ ...main, figures: [{ currency: 'GEL', amountCents: 9_000, at: '2026-12-10T12:00:00Z' }] }], [stated])).toEqual([['GEL', 9_000, false]]);
    expect(balances([{ ...main, figures: [{ currency: 'GEL', amountCents: 9_000, at: '2026-12-10T07:00:00Z' }] }], [stated])).toEqual([['GEL', 50_000, false]]);
  });
  it('keeps currencies apart, and an exchange moves between them', () => {
    const exchange = pay(26_000, { kind: 'exchange', exchangedCents: 10_000, exchangedCurrency: 'USD', at: '2026-12-11', day: '2026-12-11' });
    expect(balances([main], [stated, exchange])).toEqual([['GEL', 24_000, false], ['USD', 10_000, true]]);
  });
  it('a foreign price comes out of the card’s own currency, about', () => {
    expect(balances([main], [stated, pay(1_000, { cardLast4: '1111', currency: 'USD', at: '2026-12-11T10:00:00', day: '2026-12-11' })])).toEqual([['GEL', 47_400, true]]);
  });
  it('a Bank of Georgia card is about once something moved', () => {
    const bog = account('bog', { bank: 'bog', cards: ['3333'], figures: [{ currency: 'GEL', amountCents: 10_000, at: '2026-12-10T05:00:00Z' }] });
    expect(balances([bog], [])).toEqual([['GEL', 10_000, false]]);
    expect(balances([bog], [pay(400, { bank: 'bog', cardLast4: '3333', at: '2026-12-10', rawReceivedAt: '2026-12-10T09:00:00Z' })])).toEqual([['GEL', 9_600, true]]);
    // No clock and no arrival (an imported text): the figure typed that day already includes it.
    expect(balances([bog], [pay(400, { bank: 'bog', cardLast4: '3333', at: '2026-12-10' })])).toEqual([['GEL', 10_000, false]]);
  });
  it('money moved to savings leaves one account and reaches the other', () => {
    const savings = account('savings', { role: 'savings', figures: [{ currency: 'GEL', amountCents: 100_000, at: '2026-12-09T00:00:00Z' }] });
    const own = pay(30_000, { kind: 'own', at: '2026-12-11', day: '2026-12-11' });
    expect(balances([main, savings], [stated, own])).toEqual([['GEL', 50_000, true]]);
    const said = { ...own, move: { to: 'savings' as const, targetId: 'savings', by: 'person' as const } };
    expect(balances([main, savings], [stated, said])).toEqual([['GEL', 20_000, false]]);
    expect(balances([main, savings], [stated, said], 'savings')).toEqual([['GEL', 130_000, false]]);
    expect(balances([main, savings], [stated, { ...said, direction: 'in' }], 'savings')).toEqual([['GEL', 70_000, false]]);
  });
  it('savings nobody gave a figure for hold at least what was sent there, even before the account was added', () => {
    const pot = account('pot', { role: 'savings', createdAt: '2026-12-20T00:00:00Z' });
    const sent = pay(2_000, { kind: 'transfer', move: { to: 'savings', targetId: 'pot', by: 'person' } });
    expect(balances([pot], [sent])).toEqual([['GEL', 2_000, true]]);
    expect(balances([{ ...pot, figures: [{ currency: 'GEL', amountCents: 9_000, at: '2026-12-20T00:00:00Z' }] }], [sent])).toEqual([['GEL', 9_000, false]]);
  });
  describe('with lari and dollars on one card, where the text says what both are worth (LP-611)', () => {
    const text = (hour: number, cents: number, currency: 'GEL' | 'USD', left: number) => pay(cents, { cardLast4: '1111', currency, at: `2026-12-10T${hour}:00:00`, reportedBalanceCents: left, reportedBalanceCurrency: 'GEL' });
    const dollars = pay(10_000, { kind: 'transfer', direction: 'in', currency: 'USD', at: '2026-12-10', rawReceivedAt: '2026-12-10T09:00:00Z' });
    // 20 lari, then 100 dollars at 13:00, and the bank buys a dollar for 2.55 where the official rate is 2.6.
    const before = text(12, 500, 'GEL', 2_000);
    it('takes dollars from the dollars, and the sum is not lari', () => {
      expect(balances([main], [before, dollars, text(14, 1_000, 'USD', 2_000 + 9_000 * 2.55)])).toEqual([['GEL', 2_000, false], ['USD', 9_000, false]]);
    });
    it('pays what lari do not cover from the dollars, at the rate the text gives away, rounded up (LP-612)', () => {
      // 30 lari short at 2.55 is $11.7647: $11.77 goes, and the $88.23 left are the whole balance.
      const short = text(14, 5_000, 'GEL', Math.round(8_823 * 2.55));
      expect(balances([main], [before, dollars, short])).toEqual([['GEL', 0, false], ['USD', 8_823, false]]);
      // The next one with nothing but dollars left: 10 lari is $3.9216.
      expect(balances([main], [before, dollars, short, text(15, 1_000, 'GEL', Math.round(8_430 * 2.55))])).toEqual([['GEL', 0, false], ['USD', 8_430, false]]);
      // A whole cent stays itself: 25.50 lari is exactly $10.
      expect(balances([main], [before, dollars, text(14, 4_550, 'GEL', 9_000 * 2.55)])).toEqual([['GEL', 0, false], ['USD', 9_000, false]]);
    });
    it('reads what a price in lira took from how far the balance fell, and says about without one (LP-614)', () => {
      // 1,000 lira are 50 lari officially; the bank took 51.20.
      const lira = (hour: number, left?: number) => pay(100_000, { cardLast4: '1111', currency: 'TRY', at: `2026-12-10T${hour}:00:00`, ...(left === undefined ? {} : { reportedBalanceCents: left, reportedBalanceCurrency: 'GEL' as const }) });
      const lari = text(12, 500, 'GEL', 20_000);
      expect(balances([main], [lari, lira(13, 14_880)])).toEqual([['GEL', 14_880, false]]);
      expect(balances([main], [lari, lira(13)])).toEqual([['GEL', 15_000, true]]);
      // With dollars on the card too, the lari are still exact: 200 - 51.20, and the dollars untouched.
      expect(balances([main], [lari, dollars, text(14, 1_000, 'GEL', 19_000 + 10_000 * 2.55), lira(15, 13_880 + 10_000 * 2.55)])).toEqual([['GEL', 13_880, false], ['USD', 10_000, false]]);
    });
    it('takes what lari do not cover from dollars, and from euros when the dollars do not reach (LP-614)', () => {
      const few = pay(500, { kind: 'transfer', direction: 'in', currency: 'USD', at: '2026-12-10', rawReceivedAt: '2026-12-10T09:00:00Z' });
      const euros = pay(10_000, { kind: 'transfer', direction: 'in', currency: 'EUR', at: '2026-12-10', rawReceivedAt: '2026-12-10T09:01:00Z' });
      const price = pay(5_000, { cardLast4: '1111', at: '2026-12-10T15:00:00' });
      const left = balances([main], [before, few, euros, price]);
      expect(left?.[0]).toEqual(['GEL', 0, true]);
      expect(left?.[1][1]).toBeLessThan(9_000);
      expect(left?.[2]).toEqual(['USD', 500, expect.any(Boolean)]);
    });
    it('uses the last known rate, about, when the text says no balance', () => {
      const known = text(14, 1_000, 'USD', 2_000 + 9_000 * 2.55);
      const silent = pay(4_550, { cardLast4: '1111', at: '2026-12-10T15:00:00' });
      expect(balances([main], [before, dollars, known, silent])).toEqual([['GEL', 0, true], ['USD', 8_000, true]]);
    });
    it('leaves lari below zero after a transfer, or when the dollars do not reach', () => {
      const sent = pay(5_000, { kind: 'transfer', at: '2026-12-10', rawReceivedAt: '2026-12-10T10:00:00Z' });
      expect(balances([main], [before, dollars, sent])).toEqual([['GEL', -3_000, false], ['USD', 10_000, true]]);
      const exchange = pay(2_000, { kind: 'exchange', currency: 'USD', exchangedCents: 5_100, exchangedCurrency: 'GEL', at: '2026-12-10', rawReceivedAt: '2026-12-10T10:05:00Z' });
      expect(balances([main], [before, dollars, sent, exchange])).toEqual([['GEL', 2_100, false], ['USD', 8_000, true]]);
      expect(balances([main], [before, dollars, pay(90_000, { cardLast4: '1111', at: '2026-12-10T15:00:00' })])).toEqual([['GEL', -88_000, false], ['USD', 10_000, true]]);
    });
    it('takes a dollar price from lari when there are too few dollars', () => {
      const rich = text(12, 500, 'GEL', 50_000);
      expect(balances([main], [rich, dollars, text(14, 11_000, 'USD', 50_000 - 28_600 + 25_500)])).toEqual([['GEL', 21_400, true], ['USD', 10_000, false]]);
    });
    it('believes the text when something was missed', () => {
      expect(balances([main], [before, dollars, text(14, 500, 'GEL', 90_000)])).toEqual([['GEL', 64_000, true], ['USD', 10_000, true]]);
    });
    it('takes dollars typed after a text out of its sum, unless lari were typed too', () => {
      const figure = (currency: 'GEL' | 'USD', amountCents: number) => ({ currency, amountCents, at: '2026-12-10T12:00:00Z' });
      const sum = text(12, 500, 'GEL', 50_000);
      expect(balances([{ ...main, figures: [figure('USD', 10_000)] }], [sum])).toEqual([['GEL', 24_000, true], ['USD', 10_000, false]]);
      expect(balances([{ ...main, figures: [figure('USD', 10_000), figure('GEL', 700)] }], [sum])).toEqual([['GEL', 700, false], ['USD', 10_000, false]]);
    });
  });
  it('reads the bank’s clock as Georgia’s', () => {
    expect(movedAt(pay(1))).toBe(Date.parse('2026-12-10T08:00:00Z'));
    expect(movedAt(pay(1, { at: '2026-12-10', rawReceivedAt: '2026-12-15T08:00:00Z' }))).toBe(Date.parse('2026-12-10T19:59:59Z'));
  });
});

const month = { payday: '2026-12-07', incomeCents: 800_000, billsCents: 260_000, lifeCents: 240_000, monthCents: 500_000 };
const line = (id: string, to: PlanLine['to'], give: PlanLine['give'], over: Partial<PlanLine> = {}): PlanLine => ({ id, to, give, ...over });
const trip: PlanPot = { id: 'trip', name: 'Trip', savedCents: 150_000, targetCents: 350_000, by: '2027-05-01' };
const safety: PlanPot = { id: 'safe', name: 'Safety', savedCents: 450_000, targetMonths: 3 };
const house: PlanPot = { id: 'house', name: 'House', savedCents: 0 };
const loan: PlanDebt = { id: 'loan', name: 'Loan', leftCents: 500_000, rate: 0.16, agreedCents: 100_000 };
const split = (lines: PlanLine[], over = {}) => splitPayday({ ...month, lines, pots: [trip, safety, house], debts: [loan], ...over });
const cents = (result: ReturnType<typeof splitPayday>) => result.parts.map((part) => part.cents);

describe('dividing a salary', () => {
  it('fills the lines in order and adds up', () => {
    const result = split([line('1', 'debt', 'agreed', { targetId: 'loan' }), line('2', 'pot', 'byDate', { targetId: 'trip' }), line('3', 'pot', 'fixed', { targetId: 'safe', cents: 80_000 }), line('4', 'stocks', 'percent', { pct: 10 }), line('5', 'pot', 'rest', { targetId: 'house' })]);
    // Five paydays from 7 December to 1 May: 2,000 ₾ in five.
    expect(cents(result)).toEqual([100_000, 40_000, 80_000, 30_000, 50_000]);
    expect(result).toMatchObject({ leftCents: 0, shortCents: 0 });
  });
  it('a full line passes the rest on, across lines for the same pot', () => {
    const lines = [line('1', 'pot', 'rest', { targetId: 'safe', upToMonths: 1 }), line('2', 'debt', 'rest', { targetId: 'loan' })];
    expect(cents(split(lines))).toEqual([50_000, 250_000]);
    expect(cents(split([line('1', 'pot', 'fixed', { targetId: 'trip', cents: 150_000 }), line('2', 'pot', 'rest', { targetId: 'trip' })]))).toEqual([150_000, 50_000]);
    expect(split([line('1', 'pot', 'fixed', { targetId: 'trip', cents: 999_900 })], { incomeCents: 1_800_000 })).toMatchObject({ leftCents: 1_100_000, parts: [{ cents: 200_000 }] });
  });
  it('says what is missing when life costs more than the salary, and gives nothing', () => {
    expect(split([line('1', 'stocks', 'fixed', { cents: 10_000 })], { incomeCents: 450_000 })).toMatchObject({ shortCents: 50_000, leftCents: 0, parts: [{ cents: 0 }] });
  });
  it('a line whose pot or debt is gone gets nothing', () => expect(cents(split([line('1', 'pot', 'rest', { targetId: 'gone' })]))).toEqual([0]));
  it('always adds up, whatever the amounts', () => {
    const lines = startingPlan([trip, safety, house], [loan]);
    for (let income = 0; income < 1_500_000; income += 33_333) {
      const result = split(lines, { incomeCents: income });
      const given = cents(result).reduce((sum, each) => sum + each, 0);
      expect(given + result.leftCents + month.billsCents + month.lifeCents - result.shortCents).toBe(income);
      expect(Math.min(...cents(result), result.leftCents)).toBeGreaterThanOrEqual(0);
    }
  });
  it('counts paydays up to the day', () => {
    expect(paydaysUntil('2026-12-07', '2027-05-01')).toBe(5);
    expect(paydaysUntil('2026-12-07', '2026-01-01')).toBe(1);
  });
});

it('starts with what was agreed, a month of safety, dear debts, dates, then the rest', () => {
  const free: PlanDebt = { id: 'friend', name: 'Friend', leftCents: 100_000, rate: 0, agreedCents: 20_000 };
  expect(startingPlan([house, trip, safety], [free, loan]).map((each) => `${each.targetId ?? each.to} ${each.give}${each.upToMonths ?? ''}`)).toEqual(['friend agreed', 'loan agreed', 'safe rest1', 'loan rest', 'trip byDate', 'safe rest', 'stocks percent', 'house rest']);
  expect(startingPlan([], [{ ...loan, leftCents: 0 }]).map((each) => each.to)).toEqual(['stocks']);
});

it('divides a move to savings as the plan would, to the last cent', () => {
  expect(usualSplit(10_000, [{ potId: 'a', cents: 1 }, { potId: 'b', cents: 1 }, { potId: 'a', cents: 1 }])).toEqual([{ potId: 'a', cents: 6_667 }, { potId: 'b', cents: 3_333 }]);
  expect(usualSplit(10_000, [{ potId: 'a', cents: 0 }])).toEqual([]);
});

describe('income and what life costs', () => {
  const salary: IncomeSource = { id: 'job', userId: 'u', label: 'Salary', amountCents: 300_000, currency: 'USD', active: true, recurrence: { cadence: 'monthly', interval: 1, dayOfMonth: 7, startDate: '2025-01-07' }, createdAt: '', updatedAt: '' };
  const into = (currency: string) => fxOn('', currency);
  it('knows a salary by its day and about its amount', () => {
    const arrives = pay(290_000, { direction: 'in', kind: 'transfer', currency: 'USD', day: '2026-12-04' });
    expect(salaryFor(arrives, [salary], into)?.id).toBe('job');
    expect(salaryFor({ ...arrives, currency: 'GEL', amountCents: 780_000 }, [salary], into)?.id).toBe('job');
    expect(salaryFor({ ...arrives, amountCents: 200_000 }, [salary], into)).toBeUndefined();
    expect(salaryFor({ ...arrives, day: '2026-12-20' }, [salary], into)).toBeUndefined();
    expect(salaryFor({ ...arrives, direction: 'out' }, [salary], into)).toBeUndefined();
  });
  it('runs from the salary to the next one', () => {
    expect(payPeriod(salary, [], '2026-12-20')).toEqual({ from: '2026-12-07', until: '2027-01-07', arrived: false });
    expect(payPeriod(salary, ['2026-12-04'], '2026-12-05')).toEqual({ from: '2026-12-04', until: '2027-01-07', arrived: true });
    expect(payPeriod(salary, ['2026-12-04'], '2026-12-20')).toEqual({ from: '2026-12-04', until: '2027-01-07', arrived: true });
    // Last month's arrival does not stand for this month's.
    expect(payPeriod(salary, ['2026-11-06'], '2026-12-20')).toEqual({ from: '2026-12-07', until: '2027-01-07', arrived: false });
    expect(payPeriod(salary, ['2026-12-09'], '2026-12-20')).toEqual({ from: '2026-12-09', until: '2027-01-07', arrived: true });
  });
  it('tells bills, daily life and the plan’s own lines apart', () => {
    const recurrence = { cadence: 'monthly' as const, interval: 1, startDate: '2026-01-01' };
    expect(lineKind({ category: 'food', kind: 'recurring', recurrence })).toBe('life');
    expect(lineKind({ category: 'food', kind: 'recurring', recurrence, settlement: 'manual' })).toBe('bill');
    expect(lineKind({ category: 'housing', kind: 'recurring', recurrence })).toBe('bill');
    expect(lineKind({ category: 'personal', kind: 'one_off' })).toBe('bill');
    expect(lineKind({ category: 'other', kind: 'recurring', recurrence, linkedLoanId: 'l', settlement: 'manual' })).toBe('plan');
  });
  it('averages what was spent, without bills, moves and money paid back', () => {
    const on = (day: string, amount: number, over = {}) => pay(amount, { day, ...over });
    const rows = [on('2026-11-10', 50_000), on('2026-11-20', 20_000, { notReallySpentCents: 10_000 }), on('2026-11-25', 90_000, { kind: 'transfer' }), on('2026-11-26', 30_000, { decision: { kind: 'confirmed', decidedAt: '', allocations: [{ expenseId: 'rent', amountCents: 25_000 }] } }), on('2026-11-27', 1_000, { currency: 'USD' })];
    // 676 ₾ over 30 days.
    expect(averageLife(rows, new Set(['rent']), '2026-12-10', (day) => fxOn(day, 'GEL'))).toBe(Math.round((67_600 / 30) * (365.25 / 12)));
    expect(averageLife([on('2026-12-01', 5_000)], new Set(), '2026-12-10', (day) => fxOn(day, 'GEL'))).toBeUndefined();
  });
});

describe('the future', () => {
  const base = { today: '2026-12-10', payday: '2027-01-07', months: 36, incomeCents: 800_000, billsCents: 260_000, lifeCents: 240_000, cashCents: 100_000, savingsCents: 600_000, savingsRate: 0, stocksCents: 0, pots: [trip, safety], debts: [loan], lines: [line('1', 'debt', 'agreed', { targetId: 'loan' }), line('2', 'pot', 'byDate', { targetId: 'trip' }), line('3', 'pot', 'rest', { targetId: 'safe' })] };
  it('grows by what is not spent, less the interest', () => {
    const result = projectFuture(base);
    expect(result.points[0]).toBe(200_000);
    expect(result.points[36]).toBe(200_000 + 36 * 300_000 - result.interestCents);
    expect(result.debtFree).toBe('2027-06');
    expect(result.pots).toEqual([{ potId: 'trip', name: 'Trip', fullIn: '2027-04' }, { potId: 'safe', name: 'Safety', fullIn: '2027-06' }]);
  });
  it('spending less, or paying debts sooner, moves the dates and the interest', () => {
    const now = projectFuture(base);
    const extra = projectFuture(base, { extraDebtCents: 100_000 });
    expect(extra.debtFree).toBe('2027-03');
    expect(extra.interestCents).toBeLessThan(now.interestCents);
    const less = projectFuture(base, { lifeCents: 200_000 });
    expect(less.points[12] - now.points[12]).toBe(480_000);
    // Life above the salary eats what is there.
    expect(projectFuture(base, { lifeCents: 600_000 }).points[1]).toBeLessThan(now.points[0]);
  });
  it('a full pot and no debt say so, and a pot without a limit is never full', () => {
    const result = projectFuture({ ...base, debts: [], lines: [], pots: [{ ...trip, savedCents: 350_000 }, house] });
    expect(result.debtFree).toBeUndefined();
    expect(result.pots).toEqual([{ potId: 'trip', name: 'Trip', fullIn: '2026-12' }]);
  });
});

describe('what a movement was', () => {
  const step = (id: string, to: PlanStep['to'], amount: number, over: Partial<PlanStep> = {}): PlanStep => ({ id, to, targetId: id, name: id, cents: amount, doneCents: 0, done: false, ...over });
  const transfer = pay(100_000, { kind: 'transfer' });
  const context: GuessContext = { steps: [], currency: 'GEL', accounts: [account('inv', { role: 'investment' }), account('sav', { role: 'savings' })], answered: [], shareDays: [], debts: [] };
  it('asks only about movements nobody explained', () => {
    expect(needsAnswer(transfer)).toBe(true);
    expect(needsAnswer({ ...transfer, move: { to: 'own', by: 'person' } })).toBe(false);
    expect(needsAnswer({ ...transfer, decision: { kind: 'custom', purpose: 'Rent', decidedAt: '' } })).toBe(false);
    expect(needsAnswer({ ...transfer, likelyPair: { amountCents: 1, currency: 'USD' } })).toBe(false);
    expect(needsAnswer(pay(1))).toBe(false);
  });
  it('ticks off a move of the plan only when one alone has the amount', () => {
    expect(settledStep(transfer, [step('a', 'debt', 100_000), step('b', 'savings', 50_000)], 'GEL')?.id).toBe('a');
    expect(settledStep(transfer, [step('a', 'debt', 150_000, { doneCents: 50_000 })], 'GEL')?.id).toBe('a');
    expect(settledStep(transfer, [step('a', 'debt', 100_000), step('b', 'savings', 100_000)], 'GEL')).toBeUndefined();
    expect(settledStep(transfer, [step('a', 'debt', 100_000, { done: true })], 'GEL')).toBeUndefined();
    expect(settledStep({ ...transfer, currency: 'USD' }, [step('a', 'debt', 100_000)], 'GEL')).toBeUndefined();
    expect(settledStep({ ...transfer, direction: 'in' }, [step('a', 'debt', 100_000)], 'GEL')).toBeUndefined();
    expect(settledStep({ ...transfer, kind: undefined }, [step('a', 'debt', 100_000)], 'GEL')).toBeUndefined();
  });
  it('guesses with a reason', () => {
    expect(guessMove(transfer, { ...context, steps: [step('a', 'debt', 100_000), step('b', 'savings', 100_000)] })).toMatchObject({ to: 'debt', targetId: 'a' });
    expect(guessMove(transfer, { ...context, shareDays: ['2026-12-12'] })).toEqual({ to: 'investment', targetId: 'inv', why: 'A share order followed' });
    expect(guessMove(transfer, { ...context, shareDays: ['2026-12-09'] })).toMatchObject({ to: 'investment', why: 'You had just signed in to your investment account' });
    expect(guessMove(transfer, { ...context, debts: [{ id: 'l', name: 'the bank', agreedCents: 100_000 }] })).toMatchObject({ to: 'debt', targetId: 'l' });
    expect(guessMove(transfer, { ...context, answered: [{ ...transfer, move: { to: 'savings', targetId: 'sav', by: 'person' } }] })).toMatchObject({ to: 'savings' });
    expect(guessMove({ ...transfer, kind: 'own' }, context)).toMatchObject({ to: 'savings', targetId: 'sav' });
    expect(guessMove(transfer, context)).toBeUndefined();
    expect(guessMove({ ...transfer, direction: 'in' }, { ...context, shareDays: ['2026-12-10'] })).toBeUndefined();
  });
  it('knows a share order and an investment sign-in, and not a purchase', () => {
    expect(isShareOrder('Your order to buy 2 ACME shares has been executed')).toBe(true);
    expect(isShareOrder('თქვენი ბრძანება ACME აქციის შეძენაზე შესრულდა')).toBe(true);
    expect(isShareOrder('32.47GEL\n(*1111)\nCorner Market')).toBe(false);
    expect(isInvestmentSignIn('Code: 1234 for your investment account')).toBe(true);
    expect(isInvestmentSignIn('Code: 1234\nSHOP\nUSD5.00')).toBe(false);
  });
});
