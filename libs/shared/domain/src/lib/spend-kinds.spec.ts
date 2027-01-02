import type { Currency, SpendPayment } from '@life-portal/shared-types';
import { isSpending, likelyPairs } from './spend-kinds';

const rates = { GEL_USD: 1 / 2.6, USD_GEL: 2.6 };
const fxOn = (_day: string, into: Currency) => ({ displayCurrency: into, rates });
const move = (id: string, direction: 'in' | 'out', amountCents: number, currency: 'GEL' | 'USD', over: Partial<SpendPayment> = {}) =>
  ({ id, direction, amountCents, currency, kind: 'transfer', status: 'recorded', day: '2026-12-04', bank: 'tbc', ...over }) as SpendPayment;

describe('isSpending', () => {
  it('counts a transfer only once the owner has said what it was for', () => {
    const rent = move('a', 'out', 50000, 'GEL');
    expect(isSpending(rent)).toBe(false);
    expect(isSpending({ ...rent, decision: { kind: 'sorted', parts: [{ categoryId: 'rent' }], decidedAt: '2026-12-04' } })).toBe(true);
    expect(isSpending({ ...rent, kind: undefined })).toBe(true);
    expect(isSpending(move('b', 'in', 50000, 'GEL', { kind: undefined }))).toBe(false);
  });
});

describe('likelyPairs', () => {
  it('pairs one currency out and another in at about the day\u2019s rate, the closest first', () => {
    const found = likelyPairs([move('out', 'out', 260500, 'GEL'), move('near', 'in', 100000, 'USD'), move('far', 'in', 101500, 'USD'), move('other', 'in', 300000, 'GEL')], fxOn);
    expect([...found]).toEqual([
      ['out', { amountCents: 100000, currency: 'USD' }],
      ['near', { amountCents: 260500, currency: 'GEL' }],
    ]);
  });

  it('pairs the same amount leaving one bank and reaching the other, but not within one bank', () => {
    const out = move('out', 'out', 5000, 'GEL');
    expect(likelyPairs([out, move('in', 'in', 5000, 'GEL', { bank: 'bog', day: '2026-12-05' })], fxOn).size).toBe(2);
    expect(likelyPairs([out, move('in', 'in', 5000, 'GEL')], fxOn).size).toBe(0);
  });

  it('leaves alone another rate, another week, what is explained, and days without a rate', () => {
    const out = move('out', 'out', 260000, 'GEL');
    const back = move('in', 'in', 100000, 'USD');
    expect(likelyPairs([out, back], fxOn).size).toBe(2);
    expect(likelyPairs([out, { ...back, amountCents: 95000 }], fxOn).size).toBe(0);
    expect(likelyPairs([out, { ...back, day: '2026-12-07' }], fxOn).size).toBe(0);
    expect(likelyPairs([{ ...out, decision: { kind: 'sorted', parts: [{ categoryId: 'rent' }], decidedAt: '2026-12-04' } }, back], fxOn).size).toBe(0);
    expect(likelyPairs([out, back], (_day, into) => ({ displayCurrency: into, rates: {} })).size).toBe(0);
  });
});
