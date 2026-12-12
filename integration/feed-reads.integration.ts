/**
 * LP-373: feeds, comments and lists of likers read what their rows share once, so a page costs
 * the same number of database commands whoever wrote it, and who may see what is unchanged.
 */
import { randomUUID } from 'node:crypto';
import type { FoodPost, PostComment, PostCommentsPage, PostEngagement, PostLikers, PostPage } from '@life-portal/shared-types';
import { startApi, type Account, type TestApi } from './harness';

let api: TestApi;
beforeAll(async () => {
  api = await startApi();
});
afterAll(() => api?.close());

let named = 0;
async function person(name: string, discoverable = true): Promise<Account> {
  const who = await api.account(name);
  expect((await api.call(who, 'PUT', '/social/me', { username: `${name}${Date.now().toString(36)}${named++}`, displayName: name, bio: '', discoverable })).status).toBeLessThan(300);
  return who;
}
const people = (names: string[]) => Promise.all(names.map((name) => person(name)));
async function befriend(a: Account, b: Account) {
  await api.call(a, 'PUT', `/social/connections/${b.id}`, { action: 'request' });
  expect((await api.call(b, 'PUT', `/social/connections/${a.id}`, { action: 'accept' })).status).toBeLessThan(300);
}
const write = async (who: Account, audience: 'public' | 'friends' | 'private', caption = 'Hello') =>
  (await api.call<FoodPost>(who, 'POST', '/posts', { requestId: randomUUID(), title: '', caption, audience })).body;
const comment = async (who: Account, postId: string, text: string, parentId?: string) =>
  (await api.call<PostComment>(who, 'POST', `/posts/${postId}/comments`, { text, requestId: randomUUID(), ...(parentId ? { parentId } : {}) })).body;
/** Asked twice, so what is kept in memory for a moment is there both times it is counted. */
async function cost(who: Account, path: string) {
  expect((await api.call(who, 'GET', path)).status).toBe(200);
  return (await api.counted(() => api.call(who, 'GET', path))).commands;
}

describe('the cost of a page does not grow with the people in it', () => {
  it('holds for Wall, For You, Explore, comments and likers', async () => {
    const reader = await person('reader');
    const first = await people(['a', 'b', 'c']);
    for (const friend of first) await befriend(reader, friend);
    const target = await write(first[0], 'public', 'talk');
    for (const who of first) {
      await write(who, 'public');
      const said = await comment(who, target.id, 'hi');
      await comment(reader, target.id, 'hello', said.id);
      await api.call(who, 'PUT', `/posts/${target.id}/like`, {});
    }
    const paths = ['/posts', '/posts/for-you', '/posts/explore', `/posts/${target.id}/comments`, `/posts/${target.id}/likes`, '/social/search?q=people'];
    const before: Record<string, string[]> = {};
    for (const path of paths) before[path] = await cost(reader, path);

    const more = await people(['d', 'e', 'f', 'g', 'h']);
    for (const who of more) {
      await befriend(reader, who);
      await write(who, 'public');
      await api.call(who, 'PUT', `/posts/${target.id}/repost`, {});
      const said = await comment(who, target.id, 'hi');
      await comment(first[1], target.id, 'hello', said.id);
      await api.call(who, 'PUT', `/posts/${target.id}/like`, {});
    }
    for (const path of paths) {
      const now = await cost(reader, path);
      // One more at most: the first repost on Wall adds the read of the originals.
      const added = [...now];
      for (const command of before[path]) if (added.includes(command)) added.splice(added.indexOf(command), 1);
      if (process.env['LP_SHOW']) require('node:fs').appendFileSync('tmp/perf-audit/fr-cost.txt', `${path} ${before[path].length} -> ${now.length} +${added.join(',')}\n   ${now.join(' ')}\n`);
      if (now.length - before[path].length > 1) throw new Error(`${path} now also asks ${added.join(', ')}`);
    }
    // And what they cost now (LP-373's targets), so a later change that adds reads is noticed.
    expect((await cost(reader, '/posts')).length).toBeLessThanOrEqual(20);
    expect((await cost(reader, '/posts/for-you')).length).toBeLessThanOrEqual(35);
    expect((await cost(reader, `/posts/${target.id}/comments`)).length).toBeLessThanOrEqual(16);
  });
});

