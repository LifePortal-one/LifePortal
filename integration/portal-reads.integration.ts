/**
 * LP-375: a portal costs what it shows, not its owner's whole Home; an open portal is built once
 * for everyone who visits it in a minute, and yet never shows what its owner has since hidden.
 */
import { randomUUID } from 'node:crypto';
import type { DashboardResponse, ExerciseListItem, MyPages, PageSummary, PublicPortal, SessionDetail, SharedWidget, SuggestedPage, WidgetSnapshot } from '@life-portal/shared-types';
import { startApi, type Account, type TestApi } from './harness';

let api: TestApi;
beforeAll(async () => {
  api = await startApi();
});
afterAll(() => api?.close());

/** Indexes are built in the background when a test server starts; nothing to do with a request. */
const count = (commands: string[]) => commands.filter((command) => !command.endsWith('.createIndexes')).length;
/** Matches any number up to `limit`, and prints the real one when it does not. */
const atMost = (limit: number) => ({ asymmetricMatch: (value: unknown) => typeof value === 'number' && value <= limit, toString: () => `at most ${limit}`, toAsymmetricMatcher: () => `at most ${limit}` });

const today = new Date().toISOString().slice(0, 10);

/** Someone with every module on, two weeks of meals, weigh-ins and workouts, and some money. */
async function full(name: string): Promise<{ who: Account; username: string }> {
  const who = await api.account(name);
  const username = `r${randomUUID().slice(0, 8)}`;
  await api.call(who, 'PUT', '/social/me', { username, displayName: name, bio: '', discoverable: true });
  await api.call(who, 'PUT', '/nutrition/profile', { sex: 'female', heightCm: 165, birthDate: '1992-01-01', goal: 'maintain', shareMeals: true, shareTargets: true });
  const oats = (await api.call<{ id: string }>(who, 'POST', '/nutrition/foods', { name: 'Oats', unit: 'g', servingSize: 100, entryMode: 'per_100', energyKcal: 380, proteinMg: 13000, fatMg: 7000, carbMg: 60000 })).body.id;
  const rice = (await api.call<{ id: string }>(who, 'POST', '/nutrition/foods', { name: 'Rice', unit: 'g', servingSize: 100, entryMode: 'per_100', energyKcal: 130, proteinMg: 2000, fatMg: 0, carbMg: 28000 })).body.id;
  for (let back = 13; back >= 0; back -= 1) {
    const day = new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10);
    await api.call(who, 'PUT', `/nutrition/weigh-ins?today=${day}`, { day, weightGrams: 62_000 });
    // Oats every morning, 60 g at first and 80 g the last time; rice every other morning.
    await api.call(who, 'POST', '/nutrition/entries', { foodId: oats, amount: back ? 60 : 80, slot: 'breakfast', day });
    if (back % 2) await api.call(who, 'POST', '/nutrition/entries', { foodId: rice, amount: 150, slot: 'breakfast', day });
  }
  const exercise = (await api.call<ExerciseListItem[]>(who, 'GET', '/training/exercises?limit=100')).body.find((each) => each.measure === 'weight_reps')!;
  for (const days of [9, 2]) {
    const at = (minutes: number) => new Date(Date.now() - days * 86_400_000 + minutes * 60_000).toISOString();
    const session = (await api.call<SessionDetail>(who, 'POST', '/training/sessions', { requestId: randomUUID(), day: at(0).slice(0, 10), startedAt: at(0) })).body;
    const row = (await api.call<{ id: string }>(who, 'POST', `/training/sessions/${session.id}/exercises`, { requestId: randomUUID(), exerciseId: exercise.id })).body.id;
    await api.call(who, 'POST', `/training/sessions/${session.id}/exercises/${row}/sets`, { requestId: randomUUID(), reps: 5, weightGrams: days > 5 ? 60_000 : 65_000, loggedAt: at(5) });
    await api.call(who, 'POST', `/training/sessions/${session.id}/finish`, { endedAt: at(40) });
  }
  expect((await api.call(who, 'PUT', '/training/profile', { shareWorkouts: true, shareRecords: true })).status).toBe(200);
  return { who, username };
}

const share = async (who: Account, visibility: Record<string, string>) => expect((await api.call(who, 'PUT', '/portal', { moduleVisibility: visibility })).status).toBe(200);

