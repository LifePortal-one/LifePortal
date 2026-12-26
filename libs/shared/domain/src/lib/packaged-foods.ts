/**
 * LP-528: retail barcodes, and the USDA's list of US packaged foods.
 *
 * This file imports nothing, on purpose: `scripts/us-foods/build.mjs` runs it directly with Node in
 * a GitHub job, with no install, so the job and the server agree on what a barcode is.
 */

/** Whether the last digit is the check digit of the ones before it (GTIN-8, 12, 13 and 14 alike). */
function checkDigitHolds(digits: string): boolean {
  let sum = 0;
  for (let index = digits.length - 2, weight = 3; index >= 0; index -= 1, weight = 4 - weight) sum += Number(digits[index]) * weight;
  return (10 - (sum % 10)) % 10 === Number(digits[digits.length - 1]);
}

/** The 12 digits an 8-digit UPC-E code stands for, or nothing when it is not one. */
function expandUpcE(code: string): string | undefined {
  if (!/^[01]\d{7}$/.test(code)) return undefined;
  const [system, a, b, c, d, e, last, check] = code;
  const middle =
    last <= '2' ? `${a}${b}${last}0000${c}${d}${e}`
    : last === '3' ? `${a}${b}${c}00000${d}${e}`
    : last === '4' ? `${a}${b}${c}${d}00000${e}`
    : `${a}${b}${c}${d}${e}0000${last}`;
  const full = `${system}${middle}${check}`;
  return checkDigitHolds(full) ? full : undefined;
}

/**
 * One form for a retail barcode: 13 digits. The same US packet is read as 8 digits (UPC-E), 12
 * (UPC-A) or 13 (with a leading zero) depending on the phone, and lists write it with 14 or lose
 * its leading zeros. Nothing for a code that is not one (a wrong check digit, a carton's code).
 */
export function canonicalBarcode(code: string): string | undefined {
  const digits = code.replace(/[\s-]/g, '');
  if (!/^\d{6,14}$/.test(digits)) return undefined;
  if (digits.length === 8) {
    const expanded = expandUpcE(digits);
    if (expanded) return `0${expanded}`;
  }
  const short = digits.length === 14 && digits[0] === '0' ? digits.slice(1) : digits;
  if (short.length > 13) return undefined;
  const full = short.padStart(13, '0');
  return checkDigitHolds(full) && Number(full) > 0 ? full : undefined;
}

/** Every way the same barcode may have been kept, the code itself first. */
export function barcodeForms(code: string): string[] {
  const digits = code.replace(/\D/g, '');
  const full = canonicalBarcode(digits);
  if (!full) return digits ? [digits] : [];
  const forms = [digits, full];
  if (full.startsWith('0')) forms.push(full.slice(1));
  if (full.startsWith('00000')) forms.push(full.slice(5));
  return [...new Set(forms)];
}

/** Whether two codes are the same product's. */
export function sameBarcode(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false;
  return a === b || (canonicalBarcode(a) != null && canonicalBarcode(a) === canonicalBarcode(b));
}

/**
 * LP-529: where a barcode was given out. `us` is GS1's US (and Canada) range; `store` is a code a
 * shop prints itself (weighed meat and cheese, its own numbering), which no database can know.
 */
export function barcodeMarket(code: string): 'us' | 'other' | 'store' {
  const full = canonicalBarcode(code);
  if (!full) return 'other';
  // An 8-digit code has its own prefix after the added zeros.
  const eight = full.startsWith('00000');
  const prefix = Number((eight ? full.slice(5) : full).slice(0, 3));
  if (eight && prefix < 100) return 'us';
  if ((prefix >= 20 && prefix <= 29) || (prefix >= 40 && prefix <= 59) || (prefix >= 200 && prefix <= 299)) return 'store';
  return prefix <= 139 ? 'us' : 'other';
}

/** One product of USDA's Branded Foods download, the fields read here. */
export interface UsdaBrandedFood {
  fdcId?: number;
  description?: string;
  gtinUpc?: string;
  brandOwner?: string;
  brandName?: string;
  servingSize?: number;
  servingSizeUnit?: string;
  foodNutrients?: { amount?: number; nutrient?: { number?: string; unitName?: string } }[];
}

/** A US packaged food: figures per 100 g, or per 100 ml for what is sold by volume. */
export interface UsPackagedFood {
  code: string;
  fdcId: number;
  name: string;
  brand?: string;
  unit: 'g' | 'ml';
  servingSize?: number;
  energyKcalPer100: number;
  proteinMgPer100?: number;
  fatMgPer100?: number;
  carbMgPer100?: number;
  fibreMgPer100?: number;
  sugarMgPer100?: number;
  satFatMgPer100?: number;
  sodiumMgPer100?: number;
}

