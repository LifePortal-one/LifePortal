/**
 * LP-624: money that came in because the person had paid for others: a shared gift, a dinner. Pure.
 *
 * The money in says which payments it pays back; each payment then counts for the person's own part
 * only. Nothing is written on the payment, so taking the answer back puts it right again.
 */
import type { FxContext, MoneyQuestion, RepaidFit, RepaidOption, SpendPayment } from '@life-portal/shared-types';
import { addDays, diffDays } from './dates';
import { canConvert, toDisplayCents } from './fx';
import { shareCents } from './money';
import { chargedCents, repaidCents } from './spend-categories';
import { isSpending } from './spend-kinds';

/** People pay back late, and now and then before. */
const LATE_DAYS = 90;
const EARLY_DAYS = 7;
/** A share is rounded to what is easy to send. */
const ABOUT = 0.02;
/** So near that only one payment fitting is worth offering. */
const SOON_DAYS = 7;
const PARTS: [RepaidFit, number][] = [['half', 2], ['third', 3], ['quarter', 4], ['all', 1]];

type FxOn = (day: string, into: SpendPayment['currency']) => FxContext;

/** What is left to pay back of `paid`, `incoming` itself left out. */
const openCents = (paid: SpendPayment, incoming: SpendPayment) => Math.max(0, chargedCents(paid) - repaidCents({ repaid: paid.repaid?.filter((each) => each.id !== incoming.id) }));

/** Cents of `payment` in the currency of `incoming`, at the rate of the day it came. */
const inIts = (cents: number, payment: SpendPayment, incoming: SpendPayment, fxOn: FxOn) => (payment.currency === incoming.currency ? cents : toDisplayCents(cents, payment.currency, fxOn(incoming.day, incoming.currency)).cents);

function fitOf(incoming: SpendPayment, paid: SpendPayment, fxOn: FxOn): RepaidFit | undefined {
  const whole = inIts(chargedCents(paid), paid, incoming, fxOn);
  const open = inIts(openCents(paid, incoming), paid, incoming, fxOn);
  return PARTS.find(([, parts]) => Math.abs(incoming.amountCents - whole / parts) <= (whole / parts) * ABOUT && incoming.amountCents <= open * (1 + ABOUT))?.[0];
}

const arrived = (payment: SpendPayment) => payment.direction === 'in' && payment.status === 'recorded' && payment.kind !== 'own' && payment.kind !== 'exchange' && (!payment.move || payment.move.to === 'income');

/**
 * For money in: the payments it may pay back. For a payment: the money in that may pay it back and
 * says nothing else. Those it is a share of come first, the nearest first; then the rest, the nearest first.
 */
export function repaidOptions(one: SpendPayment, payments: readonly SpendPayment[], fxOn: FxOn): RepaidOption[] {
  const isIn = one.direction === 'in';
  const chosen = new Set(one.move?.for?.map((each) => each.paymentId));
  return payments
    .flatMap((other) => {
      const [incoming, paid] = isIn ? [one, other] : [other, one];
      if (other.id === one.id || paid.day < addDays(incoming.day, -LATE_DAYS) || paid.day > addDays(incoming.day, EARLY_DAYS)) return [];
      if (isIn ? !chosen.has(other.id) && (!isSpending(other) || !openCents(other, one)) : !arrived(other)) return [];
      if (paid.currency !== incoming.currency && !canConvert(paid.currency, fxOn(incoming.day, incoming.currency))) return [];
      const fits = fitOf(incoming, paid, fxOn);
      return [{ payment: other, ...(fits ? { fits } : {}), off: Math.abs(diffDays(paid.day, incoming.day)) }];
    })
    .sort((a, b) => Number(!!b.fits) - Number(!!a.fits) || a.off - b.off || b.payment.at.localeCompare(a.payment.at))
    .map(({ off: _, ...option }) => option);
}

/** How a repayment is shared between the payments it is for: by what is left of each to pay back. */
export function repaidShares(incoming: SpendPayment, paid: readonly SpendPayment[], fxOn: FxOn): { paymentId: string; cents: number }[] {
  const open = paid.map((each) => inIts(openCents(each, incoming), each, incoming, fxOn));
  // All paid back already: the amounts themselves say how it was meant.
  const shares = shareCents(incoming.amountCents, open.some((each) => each > 0) ? open : paid.map(() => 1));
  return paid.map((each, place) => ({ paymentId: each.id, cents: shares[place] })).filter((each) => each.cents > 0);
}

/** The one payment of the last days that a transfer is a clear share of; nothing when two fit. */
export function repaysGuess(incoming: SpendPayment, payments: readonly SpendPayment[], fxOn: FxOn): MoneyQuestion['repays'] {
  if (incoming.direction !== 'in' || incoming.kind !== 'transfer') return undefined;
  const near = repaidOptions(incoming, payments.filter((each) => each.day <= incoming.day && each.day >= addDays(incoming.day, -SOON_DAYS)), fxOn).filter((each) => each.fits && each.fits !== 'all');
  if (near.length !== 1) return undefined;
  const [{ payment, fits }] = near;
  const name = payment.kind ? undefined : payment.merchant?.trim();
  return { paymentId: payment.id, ...(name ? { name } : {}), fits: fits as RepaidFit, cents: chargedCents(payment), currency: payment.currency, day: payment.day };
}
