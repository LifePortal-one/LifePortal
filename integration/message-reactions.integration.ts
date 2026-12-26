/**
 * LP-264: reactions to chat messages. One per person (a new one replaces it), only by members, only
 * on messages still there, only one emoji; the open chat's sync brings changed older messages.
 */
import { randomUUID } from 'node:crypto';
import type { ChatMessage, SyncResult } from '@life-portal/shared-types';
import { NotificationsService } from '../apps/api/src/notifications/notifications.service';
import { startApi, type TestApi } from './harness';

let api: TestApi;
beforeAll(async () => {
  api = await startApi();
});
afterAll(() => api?.close());

async function friends(names: [string, string]) {
  const [a, b] = await Promise.all(names.map((name) => api.account(name)));
  await api.call(a, 'GET', '/social/me');
  await api.call(b, 'GET', '/social/me');
  await api.call(a, 'PUT', `/social/connections/${b.id}`, { action: 'request' });
  await api.call(b, 'PUT', `/social/connections/${a.id}`, { action: 'accept' });
  const conversation = (await api.call<{ id: string }>(a, 'POST', '/messages/conversations', { userId: b.id })).body.id;
  return { a, b, conversation };
}

describe('message reactions', () => {
  it('keeps one reaction per person, tells the writer and reaches the other phone by sync', async () => {
    const { a: ana, b: beka, conversation } = await friends(['ana', 'beka']);
    const notified: { type: string; recipientId: string; reaction?: string }[] = [];
    const notifications = api.app.get(NotificationsService);
    const original = notifications.notify.bind(notifications);
    notifications.notify = async (event) => {
      notified.push(event);
      return original(event);
    };
    const sent = (await api.call<ChatMessage>(beka, 'POST', `/messages/conversations/${conversation}/messages`, { requestId: randomUUID(), text: 'Leg day done' })).body;
    const path = `/messages/conversations/${conversation}/messages/${sent.id}/reaction`;
    const before = new Date().toISOString();

    const first = await api.call<ChatMessage>(ana, 'PUT', path, { emoji: '❤️' });
    expect(first.status).toBe(200);
    expect(first.body).toMatchObject({ reactions: [{ emoji: '❤️', userIds: [ana.id] }], myReaction: '❤️' });
    expect(notified.filter((event) => event.type === 'messageReaction')).toEqual([expect.objectContaining({ recipientId: beka.id, reaction: '❤️' })]);

    // A new one replaces the old: still one from Ana.
    const second = await api.call<ChatMessage>(ana, 'PUT', path, { emoji: '😂' });
    expect(second.body.reactions).toEqual([{ emoji: '😂', userIds: [ana.id] }]);
    await api.call(beka, 'PUT', path, { emoji: '😂' });

    // Beka's open chat hears of it through sync.
    const sync = (await api.call<SyncResult>(beka, 'POST', `/messages/conversations/${conversation}/sync`, { after: sent.id, since: before })).body;
    expect(sync.reacted?.[0]).toMatchObject({ id: sent.id, reactions: [{ emoji: '😂', userIds: expect.arrayContaining([ana.id, beka.id]) }], myReaction: '😂' });

    // Only one emoji; only members; taking it back is fine twice.
    expect((await api.call(ana, 'PUT', path, { emoji: 'lol' })).status).toBe(400);
    expect((await api.call(ana, 'PUT', path, { emoji: '❤️❤️' })).status).toBe(400);
    const stranger = await api.account('cy');
    expect((await api.call(stranger, 'PUT', path, { emoji: '👍' })).status).toBeGreaterThanOrEqual(403);
    expect((await api.call(ana, 'DELETE', path)).status).toBe(200);
    expect((await api.call(ana, 'DELETE', path)).status).toBe(200);
    const page = (await api.call<{ messages: ChatMessage[] }>(ana, 'GET', `/messages/conversations/${conversation}/messages`)).body;
    expect(page.messages.find((m) => m.id === sent.id)).toMatchObject({ reactions: [{ emoji: '😂', userIds: [beka.id] }] });
    expect(page.messages.find((m) => m.id === sent.id)?.myReaction).toBeUndefined();

    // An unsent message takes no reactions, and shows none.
    await api.call(beka, 'DELETE', `/messages/conversations/${conversation}/messages/${sent.id}`);
    expect((await api.call(ana, 'PUT', path, { emoji: '👍' })).status).toBe(404);
  });

  it('says Delivered once the other phone has the chat, keeps one quick reaction for both, and lists what was shared (LP-266)', async () => {
    const { a: ana, b: beka, conversation } = await friends(['dina', 'eko']);
    const sent = (await api.call<ChatMessage>(ana, 'POST', `/messages/conversations/${conversation}/messages`, { requestId: randomUUID(), text: 'Gym at 7?' })).body;
    const view = async () => (await api.call<{ otherDeliveredAt?: string; otherLastReadAt?: string; quickReaction: string }>(ana, 'GET', `/messages/conversations/${conversation}`)).body;
    expect((await view()).otherDeliveredAt).toBeUndefined();
    // Beka's app reads the inbox: his phone has it now.
    await api.call(beka, 'GET', '/messages/conversations');
    await new Promise((resolve) => setTimeout(resolve, 300));
    const delivered = await view();
    expect(Date.parse(delivered.otherDeliveredAt ?? '')).toBeGreaterThanOrEqual(Date.parse(sent.createdAt));
    expect(delivered.otherLastReadAt).toBeUndefined();

    // The double tap's reaction: ❤️ until either changes it, then the same for both.
    expect(delivered.quickReaction).toBe('❤️');
    expect((await api.call(beka, 'PUT', `/messages/conversations/${conversation}/quick-reaction`, { emoji: '🔥' })).status).toBe(200);
    expect((await view()).quickReaction).toBe('🔥');
    // LP-539: the change is a line in the chat, worded for each reader; choosing the same again is not.
    expect((await api.call(beka, 'PUT', `/messages/conversations/${conversation}/quick-reaction`, { emoji: '🔥' })).status).toBe(200);
    const lines = async (who: typeof ana) => (await api.call<{ messages: ChatMessage[] }>(who, 'GET', `/messages/conversations/${conversation}/messages`)).body.messages.filter((m) => m.kind === 'event').map((m) => m.text);
    expect(await lines(beka)).toEqual(['You changed the double-tap emoji to 🔥']);
    expect(await lines(ana)).toEqual([expect.stringMatching(/^(?!Someone|You).+ changed the double-tap emoji to 🔥$/)]);
    expect((await api.call<{ preview: string }[]>(ana, 'GET', '/messages/conversations')).body[0].preview).toMatch(/^(?!Someone|You).+ changed the double-tap emoji to 🔥$/);
    expect((await api.call(beka, 'PUT', `/messages/conversations/${conversation}/quick-reaction`, { emoji: 'fire' })).status).toBe(400);

    // Shared: photos, videos and posts only; a text is not there.
    const shared = (await api.call<{ messages: ChatMessage[] }>(beka, 'GET', `/messages/conversations/${conversation}/shared`)).body;
    expect(shared.messages).toEqual([]);
    const stranger = await api.account('fio');
    expect((await api.call(stranger, 'GET', `/messages/conversations/${conversation}/shared`)).status).toBeGreaterThanOrEqual(403);
  });
});
