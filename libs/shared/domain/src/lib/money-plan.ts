/**
 * The payday plan and the future (spec 065, FR-004, FR-005, FR-008). Pure: every amount is in one
 * currency, and "today" is always given.
 */
import type { Cents, Expense, FutureResult, FutureWhatIf, FxContext, IncomeSource, PlanLine, SpendPayment } from '@life-portal/shared-types';
import { incomeOccurrences, nextIncomeDay } from './income-days';
import { addDays, addMonths, diffDays } from './dates';
import { canConvert, toDisplayCents } from './fx';
import { isSpending } from './spend-kinds';

/** Amounts a person moves by hand are whole: 417 ₾, not 416.67 ₾. */
const WHOLE = 100;
const DAYS_IN_MONTH = 365.25 / 12;

export interface PlanPot {
  id: string;
  name: string;
  savedCents: Cents;
  targetCents?: Cents;
  targetMonths?: number;
  by?: string;
}

export interface PlanDebt {
  id: string;
  name: string;
  leftCents: Cents;
  /** A year, as a decimal. */
  rate: number;
  /** The monthly payment agreed with the lender. */
  agreedCents?: Cents;
}

/** What a pot is to hold: its target, or so many months of life. Absent: no limit. */
export function potGoal(pot: Pick<PlanPot, 'targetCents' | 'targetMonths'>, monthCents: Cents): Cents | undefined {
  if (pot.targetMonths) return Math.round(pot.targetMonths * monthCents);
  return pot.targetCents;
}

/** Paydays from this one up to a day, this one included: never fewer than one. */
export const paydaysUntil = (payday: string, by: string): number => {
  let count = 1;
  while (count < 600 && addMonths(payday, count) <= by) count += 1;
  return count;
};

export interface SplitInput {
  payday: string;
  incomeCents: Cents;
  billsCents: Cents;
  lifeCents: Cents;
  /** Bills and daily life for a month, which a safety fund is measured in. */
  monthCents: Cents;
  lines: readonly PlanLine[];
  pots: readonly PlanPot[];
  debts: readonly PlanDebt[];
}

export interface SplitResult {
  parts: { lineId: string; to: PlanLine['to']; targetId?: string; cents: Cents }[];
  /** Given to nothing, so it stays to spend. */
  leftCents: Cents;
  /** What bills and daily life need beyond the income. */
  shortCents: Cents;
}

/**
 * Divides one payday. Bills and daily life come first; what is left runs down the lines in order,
 * and a line that is full, or needs less, passes the rest to the next. The parts, what is left and
 * bills and life always add up to the income.
 */
export function splitPayday(input: SplitInput): SplitResult {
  const over = input.incomeCents - input.billsCents - input.lifeCents;
  let left = Math.max(0, over);
  const surplus = left;
  const given = new Map<string, Cents>();

  const parts = input.lines.map((line) => {
    const key = `${line.to}:${line.targetId ?? ''}`;
    const already = given.get(key) ?? 0;
    const pot = line.to === 'pot' ? input.pots.find((each) => each.id === line.targetId) : undefined;
    const debt = line.to === 'debt' ? input.debts.find((each) => each.id === line.targetId) : undefined;
    const part = { lineId: line.id, to: line.to, ...(line.targetId ? { targetId: line.targetId } : {}), cents: 0 };
    if ((line.to === 'pot' && !pot) || (line.to === 'debt' && !debt)) return part;

    const goal = pot && potGoal(pot, input.monthCents);
    const stop = line.upToMonths ? Math.round(line.upToMonths * input.monthCents) : undefined;
    const ceiling = goal === undefined ? stop : stop === undefined ? goal : Math.min(goal, stop);
    const room = debt ? Math.max(0, debt.leftCents - already) : pot && ceiling !== undefined ? Math.max(0, ceiling - pot.savedCents - already) : Infinity;

    let want = 0;
    if (line.give === 'fixed') want = line.cents ?? 0;
    else if (line.give === 'percent') want = Math.round((surplus * (line.pct ?? 0)) / 100 / WHOLE) * WHOLE;
    else if (line.give === 'agreed') want = debt?.agreedCents ?? 0;
    else if (line.give === 'byDate') want = pot?.by && goal !== undefined ? Math.ceil(Math.max(0, goal - pot.savedCents) / paydaysUntil(input.payday, pot.by) / WHOLE) * WHOLE : 0;
    else want = Math.floor(left / WHOLE) * WHOLE;

    const cents = Math.min(want, room, left);
    left -= cents;
    given.set(key, already + cents);
    return { ...part, cents };
  });
  return { parts, leftCents: left, shortCents: Math.max(0, -over) };
}

