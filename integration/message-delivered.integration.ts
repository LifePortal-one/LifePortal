/**
 * "Delivered" under a message means the other person's phone has it: their app read the chats, or
 * a push of that message was accepted. Working out the app icon's number for some other
 * notification, or a push that failed, is neither (PERF-060).
 */
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import type { FoodPost, PushPayload } from '@life-portal/shared-types';
import { startApi, type TestApi } from './harness';

let api: TestApi;
beforeAll(async () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  api = await startApi({
    FCM_SERVICE_ACCOUNT_JSON: JSON.stringify({
      project_id: 'lp-test',
      client_email: 'push@lp-test.iam.gserviceaccount.com',
      private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    }),
  });
});
afterAll(() => api?.close());

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe('"Delivered" under a message', () => {
  it('moves only when the phone has the message, not when a push fails or is about something else', async () => {
    const ana = await api.account('dlv-ana');
    const beka = await api.account('dlv-beka');
    await api.call(ana, 'GET', '/social/me');
    await api.call(beka, 'GET', '/social/me');
    await api.call(ana, 'PUT', `/social/connections/${beka.id}`, { action: 'request' });
    await api.call(beka, 'PUT', `/social/connections/${ana.id}`, { action: 'accept' });
    const chat = (await api.call<{ id: string }>(beka, 'POST', '/messages/conversations', { userId: ana.id })).body.id;
    await api.call(ana, 'POST', '/notifications/devices/native', { platform: 'fcm', token: 'dGVzdA:APA91b' + 'd'.repeat(140), label: 'Android app', enable: true });
    const post = (await api.call<FoodPost>(ana, 'POST', '/posts', { requestId: randomUUID(), title: 'Soup', caption: '', audience: 'public' })).body;

    const { PushSender } = await import('../apps/api/src/notifications/push-sender');
    const sent: { channel?: string; badge?: number }[] = [];
    let outcome = 'failed';
    api.app.get(PushSender).send = (async (_target: unknown, payload: PushPayload, channel?: string) => {
      sent.push({ channel, badge: payload.badge });
      return outcome;
    }) as never;
    const deliveredTo = async (id: string) => {
      const row = await api.db.collection('conversations').findOne({ memberIds: { $all: [ana.id, beka.id] } });
      return (row?.['members'] as { userId: string; deliveredAt?: Date }[]).find((member) => member.userId === id)?.deliveredAt;
    };
    const message = (text: string) => api.call(beka, 'POST', `/messages/conversations/${chat}/messages`, { requestId: randomUUID(), text });

    // The push of the message does not get through: not delivered.
    await message('Are you there?');
    await wait(500);
    expect(sent.at(-1)?.channel).toBe('messages');
    const icon = sent.at(-1)?.badge ?? 0;
    expect(icon).toBeGreaterThanOrEqual(1);
    expect(await deliveredTo(ana.id)).toBeUndefined();

    // A like reaches the phone, and the icon's number counts it beside the message. The message still has not.
    outcome = 'ok';
    await api.call(beka, 'PUT', `/posts/${post.id}/like`);
    await wait(500);
    expect(sent.at(-1)).toMatchObject({ channel: 'social', badge: icon + 1 });
    expect(await deliveredTo(ana.id)).toBeUndefined();

    // Her app reads its unread count: now it has them.
    expect((await api.call<{ count: number }>(ana, 'GET', '/messages/unread')).body).toEqual({ count: 1 });
    await wait(300);
    const read = await deliveredTo(ana.id);
    expect(read).toBeInstanceOf(Date);

    // And a message whose push is accepted counts at once.
    await message('Dinner?');
    await wait(500);
    expect((await deliveredTo(ana.id))?.getTime()).toBeGreaterThan(read?.getTime() ?? Infinity);
  });
});
