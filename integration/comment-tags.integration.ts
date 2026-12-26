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
const taggable = async (who: Account, postId: string) =>
  (await api.call<{ people: PostAuthor[] }>(who, 'GET', `/posts/${postId}/taggable`)).body.people.map((row) => row.userId).sort();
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
