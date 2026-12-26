/**
 * Spec 057, slice 1: group chats. A group is the creator and their friends; everyone writes,
 * reads and is told; the admin renames and removes; anyone adds their own friends or leaves;
 * blocks hide people from each other; deleting an account leaves the group without it.
 */
import { randomUUID } from 'node:crypto';
import type { ConversationView, InboxEntry, MessagesPage, SyncResult } from '@life-portal/shared-types';
import { startApi, type Account, type TestApi } from './harness';

let api: TestApi;
beforeAll(async () => {
  api = await startApi();
});
afterAll(() => api?.close());

async function befriend(a: Account, b: Account) {
  await api.call(a, 'PUT', `/social/connections/${b.id}`, { action: 'request' });
  await api.call(b, 'PUT', `/social/connections/${a.id}`, { action: 'accept' });
}
const say = (who: Account, id: string, text: string) => api.call(who, 'POST', `/messages/conversations/${id}/messages`, { requestId: randomUUID(), text });
const lines = async (who: Account, id: string) => (await api.call<MessagesPage>(who, 'GET', `/messages/conversations/${id}/messages`)).body.messages;

it('makes a group of friends, talks in it, and runs it', async () => {
  const [ana, beka, cara, dato, eka] = await Promise.all(['ana', 'beka', 'cara', 'dato', 'eka'].map((name) => api.account(`group-${name}`)));
  for (const who of [ana, beka, cara, dato, eka]) await api.call(who, 'GET', '/social/me');
  await befriend(ana, beka);
  await befriend(ana, cara);
  await befriend(beka, dato);

  // Only friends go in.
  expect((await api.call(ana, 'POST', '/messages/groups', { title: 'Gym crew', memberIds: [beka.id, eka.id] })).status).toBe(403);
  const made = await api.call<{ id: string }>(ana, 'POST', '/messages/groups', { title: '  Gym   crew ', emoji: '💪', memberIds: [beka.id, cara.id] });
  expect(made.status).toBe(201);
  const id = made.body.id;

  const view = (await api.call<ConversationView>(beka, 'GET', `/messages/conversations/${id}`)).body;
  expect(view.group).toMatchObject({ title: 'Gym crew', emoji: '💪', adminId: ana.id });
  expect(view.group?.members.map((member) => member.userId).sort()).toEqual([ana.id, beka.id, cara.id].sort());
  expect(view.canSend).toBe(true);

  // Everyone writes; others see who wrote, and the event line is worded for each reader.
  await say(beka, id, 'Leg day tomorrow?');
  const seenByAna = await lines(ana, id);
  expect(seenByAna[0]).toMatchObject({ kind: 'event', text: 'You made the group Gym crew' });
  expect(seenByAna[1]).toMatchObject({ kind: 'text', text: 'Leg day tomorrow?', mine: false, sender: { userId: beka.id } });
  expect((await lines(cara, id))[0].text).toMatch(/made the group Gym crew$/);

  // The inbox shows the group, its last line with the writer's first name, and unread counts.
  const inbox = (await api.call<InboxEntry[]>(cara, 'GET', '/messages/conversations')).body;
  const entry = inbox.find((row) => row.id === id)!;
  expect(entry.group).toEqual({ title: 'Gym crew', emoji: '💪', memberCount: 3 });
  expect(entry.preview).toMatch(/: Leg day tomorrow\?$/);
  expect(entry.unread).toBeGreaterThanOrEqual(1);

  // Reads: syncing marks read; others see one more read time.
  await api.call<SyncResult>(cara, 'POST', `/messages/conversations/${id}/sync`, {});
  const reads = (await api.call<SyncResult>(beka, 'POST', `/messages/conversations/${id}/sync`, {})).body.otherReads ?? [];
  expect(reads.length).toBeGreaterThanOrEqual(2);

  // A closed group (the default): only the admin adds. Opened, anyone adds their own friends.
  expect(view.group?.open).toBe(false);
  expect((await api.call(beka, 'POST', `/messages/groups/${id}/members`, { userIds: [dato.id] })).status).toBe(403);
  expect((await api.call<ConversationView>(ana, 'PATCH', `/messages/groups/${id}`, { open: true })).body.group?.open).toBe(true);
  // Ana is not Dato's friend, so she can't add him; Beka can.
  expect((await api.call(ana, 'POST', `/messages/groups/${id}/members`, { userIds: [dato.id] })).status).toBe(403);
  const added = await api.call<ConversationView>(beka, 'POST', `/messages/groups/${id}/members`, { userIds: [dato.id] });
  expect(added.body.group?.members).toHaveLength(4);
  expect((await lines(dato, id)).find((line) => line.kind === 'event' && /added you$/.test(line.text ?? ''))).toBeTruthy();

  // Only the admin renames and removes.
  expect((await api.call(beka, 'PATCH', `/messages/groups/${id}`, { title: 'Mine now' })).status).toBe(403);
  expect((await api.call<ConversationView>(ana, 'PATCH', `/messages/groups/${id}`, { title: 'Leg crew' })).body.group?.title).toBe('Leg crew');
  // Open: members remove people, never the admin; closed again, only the admin removes.
  expect((await api.call(beka, 'DELETE', `/messages/groups/${id}/members/${ana.id}`)).status).toBe(403);
  await api.call(ana, 'PATCH', `/messages/groups/${id}`, { open: false });
  expect((await api.call(beka, 'DELETE', `/messages/groups/${id}/members/${cara.id}`)).status).toBe(403);

  // A block hides each from the other, in the group too.
  await api.call(cara, 'PUT', `/social/connections/${beka.id}`, { action: 'block' });
  await say(beka, id, 'Anyone?');
  expect((await lines(cara, id)).some((line) => line.text === 'Anyone?')).toBe(false);
  expect((await lines(ana, id)).some((line) => line.text === 'Anyone?')).toBe(true);

  // The admin removes Cara: she can no longer open it.
  await api.call(ana, 'DELETE', `/messages/groups/${id}/members/${cara.id}`);
  expect((await api.call(cara, 'GET', `/messages/conversations/${id}`)).status).toBe(404);

  // The admin leaves: the group passes on.
  expect((await api.call(ana, 'DELETE', `/messages/groups/${id}/members/${ana.id}`)).body).toEqual({ left: true });
  const after = (await api.call<ConversationView>(beka, 'GET', `/messages/conversations/${id}`)).body;
  expect(after.group?.adminId).toBe(beka.id);
  expect((await lines(beka, id)).at(-1)).toMatchObject({ kind: 'event', text: expect.stringMatching(/left$/) });

  // Deleting Dato's account takes him and his messages out; the group goes on.
  await say(dato, id, 'Hi all');
  // LP-264: and his reactions to other people's messages.
  const bekaLine = (await lines(beka, id)).filter((line) => line.mine && line.kind === 'text').at(-1);
  if (bekaLine) await api.call(dato, 'PUT', `/messages/conversations/${id}/messages/${bekaLine.id}/reaction`, { emoji: '🔥' });
  const { AccountService } = await import('../apps/api/src/account/account.service');
  await api.app.get(AccountService).erase(dato.id);
  if (bekaLine) expect((await lines(beka, id)).find((line) => line.id === bekaLine.id)?.reactions).toBeUndefined();
  const left = (await api.call<ConversationView>(beka, 'GET', `/messages/conversations/${id}`)).body;
  expect(left.group?.members.map((member) => member.userId)).toEqual([beka.id]);
  expect((await lines(beka, id)).some((line) => line.text === 'Hi all')).toBe(false);
  // The last one out: the group is gone.
  await api.call(beka, 'DELETE', `/messages/groups/${id}/members/${beka.id}`);
  expect((await api.call(beka, 'GET', `/messages/conversations/${id}`)).status).toBe(404);
});

