import { moneyAxisLabel, moneyAxisTicks } from './money-axis';

const labels = (amounts: number[]) => moneyAxisTicks(amounts).map(moneyAxisLabel);

describe('the money axis (LP-434)', () => {
  it('tells small balances apart', () => {
    expect(labels([1800])).toEqual(['0', '500', '1k', '1.5k', '2k']);
    expect(labels([120, 75.5])).toEqual(['0', '50', '100', '150']);
  });

  it('has round steps for larger ones', () => {
    expect(labels([12_000, 21_000])).toEqual(['0', '5k', '10k', '15k', '20k', '25k']);
    expect(labels([900_000, 1_150_000])).toEqual(['0', '500k', '1M', '1.5M']);
  });

  it('keeps zero on the axis when the balance falls below it', () => {
    expect(labels([2500, -800])).toEqual(['-1k', '0', '1k', '2k', '3k']);
    expect(labels([-300, -1200])).toEqual(['-1.5k', '-1k', '-500', '0']);
  });

  it.each([[[0]], [[0.4]], [[7]], [[999, -999]], [[1001]], [[-40, 160]], [[4_999, 310]], [[87_654, -12_345]], [[2_400_000]]])(
    'stays even, short, distinct and around the balances for %j',
    (amounts) => {
      const ticks = moneyAxisTicks(amounts);
      const step = ticks[1] - ticks[0];
      ticks.slice(1).forEach((tick, index) => expect(tick - ticks[index]).toBe(step));
      expect(ticks.length).toBeLessThanOrEqual(6);
      expect(ticks).toContain(0);
      expect(ticks[0]).toBeLessThanOrEqual(Math.min(...amounts));
      expect(ticks[ticks.length - 1]).toBeGreaterThanOrEqual(Math.max(...amounts));
      expect(new Set(ticks.map(moneyAxisLabel)).size).toBe(ticks.length);
      ticks.forEach((tick) => expect(moneyAxisLabel(tick).length).toBeLessThanOrEqual(6));
    },
  );

  it('has none without a balance', () => {
    expect(moneyAxisTicks([])).toEqual([]);
  });
});
