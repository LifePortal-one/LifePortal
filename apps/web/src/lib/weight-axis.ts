/** The steps a weight axis may use, in kg: figures a person can count between lines. */
const STEPS_KG = [0.5, 1, 2, 5, 10, 20, 50, 100];
const MAX_STEPS = 5;

/**
 * The figures on the weight chart's axis: even, round steps that leave at least 1 kg of room above
 * and below the weights. Recharts cut the range into equal parts instead, so once rounded the
 * figures read 71.5, 71.0, 70.3, 69.7, 69.0 (LP-425).
 */
export function weightAxisTicks(kgs: number[]): number[] {
  if (kgs.length === 0) return [];
  const low = Math.min(...kgs) - 1;
  const high = Math.max(...kgs) + 1;
  const around = (step: number) => ({ step, first: Math.floor(low / step), last: Math.ceil(high / step) });
  const { step, first, last } =
    STEPS_KG.map(around).find((axis) => axis.last - axis.first <= MAX_STEPS) ?? around(STEPS_KG[STEPS_KG.length - 1]);
  return Array.from({ length: last - first + 1 }, (_, index) => (first + index) * step);
}