it('pages back through a long chat, direct and group alike, without repeating or skipping', async () => {
  for (const kind of ['direct', 'group'] as const) {
    // A pair per chat: one person's 45 lines a minute would hit the send rate limit.
    const [ana, beka] = await Promise.all(['a', 'b'].map((name) => api.account(`paging-${kind}-${name}`)));
    for (const who of [ana, beka]) await api.call(who, 'GET', '/social/me');
    await befriend(ana, beka);
    const id =
      kind === 'direct'
        ? (await api.call<{ id: string }>(ana, 'POST', '/messages/conversations', { userId: beka.id })).body.id
        : (await api.call<{ id: string }>(ana, 'POST', '/messages/groups', { title: 'Paging', memberIds: [beka.id] })).body.id;
    for (let index = 1; index <= 45; index += 1) expect((await say(index % 2 ? ana : beka, id, `Line ${index}`)).status).toBe(201);
    const seen: string[] = [];
    let before: string | undefined;
    do {
      const page = (await api.call<MessagesPage>(ana, 'GET', `/messages/conversations/${id}/messages${before ? `?before=${before}` : ''}`)).body;
      // Each page reads oldest first; an older page goes in front.
      seen.unshift(...page.messages.flatMap((message) => (message.kind === 'text' && message.text.startsWith('Line ') ? [message.text] : [])));
      before = page.nextBefore;
    } while (before);
    expect(seen).toEqual(Array.from({ length: 45 }, (_, index) => `Line ${index + 1}`));
  }
});

