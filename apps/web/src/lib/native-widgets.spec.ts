/** LP-380: the widgets' numbers are read when they may be old, not at every glance at the app. */
const listeners: ((method: string, path: string) => void)[] = [];
const get = jest.fn(async () => ({ day: '2026-12-13' }));
const update = jest.fn(async () => undefined);
jest.mock('./api', () => ({
  api: { get: () => get() },
  tokens: { present: true, subject: 'me' },
  onSuccessfulWrite: (listener: (method: string, path: string) => void) => {
    listeners.push(listener);
    return () => undefined;
  },
}));
jest.mock('./native', () => ({ nativePluginAvailable: () => true }));
jest.mock('./hooks', () => ({ revalidate: jest.fn() }));
jest.mock('@capacitor/core', () => ({
  registerPlugin: () => ({ update: () => update(), clear: async () => undefined, addListener: async () => ({ remove: async () => undefined }) }),
}));

import { clearWidgets, refreshOldWidgets, startWidgetSync } from './native-widgets';

const look = async (state: 'visible' | 'hidden') => {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
  document.dispatchEvent(new Event('visibilitychange'));
  await jest.advanceTimersByTimeAsync(0);
};
const wrote = (path: string) => listeners.forEach((listener) => listener('POST', path));

it('reads on opening, after a save, and when old; not on every hide and show', async () => {
  jest.useFakeTimers({ now: new Date('2026-12-13T10:00:00') });
  const stop = startWidgetSync(() => undefined);
  await jest.advanceTimersByTimeAsync(0);
  refreshOldWidgets(); // the session was confirmed
  await jest.advanceTimersByTimeAsync(0);
  expect(get).toHaveBeenCalledTimes(1);
  await look('hidden');
  await look('visible');
  expect(get).toHaveBeenCalledTimes(1);

  wrote('/nutrition/entries');
  await jest.advanceTimersByTimeAsync(4001);
  expect(get).toHaveBeenCalledTimes(2);

  // Three sets: nothing, until the app is left.
  for (let n = 0; n < 3; n += 1) wrote('/training/sessions/abc/exercises/def/sets');
  await jest.advanceTimersByTimeAsync(10_000);
  expect(get).toHaveBeenCalledTimes(2);
  await look('hidden');
  expect(get).toHaveBeenCalledTimes(3);
  wrote('/training/sessions/abc/finish');
  await jest.advanceTimersByTimeAsync(4001);
  expect(get).toHaveBeenCalledTimes(4);

  await jest.advanceTimersByTimeAsync(16 * 60 * 1000);
  await look('visible');
  expect(get).toHaveBeenCalledTimes(5);

  // Signing out forgets: the next account starts with a read.
  clearWidgets();
  refreshOldWidgets();
  await jest.advanceTimersByTimeAsync(0);
  expect(get).toHaveBeenCalledTimes(6);
  stop();
  jest.useRealTimers();
});