/**
 * The plan before anyone changes it (FR-005): what was agreed for each debt; one month of life in
 * the safety fund; debts that cost more than savings earn, the dearest first; pots with a date; the
 * safety fund up to its target; then half of the rest to stocks and the other half to pots with no
 * date. The first pot measured in months is the safety fund.
 */
export function startingPlan(pots: readonly PlanPot[], debts: readonly PlanDebt[], savingsRate = 0): PlanLine[] {
  const lines: Omit<PlanLine, 'id'>[] = [];
  const open = debts.filter((debt) => debt.leftCents > 0);
  for (const debt of open) if (debt.agreedCents) lines.push({ to: 'debt', targetId: debt.id, give: 'agreed' });
  const safety = pots.find((pot) => pot.targetMonths);
  if (safety) lines.push({ to: 'pot', targetId: safety.id, give: 'rest', upToMonths: 1 });
  for (const debt of [...open].sort((a, b) => b.rate - a.rate)) if (debt.rate > savingsRate) lines.push({ to: 'debt', targetId: debt.id, give: 'rest' });
  const dated = pots.filter((pot) => pot.by && pot !== safety).sort((a, b) => (a.by as string).localeCompare(b.by as string));
  for (const pot of dated) lines.push({ to: 'pot', targetId: pot.id, give: 'byDate' });
  if (safety) lines.push({ to: 'pot', targetId: safety.id, give: 'rest' });
  lines.push({ to: 'stocks', give: 'percent', pct: 50 });
  for (const pot of pots) if (pot !== safety && !pot.by) lines.push({ to: 'pot', targetId: pot.id, give: 'rest' });
  return lines.map((line, index) => ({ id: `s${index + 1}`, ...line }));
}

/** An amount moved to savings, divided as the plan would: the last pot takes what rounding leaves. */
export function usualSplit(cents: Cents, parts: readonly { potId: string; cents: Cents }[]): { potId: string; cents: Cents }[] {
  const byPot = new Map<string, Cents>();
  for (const part of parts) if (part.cents > 0) byPot.set(part.potId, (byPot.get(part.potId) ?? 0) + part.cents);
  const total = [...byPot.values()].reduce((sum, each) => sum + each, 0);
  if (!total || cents <= 0) return [];
  let rest = cents;
  return [...byPot].map(([potId, share], index, all) => {
    const mine = index === all.length - 1 ? rest : Math.round((cents * share) / total);
    rest -= mine;
    return { potId, cents: mine };
  });
}

// ---------------------------------------------------------------- what comes in and goes out

const BILL_CATEGORIES = new Set(['housing', 'utilities', 'subscriptions']);

/**
 * Which kind of money a budget line is. A bill comes whether the month went well or not: settled by
 * hand, a home, a subscription, once a year, or once. A debt's line and a savings line are neither:
 * the payday plan owns those.
 */
