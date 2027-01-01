import type { Currency, FxContext } from '@life-portal/shared-types';
import { canConvert, toDisplayCents } from '@life-portal/shared-domain';
import { whole } from '../money/parts';

/** LP-608: an amount in the currency chosen for totals; in its own when there is no rate. */
export const shownIn = (cents: number, from: Currency, fx: FxContext): string => {
  const shown = toDisplayCents(cents, from, fx);
  return whole(shown.cents, shown.currency);
};
/** The real amount, said under a converted one only. */
export const realUnder = (cents: number, from: Currency, fx: FxContext): string | undefined => (from !== fx.displayCurrency && canConvert(from, fx) ? whole(cents, from) : undefined);

export const shares = (quantity: number): string => `${quantity.toLocaleString('en-US', { maximumFractionDigits: 4 })} ${quantity === 1 ? 'share' : 'shares'}`;
export const openOf = (lot: { quantity: number; soldQuantity?: number }): number => Math.max(0, lot.quantity - (lot.soldQuantity ?? 0));
export const gainTone = (cents: number): string => (cents >= 0 ? 'text-success' : 'text-danger');
export const signed = (cents: number, text: string): string => (cents > 0 ? `+${text}` : text);
