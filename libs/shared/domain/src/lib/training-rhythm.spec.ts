import { nextWorkoutDue } from './training';

// 2026-12-21 is a Monday.
const MON = 1;
const WED = 3;
const FRI = 5;

describe('nextWorkoutDue (LP-476, LP-480)', () => {
  it('with no training days: the record only on the day of a workout, the next workout after', () => {
    expect(nextWorkoutDue(['2026-12-15', '2026-12-17'], '2026-12-17')).toBe('2026-12-18');
    expect(nextWorkoutDue(['2026-12-15', '2026-12-17'], '2026-12-20')).toBe('2026-12-18');
    expect(nextWorkoutDue([], '2026-12-17')).toBe('2026-12-17');
    // A day after today (a clock ahead) is not counted.
    expect(nextWorkoutDue(['2026-12-30'], '2026-12-17')).toBe('2026-12-17');
  });

  it('with training days: a training day not yet trained, never a day off', () => {
    // Trained Monday: Tuesday is off, Wednesday is next.
    expect(nextWorkoutDue(['2026-12-21'], '2026-12-21', [MON, WED, FRI])).toBe('2026-12-23');
    expect(nextWorkoutDue(['2026-12-21'], '2026-12-22', [MON, WED, FRI])).toBe('2026-12-23');
    expect(nextWorkoutDue(['2026-12-21'], '2026-12-23', [MON, WED, FRI])).toBe('2026-12-23');
  });

  it('carries a missed training day over to the next one', () => {
    // Last trained Friday the 18th, Monday missed: Tuesday off, Wednesday is next.
    expect(nextWorkoutDue(['2026-12-18'], '2026-12-22', [MON, WED, FRI])).toBe('2026-12-23');
    expect(nextWorkoutDue([], '2026-12-26', [MON])).toBe('2026-12-28');
  });
});
