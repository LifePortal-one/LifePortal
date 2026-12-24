/**
 * LP-256: anyone signed in reports a problem or an idea; only the developer reads the inbox and
 * makes a board task from a report.
 */
import type { FeedbackItem, TeamTask } from '@life-portal/shared-types';
import { FEEDBACK_PER_DAY } from '@life-portal/shared-types';
import { CONFIG } from '../apps/api/src/config/configuration';
import { StorageService } from '../apps/api/src/storage/storage.module';
import { startApi, type TestApi } from './harness';

let api: TestApi;
beforeAll(async () => {
  api = await startApi();
});
afterAll(() => api?.close());

describe('feedback', () => {
  it('takes a report from anyone and shows it only to the developer, with ids taken out of the path', async () => {
    const owner = await api.account('owner');
    api.app.get<{ developerUserId?: string }>(CONFIG).developerUserId = owner.id;
    const ana = await api.account('ana');

    const sent = await api.call<{ id: string }>(ana, 'POST', '/feedback', {
      kind: 'problem',
      text: 'The plan screen jumps when I scroll.',
      context: { path: '/posts/0123456789abcdef01234567?share=1', viewport: '390×844', theme: 'dark', standalone: true },
    });
    expect(sent.status).toBe(201);
    expect((await api.call(ana, 'POST', '/feedback', { kind: 'problem', text: '   ' })).status).toBe(400);

    // Not for anyone else.
    expect((await api.call(ana, 'GET', '/feedback')).status).toBe(403);

    const inbox = await api.call<FeedbackItem[]>(owner, 'GET', '/feedback');
    expect(inbox.status).toBe(200);
    const item = inbox.body.find((row) => row.id === sent.body.id)!;
    expect(item).toMatchObject({ kind: 'problem', text: 'The plan screen jumps when I scroll.', from: { userId: ana.id } });
    expect(item.context?.path).toBe('/posts/:id');

    // A task on the board, once; the report is then seen and leaves "New".
    const task = await api.call<{ ref: string }>(owner, 'POST', `/feedback/${item.id}/task`, {});
    expect(task.body.ref).toMatch(/^LP-\d+$/);
    expect((await api.call<{ ref: string }>(owner, 'POST', `/feedback/${item.id}/task`, {})).body.ref).toBe(task.body.ref);
    expect((await api.call<FeedbackItem[]>(owner, 'GET', '/feedback')).body.some((row) => row.id === item.id)).toBe(false);
    expect((await api.call<FeedbackItem[]>(owner, 'GET', '/feedback?all=1')).body.find((row) => row.id === item.id)?.taskRef).toBe(task.body.ref);
  });

  it(`stops at ${FEEDBACK_PER_DAY} reports a day`, async () => {
    const ben = await api.account('ben');
    for (let i = 0; i < FEEDBACK_PER_DAY; i++) await api.call(ben, 'POST', '/feedback', { kind: 'idea', text: `Idea ${i}` });
    const over = await api.call<{ code: string }>(ben, 'POST', '/feedback', { kind: 'idea', text: 'One more' });
    expect(over.status).toBe(429);
    expect(over.body.code).toBe('FEEDBACK_LIMIT');
  });

  it('keeps a screenshot with the report and with its task, apart, and deletes both with the account (LP-513)', async () => {
    const files = new Map<string, Uint8Array>();
    const storage = api.app.get(StorageService);
    const owner = await api.account('keeper');
    api.app.get<{ developerUserId?: string }>(CONFIG).developerUserId = owner.id;
    const cat = await api.account('cat');
    const report = { kind: 'problem', text: 'This card is empty.' };

    // Without storage the report is refused with a reason, never sent without its picture.
    expect((await api.call(cat, 'POST', '/feedback', { ...report, screenshot: jpeg() })).status).toBe(503);
    Object.defineProperty(storage, 'configured', { get: () => true, configurable: true });
    storage.write = async (key, _type, bytes) => void files.set(key, bytes);
    storage.copy = async (from, to) => void files.set(to, files.get(from)!);
    storage.delete = async (key) => files.delete(key) || true;
    storage.presignGet = async (key) => `https://files.test/${key}?signed`;

    expect((await api.call(cat, 'POST', '/feedback', { ...report, screenshot: Buffer.from('<svg/>').toString('base64') })).status).toBe(400);
    const sent = await api.call<{ id: string }>(cat, 'POST', '/feedback', { ...report, screenshot: `data:image/jpeg;base64,${jpeg()}` });
    expect(sent.status).toBe(201);
    expect(files.size).toBe(1);
    const item = (await api.call<FeedbackItem[]>(owner, 'GET', '/feedback')).body.find((row) => row.id === sent.body.id)!;
    expect(item.screenshot).toEqual({ url: expect.stringContaining(`reports/${cat.id}/`), width: 600, height: 800 });

    const { ref } = (await api.call<{ ref: string }>(owner, 'POST', `/feedback/${item.id}/task`, {})).body;
    const task = async () => (await api.call<TeamTask>(owner, 'GET', `/team/tasks/${ref}`)).body;
    expect((await task()).screenshot).toMatchObject({ width: 600 });
    expect(files.size).toBe(2);

    // The team's own bug has one too, and it goes with the task. Only the team may report there.
    expect((await api.call(cat, 'POST', '/team/bugs', { title: 'Mine', screenshot: jpeg() })).status).toBe(403);
    const bug = (await api.call<TeamTask>(owner, 'POST', '/team/bugs', { title: 'Broken', screenshot: jpeg() })).body;
    expect(bug.screenshot).toBeDefined();
    expect(files.size).toBe(3);
    await api.call(owner, 'DELETE', `/team/tasks/${bug.ref}`);
    expect(files.size).toBe(2);

    await api.db.collection('users').updateOne({ email: cat.email }, { $unset: { passwordHash: 1 } });
    expect((await api.call(cat, 'POST', '/account/delete', { confirmEmail: cat.email })).status).toBe(200);
    expect(files.size).toBe(0);
    expect((await task()).screenshot).toBeUndefined();
    expect((await task()).title).toContain('This card is empty.');
  });
});

/** The smallest thing `cleanJpeg` takes for a JPEG of 600 by 800. */
function jpeg(): string {
  const sof = [0xff, 0xc0, 0x00, 0x0b, 0x08, 800 >> 8, 800 & 0xff, 600 >> 8, 600 & 0xff, 0x01, 0x01, 0x11, 0x00];
  return Buffer.from([0xff, 0xd8, ...sof, 0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x00, 0xff, 0xd9]).toString('base64');
}
