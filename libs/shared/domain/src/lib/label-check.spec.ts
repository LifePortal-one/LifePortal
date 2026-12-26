import { labelDoubt, looksLikeKilojoules, portionWeight, settleReading } from './label-check';

const burger = { energyKcal: 224, proteinG: 12, carbG: 26, fatG: 7.8, sugarG: 2.7, satFatG: 2 };

describe('labelDoubt (LP-551)', () => {
  it('accepts a label that adds up', () => {
    expect(labelDoubt(burger)).toBeUndefined();
  });
  it('notices protein and fat read for each other', () => {
    expect(labelDoubt({ ...burger, proteinG: 7.8, fatG: 12 })).toEqual({ kind: 'swapped', a: 'protein', b: 'fat', fits: { proteinG: 12, carbG: 26, fatG: 7.8 } });
  });
  it('notices carbohydrate and fat read for each other', () => {
    expect(labelDoubt({ energyKcal: 224, proteinG: 12, carbG: 7.8, fatG: 26 })).toEqual({ kind: 'swapped', a: 'carbohydrate', b: 'fat', fits: { proteinG: 12, carbG: 26, fatG: 7.8 } });
  });
  it('notices a part larger than its whole', () => {
    expect(labelDoubt({ ...burger, sugarG: 30 })).toMatchObject({ kind: 'part', part: 'sugar' });
    expect(labelDoubt({ ...burger, satFatG: 9 })).toMatchObject({ kind: 'part', part: 'saturated fat' });
  });
  it('notices calories the macros cannot come to', () => {
    expect(labelDoubt({ energyKcal: 527, proteinG: 12, carbG: 26, fatG: 7.8 })).toEqual({ kind: 'sum', energyKcal: 222 });
  });
  it('notices kilojoules taken for kcal', () => {
    expect(labelDoubt({ ...burger, energyKcal: 943 })).toEqual({ kind: 'kilojoules', energyKcal: 225 });
    expect(looksLikeKilojoules(2216, 527)).toBe(true);
    expect(looksLikeKilojoules(527, 224)).toBe(false);
  });
  it('leaves fibre-rich and near-zero labels alone', () => {
    // Oat bran (EU: fibre beside the carbohydrate) and crispbread (US: fibre inside it).
    expect(labelDoubt({ energyKcal: 361, proteinG: 17, carbG: 50, fatG: 7, fibreG: 15 })).toBeUndefined();
    expect(labelDoubt({ energyKcal: 330, proteinG: 10, carbG: 80, fatG: 2, fibreG: 20 })).toBeUndefined();
    expect(labelDoubt({ energyKcal: 1, proteinG: 0, carbG: 0, fatG: 0 })).toBeUndefined();
  });
});

describe('settleReading (LP-551)', () => {
  const menu = { energyKcal: 527, proteinG: 28, carbG: 62, fatG: 18 };
  it('leaves a sound reading alone', () => {
    const sound = { numbers: burger, basis: 'per100' as const, servingSize: 235, portionKcal: 527 };
    expect(settleReading(sound)).toEqual({ ...sound, guessed: false });
  });
  it('takes nutrients over 100 g for a portion and keeps a weight that can hold them', () => {
    expect(settleReading({ numbers: menu, basis: 'per100', servingSize: 200, portionKcal: 2216 })).toMatchObject({ basis: 'portion', servingSize: 200, portionKcal: 0, guessed: false });
    expect(settleReading({ numbers: menu, basis: 'per100', servingSize: 100, portionKcal: 0 })).toMatchObject({ basis: 'portion', servingSize: 230, guessed: true });
    expect(settleReading({ numbers: menu, basis: 'portion', servingSize: 0, portionKcal: 0 })).toMatchObject({ servingSize: 230, guessed: true });
  });
  it('drops a weight worked out from kilojoules and kcal', () => {
    expect(settleReading({ numbers: menu, basis: 'portion', servingSize: 421, portionKcal: 2216 })).toMatchObject({ servingSize: 230, guessed: true });
    expect(settleReading({ numbers: menu, basis: 'portion', servingSize: 421, portionKcal: 0 })).toMatchObject({ servingSize: 421, guessed: false });
  });
  it('turns kilojoules into kcal, using the printed kcal when there is one', () => {
    expect(settleReading({ numbers: { ...menu, energyKcal: 2216 }, basis: 'portion', servingSize: 235, portionKcal: 527 }).numbers.energyKcal).toBe(527);
    expect(settleReading({ numbers: { ...menu, energyKcal: 2216 }, basis: 'portion', servingSize: 235, portionKcal: 0 }).numbers.energyKcal).toBeCloseTo(529.6, 1);
  });
});

describe('portionWeight', () => {
  it('works out the portion from both columns', () => {
    expect(portionWeight(527, 224)).toBe(235);
    expect(portionWeight(0, 224)).toBeUndefined();
    expect(portionWeight(527, 0)).toBeUndefined();
  });
});
