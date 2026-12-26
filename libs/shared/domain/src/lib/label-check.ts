/** The numbers of a printed label, per 100 g or ml, in the units they are printed in. */
export interface LabelNumbers {
  energyKcal: number;
  proteinG: number;
  carbG: number;
  fatG: number;
  fibreG?: number;
  sugarG?: number;
  satFatG?: number;
}

const KJ_PER_KCAL = 4.184;
/** Whether one energy figure is the other in kilojoules: labels print both, a menu once side by side. */
export const looksLikeKilojoules = (larger: number, kcal: number): boolean => kcal >= 10 && Math.abs(larger / kcal / KJ_PER_KCAL - 1) <= 0.08;

type Macro = 'protein' | 'carbohydrate' | 'fat';
export type LabelDoubt =
  /** The calories fit only when these two change places: one row was read for the other. */
  | { kind: 'swapped'; a: Macro; b: Macro; fits: { proteinG: number; carbG: number; fatG: number } }
  /** A part is more than its whole (sugar and carbohydrate, saturated and total fat). */
  | { kind: 'part'; part: 'sugar' | 'saturated fat'; whole: 'carbohydrate' | 'fat' }
  /** The energy is about 4.2 times what the macros come to: kilojoules taken for kcal. */
  | { kind: 'kilojoules'; energyKcal: number }
  /** The macros come to very different calories from the printed ones. */
  | { kind: 'sum'; energyKcal: number };

/** How far the macros' calories are from the printed ones, whichever way the label counts fibre. */
function gap(n: LabelNumbers): number {
  const sum = 4 * n.proteinG + 4 * n.carbG + 9 * n.fatG;
  const fibre = 2 * (n.fibreG ?? 0);
  return Math.min(...[sum, sum + fibre, sum - fibre].map((kcal) => Math.abs(kcal - n.energyKcal)));
}

/**
 * LP-551: whether numbers copied from a label look misread. A coach read the fat row as protein and
 * the protein row as fat; the printed calories give that away, because fat carries 9 kcal a gram and
 * protein 4. A doubt is a reason to read again, not proof: rounding, alcohol and sweeteners move a
 * real label too.
 */
export function labelDoubt(n: LabelNumbers): LabelDoubt | undefined {
  if (n.sugarG !== undefined && n.sugarG > n.carbG + 0.5) return { kind: 'part', part: 'sugar', whole: 'carbohydrate' };
  if (n.satFatG !== undefined && n.satFatG > n.fatG + 0.5) return { kind: 'part', part: 'saturated fat', whole: 'fat' };
  const off = gap(n);
  if (off <= Math.max(8, n.energyKcal * 0.06)) return undefined;
  const sum = Math.round(4 * n.proteinG + 4 * n.carbG + 9 * n.fatG);
  if (looksLikeKilojoules(n.energyKcal, sum)) return { kind: 'kilojoules', energyKcal: Math.round(n.energyKcal / KJ_PER_KCAL) };
  const swaps: [Macro, Macro, LabelNumbers][] = [
    ['protein', 'fat', { ...n, proteinG: n.fatG, fatG: n.proteinG }],
    ['carbohydrate', 'fat', { ...n, carbG: n.fatG, fatG: n.carbG }],
  ];
  const fits = swaps.find(([, , swapped]) => gap(swapped) <= Math.max(3, n.energyKcal * 0.025));
  if (fits) return { kind: 'swapped', a: fits[0], b: fits[1], fits: { proteinG: fits[2].proteinG, carbG: fits[2].carbG, fatG: fits[2].fatG } };
  return off > Math.max(25, n.energyKcal * 0.25) ? { kind: 'sum', energyKcal: sum } : undefined;
}

/** What one portion weighs, from its printed calories and those per 100: 527 at 224 is 235 g. */
export function portionWeight(portionKcal: number, energyKcalPer100: number): number | undefined {
  if (!(portionKcal > 0) || !(energyKcalPer100 > 0)) return undefined;
  const weight = Math.round((portionKcal / energyKcalPer100) * 100);
  return weight >= 1 && weight <= 5000 ? weight : undefined;
}

/** Prepared food averages about this many kcal per 100 g: a burger, a pizza slice, a filled roll. */
const TYPICAL_KCAL_PER_100 = 230;

export interface LabelReading {
  numbers: LabelNumbers;
  /** What the numbers are for: 100 g or ml, or one portion. */
  basis: 'per100' | 'portion';
  /** What the portion weighs; 0 when not known. */
  servingSize: number;
  /** The energy printed for a portion beside the numbers per 100; 0 when none. */
  portionKcal: number;
}

/**
 * LP-551: what arithmetic alone settles in a reading, put right without asking the reader again:
 * kilojoules given as kcal; numbers called per 100 whose nutrients weigh more than 100 g (they are a
 * portion's); a portion with no weight, or one lighter than what is in it, gets a typical one
 * (`guessed`), which leaves the portion's own numbers as printed.
 */
export function settleReading(reading: LabelReading): LabelReading & { guessed: boolean } {
  const { numbers: n } = reading;
  let { basis, servingSize, portionKcal } = reading;
  let energyKcal = n.energyKcal;
  let kilojoules = false;
  if (looksLikeKilojoules(energyKcal, 4 * n.proteinG + 4 * n.carbG + 9 * n.fatG)) {
    energyKcal = looksLikeKilojoules(energyKcal, portionKcal) ? portionKcal : energyKcal / KJ_PER_KCAL;
    kilojoules = true;
  }
  if (looksLikeKilojoules(portionKcal, energyKcal)) kilojoules = true;
  if (kilojoules || portionKcal === energyKcal) portionKcal = 0;
  const nutrients = n.proteinG + n.carbG + n.fatG;
  if (nutrients > 100.5) basis = 'portion';
  let guessed = false;
  if (basis === 'portion') {
    portionKcal = 0;
    // Kilojoules divided by kcal is always about 418: a "weight" worked out from the two is no weight.
    if (servingSize < Math.max(1, nutrients) || (kilojoules && Math.abs(servingSize - 100 * KJ_PER_KCAL) <= 5)) {
      servingSize = Math.max(Math.ceil(nutrients * 1.2), Math.round((energyKcal / TYPICAL_KCAL_PER_100) * 10) * 10, 10);
      guessed = true;
    }
  }
  return { numbers: { ...n, energyKcal }, basis, servingSize, portionKcal, guessed };
}
