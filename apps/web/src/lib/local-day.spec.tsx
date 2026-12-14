import { act, render, screen } from '@testing-library/react';
import { dayLabel, pastDayLabel, useToday } from './local-day';

function Day({ startHour }: { startHour?: number }) {
  return <p data-testid="day">{String(useToday(startHour))}</p>;
}
const shown = () => screen.getByTestId('day').textContent;

beforeEach(() => jest.useFakeTimers({ now: new Date(2026, 11, 13, 22, 0) }));
afterEach(() => jest.useRealTimers());

it('LP-442: is the new day when the app comes back in the morning', () => {
  render(<Day />);
  expect(shown()).toBe('2026-12-13');
  // In the background no timer ran: only the clock moved.
  jest.setSystemTime(new Date(2026, 11, 14, 9, 0));
  act(() => void document.dispatchEvent(new Event('visibilitychange')));
  expect(shown()).toBe('2026-12-14');
});

it('LP-442: turns by itself at the hour the day starts, not at midnight', () => {
  render(<Day startHour={2} />);
  act(() => void jest.advanceTimersByTime(3 * 3_600_000));
  expect(shown()).toBe('2026-12-13');
  act(() => void jest.advanceTimersByTime(3_600_000 + 60_000));
  expect(shown()).toBe('2026-12-14');
});

it('LP-443: names the day of figures that are not today’s, and says nothing of today’s', () => {
  expect(pastDayLabel('2026-12-12', '2026-12-14')).toBe('12 Dec');
  expect(pastDayLabel('2026-12-31', '2027-01-01')).toBe('31 Dec');
  expect(pastDayLabel('2026-12-14', '2026-12-14')).toBeUndefined();
  expect(pastDayLabel(undefined, '2026-12-14')).toBeUndefined();
  expect(pastDayLabel('2026-12-13', null)).toBeUndefined();
});

it('LP-447: names the day a meal goes on', () => {
  expect(dayLabel('2026-12-14', '2026-12-14')).toBe('Today');
  expect(dayLabel('2026-12-13', '2026-12-14')).toBe('Yesterday');
  expect(dayLabel('2026-12-31', '2027-01-01')).toBe('Yesterday');
  expect(dayLabel('2026-12-07', '2026-12-14')).toMatch(/^Mon,? 7 Dec$/);
});
