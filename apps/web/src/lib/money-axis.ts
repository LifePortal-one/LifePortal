const MAX_STEPS = 5;

/**
 * The figures on a money chart's axis, in whole units of the currency: even steps of 1, 2 or 5
 * (times ten, a hundred…) around the balances, always with zero. Recharts cut the range into equal
 * parts instead, so once rounded the figures read 0k, 0k, 1k, 1k, 2k (LP-434).
 */
export function moneyAxisTicks(amounts: number[]): number[] {
  if (amounts.length === 0) return [];
  const low = Math.min(0, ...amounts);
  // A balance of nothing throughout still needs an axis with some height.
  const high = Math.max(low < 0 ? 0 : 1, ...amounts);
  for (let power = 1; ; power *= 10) {
    for (const step of [power, 2 * power, 5 * power]) {
      const first = Math.floor(low / step);
      const last = Math.ceil(high / step);
      if (last - first <= MAX_STEPS) return Array.from({ length: last - first + 1 }, (_, index) => (first + index) * step);
    }
  }
}

/** `500`, `1.5k`, `20k`, `1.2M`: short, and never the same for two ticks of one axis. */
export function moneyAxisLabel(amount: number): string {
  const size = Math.abs(amount);
  if (size >= 1_000_000) return `${amount / 1_000_000}M`;
  if (size >= 1000) return `${amount / 1000}k`;
  return String(amount);
}