export function lineKind(expense: Pick<Expense, 'category' | 'settlement' | 'kind' | 'recurrence' | 'linkedLoanId'>): 'bill' | 'life' | 'plan' {
  if (expense.linkedLoanId || expense.category === 'loan' || expense.category === 'savings') return 'plan';
  return expense.settlement === 'manual' || expense.kind === 'one_off' || BILL_CATEGORIES.has(expense.category) || expense.recurrence?.cadence === 'yearly' ? 'bill' : 'life';
}

/** Fewer days of payments than this say nothing about a month. */
const ENOUGH_DAYS = 21;

/**
 * What daily life really cost a month, over the last `days`: everything spent outside the
 * categories that pay a bill, a debt or savings (`notLife`). Undefined when there is too little to go by.
 */
export function averageLife(payments: readonly SpendPayment[], notLife: ReadonlySet<string>, today: string, fxOn: (day: string) => FxContext, days = 91): Cents | undefined {
  const from = addDays(today, -days);
  const spent = payments.filter((payment) => isSpending(payment) && payment.day >= from && payment.day < today);
  if (!spent.length) return undefined;
  const first = spent.reduce((least, payment) => (payment.day < least ? payment.day : least), today);
  const covered = diffDays(first, today);
  if (covered < ENOUGH_DAYS) return undefined;
  let total = 0;
  for (const payment of spent) {
    const bills = (payment.sorted?.parts ?? []).reduce((sum, part) => sum + (notLife.has(part.categoryId) ? part.cents : 0), 0);
    const cents = payment.amountCents - (payment.notReallySpentCents ?? 0) - bills;
    if (cents > 0) total += toDisplayCents(cents, payment.currency, fxOn(payment.day)).cents;
  }
  return Math.round((total / covered) * DAYS_IN_MONTH);
}

/** How far a salary may land from its day, and be another amount, and still be that salary. */
const SALARY_DAYS = 6;
const SALARY_SPREAD = 0.15;

/** The income source an arriving transfer looks like, or nothing. */
export function salaryFor(payment: Pick<SpendPayment, 'direction' | 'kind' | 'amountCents' | 'currency' | 'day' | 'status'>, incomes: readonly IncomeSource[], fxOn: (into: IncomeSource['currency']) => FxContext): IncomeSource | undefined {
  if (payment.direction !== 'in' || payment.status !== 'recorded' || payment.kind === 'own') return undefined;
  const off = (income: IncomeSource) => {
    const fx = fxOn(income.currency);
    if (!canConvert(payment.currency, fx) || !income.amountCents) return Infinity;
    return Math.abs(toDisplayCents(payment.amountCents, payment.currency, fx).cents / income.amountCents - 1);
  };
  return incomes
    .filter((income) => income.active && off(income) <= SALARY_SPREAD && incomeOccurrences(income, addDays(payment.day, -SALARY_DAYS), addDays(payment.day, SALARY_DAYS)).length > 0)
    .sort((a, b) => off(a) - off(b))[0];
}

/**
 * The pay period today is in: from the salary that arrived (or was due) to the next one. The main
 * income is the largest; a salary that came early opens its period early and is not expected again.
 */
export function payPeriod(income: IncomeSource, arrivals: readonly string[], today: string): { from: string; until?: string; arrived: boolean } {
  const arrived = arrivals.filter((day) => day <= today).sort().at(-1);
  const due = incomeOccurrences(income, addMonths(today, -13), today).at(-1);
  // The later of the two opens the period, unless the due day is the one that arrival was for.
  if (arrived && (!due || addDays(due, -SALARY_DAYS) <= arrived)) return { from: arrived, until: nextIncomeDay(income, addDays(arrived, SALARY_DAYS + 1)), arrived: true };
  const from = due ?? today;
  return { from, until: nextIncomeDay(income, addDays(today, 1)), arrived: false };
}

// ---------------------------------------------------------------- the future

