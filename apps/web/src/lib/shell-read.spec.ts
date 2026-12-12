/** LP-377: the frame's small reads come in one answer, and each part is handed out once. */
type Shell = typeof import('./shell-read');
let shell: Shell;
let asked: string[];
let answers: Record<string, { status: number; body?: unknown }>;
const day = () => jest.requireActual<typeof import('./local-day')>('./local-day').todayLocal();

beforeEach(async () => {
  jest.resetModules();
  window.localStorage.clear();
  asked = [];
  answers = { '/shell': { status: 200, body: { today: day(), parts: { '/auth/me': { id: 'u1' }, '/portal': { cohort: 'public' }, '/messages/unread': { count: 2 }, '/ai/plan': { tier: 'free' } } } } };
  global.fetch = jest.fn(async (url: string | URL | Request) => {
    const path = String(url).replace(/^.*\/api/, '');
    asked.push(path);
    const { status, body } = answers[path.split('?')[0]] ?? { status: 200, body: { own: path } };
    return { ok: status < 300, status, json: async () => body, statusText: '' };
  }) as unknown as typeof fetch;
  shell = await import('./shell-read');
});

it('asks once when the app opens, and hands each part to whoever reads its path', async () => {
  expect(shell.readShell('/posts/for-you')).toBeUndefined();
  const me = shell.readShell('/auth/me');
  const rest = [shell.readShell('/portal'), shell.readShell('/messages/unread'), shell.readShell(`/ai/plan?today=${day()}`)];
  await expect(me).resolves.toEqual({ id: 'u1' });
  await expect(Promise.all(rest)).resolves.toEqual([{ cohort: 'public' }, { count: 2 }, { tier: 'free' }]);
  expect(asked).toEqual([`/shell?today=${day()}`]);
});

it('asks the own route for a missing part, and for one read a second time', async () => {
  await shell.readShell('/portal');
  await expect(shell.readShell('/training/profile')).resolves.toEqual({ own: '/training/profile' });
  await expect(shell.readShell('/portal')).resolves.toEqual({ own: '/portal' });
  expect(asked.slice(1)).toEqual(['/training/profile', '/portal']);
});

it('asks once again when several are wanted together, as on a pull', async () => {
  await Promise.all(['/auth/me', '/portal', '/messages/unread'].map((path) => shell.readShell(path)));
  asked.length = 0;
  await Promise.all(['/auth/me', '/portal', '/messages/unread'].map((path) => shell.readShell(path)));
  expect(asked).toEqual([`/shell?today=${day()}&parts=${encodeURIComponent('/auth/me,/portal,/messages/unread')}`]);
  // Those parts only: what was not asked for is not looked for in that answer.
  asked.length = 0;
  await expect(shell.readShell('/ai/plan')).resolves.toEqual({ tier: 'free' });
  await expect(shell.readShell('/ai/plan')).resolves.toEqual({ own: '/ai/plan' });
  expect(asked).toEqual(['/ai/plan']);
});

it('hands out nothing from before a change, or of another account', async () => {
  await shell.readShell('/auth/me');
  shell.forgetShell();
  await expect(shell.readShell('/portal')).resolves.toEqual({ own: '/portal' });
  shell.openShellAgain();
  asked.length = 0;
  await expect(shell.readShell('/portal')).resolves.toEqual({ cohort: 'public' });
  expect(asked).toEqual([`/shell?today=${day()}`]);
});

it('works against an API that does not know the address yet, and passes on an ended session', async () => {
  answers['/shell'] = { status: 404, body: { message: 'Cannot GET /shell' } };
  await expect(shell.readShell('/portal')).resolves.toEqual({ own: '/portal' });
  expect(shell.readShell('/auth/me')).toBeUndefined();

  jest.resetModules();
  shell = await import('./shell-read');
  answers['/shell'] = { status: 401, body: {} };
  asked.length = 0;
  await expect(shell.readShell('/portal')).rejects.toMatchObject({ status: 401 });
  expect(asked).toEqual([`/shell?today=${day()}`]);
});
