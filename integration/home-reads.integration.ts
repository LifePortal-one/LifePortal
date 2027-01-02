/**
 * LP-397: opening Home and pulling it ask for everything they share once, and what is kept in
 * memory between requests (accounts, the posts For You ranks) never outlives a change to it.
 * `KEEP_IN_MEMORY` is on here, as in production; the other files change rows behind its back.
 */
import { randomUUID } from 'node:crypto';
import WebSocket from 'ws';
import type { ExerciseListItem, FoodPost, PostComment, PostPage, SessionDetail, ShellAnswer } from '@life-portal/shared-types';
import { startApi, type Account, type TestApi } from './harness';

let api: TestApi;
let owner: Account;
beforeAll(async () => {
  api = await startApi({ KEEP_IN_MEMORY: 'true' });
  owner = await person('owner');
  const { CONFIG } = await import('../apps/api/src/config/configuration');
  api.app.get<{ developerUserId?: string }>(CONFIG).developerUserId = owner.id;
});
afterAll(async () => {
  await api?.close();
  delete process.env['KEEP_IN_MEMORY'];
});

let named = 0;
async function person(name: string): Promise<Account> {
  const who = await api.account(name);
  // `account()` sets the group straight in the database, which is not seen: say so.
  const { keptAccounts } = await import('../apps/api/src/access/kept-accounts');
  keptAccounts.forget(who.id);
  expect((await api.call(who, 'PUT', '/social/me', { username: `${name}${Date.now().toString(36)}${named++}`, displayName: name, bio: '', discoverable: true })).status).toBeLessThan(300);
  return who;
}
const write = async (who: Account, caption = 'Hello') =>
  (await api.call<FoodPost>(who, 'POST', '/posts', { requestId: randomUUID(), title: '', caption, audience: 'public' })).body.id;
const forYou = async (who: Account) => (await api.call<PostPage>(who, 'GET', '/posts/for-you')).body.posts.map((post) => post.id);
const queries = (commands: string[]) => commands.filter((command) => !/\.(createIndexes|getMore)$/.test(command));

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
/** Three lifts done twice, a fourth once, and a workout open now with all four and a new one. */
async function training(who: Account) {
  const lifts = (await api.call<ExerciseListItem[]>(who, 'GET', '/training/exercises?limit=100')).body.filter((each) => each.measure === 'weight_reps').slice(0, 5);
  const start = async (minutes: number) =>
    (await api.call<SessionDetail>(who, 'POST', '/training/sessions', { requestId: randomUUID(), day: minutesAgo(minutes).slice(0, 10), startedAt: minutesAgo(minutes) })).body.id;
  const add = async (session: string, exerciseId: string) =>
    (await api.call<{ id: string }>(who, 'POST', `/training/sessions/${session}/exercises`, { requestId: randomUUID(), exerciseId })).body.id;
  const log = async (session: string, row: string, kilos: number, minutes: number) =>
    expect((await api.call(who, 'POST', `/training/sessions/${session}/exercises/${row}/sets`, { requestId: randomUUID(), reps: 5, weightGrams: kilos * 1000, loggedAt: minutesAgo(minutes) })).status).toBeLessThan(300);
  for (const [index, days] of [5, 2].entries()) {
    const from = days * 24 * 60;
    const session = await start(from);
    for (const lift of lifts.slice(0, index ? 3 : 4)) {
      const row = await add(session, lift.id);
      await log(session, row, 60 + index * 5, from - 10);
      await log(session, row, 62 + index * 5, from - 15);
    }
    await api.call(who, 'POST', `/training/sessions/${session}/finish`, { endedAt: minutesAgo(from - 40) });
  }
  const open = await start(30);
  for (const [index, lift] of lifts.entries()) {
    const row = await add(open, lift.id);
    if (index < 2) await log(open, row, 70, 20);
  }
}

