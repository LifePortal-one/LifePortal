import { addDays } from './dates';
import { timelapseFrame, timelapseOffsets, timelapsePick, timelapseSpeed } from './photo-timelapse';

describe('timelapse', () => {
  const days = ['2026-01-01', '2026-01-02', '2026-01-03', '2026-02-03', '2026-02-04'];

  it('holds a photo for as long as nothing followed it', () => {
    const offsets = timelapseOffsets(days);
    expect(offsets).toEqual([0, 1, 2, 33, 34]);
    expect([0, 0.9, 1, 2, 20, 32.9, 33, 34, 99].map((at) => timelapseFrame(offsets, at))).toEqual([0, 0, 1, 2, 2, 2, 3, 4, 4]);
  });

  it('starts at a pace that shows it all in about a quarter of a minute', () => {
    expect([10, 200, 365, 2000].map(timelapseSpeed)).toEqual([7, 14, 30, 90]);
  });

  it('thins daily photos when there are too many, keeping both ends and the photo after a gap', () => {
    const year = [...Array.from({ length: 300 }, (_, index) => addDays('2026-01-01', index)), '2026-12-25', '2026-12-26'];
    const kept = timelapsePick(year, 100);
    expect(kept.length).toBeLessThanOrEqual(100);
    expect(kept.length).toBeGreaterThan(70);
    expect([kept[0], kept[kept.length - 1]]).toEqual([0, 301]);
    expect(kept).toContain(300);
    expect(timelapsePick(days, 100)).toEqual([0, 1, 2, 3, 4]);
  });
});
