import type { Currency, SpendPayment } from '@life-portal/shared-types';
import { tooOldToAsk } from './money-moves';
import { averageLife } from './money-plan';
import { shareCents } from './money';
import { repaidOptions, repaidShares, repaysGuess } from './repaid';
import { sortedOf, spentByCategory, spentCents } from './spend-categories';

const fxOn = (_day: string, into: Currency = 'GEL') => ({ displayCurrency: into, rates: { USD_GEL: 2.5, GEL_USD: 0.4 } });
const pay = (id: string, amountCents: number, day: string, over: Partial<SpendPayment> = {}): SpendPayment => ({ id, userId: 'u', amountCents, currency: 'GEL', merchant: id, at: `${day}T12:00:00Z`, day, direction: 'out', source: 'sms', status: 'recorded', createdAt: '', updatedAt: '', ...over });
const into = (id: string, amountCents: number, day: string, over: Partial<SpendPayment> = {}) => pay(id, amountCents, day, { direction: 'in', kind: 'transfer', merchant: undefined, ...over });

const gift = pay('gift', 19_900, '2026-06-10');
const back = into('back', 10_000, '2026-06-11');

describe('money paid back by others (LP-624)', () => {
  it('leaves the person their own part, and takes it off every part of a split alike', () => {
    const paid = { ...gift, repaid: [{ id: 'back', day: '2026-06-11', cents: 10_000 }] };
    expect(spentCents(paid)).toBe(9_900);
    const split: SpendPayment = { ...paid, decision: { kind: 'sorted', decidedAt: '', parts: [{ categoryId: 'a' }, { categoryId: 'b', amountCents: 4_900 }] } };
    const parts = sortedOf(split, new Map(), new Set(['a', 'b'])).sorted?.parts ?? [];
    expect(parts.map((part) => part.cents)).toEqual([7_462, 2_438]);
    expect([...spentByCategory([{ ...split, sorted: { by: 'person', parts } }], fxOn).values()].reduce((sum, each) => sum + each.cents, 0)).toBe(9_900);
    // More came back than it cost: nothing was spent, and it is never below zero.
    expect(spentCents({ ...gift, repaid: [{ id: 'x', day: '', cents: 30_000 }] })).toBe(0);
    expect(averageLife([pay('old', 3_000, '2026-05-01'), paid], new Set(), '2026-06-30', fxOn)).toBe(Math.round((12_900 / 60) * (365.25 / 12)));
  });

  it('puts what it is a share of first, and leaves out what it cannot be for', () => {
    const payments = [gift, back, pay('near', 700, '2026-06-11'), pay('third', 30_000, '2026-04-20'), pay('ancient', 20_000, '2026-01-01'), pay('later', 20_000, '2026-06-30'), pay('move', 20_000, '2026-06-10', { kind: 'own' }), pay('closed', 20_000, '2026-06-10', { repaid: [{ id: 'other', day: '', cents: 20_000 }] })];
    expect(repaidOptions(back, payments, fxOn).map((each) => [each.payment.id, each.fits])).toEqual([['gift', 'half'], ['third', 'third'], ['near', undefined]]);
    // The other way round: money in that says nothing else, in any currency.
    const dollars = into('dollars', 4_000, '2026-06-12', { currency: 'USD' });
    const salary = into('salary', 10_000, '2026-06-12', { move: { to: 'salary', by: 'person' } });
    expect(repaidOptions(gift, [gift, back, dollars, salary], fxOn).map((each) => [each.payment.id, each.fits])).toEqual([['back', 'half'], ['dollars', 'half']]);
  });

  it('still offers what it was said to be for, and a share beside another friend’s', () => {
    const three = pay('three', 30_000, '2026-06-10', { repaid: [{ id: 'first', day: '', cents: 10_000 }] });
    expect(repaidOptions(back, [three], fxOn)[0].fits).toBe('third');
    const full = { ...gift, repaid: [{ id: 'other', day: '', cents: 19_900 }] };
    expect(repaidOptions(back, [full], fxOn)).toEqual([]);
    expect(repaidOptions({ ...back, move: { to: 'repaid', by: 'person', for: [{ paymentId: 'gift', cents: 1 }] } }, [full], fxOn)).toHaveLength(1);
  });

  it('is shared between several payments by what is left of each, its own last answer left out', () => {
    const dinner = pay('dinner', 12_000, '2026-06-10', { repaid: [{ id: 'back', day: '', cents: 6_000 }] });
    expect(repaidShares(into('back', 9_000, '2026-06-11'), [dinner, pay('taxi', 6_000, '2026-06-10')], fxOn)).toEqual([{ paymentId: 'dinner', cents: 6_000 }, { paymentId: 'taxi', cents: 3_000 }]);
    expect(repaidShares(into('usd', 1_000, '2026-06-11', { currency: 'USD' }), [pay('a', 2_500, '2026-06-10'), pay('b', 1_000, '2026-06-10', { currency: 'USD' })], fxOn)).toEqual([{ paymentId: 'a', cents: 500 }, { paymentId: 'b', cents: 500 }]);
    expect(shareCents(100, [1, 1, 1]).reduce((sum, each) => sum + each, 0)).toBe(100);
    expect(shareCents(100, [0, 0])).toEqual([0, 0]);
  });

  it('is guessed only when exactly one payment of the last week fits', () => {
    expect(repaysGuess(back, [gift, back], fxOn)).toEqual({ paymentId: 'gift', name: 'gift', fits: 'half', cents: 19_900, currency: 'GEL', day: '2026-06-10' });
    expect(repaysGuess(back, [gift, pay('other', 30_000, '2026-06-09')], fxOn)).toBeUndefined();
    expect(repaysGuess(back, [{ ...gift, day: '2026-06-01' }], fxOn)).toBeUndefined();
    expect(repaysGuess({ ...back, kind: undefined }, [gift], fxOn)).toBeUndefined();
  });
});

it('stops asking about old transfers and cash, never about shops', () => {
  const old = (kind: 'shop' | 'amount' | 'cash', last: string) => tooOldToAsk({ kind, last }, '2026-06-30');
  expect([old('amount', '2026-05-15'), old('amount', '2026-05-16'), old('cash', '2026-01-01'), old('shop', '2026-01-01')]).toEqual([true, false, true, false]);
});