describe('opening Home', () => {
  it('answers the cards and the open workout exactly as their own routes, sharing what they read', async () => {
    const ana = await person('ana');
    await training(ana);
    const today = new Date().toISOString().slice(0, 10);
    const own = {
      cards: (await api.call<Record<string, unknown>>(ana, 'GET', '/dashboard')).body,
      current: (await api.call<SessionDetail>(ana, 'GET', '/training/sessions/current')).body,
    };
    expect(own.current.exercises.map((each) => each.previous?.sets.length ?? 0)).toEqual([2, 2, 2, 2, 0]);
    const frame = `/shell?today=${today}&with=${encodeURIComponent('/dashboard')}`;
    const result = await api.call<ShellAnswer>(ana, 'GET', frame);
    const still = (value: unknown) => JSON.parse(JSON.stringify(value, (key, each) => (['generatedAt', 'activeSeconds', 'serverTime', 'elapsedSeconds'].includes(key) ? undefined : each)));
    expect(still(result.body.parts['/dashboard'])).toEqual(still(own.cards));
    expect(still(result.body.parts['/training/sessions/current'])).toEqual(still(own.current));
    // This account has every card there is, money included (24 of these, one of them the projects of LP-618); the very first frame also
    // sets its portal up, so a second one is counted. Nothing is asked for twice.
    const { commands } = await api.counted(() => api.call(ana, 'GET', frame));
    expect(queries(commands).length).toBeLessThanOrEqual(57);

    // Only a screen that names the cards pays for them, and nobody is told there is a workout when there is none.
    const beka = await person('beka');
    const plain = (await api.call<ShellAnswer>(beka, 'GET', `/shell?today=${today}`)).body;
    expect(plain.parts).not.toHaveProperty(['/dashboard']);
    expect(plain.parts['/training/sessions/current']).toBeNull();
    expect(plain.at).toBeLessThanOrEqual(Date.now());

    // A pull: the parts Home shows, the cards and the workout, then For You.
    const parts = ['/portal', '/social/me?preview=normal&widgets=none', '/messages/unread', '/notifications/activity/unseen', '/social/requests/count', '/nutrition/profile', '/training/profile', '/ai/plan', '/dashboard', '/training/sessions/current'];
    const pull = await api.counted(() => api.call<ShellAnswer>(ana, 'GET', `/shell?today=${today}&parts=${encodeURIComponent(parts.join(','))}`));
    expect(Object.keys(pull.result.body.parts).sort()).toEqual([...parts].sort());
    // LP-441: the card's records are kept, so it no longer reads every lift's history; the open
    // workout then asks for its own "last time" (two short reads where there was one long one).
    // LP-457: one more for the Wishlist card, a new card this account has (one `wishes.find`).
    // LP-615: the Money card reads accounts, pots and the plan in place of the old cash flow.
    expect(queries(pull.commands).length).toBeLessThanOrEqual(55);
  });

  it('tells a connection that opens after the frame whether anything happened since', async () => {
    const [ana, beka] = [await person('ana'), await person('beka')];
    const post = await write(ana);
    const ready = () =>
      new Promise<{ changedAt: number }>((resolve, reject) => {
        const socket = new WebSocket(api.url.replace(/^http/, 'ws') + '/live');
        socket.on('open', () => socket.send(JSON.stringify({ type: 'auth', token: ana.accessToken })));
        socket.on('message', (raw) => {
          resolve(JSON.parse(String(raw)) as { changedAt: number });
          socket.close();
        });
        socket.on('close', () => reject(new Error('closed')));
      });
    const readAt = async () => (await api.call<ShellAnswer>(ana, 'GET', '/shell')).body.at!;
    const before = await readAt();
    expect((await ready()).changedAt).toBeLessThan(before);
    // She is not connected when the like arrives, and still learns of it.
    await api.call(beka, 'PUT', `/posts/${post}/like`, {});
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect((await ready()).changedAt).toBeGreaterThanOrEqual(before);
    expect((await ready()).changedAt).toBeLessThan(await readAt());
  });
});

describe('the bell', () => {
  it('counts and lists every kind of thing people did, also for somebody who never posted', async () => {
    const [ana, beka, gio] = [await person('ana'), await person('beka'), await person('gio')];
    const post = await write(ana, 'Lunch');
    const say = async (who: Account, text: string, parentId?: string) =>
      (await api.call<PostComment>(who, 'POST', `/posts/${post}/comments`, { text, requestId: randomUUID(), ...(parentId ? { parentId } : {}) })).body.id;
    await api.call(beka, 'PUT', `/posts/${post}/like`, {});
    await api.call(beka, 'PUT', `/posts/${post}/repost`, {});
    const said = await say(beka, 'Nice');
    const reply = await say(gio, 'Agreed', said);
    await api.call(gio, 'PUT', `/posts/${post}/comments/${said}/like`, {});
    const list = async (who: Account) => (await api.call<{ items: { type: string; url: string }[] }>(who, 'GET', '/notifications/activity')).body.items;
    expect((await list(ana)).map((item) => item.type).sort()).toEqual(['postComment', 'postComment', 'postLike', 'postRepost']);
    // Beka has no post of her own: the reply to her comment used to be missing here.
    const hers = await list(beka);
    expect(hers.map((item) => item.type).sort()).toEqual(['commentLike', 'commentReply']);
    expect(hers.map((item) => item.url).sort()).toEqual([`/posts/${post}?comment=${said}`, `/posts/${post}?comment=${reply}`].sort());
    for (const [who, count] of [[ana, 4], [beka, 2], [gio, 0]] as const)
      expect((await api.call<{ count: number }>(who, 'GET', '/notifications/activity/unseen')).body.count).toBe(count);
  });
});