export interface FutureInput {
  today: string;
  /** The next payday: the first the plan is run on. */
  payday: string;
  months: number;
  /** A month of each. */
  incomeCents: Cents;
  billsCents: Cents;
  lifeCents: Cents;
  /** To spend, now. */
  cashCents: Cents;
  /** In savings accounts, now, in a pot or not. */
  savingsCents: Cents;
  savingsRate: number;
  stocksCents: Cents;
  lines: readonly PlanLine[];
  pots: readonly PlanPot[];
  debts: readonly PlanDebt[];
}

/**
 * The plan run month after month. Debts grow by their interest, savings by theirs, and shares not at
 * all: nobody knows what they will do. Money no line takes stays in the account.
 */
export function projectFuture(input: FutureInput, whatIf: FutureWhatIf = {}): Omit<FutureResult, 'currency'> {
  const life = whatIf.lifeCents ?? input.lifeCents;
  const monthCents = input.billsCents + life;
  const pots = input.pots.map((pot) => ({ ...pot }));
  const debts = input.debts.map((debt) => ({ ...debt }));
  let cash = input.cashCents;
  let savings = input.savingsCents;
  let stocks = input.stocksCents;
  let interest = 0;
  const owed = () => debts.reduce((sum, debt) => sum + debt.leftCents, 0);
  const points = [cash + savings + stocks - owed()];
  const fullIn = new Map<string, string>();
  const isFull = (pot: PlanPot) => {
    const goal = potGoal(pot, monthCents);
    return goal !== undefined && pot.savedCents >= goal;
  };
  for (const pot of pots) if (isFull(pot)) fullIn.set(pot.id, input.today.slice(0, 7));
  const hadDebt = owed() > 0;
  let debtFree: string | undefined;

  for (let month = 0; month < input.months; month += 1) {
    const payday = addMonths(input.payday, month);
    for (const debt of debts) {
      const grown = Math.round((debt.leftCents * debt.rate) / 12);
      debt.leftCents += grown;
      interest += grown;
    }
    savings += Math.round((savings * input.savingsRate) / 12);

    // The extra goes to debts before the plan runs, dearest first.
    const before = input.incomeCents - input.billsCents - life;
    let extra = Math.min(Math.max(0, before), whatIf.extraDebtCents ?? 0);
    let paidExtra = 0;
    for (const debt of [...debts].sort((a, b) => b.rate - a.rate)) {
      const paid = Math.min(extra, debt.leftCents);
      debt.leftCents -= paid;
      extra -= paid;
      paidExtra += paid;
    }
    const { parts } = splitPayday({ payday, incomeCents: input.incomeCents - paidExtra, billsCents: input.billsCents, lifeCents: life, monthCents, lines: input.lines, pots, debts });
    cash += before - paidExtra;
    for (const part of parts) {
      cash -= part.cents;
      if (part.to === 'stocks') stocks += part.cents;
      else if (part.to === 'debt') (debts.find((debt) => debt.id === part.targetId) as PlanDebt).leftCents -= part.cents;
      else {
        savings += part.cents;
        const pot = pots.find((each) => each.id === part.targetId);
        if (pot) pot.savedCents += part.cents;
      }
    }
    for (const pot of pots) if (!fullIn.has(pot.id) && isFull(pot)) fullIn.set(pot.id, payday.slice(0, 7));
    if (hadDebt && !debtFree && owed() <= 0) debtFree = payday.slice(0, 7);
    points.push(cash + savings + stocks - owed());
  }
  return {
    points,
    ...(debtFree ? { debtFree } : {}),
    // One without a limit is never full, so it has no such month.
    pots: pots.filter((pot) => potGoal(pot, monthCents) !== undefined).map((pot) => ({ potId: pot.id, name: pot.name, ...(fullIn.has(pot.id) ? { fullIn: fullIn.get(pot.id) } : {}) })),
    interestCents: interest,
  };
}

/** An even daily share, for "about 80 ₾ a day". */
export const perDay = (cents: Cents, days: number): Cents => (days > 0 ? Math.floor(Math.max(0, cents) / days) : 0);
