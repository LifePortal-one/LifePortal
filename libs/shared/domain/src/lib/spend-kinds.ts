/**
 * LP-576: money that moves without a purchase. Pure.
 */
import type { Currency, FxContext, SpendPayment } from '@life-portal/shared-types';
import { addDays } from './dates';
import { canConvert, toDisplayCents } from './fx';

/**
 * Whether a row is spending. A purchase is, unless the person said that what goes there is not. A
 * transfer, a move between the owner's accounts, an exchange and cash are not, until the owner says
 * what it was for: then their word counts. Needs the derived fields `SpendingService.list()` adds.
 */
export function isSpending(payment: Pick<SpendPayment, 'direction' | 'status' | 'kind' | 'decision' | 'sorted' | 'notSpending' | 'move'>): boolean {
  if (payment.direction === 'in' || payment.status !== 'recorded' || payment.notSpending || payment.move) return false;
  return !payment.kind || !!payment.decision || payment.sorted?.by === 'person';
}

/** How far an outside exchange's rate may be from the National Bank's for that day. */
export const EXCHANGE_SPREAD = 0.02;

/**
 * Transfers that look like the two halves of one move, at most a day apart. In two currencies, worth
 * the same within `EXCHANGE_SPREAD`: exchanged outside the bank. In one currency, the very same
 * amount out of one bank and into the other: between the owner's accounts. The closest pairs are
 * taken first, each transfer once. An estimate for the eye only: no figure is built on it. A
 * transfer the owner has explained is left alone.
 *
 * `fxOn(day, currency)` gives that day's rates into the currency; without them nothing is paired.
 */
export function likelyPairs(payments: readonly SpendPayment[], fxOn: (day: string, into: Currency) => FxContext): Map<string, { amountCents: number; currency: Currency }> {
  const moves = payments.filter((payment) => payment.kind === 'transfer' && payment.status === 'recorded' && !payment.decision && payment.amountCents > 0);
  const arrived = moves.filter((payment) => payment.direction === 'in');
  const pairs = moves
    .filter((payment) => payment.direction === 'out')
    .flatMap((out) =>
      arrived.flatMap((back) => {
        if (back.day < addDays(out.day, -1) || back.day > addDays(out.day, 1)) return [];
        const later = back.day === out.day ? 0 : EXCHANGE_SPREAD;
        if (back.currency === out.currency) return back.amountCents === out.amountCents && out.bank && back.bank && out.bank !== back.bank ? [{ out, back, off: later }] : [];
        const fx = fxOn(out.day, back.currency);
        if (!canConvert(out.currency, fx)) return [];
        const off = Math.abs(toDisplayCents(out.amountCents, out.currency, fx).cents / back.amountCents - 1);
        return off <= EXCHANGE_SPREAD ? [{ out, back, off: off + later }] : [];
      }),
    )
    .sort((a, b) => a.off - b.off);
  const found = new Map<string, { amountCents: number; currency: Currency }>();
  for (const { out, back } of pairs) {
    if (found.has(out.id) || found.has(back.id)) continue;
    found.set(out.id, { amountCents: back.amountCents, currency: back.currency });
    found.set(back.id, { amountCents: out.amountCents, currency: out.currency });
  }
  return found;
}
