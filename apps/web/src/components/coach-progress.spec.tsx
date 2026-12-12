/** LP-380: the coach's steps come over the live connection; nothing is asked while it is up. */
import { act, render, screen } from '@testing-library/react';

const live = { connected: true, handler: undefined as ((event: unknown) => void) | undefined };
const get = jest.fn(async () => ({ steps: ['Reading your training'] }));
jest.mock('../lib/live', () => ({
  useLiveConnected: () => live.connected,
  useLiveEvents: (handler: (event: unknown) => void) => {
    live.handler = handler;
  },
}));
jest.mock('../lib/api', () => ({ ...jest.requireActual('../lib/api'), api: { get: () => get() } }));

import { CoachProgress } from './ai-chat';

beforeEach(() => jest.useFakeTimers());
afterEach(() => jest.useRealTimers());

it('shows the steps it is told, asking nothing', async () => {
  live.connected = true;
  render(<CoachProgress />);
  act(() => live.handler?.({ type: 'coachStep', steps: ['Reading your plan'] }));
  expect(screen.getByText('Reading your plan')).toBeTruthy();
  await act(() => jest.advanceTimersByTimeAsync(30_000));
  expect(get).not.toHaveBeenCalled();
});

it('asks now and then while the connection is down', async () => {
  live.connected = false;
  render(<CoachProgress />);
  await act(() => jest.advanceTimersByTimeAsync(30_000));
  expect(screen.getByText('Reading your training')).toBeTruthy();
  // At 1 s, 2 s, then every 4 s: 30 s took about 33 questions before.
  expect(get.mock.calls.length).toBeGreaterThanOrEqual(7);
  expect(get.mock.calls.length).toBeLessThanOrEqual(9);
});