describe('For You, with its posts kept in memory', () => {
  it('shows a new post at once, and stops showing one deleted, made private, held or by somebody blocked', async () => {
    const [reader, ana, beka] = [await person('reader'), await person('ana'), await person('beka')];
    const posts = [await write(ana, 'one'), await write(ana, 'two'), await write(ana, 'three'), await write(beka, 'four')];
    expect(await forYou(reader)).toEqual(expect.arrayContaining(posts));
    const { commands } = await api.counted(() => forYou(reader));
    expect(queries(commands).length).toBeLessThanOrEqual(14);

    const fresh = await write(beka, 'five');
    expect(await forYou(reader)).toContain(fresh);
    await api.call(ana, 'DELETE', `/posts/${posts[0]}`);
    expect((await api.call(ana, 'PATCH', `/posts/${posts[1]}/audience`, { audience: 'private' })).status).toBeLessThan(300);
    // Written by another process, so nothing here is told: it is checked again when it is served.
    await api.db.collection('food_posts').updateOne({ caption: 'three' }, { $set: { heldAt: new Date() } });
    let seen = await forYou(reader);
    for (const gone of posts.slice(0, 3)) expect(seen).not.toContain(gone);
    expect(seen).toEqual(expect.arrayContaining([posts[3], fresh]));
    await api.call(reader, 'PUT', `/social/connections/${beka.id}`, { action: 'block' });
    seen = await forYou(reader);
    expect(seen).not.toContain(fresh);
    // And beka's own feed never has her posts, though it is ranked from the same ones.
    expect(await forYou(beka)).not.toContain(fresh);
  });
});

describe('what an account may use, kept for a few seconds', () => {
  it('changes at once with its switches and group, a suspension, a page switched off and a deletion', async () => {
    const [reader, ana] = [await person('reader'), await person('ana')];
    const post = await write(ana);
    const read = () => api.call(reader, 'GET', `/posts/${post}`);
    expect((await read()).status).toBe(200);
    // Kept: the second time nobody's account is read for it.
    const again = await api.counted(read);
    expect(again.commands.filter((command) => command.startsWith('users.'))).toEqual([]);

    const set = (overrides: object) => api.call(owner, 'PUT', `/access/users/${ana.id}`, { cohort: 'internal', overrides });
    expect((await set({ foodPosts: false })).status).toBeLessThan(300);
    expect((await read()).status).toBe(404);
    expect((await api.call(ana, 'GET', '/posts')).status).toBe(403);
    await set({});
    expect((await read()).status).toBe(200);
    expect((await api.call(ana, 'GET', '/posts')).status).toBe(200);

    const { AuthService } = await import('../apps/api/src/auth/auth.service');
    const auth = api.app.get(AuthService, { strict: false });
    await auth.suspend(ana.id, 'a test');
    expect((await read()).status).toBe(404);
    expect((await api.call(ana, 'GET', '/posts')).status).toBe(401);
    expect(await forYou(reader)).not.toContain(post);
    await auth.unsuspend(ana.id);
    expect((await read()).status).toBe(200);

    const page = (await api.call<{ id: string }>(reader, 'POST', '/pages', { name: 'Iron House', username: `iron${Date.now().toString(36)}`, bio: '' })).body.id;
    const asPage = { 'x-lp-act-as': page };
    const said = (await api.call<FoodPost>(reader, 'POST', '/posts', { requestId: randomUUID(), title: '', caption: 'From a page', audience: 'public' }, asPage)).body.id;
    expect((await api.call(owner, 'GET', `/posts/${said}`)).status).toBe(200);
    expect((await api.call(reader, 'PUT', `/pages/${page}/disabled`, { disabled: true })).status).toBeLessThan(300);
    expect((await api.call(owner, 'GET', `/posts/${said}`)).status).toBe(404);
  });
});
