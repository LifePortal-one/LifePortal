import { weightAxisTicks } from './weight-axis';

describe('weightAxisTicks', () => {
  it('has even half-kilogram steps for weigh-ins close together (LP-425)', () => {
    expect(weightAxisTicks([70.5, 70])).toEqual([69, 69.5, 70, 70.5, 71, 71.5]);
    expect(weightAxisTicks([70])).toEqual([69, 69.5, 70, 70.5, 71]);
  });

  it.each([[[70.2]], [[70.3, 71.1]], [[82.4, 80.9, 79.7]], [[96.3, 71.8]], [[140, 65.1]]])(
    'stays even, short and around the weights for %j',
    (kgs) => {
      const ticks = weightAxisTicks(kgs);
      const step = ticks[1] - ticks[0];
      expect([0.5, 1, 2, 5, 10, 20]).toContain(step);
      ticks.slice(1).forEach((tick, index) => expect(tick - ticks[index]).toBe(step));
      expect(ticks.length).toBeLessThanOrEqual(6);
      expect(ticks[0]).toBeLessThanOrEqual(Math.min(...kgs) - 1);
      expect(ticks[ticks.length - 1]).toBeGreaterThanOrEqual(Math.max(...kgs) + 1);
    },
  );

  it('has none without a weigh-in', () => {
    expect(weightAxisTicks([])).toEqual([]);
  });
});