describe('a portal and Home', () => {
  it('read what they show, each viewer seeing what is meant for them', async () => {
    const { who: ana, username } = await full('ana');
    const beka = await api.account('beka');
    await share(ana, { nutrition: 'public', training: 'friends' });

    const own = await api.counted(() => api.call<{ widgets: SharedWidget[] }>(ana, 'GET', `/social/me?today=${today}`));
    expect(own.result.body.widgets.map((widget) => widget.module).sort()).toEqual(['nutrition', 'training']);
    expect(own.result.body.widgets.find((widget) => widget.module === 'training')?.card?.stats.length).toBeGreaterThan(0);
    const stranger = await api.counted(() => api.call<{ widgets: SharedWidget[] }>(beka, 'GET', `/social/profiles/${ana.id}?today=${today}`));
    expect(stranger.result.body.widgets.map((widget) => widget.module)).toEqual(['nutrition']);
    // Nothing of Training is even read for someone who may not see it.
    expect(stranger.commands.filter((command) => /^(workout|training)/.test(command))).toEqual([]);
    for (const each of [own, stranger]) expect(each.commands.filter((command) => /^(income|expense|loan|stock|board|balance|item|personal)/.test(command))).toEqual([]);

    const home = await api.counted(() => api.call<DashboardResponse>(ana, 'GET', `/dashboard?today=${today}`));
    expect(home.result.body.cards.length).toBeGreaterThan(1);
    const widgets = await api.counted(() => api.call<WidgetSnapshot>(ana, 'GET', `/widgets/today?today=${today}`));
    // The most logged first, with the amount of the newest log.
    expect(widgets.result.body.food?.quickLog?.breakfast).toEqual([
      expect.objectContaining({ name: 'Oats', amount: 80, energyKcal: 304 }),
      expect.objectContaining({ name: 'Rice', amount: 150, energyKcal: 195 }),
    ]);
    expect(widgets.result.body.food?.loggingStreakDays).toBe(14);

    const costs: Record<string, number> = { own: count(own.commands), stranger: count(stranger.commands), home: count(home.commands), widgets: count(widgets.commands) };
    const visit = () => api.counted(() => api.call<PublicPortal>(null, 'GET', `/public/portals/${username}?today=${today}`));
    const first = await visit();
    const second = await visit();
    expect(second.result.body).toEqual(first.result.body);
    Object.assign(costs, { first: count(first.commands), second: count(second.commands) });
    // Everything on and shared. Before LP-375: 49 for Home, and 65 to 89 for a visit, every visit.
    expect(costs).toEqual({ own: atMost(25), stranger: atMost(15), home: atMost(36), widgets: atMost(21), first: atMost(14), second: atMost(8) });
  });

  it('never shows a visitor what has since been hidden', async () => {
    const { who: gio, username } = await full('gio');
    const visit = () => api.call<PublicPortal>(null, 'GET', `/public/portals/${username}?today=${today}`);
    const modules = async () => (await visit()).body.widgets.map((widget) => widget.module).sort();
    await share(gio, { nutrition: 'public', training: 'public' });
    expect(await modules()).toEqual(['nutrition', 'training']);
    expect((await visit()).body.widgets.find((widget) => widget.module === 'training')?.training?.records?.length).toBeGreaterThan(0);

    await api.call(gio, 'PUT', '/training/profile', { shareRecords: false });
    expect((await visit()).body.widgets.find((widget) => widget.module === 'training')?.training?.records).toBeUndefined();
    await api.call(gio, 'PUT', '/nutrition/profile', { shareMeals: false });
    expect((await visit()).body.widgets.find((widget) => widget.module === 'nutrition')?.food?.today).toBeUndefined();
    await share(gio, { nutrition: 'public', training: 'friends' });
    expect(await modules()).toEqual(['nutrition']);
    await share(gio, { nutrition: 'private', training: 'private' });
    expect(await modules()).toEqual([]);

    await api.call(gio, 'PUT', '/social/me', { username, displayName: 'gio', bio: '', discoverable: false });
    expect((await visit()).status).toBe(404);
  });

  it('asks little for pages: what you manage, and what to follow', async () => {
    const maka = await api.account('maka');
    const none = await api.counted(() => api.call<MyPages>(maka, 'GET', '/pages'));
    expect(none.result.body.pages).toEqual([]);
    expect(none.result.body.remaining).toBeGreaterThan(0);
    for (let each = 0; each < 3; each += 1) await api.call<PageSummary>(await api.account(`owner${each}`), 'POST', '/pages', { name: `Page ${each}`, username: `pg-${randomUUID().slice(0, 6)}`, bio: '' });
    const before = (await api.call<SuggestedPage[]>(maka, 'GET', '/follows/suggested?all=1')).body;
    const offered = await api.counted(() => api.call<SuggestedPage[]>(maka, 'GET', '/follows/suggested?all=1'));
    expect(offered.result.body).toEqual(before);
    if (before.length) {
      await api.call(maka, 'PUT', `/social/connections/${before[0].userId}`, { action: 'block' });
      expect((await api.call<SuggestedPage[]>(maka, 'GET', '/follows/suggested?all=1')).body.map((page) => page.userId)).not.toContain(before[0].userId);
    }
    expect([count(none.commands), count(offered.commands)]).toEqual([atMost(6), atMost(8)]);
  });
});
