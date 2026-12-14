/**
 * LP-377: `GET /shell` answers for the app's frame in one go. Every part must be exactly what its
 * own route answers, for a person and for a page they manage, and a part must be missing whenever
 * that route refuses: the merged read can never say more than its parts.
 */
import { randomUUID } from 'node:crypto';
import type { ShellAnswer } from '@life-portal/shared-types';
import { startApi, type Account, type TestApi } from './harness';

let api: TestApi;
let ana: Account;
let plain: Account;
let pageId: string;
beforeAll(async () => {
  api = await startApi();
  ana = await api.account('ana');
  plain = await api.account('plain');
  await api.call(ana, 'PUT', '/training/profile', { weightUnit: 'lb' });
  // A profile is made on its first read.
  for (const who of [ana, plain]) await api.call(who, 'GET', '/social/me');
  pageId = (await api.call<{ id: string }>(ana, 'POST', '/pages', { name: 'Iron House', username: 'ironhouse', bio: '' })).body.id;
});
afterAll(() => api?.close());

const TODAY = '2026-12-12';
const PARTS = [
  '/auth/me',
  '/themes/active',
  '/notifications/config',
  '/notifications/activity/unseen',
  '/messages/presence',
  '/messages/unread',
  '/portal',
  '/social/me?preview=normal&widgets=none',
  '/social/requests/count',
  '/posts/for-you/metrics',
  '/ai/plan',
  '/nutrition/profile',
  '/training/profile',
  '/training/sessions/current',
];

const routeAnswers = async (who: Account, headers?: Record<string, string>) => {
  const answers: Record<string, unknown> = {};
  for (const part of PARTS) {
    const own = await api.call(who, 'GET', `${part}${part.includes('?') ? '&' : '?'}today=${TODAY}`, undefined, headers);
    if (own.status === 200) answers[part] = own.body;
    // No open workout: an empty answer, which is `null` as a part.
    else if (own.status === 204) answers[part] = null;
    else expect(own.status).toBe(403);
  }
  return answers;
};

it('is exactly its routes, as a person, as a page, and with features off', async () => {
  for (const [who, headers] of [
    [ana, undefined],
    [plain, undefined],
    [ana, { 'x-lp-act-as': pageId }],
  ] as const) {
    const own = await routeAnswers(who, headers);
    const shell = await api.call<ShellAnswer>(who, 'GET', `/shell?today=${TODAY}`, undefined, headers);
    expect(shell.status).toBe(200);
    expect(shell.body.today).toBe(TODAY);
    expect(shell.body.parts).toEqual(own);
  }
  // As a page, what is only a person's is not there.
  const asPage = (await api.call<ShellAnswer>(ana, 'GET', `/shell?today=${TODAY}`, undefined, { 'x-lp-act-as': pageId })).body.parts;
  for (const personal of ['/nutrition/profile', '/training/profile', '/training/sessions/current', '/ai/plan']) expect(asPage).not.toHaveProperty([personal]);
  expect((asPage['/auth/me'] as { id: string }).id).toBe(ana.id);
});

it('LP-403: the Training tab’s parts are exactly their routes, and share what they read', async () => {
  const parts = ['/training/plans', '/training/plans/suggested', '/training/summary', '/training/level', '/training/exercises/offline'];
  const plans = (await api.call<{ shared: { id: string }[] }>(ana, 'GET', '/training/plans')).body.shared;
  const plan = (await api.call<{ workouts: { id: string }[] }>(ana, 'GET', `/training/plans/${plans[0].id}`)).body;
  expect((await api.call(ana, 'POST', '/training/sessions', { requestId: randomUUID(), day: TODAY, planId: plans[0].id, planWorkoutId: plan.workouts[0].id })).status).toBeLessThan(300);
  for (const who of [ana, plain]) {
    const own: Record<string, unknown> = {};
    const separate = await api.counted(async () => {
      for (const part of parts) {
        const answer = await api.call(who, 'GET', `${part}?today=${TODAY}`);
        if (answer.status === 200) own[part] = answer.body;
        else expect(answer.status).toBe(403);
      }
    });
    const together = await api.counted(() => api.call<ShellAnswer>(who, 'GET', `/shell?today=${TODAY}&parts=${encodeURIComponent(parts.join(','))}`));
    expect(together.result.body.parts).toEqual(own);
    expect(together.commands.length).toBeLessThan(separate.commands.length);
  }
  expect((await api.call<ShellAnswer>(ana, 'GET', `/shell?today=${TODAY}&parts=${encodeURIComponent(parts.join(','))}`)).body.parts['/training/plans/suggested']).toHaveLength(1);
  // Never in the frame by themselves, and never a page's.
  const frame = (await api.call<ShellAnswer>(ana, 'GET', `/shell?today=${TODAY}`)).body.parts;
  for (const part of parts) expect(frame).not.toHaveProperty([part]);
  const asPage = await api.call<ShellAnswer>(ana, 'GET', `/shell?today=${TODAY}&parts=${encodeURIComponent(parts.join(','))}`, undefined, { 'x-lp-act-as': pageId });
  expect(asPage.body.parts).toEqual({});
});

it('is refused without a session, and to somebody who does not manage the page', async () => {
  expect((await fetch(`${api.url}/shell`)).status).toBe(401);
  expect((await api.call(plain, 'GET', '/shell', undefined, { 'x-lp-act-as': pageId })).status).toBe(403);
});

it('reads what its parts share once', async () => {
  const separate = await api.counted(() => routeAnswers(ana));
  const together = await api.counted(() => api.call<ShellAnswer>(ana, 'GET', `/shell?today=${TODAY}`));
  const of = (commands: string[]) => commands.filter((command) => !command.endsWith('.createIndexes')).length;
  expect(of(together.commands)).toBeLessThan(of(separate.commands));
  expect(of(together.commands)).toBeLessThanOrEqual(24);

  // LP-380: named parts cost only themselves, and are the same answers.
  const counters = ['/messages/unread', '/social/requests/count', '/messages/presence'];
  let some: ShellAnswer | undefined;
  const named = await api.counted(async () => {
    some = (await api.call<ShellAnswer>(ana, 'GET', `/shell?today=${TODAY}&parts=${encodeURIComponent([...counters, '/no/such'].join(','))}`)).body;
  });
  const own = await routeAnswers(ana);
  expect(some?.parts).toEqual(Object.fromEntries(counters.map((part) => [part, own[part]])));
  expect(of(named.commands)).toBeLessThanOrEqual(9);
});

it('LP-416: Home’s cards are for the day asked for, not the server’s', async () => {
  const day = '2026-11-30';
  const food = (await api.call<{ id: string }>(ana, 'POST', '/nutrition/foods', { name: 'Rice', unit: 'g', servingSize: 100, entryMode: 'per_100', energyKcal: 321, proteinMg: 7000, carbMg: 70000, fatMg: 1000 })).body;
  expect((await api.call(ana, 'POST', '/nutrition/entries', { day, slot: 'lunch', foodId: food.id, amount: 100 })).status).toBeLessThan(300);
  type Home = { today: string; summaries: { nutrition?: { eatenKcal: number } } };
  const own = (await api.call<Home>(ana, 'GET', `/dashboard?today=${day}`)).body;
  expect(own).toMatchObject({ today: day, summaries: { nutrition: { eatenKcal: 321 } } });
  for (const asked of ['with', 'parts']) {
    const { parts } = (await api.call<ShellAnswer>(ana, 'GET', `/shell?today=${day}&${asked}=${encodeURIComponent('/dashboard')}`)).body;
    expect(parts['/dashboard']).toMatchObject({ today: day, summaries: own.summaries });
  }
});
