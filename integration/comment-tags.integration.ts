/** LP-541: tags in comments: only friends who can open the post, told once, gone with their account. */
import { randomUUID } from 'node:crypto';
import type { ActivityPage, FoodPost, PostAuthor, PostComment, PostCommentsPage } from '@life-portal/shared-types';
import { startApi, type Account, type TestApi } from './harness';

let api: TestApi;
beforeAll(async () => {
  api = await startApi();
});
afterAll(() => api?.close());

const nameOf = async (who: Account) => (await api.call<PostAuthor>(who, 'GET', '/social/me')).body.username;
async function befriend(a: Account, b: Account) {
  await api.call(a, 'PUT', `/social/connections/${b.id}`, { action: 'request' });
  await api.call(b, 'PUT', `/social/connections/${a.id}`, { action: 'accept' });
}
const post = async (who: Account, audience: string) =>
  (await api.call<FoodPost>(who, 'POST', '/posts', { requestId: randomUUID(), title: '', caption: 'Talk here', audience })).body;
const say = async (who: Account, postId: string, text: string) =>
  (await api.call<PostComment>(who, 'POST', `/posts/${postId}/comments`, { text, requestId: randomUUID() })).body;
const taggable = async (who: Account, postId: string, headers?: Record<string, string>) =>
  (await api.call<{ people: PostAuthor[] }>(who, 'GET', `/posts/${postId}/taggable`, undefined, headers)).body.people.map((row) => row.userId).sort();
const tagsOf = async (who: Account) => (await api.call<ActivityPage>(who, 'GET', '/notifications/activity')).body.items.filter((row) => row.type === 'commentMention');

it('tags friends who can open the post, and nobody else', async () => {
  const [ana, beka, cy, dato] = await Promise.all(['ana', 'beka', 'cy', 'dato'].map((name) => api.account(name)));
  const names = new Map<string, string>();
  for (const who of [ana, beka, cy, dato]) names.set(who.id, await nameOf(who));
  // Beka is friends with Ana and Cy; Dato with nobody. Ana writes the posts.
  await befriend(beka, ana);
  await befriend(beka, cy);
  const open = await post(ana, 'public');
  const friendsOnly = await post(ana, 'friends');

  expect(await taggable(beka, open.id)).toEqual([ana.id, cy.id].sort());
  // Cy is not Ana's friend, so cannot open this one: not offered, and not tagged when typed.
  expect(await taggable(beka, friendsOnly.id)).toEqual([ana.id]);
  expect((await say(beka, friendsOnly.id, `@${names.get(cy.id)} look`)).mentions).toBeUndefined();
  expect((await api.call(cy, 'GET', `/posts/${friendsOnly.id}/taggable`)).status).toBe(404);

  const comment = await say(beka, open.id, `@${names.get(cy.id)} and @${names.get(dato.id)}, see @${names.get(ana.id)}`);
  expect(comment.mentions?.map((who) => who.userId).sort()).toEqual([ana.id, cy.id].sort());
  expect(comment.mentions?.map((who) => who.displayName).sort()).toEqual([expect.any(String), expect.any(String)]);
  // Cy hears of the tag; Ana already hears of the comment, as it is her post; Dato hears nothing.
  expect(await tagsOf(cy)).toEqual([expect.objectContaining({ url: `/posts/${open.id}?comment=${comment.id}` })]);
  expect(await tagsOf(ana)).toEqual([]);
  expect(await tagsOf(dato)).toEqual([]);

  // Someone the reader blocked is only words to them.
  await api.call(dato, 'PUT', `/social/connections/${cy.id}`, { action: 'block' });
  const read = async (who: Account) => (await api.call<PostCommentsPage>(who, 'GET', `/posts/${open.id}/comments`)).body.comments[0].mentions?.map((each) => each.userId);
  expect(await read(dato)).toEqual([ana.id]);
  expect(await read(ana)).toHaveLength(2);

  // A deleted comment takes its row in Activity with it.
  await api.call(beka, 'DELETE', `/posts/${open.id}/comments/${comment.id}`);
  expect(await tagsOf(cy)).toEqual([]);
});

it('tags by name where the name is really theirs, and lets a page tag who is in the post (LP-544)', async () => {
  const [ana, beka, cy, dato] = await Promise.all(['nana', 'bela', 'cira', 'duda'].map((name) => api.account(name)));
  for (const who of [ana, beka, cy, dato]) await nameOf(who);
  await befriend(ana, beka);
  const open = await post(cy, 'public');
  const { displayName } = (await api.call<PostAuthor>(beka, 'GET', '/social/me')).body;
  const write = async (who: Account, text: string, tags: object[], headers?: Record<string, string>) =>
    api.call<PostComment>(who, 'POST', `/posts/${open.id}/comments`, { text, tags, requestId: randomUUID() }, headers);

  const label = `@${displayName}`;
  const good = await write(ana, `Hey ${label}`, [{ userId: beka.id, start: 4, length: label.length }]);
  expect(good.body.mentions).toEqual([expect.objectContaining({ userId: beka.id, start: 4, length: label.length })]);
  expect(await tagsOf(beka)).toHaveLength(1);
  // Other words, or someone who is no friend: only words.
  expect((await write(ana, 'Hey @Somebody', [{ userId: beka.id, start: 4, length: 9 }])).body.mentions).toBeUndefined();
  expect((await write(ana, '@Cira', [{ userId: cy.id, start: 0, length: 5 }])).body.mentions).toBeUndefined();

  // Ana's page: the author and who commented, not Dato, who only reads.
  const page = (await api.call<{ id: string }>(ana, 'POST', '/pages', { name: 'Tag gym', username: `tag-gym-${randomUUID().slice(0, 6)}`, bio: '' })).body;
  const as = { 'x-lp-act-as': page.id };
  await write(beka, 'Hello', []);
  expect(await taggable(ana, open.id, as)).toEqual([ana.id, beka.id, cy.id].sort());
  expect((await write(ana, `Thanks ${label}`, [{ userId: beka.id, start: 7, length: label.length }], as)).body.mentions).toHaveLength(1);
  // Someone who blocked the page is not offered to it.
  await api.call(beka, 'PUT', `/social/connections/${page.id}`, { action: 'block' });
  expect(await taggable(ana, open.id, as)).toEqual([ana.id, cy.id].sort());
});
