/**
 * LP-376: the bell, unread messages, friend requests and the friends list cost the same however
 * many chats, friends and requests there are, and say what they said before.
 */
import { randomUUID } from 'node:crypto';
import type { InboxEntry, PeoplePage, SocialPerson } from '@life-portal/shared-types';
import { startApi, type Account, type TestApi } from './harness';

let api: TestApi;
let people: Account[];
beforeAll(async () => {
  api = await startApi();
  people = [];
  for (let each = 0; each < 8; each += 1) {
    const who = await api.account(`friend${each}`);
    await api.call(who, 'GET', '/social/me');
    people.push(who);
  }
});
afterAll(() => api?.close());

const befriend = async (a: Account, b: Account) => {
  await api.call(a, 'PUT', `/social/connections/${b.id}`, { action: 'request' });
  expect((await api.call(b, 'PUT', `/social/connections/${a.id}`, { action: 'accept' })).status).toBeLessThan(300);
};
/** Background index builds have nothing to do with a request. */
const count = (commands: string[]) => commands.filter((command) => !command.endsWith('.createIndexes')).length;

/** `me` with `friends` friends, each of whom wrote twice. */
async function chatting(name: string, friends: Account[]) {
  const me = await api.account(name);
  await api.call(me, 'GET', '/social/me');
  const chats: string[] = [];
  for (const friend of friends) {
    await befriend(friend, me);
    const id = (await api.call<{ id: string }>(friend, 'POST', '/messages/conversations', { userId: me.id })).body.id;
    for (const text of ['One', 'Two']) expect((await api.call(friend, 'POST', `/messages/conversations/${id}/messages`, { requestId: randomUUID(), text })).status).toBeLessThan(300);
    chats.push(id);
  }
  return { me, chats };
}

it('counts unread chats and lists them, whatever their number, for the same cost', async () => {
  const few = await chatting('few', people.slice(0, 2));
  const many = await chatting('many', people);
  const costs: number[][] = [];
  for (const { me, chats } of [few, many]) {
    const unread = await api.counted(() => api.call<{ count: number }>(me, 'GET', '/messages/unread'));
    expect(unread.result.body.count).toBe(chats.length);
    const inbox = await api.counted(() => api.call<InboxEntry[]>(me, 'GET', '/messages/conversations'));
    expect(inbox.result.body.map((row) => row.unread)).toEqual(chats.map(() => 2));
    const bell = await api.counted(() => api.call<{ count: number; badge: number }>(me, 'GET', '/notifications/activity/unseen'));
    expect(bell.result.body.badge).toBe(bell.result.body.count + chats.length);
    const friends = await api.counted(() => api.call<PeoplePage>(me, 'GET', '/social/connections?kind=friends&skip=0'));
    expect(friends.result.body.people).toHaveLength(chats.length);
    costs.push([unread, inbox, bell, friends].map((each) => count(each.commands)));

    // One is read, one unsent: neither counts, and what I write myself never did.
    await api.call(me, 'POST', `/messages/conversations/${chats[0]}/sync`, {});
    await api.call(me, 'POST', `/messages/conversations/${chats[0]}/messages`, { requestId: randomUUID(), text: 'Mine' });
    expect((await api.call<{ count: number }>(me, 'GET', '/messages/unread')).body.count).toBe(chats.length - 1);
    const after = (await api.call<InboxEntry[]>(me, 'GET', '/messages/conversations')).body;
    expect(after[0]).toMatchObject({ id: chats[0], unread: 0 });
    expect(after.slice(1).every((row) => row.unread === 2)).toBe(true);
  }
  // Unread, the chats, the bell, the friends. Before LP-376 with 8: 12 to 15, 14, 38, and about 45.
  costs[0].forEach((cost, index) => expect(cost).toBeLessThanOrEqual([8, 7, 12, 8][index]));
  costs[1].forEach((cost, index) => expect(cost).toBeLessThanOrEqual(costs[0][index] + 1));
});

it('counts friend requests without building anybody’s card', async () => {
  const me = await api.account('asked');
  await api.call(me, 'GET', '/social/me');
  for (const each of people.slice(0, 5)) await api.call(each, 'PUT', `/social/connections/${me.id}`, { action: 'request' });
  const asked = await api.counted(() => api.call<{ count: number; more: boolean }>(me, 'GET', '/social/requests/count'));
  expect(asked.result.body).toEqual({ count: 5, more: false });
  expect((await api.call<{ people: SocialPerson[] }>(me, 'GET', '/social/connections?kind=incoming&skip=0')).body.people).toHaveLength(5);
  expect(count(asked.commands)).toBeLessThanOrEqual(6);
  // Someone I block is no longer asking.
  await api.call(me, 'PUT', `/social/connections/${people[0].id}`, { action: 'block' });
  expect((await api.call(me, 'GET', '/social/requests/count')).body).toEqual({ count: 4, more: false });
  expect((await api.call<{ people: SocialPerson[] }>(me, 'GET', '/social/connections?kind=blocked&skip=0')).body.people.map((each) => each.userId)).toEqual([people[0].id]);
});