describe('the counts of several posts at once', () => {
  it('answers exactly for the posts each could be opened by this person', async () => {
    const [author, friend, stranger, blocked] = await people(['author', 'friend', 'stranger', 'blocked']);
    await befriend(author, friend);
    const posts = { public: await write(author, 'public'), friends: await write(author, 'friends'), mine: await write(author, 'private'), gone: await write(author, 'public'), reported: await write(author, 'public') };
    await api.call(author, 'DELETE', `/posts/${posts.gone.id}`);
    await api.call(stranger, 'POST', `/posts/${posts.reported.id}/report`, { reason: 'spam' });
    await api.call(author, 'PUT', `/social/connections/${blocked.id}`, { action: 'block' });
    await api.call(friend, 'PUT', `/posts/${posts.public.id}/like`, {});
    const ids = Object.values(posts).map((post) => post.id);

    for (const who of [author, friend, stranger, blocked]) {
      const batch = await api.call<{ posts: Record<string, PostEngagement> }>(who, 'GET', `/posts/engagement?ids=${ids.join(',')}`);
      expect(batch.status).toBe(200);
      for (const id of ids) {
        const alone = await api.call<PostEngagement>(who, 'GET', `/posts/${id}/engagement`);
        expect(batch.body.posts[id]).toEqual(alone.status === 200 ? alone.body : undefined);
      }
    }
    const open = async (who: Account) => Object.keys((await api.call<{ posts: object }>(who, 'GET', `/posts/engagement?ids=${ids.join(',')}`)).body.posts).length;
    expect([await open(author), await open(friend), await open(stranger), await open(blocked)]).toEqual([4, 3, 1, 0]);

    expect((await api.call(friend, 'GET', '/posts/engagement')).status).toBe(400);
    expect((await api.call(friend, 'GET', '/posts/engagement?ids=nonsense')).body).toEqual({ posts: {} });
    expect((await api.call(null, 'GET', `/posts/engagement?ids=${ids[0]}`)).status).toBe(401);
  });
});

describe('a blocked person', () => {
  it('is not shown or counted in comments, not even as a reply under someone else’s', async () => {
    const [author, reader, pest] = await people(['writer', 'watcher', 'pest']);
    const post = await write(author, 'public');
    const said = await comment(author, post.id, 'first');
    await comment(pest, post.id, 'rude', said.id);
    await comment(reader, post.id, 'kind', said.id);
    await comment(pest, post.id, 'rude too');
    const read = async () => (await api.call<PostCommentsPage>(reader, 'GET', `/posts/${post.id}/comments`)).body.comments;
    expect((await read()).map((row) => row.text).sort()).toEqual(['first', 'rude too']);
    await api.call(reader, 'PUT', `/social/connections/${pest.id}`, { action: 'block' });
    const rows = await read();
    expect(rows.map((row) => row.text)).toEqual(['first']);
    expect(rows[0].replyCount).toBe(1);
    expect(rows[0].replies?.map((row) => row.text)).toEqual(['kind']);
    const likers = (await api.call<PostLikers>(reader, 'GET', `/posts/${post.id}/likes`)).body;
    expect(likers.people).toEqual([]);
  });

  it('is taken out of a feed at once, and reposts of theirs with them', async () => {
    const [reader, friend, pest] = await people(['feedreader', 'feedfriend', 'feedpest']);
    await befriend(reader, friend);
    const post = await write(pest, 'public', 'from the pest');
    const own = await write(friend, 'friends', 'from the friend');
    await api.call(friend, 'PUT', `/posts/${post.id}/repost`, {});
    const wall = async () => (await api.call<PostPage>(reader, 'GET', '/posts')).body.posts.map((row) => row.id).sort();
    expect(await wall()).toEqual([post.id, own.id].sort());
    await api.call(reader, 'PUT', `/social/connections/${pest.id}`, { action: 'block' });
    expect(await wall()).toEqual([own.id]);
  });
});

it('counts each engaged member once, never the author, the viewer or someone the viewer hid', async () => {
  const { ForYouService } = await import('../apps/api/src/posts/for-you.service');
  const [author, fan, friend, me, hidden] = await people(['eauthor', 'fan', 'efriend', 'me', 'hidden']);
  const post = await write(author, 'public');
  for (const who of [fan, author, me, hidden]) await api.call(who, 'PUT', `/posts/${post.id}/like`, {});
  await comment(fan, post.id, 'again');
  await comment(friend, post.id, 'nice');
  await api.call(fan, 'PUT', `/posts/${post.id}/repost`, {});
  const { Types } = await import('mongoose');
  const row = await api.db.collection('food_posts').findOne({ _id: new Types.ObjectId(post.id) });
  const counts = await api.app.get(ForYouService, { strict: false }).engagedMembers([row] as never, me.id, new Set([hidden.id]));
  expect(counts.get(post.id)).toBe(2);
});

it('finds pages and public posts through an index, in order', async () => {
  const stages = (plan: unknown): string[] => {
    const at = plan as { stage?: string; inputStage?: unknown; inputStages?: unknown[] };
    return [at.stage ?? '', ...(at.inputStage ? stages(at.inputStage) : []), ...(at.inputStages ?? []).flatMap(stages)];
  };
  // The server builds its indexes in the background; on a busy machine they may not be there yet.
  await Promise.allSettled(Object.values(api.db.models).map((model) => model.init()));
  const planOf = async (collection: string, filter: object, sort?: Record<string, 1 | -1>, hint?: Record<string, 1 | -1>) => {
    const cursor = api.db.collection(collection).find(filter, hint ? { hint } : {});
    const answer = await (sort ? cursor.sort(sort) : cursor).explain('queryPlanner');
    return stages(answer['queryPlanner'].winningPlan);
  };
  for (const plan of [
    await planOf('users', { kind: 'page' }),
    await planOf('social_profiles', { kind: 'page' }),
    await planOf('food_posts', { audience: 'public', deleted: { $ne: true }, userId: { $nin: ['x'] } }, { createdAt: -1, _id: -1 }, { audience: 1, createdAt: -1, _id: -1 }),
  ]) {
    expect(plan).toContain('IXSCAN');
    expect(plan).not.toContain('SORT');
  }
});
