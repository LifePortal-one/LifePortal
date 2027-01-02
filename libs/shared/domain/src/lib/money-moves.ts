/**
 * What a movement was when it was no purchase (spec 065, FR-006b, FR-013). Pure.
 *
 * A bank's transfer text names nobody, so this only ever guesses for the person to confirm. The one
 * thing decided alone is a move of the payday plan, when exactly one open move has that amount.
 */
import type { MoneyAccount, MoneyQuestion, PlanStep, SpendMove, SpendMoveAnswer, SpendPayment } from '@life-portal/shared-types';
import type { Cents, FxContext, SortGroup } from '@life-portal/shared-types';
import { addDays, diffDays } from './dates';
import { toDisplayCents } from './fx';

/** Whether it brought money to what there is to spend: a text of a move between own accounts does not say. */
export const cameIn = (payment: Pick<SpendPayment, 'direction' | 'move'>): boolean => payment.direction === 'in' || !!payment.move?.back;

/** What was taken from savings because money ran out, in one currency, each at its own day's rate (LP-602). */
export function overspentCents(payments: readonly SpendPayment[], from: string, through: string, fxOn: (day: string) => FxContext): Cents {
  return payments
    .filter((payment) => payment.status === 'recorded' && payment.move?.short && payment.day >= from && payment.day <= through)
    .reduce((sum, payment) => sum + toDisplayCents(payment.amountCents, payment.currency, fxOn(payment.day)).cents, 0);
}

/** The person's own labels for moves and money in, the newest first, each once however it was typed (LP-603). */
export function usedCategories(payments: readonly SpendPayment[], most = 8): { own: string[]; in: string[] } {
  const found = { own: new Map<string, string>(), in: new Map<string, string>() };
  for (const payment of [...payments].sort((a, b) => b.day.localeCompare(a.day))) {
    const name = payment.move?.label;
    if (!name) continue;
    const list = found[payment.move?.to === 'income' ? 'in' : 'own'];
    if (!list.has(name.toLowerCase())) list.set(name.toLowerCase(), name);
  }
  const names = (list: Map<string, string>) => [...list.values()].slice(0, most);
  return { own: names(found.own), in: names(found.in) };
}

/** How far back a movement is still asked about: who remembers an older one? */
export const ASK_DAYS = 45;

/** LP-624: a transfer, or cash, last seen too long ago to ask about. A shop's name still says what it is. */
export const tooOldToAsk = (group: Pick<SortGroup, 'kind' | 'last'>, today: string): boolean => group.kind !== 'shop' && group.last < addDays(today, -ASK_DAYS);

/** A movement that says nothing of what it was: no purchase, no move, no purpose. */
export function needsAnswer(payment: Pick<SpendPayment, 'status' | 'kind' | 'move' | 'decision' | 'likelyPair' | 'sorted' | 'notSpending'>): boolean {
  return payment.status === 'recorded' && (payment.kind === 'transfer' || payment.kind === 'own') && !payment.move && !payment.decision && !payment.sorted && !payment.notSpending && !payment.likelyPair;
}

/** The open move of the plan a text settles by itself: the same amount, and only one of them. */
export function settledStep(payment: Pick<SpendPayment, 'direction' | 'kind' | 'amountCents' | 'currency' | 'status'>, steps: readonly PlanStep[], currency: string): PlanStep | undefined {
  if (payment.status !== 'recorded' || payment.direction !== 'out' || (payment.kind !== 'transfer' && payment.kind !== 'own') || payment.currency !== currency) return undefined;
  const same = steps.filter((step) => !step.done && step.cents - step.doneCents === payment.amountCents);
  return same.length === 1 ? same[0] : undefined;
}

export const STEP_MOVE: Record<PlanStep['to'], SpendMove> = { debt: 'debt', savings: 'savings', stocks: 'investment' };

/** How long after money reached the broker a share order, or its sign-in code, still explains it. */
const ORDER_DAYS = 4;

