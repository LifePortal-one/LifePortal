import { ANSWER_WITHIN_MS, NetworkError, request, tokens } from './api';

/** LP-380: a connection that died without saying so must not hold up everything behind it. */
const never = (_url: unknown, init?: RequestInit) =>
  new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError'))));

beforeEach(() => {
  jest.useFakeTimers();
  window.localStorage.clear();
  tokens.set({ accessToken: 'a1', refreshToken: 'r1' });
});
afterEach(() => jest.useRealTimers());

const outcome = (work: Promise<unknown>) => {
  const seen: { error?: unknown; done: boolean } = { done: false };
  void work.then(
    () => (seen.done = true),
    (error) => Object.assign(seen, { error, done: true }),
  );
  return seen;
};

it('gives up on a read and on a queued write after half a minute, as "no answer"', async () => {
  global.fetch = jest.fn(never) as unknown as typeof fetch;
  const read = outcome(request('/training/profile'));
  const queued = outcome(request('/training/sets/1', { method: 'PATCH', body: {}, headers: { 'Idempotency-Key': 'k-12345678' } }));
  const photo = outcome(request('/nutrition/meal-guess', { method: 'POST', body: {}, headers: { 'Idempotency-Key': 'meal-photo:1' } }));
  const plain = outcome(request('/ai/chat/messages', { method: 'POST', body: {} }));
  await jest.advanceTimersByTimeAsync(ANSWER_WITHIN_MS + 1);
  for (const each of [read, queued]) {
    expect(each.error).toBeInstanceOf(NetworkError);
    // It may have arrived: the outbox sends it again with the same key.
    expect((each.error as NetworkError).notSent).toBe(false);
  }
  // A model may think for longer, and a write without a key is not given up early.
  expect([photo.done, plain.done]).toEqual([false, false]);
});

it('gives up on a body that never finishes', async () => {
  global.fetch = jest.fn(async (_url: unknown, init?: RequestInit) => ({
    ok: true,
    status: 200,
    json: () => never(_url, init),
  })) as unknown as typeof fetch;
  const read = outcome(request('/training/profile'));
  await jest.advanceTimersByTimeAsync(90_000);
  expect(read.error).toBeInstanceOf(NetworkError);
});

it('a renewal that hangs keeps the session and lets the next request try again', async () => {
  let hang = true;
  global.fetch = jest.fn(async (url: string, init?: RequestInit) => {
    if (String(url).endsWith('/auth/refresh')) {
      if (hang) return never(url, init);
      return { ok: true, status: 200, json: async () => ({ accessToken: 'a2', refreshToken: 'r2', expiresIn: 900 }) };
    }
    const auth = (init?.headers as Record<string, string>)['Authorization'];
    return auth === 'Bearer a2' ? { ok: true, status: 200, json: async () => ({ fine: true }) } : { ok: false, status: 401, statusText: '', json: async () => ({}) };
  }) as unknown as typeof fetch;
  const first = outcome(request('/me'));
  await jest.advanceTimersByTimeAsync(ANSWER_WITHIN_MS + 1);
  expect(first.error).toBeInstanceOf(NetworkError);
  expect(tokens.refresh).toBe('r1');
  hang = false;
  await expect(request('/me')).resolves.toEqual({ fine: true });
});
