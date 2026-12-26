import { barcodeForms, barcodeMarket, canonicalBarcode, sameBarcode, tidyLabelName, usPackagedFood, type UsdaBrandedFood } from './packaged-foods';

describe('canonicalBarcode', () => {
  it('gives one form to the same US packet read as 12, 13 or 14 digits, or without its zeros', () => {
    for (const code of ['036000291452', '0036000291452', '00036000291452', '36000291452']) expect(canonicalBarcode(code)).toBe('0036000291452');
  });
  it('expands UPC-E by each of its rules', () => {
    // Pairs from the UPC-E definition: last digit 0-2, 3, 4 and 5-9.
    expect(canonicalBarcode('04252614')).toBe('0042100005264');
    expect(canonicalBarcode('01234531')).toBe(canonicalBarcode('012300000451') ?? 'none');
    expect(canonicalBarcode('01234558')).toBe(canonicalBarcode('012345000058') ?? 'none');
  });
  it('keeps EAN-13 and EAN-8, and refuses a wrong check digit, a carton and a non-code', () => {
    expect(canonicalBarcode('7622202841606')).toBe('7622202841606');
    expect(canonicalBarcode('96385074')).toBe('0000096385074');
    for (const code of ['7622202841607', '10036000291459', '0000000000000', '123', 'abc', '']) expect(canonicalBarcode(code)).toBeUndefined();
  });
  it('lists the forms a code may be kept under, and compares by them', () => {
    expect(barcodeForms('036000291452')).toEqual(['036000291452', '0036000291452']);
    expect(barcodeForms('0036000291452')).toEqual(['0036000291452', '036000291452']);
    expect(barcodeForms('04252614')).toEqual(['04252614', '0042100005264', '042100005264']);
    expect(barcodeForms('96385074')).toContain('96385074');
    expect(barcodeForms('123')).toEqual(['123']);
    expect(sameBarcode('036000291452', '0036000291452')).toBe(true);
    expect(sameBarcode('123', '123')).toBe(true);
    expect(sameBarcode('036000291452', '7622202841606')).toBe(false);
    expect(sameBarcode(undefined, undefined)).toBe(false);
  });
});

describe('barcodeMarket', () => {
  it('tells a US packet from another, and from a code a shop prints itself', () => {
    expect(barcodeMarket('049000028911')).toBe('us');
    expect(barcodeMarket('04252614')).toBe('us');
    expect(barcodeMarket('7622202841606')).toBe('other');
    expect(barcodeMarket('96385074')).toBe('other');
    expect(barcodeMarket('201234567899')).toBe('store');
    expect(barcodeMarket('2012345678903')).toBe('store');
  });
});

describe('usPackagedFood', () => {
  const amount = (number: string, value: number, unitName = 'G') => ({ amount: value, nutrient: { number, unitName } });
  const cookies: UsdaBrandedFood = {
    fdcId: 1,
    description: 'CHOCOLATE CHIP COOKIES WITH NUTS, CHOCOLATE CHIP COOKIES WITH NUTS',
    gtinUpc: '036000291452',
    brandOwner: "Baker's Foods, Inc.",
    servingSize: 28.4,
    servingSizeUnit: 'GRM',
    foodNutrients: [amount('208', 480, 'KCAL'), amount('203', 5.36), amount('204', 24), amount('205', 62), amount('307', 321, 'MG')],
  };
  it('reads the label per 100 g, leaving what it lacks absent', () => {
    expect(usPackagedFood(cookies)).toEqual({
      code: '0036000291452', fdcId: 1, name: 'Chocolate Chip Cookies with Nuts', brand: "Baker's Foods", unit: 'g', servingSize: 28,
      energyKcalPer100: 480, proteinMgPer100: 5360, fatMgPer100: 24000, carbMgPer100: 62000, sodiumMgPer100: 321,
    });
  });
  it('keeps a drink in millilitres, and drops a serving in another unit', () => {
    expect(usPackagedFood({ ...cookies, servingSize: 240, servingSizeUnit: 'ml' })).toMatchObject({ unit: 'ml', servingSize: 240 });
    expect(usPackagedFood({ ...cookies, servingSize: 5, servingSizeUnit: 'IU' })).not.toHaveProperty('servingSize');
  });
  it('says why a product is left out', () => {
    expect(usPackagedFood({ ...cookies, gtinUpc: '036000291453' })).toBe('no-barcode');
    expect(usPackagedFood({ ...cookies, description: ' ' })).toBe('no-name');
    expect(usPackagedFood({ ...cookies, foodNutrients: [amount('203', 5)] })).toBe('no-energy');
  });
  it('prefers the brand on the packet to the company, and leaves mixed case alone', () => {
    expect(usPackagedFood({ ...cookies, brandName: "REESE'S" })).toMatchObject({ brand: "Reese's" });
    expect(usPackagedFood({ ...cookies, brandName: 'HANNAFORD', description: 'HANNAFORD, SELTZER WATER, LEMON' })).toMatchObject({ name: 'Seltzer Water, Lemon', brand: 'Hannaford' });
    expect(tidyLabelName('Greek Yogurt, plain')).toBe('Greek Yogurt, plain');
  });
});