const SMALL_WORDS = new Set(['and', 'or', 'of', 'with', 'in', 'the', 'a', 'an', 'for', 'to', 'from', 'on', 'by']);

/** "CHOCOLATE CHIP COOKIES, CHOCOLATE CHIP COOKIES" as people write it; mixed case is left alone. */
export function tidyLabelName(text: string): string {
  const parts = text.replace(/\s+/g, ' ').trim().split(/\s*,\s*/).filter(Boolean);
  const seen = new Set<string>();
  const once = parts.filter((part) => !seen.has(part.toLowerCase()) && seen.add(part.toLowerCase())).join(', ');
  if (/\p{Ll}/u.test(once)) return once;
  return once
    .toLowerCase()
    .split(' ')
    .map((word, index) => (index > 0 && SMALL_WORDS.has(word) ? word : word.replace(/(^|[-/(&"])(\p{L})/gu, (_all, before: string, letter: string) => before + letter.toUpperCase())))
    .join(' ');
}

const COMPANY_ENDING = /[\s,]+(inc|incorporated|llc|l\.l\.c|ltd|limited|corp|corporation|company|co|lp|l\.p)\.?$/i;

function tidyBrand(food: UsdaBrandedFood): string | undefined {
  let brand = [food.brandName, food.brandOwner].map((each) => each?.trim()).find((each) => each && !/^(not a branded item|n\/a|none|unknown|unbranded)$/i.test(each));
  if (!brand) return undefined;
  while (COMPANY_ENDING.test(brand)) brand = brand.replace(COMPANY_ENDING, '');
  return tidyLabelName(brand).slice(0, 200) || undefined;
}

/**
 * One product of the download in this app's shape, or why it is left out. USDA gives branded foods
 * per 100 g, or per 100 ml when the label's serving is in millilitres; the two are never converted.
 * A nutrient the label lacks stays absent.
 */
export function usPackagedFood(food: UsdaBrandedFood): UsPackagedFood | 'no-barcode' | 'no-name' | 'no-energy' {
  const code = canonicalBarcode(food.gtinUpc ?? '');
  if (!code) return 'no-barcode';
  const brand = tidyBrand(food);
  // "HANNAFORD, SELTZER WATER": the brand has its own line in the app.
  const [first, ...rest] = tidyLabelName(food.description ?? '').split(', ');
  const name = (brand && rest.length && first.toLowerCase() === brand.toLowerCase() ? rest : [first, ...rest]).join(', ').slice(0, 300);
  if (!name || !food.fdcId) return 'no-name';
  const amounts = new Map<string, { amount: number; unit: string }>();
  for (const { amount, nutrient } of food.foodNutrients ?? []) {
    if (nutrient?.number && typeof amount === 'number' && Number.isFinite(amount) && amount >= 0) {
      amounts.set(nutrient.number, { amount, unit: (nutrient.unitName ?? '').toLowerCase() });
    }
  }
  const kcal = amounts.get('208');
  const kj = amounts.get('268');
  const energy = kcal?.unit === 'kcal' ? kcal.amount : kj ? kj.amount / 4.184 : undefined;
  if (energy == null) return 'no-energy';
  const mg = (...numbers: string[]): number | undefined => {
    for (const number of numbers) {
      const found = amounts.get(number);
      const factor = found?.unit === 'g' ? 1000 : found?.unit === 'mg' ? 1 : undefined;
      if (found && factor) return Math.round(found.amount * factor);
    }
    return undefined;
  };
  const unitText = (food.servingSizeUnit ?? '').toLowerCase().trim();
  const unit = unitText === 'ml' || unitText === 'mlt' ? 'ml' : 'g';
  const measured = unit === 'ml' || unitText === 'g' || unitText === 'grm';
  const serving = measured && typeof food.servingSize === 'number' ? Math.round(food.servingSize) : 0;
  const result: UsPackagedFood = { code, fdcId: food.fdcId, name, unit, energyKcalPer100: Math.round(energy) };
  if (brand) result.brand = brand;
  if (serving >= 1 && serving <= 2000) result.servingSize = serving;
  const nutrients = {
    proteinMgPer100: mg('203'),
    fatMgPer100: mg('204'),
    carbMgPer100: mg('205'),
    fibreMgPer100: mg('291'),
    sugarMgPer100: mg('269', '2000'),
    satFatMgPer100: mg('606'),
    sodiumMgPer100: mg('307'),
  };
  for (const [key, value] of Object.entries(nutrients)) if (value != null) result[key as keyof typeof nutrients] = value;
  return result;
}