export interface GuessContext {
  steps: readonly PlanStep[];
  currency: string;
  accounts: readonly MoneyAccount[];
  /** Earlier movements with an answer. */
  answered: readonly SpendPayment[];
  /** Days a bank text spoke of a share order, or sent the investment account's code. */
  shareDays: readonly string[];
  debts: readonly { id: string; name: string; agreedCents?: number }[];
}

const fromSavings = (payment?: SpendPayment) => payment?.move?.to === 'savings' && cameIn(payment);

/** The app's guess, with the reason in words, or nothing. */
export function guessMove(payment: SpendPayment, context: GuessContext): MoneyQuestion['guess'] {
  const only = (role: MoneyAccount['role']) => {
    const fits = context.accounts.filter((account) => account.role === role);
    return fits.length === 1 ? fits[0].id : undefined;
  };
  const withTarget = (to: SpendMove, targetId: string | undefined, why: string) => ({ to, why, ...(targetId ? { targetId } : {}) });

  if (payment.direction === 'out') {
    const steps = context.currency === payment.currency ? context.steps.filter((step) => !step.done && step.cents - step.doneCents === payment.amountCents) : [];
    if (steps.length) return withTarget(STEP_MOVE[steps[0].to], steps[0].targetId, 'The same amount as a move in your plan');
    if (context.shareDays.some((day) => day >= payment.day && diffDays(payment.day, day) <= ORDER_DAYS)) return withTarget('investment', only('investment'), 'A share order followed');
    if (context.shareDays.some((day) => day >= addDays(payment.day, -1) && day <= payment.day)) return withTarget('investment', only('investment'), 'You had just signed in to your investment account');
    const debt = context.currency === payment.currency && context.debts.find((each) => each.agreedCents === payment.amountCents);
    if (debt) return withTarget('debt', debt.id, `The same amount you pay ${debt.name}`);
  }
  const like = context.answered
    .filter((each) => each.move && each.kind === payment.kind && each.bank === payment.bank && each.direction === payment.direction && each.currency === payment.currency)
    .sort((a, b) => b.day.localeCompare(a.day));
  const same = like.find((each) => each.amountCents === payment.amountCents);
  // Money back from savings has to say why each time, and the next move may as well go the other way.
  if (fromSavings(same) || (!same && fromSavings(like[0]))) return undefined;
  if (same) return withTarget((same.move as SpendMoveAnswer).to, same.move?.targetId, 'You said so for the same amount before');
  if (payment.kind === 'own' && payment.direction === 'out') {
    const last = like[0]?.move;
    if (last) return withTarget(last.to, last.targetId, 'Like the last one');
    const savings = only('savings');
    if (savings) return withTarget('savings', savings, 'Moved to another account of yours');
  }
  return undefined;
}

// ---------------------------------------------------------------- share orders

const SHARES = /\b(?:shares?|stocks?|securit(?:y|ies)|etfs?)\b|აქცი|ფასიან(?:ი)? ქაღალდ|\ba(?:q|k|kh|x)ts?i(?:is|a|ebis?|ები)?\b/i;
const ORDER_DONE = /\b(?:order|bought|purchased?|executed|filled|completed)\b|შესრულდ|შეძენ|ბრძანებ|დავალებ|\bshesrul|\bdavaleb|\bshedzen/i;
const INVESTMENT = /\binvest|\bbroker|ინვესტ|საბროკერო|\binvestic|\bsabroker/i;

/** Whether a bank's text says a share order went through. Its words vary, so this is a hint, never a figure. */
export const isShareOrder = (raw: string): boolean => SHARES.test(raw) && ORDER_DONE.test(raw);

/** A text with a sign-in code for the investment account. The code itself is never kept (FR-013). */
export const isInvestmentSignIn = (raw: string): boolean => INVESTMENT.test(raw) || SHARES.test(raw);

/** What is stored in place of a text that held a code. */
export const INVESTMENT_SIGN_IN_NOTE = 'A sign-in code for your investment account arrived. The code was not kept.';