it('tags the group’s members, and only them (LP-548)', async () => {
  const [ana, beka, cara, dato] = await Promise.all(['tana', 'tbeka', 'tcara', 'tdato'].map((name) => api.account(name)));
  for (const who of [ana, beka, cara, dato]) await api.call(who, 'GET', '/social/me');
  for (const who of [beka, cara, dato]) await befriend(ana, who);
  const { id } = (await api.call<{ id: string }>(ana, 'POST', '/messages/groups', { title: 'Tags', memberIds: [beka.id, cara.id] })).body;
  const nameOf = async (who: Account) => (await api.call<{ displayName: string; username: string }>(who, 'GET', '/social/me')).body;
  const [bekaName, caraName] = [(await nameOf(beka)).displayName, (await nameOf(cara)).username];
  const { NotificationsService } = await import('../apps/api/src/notifications/notifications.service');
  const told = jest.spyOn(api.app.get(NotificationsService), 'notify');
  const label = `@${bekaName}`;
  const write = (text: string, tags: object[], conversation = id) =>
    api.call<MessagesPage['messages'][number]>(ana, 'POST', `/messages/conversations/${conversation}/messages`, { requestId: randomUUID(), text, tags });

  const text = `${label} and @${caraName} come`;
  const sent = await write(text, [{ userId: beka.id, start: 0, length: label.length }]);
  expect(sent.body.mentions).toEqual([
    expect.objectContaining({ userId: beka.id, displayName: bekaName, start: 0, length: label.length }),
    expect.objectContaining({ userId: cara.id, username: caraName }),
  ]);
  expect((await lines(cara, id)).at(-1)?.mentions).toHaveLength(2);

  // A friend who is not in the group, or words that are not the name: only words.
  expect((await write('@Dato hi', [{ userId: dato.id, start: 0, length: 5 }])).body.mentions).toBeUndefined();
  expect((await write('@Someone hi', [{ userId: beka.id, start: 0, length: 8 }])).body.mentions).toBeUndefined();
  // Nor in a chat of two.
  const direct = (await api.call<{ id: string }>(ana, 'POST', '/messages/conversations', { userId: beka.id })).body.id;
  expect((await write(label, [{ userId: beka.id, start: 0, length: label.length }], direct)).body.mentions).toBeUndefined();

  for (let tries = 0; told.mock.calls.length < 7 && tries < 50; tries += 1) await new Promise((resolve) => setTimeout(resolve, 50));
  expect(told.mock.calls.filter(([event]) => event.tagged).map(([event]) => event.recipientId).sort()).toEqual([beka.id, cara.id].sort());
  told.mockRestore();

  // A forward keeps no tag, even where the forwarded name's first word is a member's username.
  const other = (await api.call<{ id: string }>(ana, 'POST', '/messages/groups', { title: 'Tags two', memberIds: [beka.id, cara.id] })).body.id;
  const forwarded = await api.call<MessagesPage['messages'][number]>(ana, 'POST', `/messages/conversations/${id}/messages/${sent.body.id}/forward`, { requestId: randomUUID(), to: other });
  expect(forwarded.body).toMatchObject({ text });
  expect(forwarded.body.mentions).toBeUndefined();

  // A reaction to an old message keeps its writer's name in the open chat.
  const since = new Date(Date.now() - 1000).toISOString();
  await api.call(beka, 'PUT', `/messages/conversations/${id}/messages/${sent.body.id}/reaction`, { emoji: '🔥' });
  const after = (await lines(cara, id)).at(-1)!.id;
  const synced = (await api.call<SyncResult>(cara, 'POST', `/messages/conversations/${id}/sync`, { after, since })).body;
  expect(synced.reacted?.[0].sender?.userId).toBe(ana.id);

  // Unsent, or their account deleted: the tag is gone.
  const { AccountService } = await import('../apps/api/src/account/account.service');
  await api.app.get(AccountService).erase(cara.id);
  expect((await lines(beka, id)).find((line) => line.id === sent.body.id)?.mentions).toHaveLength(1);
  await api.call(ana, 'DELETE', `/messages/conversations/${id}/messages/${sent.body.id}`);
  expect((await lines(beka, id)).find((line) => line.id === sent.body.id)?.mentions).toBeUndefined();
});
