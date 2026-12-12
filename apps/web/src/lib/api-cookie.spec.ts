/**
 * Issue #29: with the API on this origin (`/api`), no token is readable from storage. The refresh
 * token is an HttpOnly cookie the browser sends by itself; the access token lives in memory.
 */
type Api = typeof import('./api');
type Send = typeof import('./offline/send');
let cookieSession: Api['cookieSession'];
let request: Api['request'];
let tokens: Api['tokens'];
let sendAs: Send['sendAs'];

beforeAll(async () => {
  // The mode is fixed when the module loads, from the build-time API address.
  process.env['NEXT_PUBLIC_API_URL'] = '/api';
  ({ cookieSession, request, tokens } = await import('./api'));
  ({ sendAs } = await import('./offline/send'));
});
afterAll(() => {
  delete process.env['NEXT_PUBLIC_API_URL'];
});

type Reply = { status: number; body: unknown };
const calls: { path: string; init?: RequestInit }[] = [];
function serve(handler: (path: string, init?: RequestInit) => Reply) {
  calls.length = 0;
  global.fetch = jest.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const path = String(url).replace(/^\/api/, '');
    calls.push({ path, init });
    const { status, body } = handler(path, init);
    return { ok: status < 300, status, json: async () => body, statusText: '' };
  }) as unknown as typeof fetch;
}
const jwt = (sub: string) => `h.${btoa(JSON.stringify({ sub }))}.s`;
const headerOf = (init: RequestInit | undefined, name: string) => (init?.headers as Record<string, string>)[name];

beforeEach(() => {
  window.localStorage.clear();
  tokens.clear();
});

it('is on when the API is on this origin', () => {
  expect(cookieSession).toBe(true);
});

it('keeps the access token in memory and only a user id hint in storage', () => {
  tokens.set({ accessToken: jwt('u1') });
  expect(tokens.access).toBe(jwt('u1'));
  expect(Object.keys(window.localStorage)).toEqual(['lp.session']);
  expect(window.localStorage.getItem('lp.session')).toBe('u1');
  expect(tokens.present).toBe(true);
  expect(tokens.subject).toBe('u1');
});

it('after a reload, refreshes from the cookie and replays, sending no token', async () => {
  window.localStorage.setItem('lp.session', 'u1'); // what a reload leaves behind
  serve((path, init) => {
    if (path === '/auth/refresh') return { status: 200, body: { accessToken: jwt('u1'), expiresIn: 900 } };
    return headerOf(init, 'Authorization') === `Bearer ${jwt('u1')}` ? { status: 200, body: { ok: true } } : { status: 401, body: {} };
  });
  await expect(request('/me')).resolves.toEqual({ ok: true });
  const refresh = calls.find((call) => call.path === '/auth/refresh');
  expect(refresh?.init?.body).toBe('{}');
  expect(headerOf(refresh?.init, 'x-lp-session')).toBe('cookie');
  for (const call of calls) expect(headerOf(call.init, 'x-lp-session')).toBe('cookie');
});

it('moves tokens kept before #29 into the cookie once, then forgets them', async () => {
  window.localStorage.setItem('lp.accessToken', 'old-access');
  window.localStorage.setItem('lp.refreshToken', 'old-refresh');
  expect(tokens.present).toBe(true);
  serve((path, init) => {
    if (path === '/auth/refresh') return { status: 200, body: { accessToken: jwt('u1'), expiresIn: 900 } };
    return headerOf(init, 'Authorization') ? { status: 200, body: { ok: true } } : { status: 401, body: {} };
  });
  await expect(request('/me')).resolves.toEqual({ ok: true });
  expect(calls.find((call) => call.path === '/auth/refresh')?.init?.body).toBe(JSON.stringify({ refreshToken: 'old-refresh' }));
  expect(window.localStorage.getItem('lp.refreshToken')).toBeNull();
  expect(window.localStorage.getItem('lp.accessToken')).toBeNull();
});

it('signs out completely when the cookie is refused', async () => {
  window.localStorage.setItem('lp.session', 'u1');
  serve(() => ({ status: 401, body: {} }));
  await expect(request('/me')).rejects.toThrow(/sign in again/i);
  expect(tokens.present).toBe(false);
});

it('stays signed in when the refresh is rate limited (LP-385)', async () => {
  window.localStorage.setItem('lp.session', 'u1');
  serve((path) => (path === '/auth/refresh' ? { status: 429, body: { code: 'RATE_LIMITED' } } : { status: 401, body: {} }));
  await expect(request('/me')).rejects.toThrow(/no connection/i);
  expect(tokens.present).toBe(true);
  expect(tokens.subject).toBe('u1');
});

it('never replays a write for another account after a reload (spec 034)', async () => {
  window.localStorage.setItem('lp.session', 'u2');
  serve(() => ({ status: 200, body: {} }));
  const send = sendAs('u1');
  await expect(
    send({ id: 'w1', kind: 'request', method: 'POST', path: '/x', body: {}, createdAt: Date.now() } as never, async () => undefined),
  ).rejects.toThrow(/another account/);
  expect(calls).toHaveLength(0);
});

describe('renewing before asking (LP-377)', () => {
  const timed = (sub: string, life: number) => `h.${btoa(JSON.stringify({ sub, iat: 5_000, exp: 5_000 + life }))}.s`;
  const server = (path: string, init?: RequestInit): Reply => {
    if (path === '/auth/refresh') return { status: 200, body: { accessToken: timed('u1', 900), expiresIn: 900 } };
    return headerOf(init, 'Authorization') === `Bearer ${timed('u1', 900)}` ? { status: 200, body: { ok: true } } : { status: 401, body: {} };
  };

  it('renews first when a reload left no token, once for everyone, and nothing is refused', async () => {
    window.localStorage.setItem('lp.session', 'u1');
    serve(server);
    await Promise.all(['/a', '/b', '/c', '/d', '/e', '/f'].map((path) => request(path)));
    expect(calls.map((call) => call.path)).toEqual(['/auth/refresh', '/a', '/b', '/c', '/d', '/e', '/f']);
  });

  it('renews a token about to end by how long ago it arrived, not by the clock it was made with', async () => {
    const start = 1_900_000_000_000;
    const clock = jest.spyOn(Date, 'now').mockReturnValue(start);
    tokens.set({ accessToken: timed('u1', 900) });
    serve(server);
    clock.mockReturnValue(start + 800_000);
    await request('/a');
    expect(calls.map((call) => call.path)).toEqual(['/a']);
    clock.mockReturnValue(start + 880_000);
    await request('/b');
    expect(calls.map((call) => call.path)).toEqual(['/a', '/auth/refresh', '/b']);
    // The clock was set back: not knowing, it asks and lets the server say.
    clock.mockReturnValue(start - 10_000_000);
    await request('/c');
    expect(calls.map((call) => call.path).slice(3)).toEqual(['/c']);
    clock.mockRestore();
  });

  it('never renews without a session, and keeps it when nobody answers', async () => {
    serve(() => ({ status: 401, body: {} }));
    await expect(request('/a')).rejects.toMatchObject({ status: 401 });
    expect(calls[0].path).toBe('/a');
    window.localStorage.setItem('lp.session', 'u1');
    serve((path) => (path === '/auth/refresh' ? { status: 503, body: {} } : { status: 401, body: {} }));
    await expect(request('/a')).rejects.toMatchObject({ name: 'NetworkError' });
    expect(calls.map((call) => call.path)).toEqual(['/auth/refresh']);
    expect(window.localStorage.getItem('lp.session')).toBe('u1');
  });
});
