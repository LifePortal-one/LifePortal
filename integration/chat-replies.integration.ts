/**
 * LP-488: replies in a chat, through the real API and Mongo: a reply carries a live quote of the
 * message it answers, only from the same conversation, and the page assistant can reply to one.
 */
import { randomUUID } from 'node:crypto';
import type { ChatMessage, MessagesPage } from '@life-portal/shared-types';
import { startApi, type TestApi } from './harness';

let api: TestApi;
beforeAll(async () => {
  api = await startApi();
});
afterAll(() => api?.close());

describe('LP-488: replies', () => {
  it('quotes the original as it stands, refuses one from another chat, and the page assistant replies too', async () => {
    const ana = await api.account('reply-ana');
    const beka = await api.account('reply-beka');
    for (const who of [ana, beka]) await api.call(who, 'GET', '/social/me');
    await api.call(ana, 'PUT', `/social/connections/${beka.id}`, { action: 'request' });
    await api.call(beka, 'PUT', `/social/connections/${ana.id}`, { action: 'accept' });
    const chat = (await api.call<{ id: string }>(ana, 'POST', '/messages/conversations', { userId: beka.id })).body.id;
    const question = (await api.call<ChatMessage>(beka, 'POST', `/messages/conversations/${chat}/messages`, { requestId: randomUUID(), text: 'Leg day tomorrow?' })).body;
    const reply = await api.call<ChatMessage>(ana, 'POST', `/messages/conversations/${chat}/messages`, { requestId: randomUUID(), text: 'Yes', replyToId: question.id });
    expect(reply.status).toBe(201);
    expect(reply.body.replyTo).toEqual({ id: question.id, mine: false, text: 'Leg day tomorrow?' });
    // Beka reads it as their own message answered; unsent, the quote says so.
    const read = async () => (await api.call<MessagesPage>(beka, 'GET', `/messages/conversations/${chat}/messages`)).body.messages.find((m) => m.id === reply.body.id)?.replyTo;
    expect(await read()).toMatchObject({ mine: true, text: 'Leg day tomorrow?' });
    await api.call(beka, 'DELETE', `/messages/conversations/${chat}/messages/${question.id}`);
    expect(await read()).toEqual({ id: question.id, mine: true, text: 'Message unsent', unsent: true });

    // The page assistant: a person writes to the page, the page answers that message.
    expect((await api.call(ana, 'PUT', '/pages/assistant', { enabled: true })).status).toBe(200);
    const token = (await api.call<{ token: string }>(ana, 'POST', '/mcp/token')).body.token;
    const call = async (tool: string, args: Record<string, unknown>) => {
      const response = await fetch(`${api.url}/mcp/call`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token, tool, arguments: args }) });
      return { status: response.status, body: (await response.json()) as { result?: Record<string, unknown> } };
    };
    const pageId = String((await call('create_page', { name: 'Reply coach', username: `reply-${randomUUID().slice(0, 6)}` })).body.result?.['id']);
    const toPage = (await api.call<{ id: string }>(beka, 'POST', '/messages/conversations', { userId: pageId })).body.id;
    const asked = (await api.call<ChatMessage>(beka, 'POST', `/messages/conversations/${toPage}/messages`, { requestId: randomUUID(), text: 'How many sets?' })).body;
    // Not a message of this chat: refused.
    expect((await call('reply_in_conversation', { pageId, conversationId: toPage, text: 'Three', replyToId: question.id })).status).toBeGreaterThanOrEqual(400);
    expect((await call('reply_in_conversation', { pageId, conversationId: toPage, text: 'Three', replyToId: asked.id })).status).toBeLessThan(300);
    const answered = (await api.call<MessagesPage>(beka, 'GET', `/messages/conversations/${toPage}/messages`)).body.messages.find((m) => m.text === 'Three');
    expect(answered?.replyTo).toMatchObject({ id: asked.id, mine: true, text: 'How many sets?' });
  });
});
