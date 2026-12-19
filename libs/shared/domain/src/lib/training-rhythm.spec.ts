import { nextWorkoutDue } from './training';

describe('nextWorkoutDue (LP-476)', () => {
  it('adds the usual gap to the last day trained', () => {
    // Every other day, once three days: the usual gap is two.
    expect(nextWorkoutDue(['2026-12-10', '2026-12-12', '2026-12-15', '2026-12-17'], '2026-12-17')).toBe('2026-12-19');
    expect(nextWorkoutDue(['2026-12-15', '2026-12-16', '2026-12-17'], '2026-12-18')).toBe('2026-12-18');
  });

  it('leaves breaks out, counts a day once and ignores days after today', () => {
    expect(nextWorkoutDue(['2026-10-01', '2026-12-14', '2026-12-17', '2026-12-17', '2026-12-30'], '2026-12-18')).toBe('2026-12-20');
  });

  it('keeps the gap between one and seven days, and guesses two after a first workout', () => {
    expect(nextWorkoutDue(['2026-11-20', '2026-12-01', '2026-12-12'], '2026-12-12')).toBe('2026-12-19');
    expect(nextWorkoutDue(['2026-12-17'], '2026-12-17')).toBe('2026-12-19');
    expect(nextWorkoutDue([], '2026-12-17')).toBeUndefined();
  });
});
