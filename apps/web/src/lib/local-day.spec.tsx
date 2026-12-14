import { act, render, screen } from '@testing-library/react';
import { useToday } from './local-day';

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
