/**
 * LP-84: photos and short videos in chats between people, through the same upload checks as
 * posts. Only the two members see them (signed per read); unsending, or either account being
 * deleted, removes the files. Storage is stubbed in memory.
 */
import { randomUUID } from 'node:crypto';
import type { ChatMessage, InboxEntry, MealGuess, MessagesPage } from '@life-portal/shared-types';
import { StorageService } from '../apps/api/src/storage/storage.module';
import { CONFIG } from '../apps/api/src/config/configuration';
import { MealGuessService, type MealGuesser } from '../apps/api/src/nutrition/meal-guess';
import { startApi, type TestApi } from './harness';

let api: TestApi;
const files = new Map<string, { bytes: number; contentType: string }>();

beforeAll(async () => {
  api = await startApi();
  const storage = api.app.get(StorageService);
  Object.defineProperty(storage, 'configured', { get: () => true, configurable: true });
  // An upload "arrives" the moment its link is made, with the declared size and type.
  storage.presignPut = async (key: string, contentType: string, bytes: number) => {
    files.set(key, { bytes, contentType });
    return { url: `https://files.test/${key}?put`, headers: { 'content-type': contentType } };
  };
  storage.head = async (key: string) => files.get(key) ?? null;
  storage.presignGet = async (key: string) => `https://files.test/${key}?signed`;
  storage.delete = async (key: string) => files.delete(key) || true;
  storage.copy = async (from: string, to: string) => {
    const file = files.get(from);
    if (!file) throw new Error('No such file.');
    files.set(to, file);
  };
  storage.write = async (key: string, contentType: string, bytes: Uint8Array) => void files.set(key, { bytes: bytes.length, contentType });
  Object.assign(api.app.get(CONFIG), { anthropicApiKey: 'test-key' });
  const guesser = api.app.get(MealGuessService).guesser('anthropic') as MealGuesser & { available: boolean };
  Object.defineProperty(guesser, 'available', { value: true, configurable: true });
  guesser.guess = async () => ({
    items: [{ name: 'Khinkali', searchTerm: 'khinkali', amount: 400, unit: 'g', confidence: 0.7, per100: { energyKcal: 200, proteinMg: 9000, carbMg: 25000, fatMg: 8000 } }],
    usage: { inputTokens: 1500, outputTokens: 300, costMicros: 300, ms: 700 },
  });
});
afterAll(() => api?.close());

async function friends(names: [string, string]) {
  const [a, b] = await Promise.all(names.map((name) => api.account(name)));
  // Opening the social profile is what makes one; friends need both.
  await api.call(a, 'GET', '/social/me');
  await api.call(b, 'GET', '/social/me');
  await api.call(a, 'PUT', `/social/connections/${b.id}`, { action: 'request' });
  await api.call(b, 'PUT', `/social/connections/${a.id}`, { action: 'accept' });
  const opened = await api.call<{ id: string }>(a, 'POST', '/messages/conversations', { userId: b.id });
  const conversation = opened.body.id;
  return { a, b, conversation };
}

function jpeg(width = 640, height = 480): string {
  const sof = [0xff, 0xc0, 0x00, 0x0b, 0x08, height >> 8, height & 0xff, width >> 8, width & 0xff, 0x01, 0x01, 0x11, 0x00];
  return Buffer.from([0xff, 0xd8, ...sof, 0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x00, 0xff, 0xd9]).toString('base64');
}

const upload = async (who: { accessToken: string }, kind: 'image' | 'video' = 'image') =>
  (
    await api.call<{ id: string }>(who, 'POST', '/media', kind === 'image'
      ? { kind, contentType: 'image/jpeg', bytes: 120_000, width: 1600, height: 1200 }
      : { kind, contentType: 'video/mp4', bytes: 4_000_000, width: 720, height: 1280, durationMs: 12_000, poster: { bytes: 60_000 } })
  ).body.id;

describe('photos in chats', () => {
  it('sends photos and a video with a caption, shows them to the other member only, and unsending removes the files', async () => {
    const { a: ana, b: beka, conversation } = await friends(['ana', 'beka']);
    const photo = await upload(ana);
    const clip = await upload(ana, 'video');
    expect(photo).toMatch(/^[0-9a-f]{24}$/);
    const sent = await api.call<ChatMessage>(ana, 'POST', `/messages/conversations/${conversation}/messages`, { requestId: randomUUID(), mediaIds: [photo, clip], text: 'Our dinner' });
    expect(sent.status).toBe(201);
    expect(sent.body).toMatchObject({ kind: 'media', text: 'Our dinner', media: [{ id: photo, kind: 'image', url: expect.stringContaining('?signed') }, { id: clip, kind: 'video', durationMs: 12_000, posterUrl: expect.stringContaining('?signed') }] });

    const seen = (await api.call<MessagesPage>(beka, 'GET', `/messages/conversations/${conversation}/messages`)).body.messages;
    expect(seen.at(-1)).toMatchObject({ kind: 'media', mine: false, media: [{ kind: 'image' }, { kind: 'video' }] });
    expect((await api.call<InboxEntry[]>(beka, 'GET', '/messages/conversations')).body[0].preview).toBe('Video: Our dinner');

    // An upload already used cannot be sent again, nor someone else's.
    expect((await api.call(ana, 'POST', `/messages/conversations/${conversation}/messages`, { requestId: randomUUID(), mediaIds: [photo] })).status).toBe(400);
    expect((await api.call(beka, 'POST', `/messages/conversations/${conversation}/messages`, { requestId: randomUUID(), mediaIds: [await upload(ana)] })).status).toBe(400);
    // Photos and a post never go together.
    expect((await api.call(ana, 'POST', `/messages/conversations/${conversation}/messages`, { requestId: randomUUID(), mediaIds: [await upload(ana)], postId: '6b0000000000000000000001' })).status).toBe(400);

    const before = files.size;
    expect((await api.call(ana, 'DELETE', `/messages/conversations/${conversation}/messages/${sent.body.id}`)).status).toBe(200);
    expect(files.size).toBe(before - 3); // the photo, the clip and its poster
    expect((await api.call<MessagesPage>(beka, 'GET', `/messages/conversations/${conversation}/messages`)).body.messages.at(-1)).toMatchObject({ kind: 'unsent' });
  });

  it('a deleted account takes the photos of its conversations with it, whoever sent them', async () => {
    const { a: cy, b: dan, conversation } = await friends(['cy', 'dan']);
    const fromDan = await upload(dan);
    await api.call(dan, 'POST', `/messages/conversations/${conversation}/messages`, { requestId: randomUUID(), mediaIds: [fromDan] });
    const keysOfDan = [...files.keys()].filter((key) => key.includes(dan.id));
    expect(keysOfDan.length).toBeGreaterThan(0);
    await api.db.collection('users').updateOne({ email: cy.email }, { $unset: { passwordHash: 1 } });
    expect((await api.call(cy, 'POST', '/account/delete', { confirmEmail: cy.email })).status).toBe(200);
    expect(keysOfDan.filter((key) => files.has(key))).toEqual([]);
    expect(await api.db.collection('post_media').countDocuments({ _id: { $exists: true }, postId: { $regex: '^msg:' }, userId: dan.id })).toBe(0);
  });

  it('forwards text, posts and photos to another chat; a forwarded photo is a copy of its own (LP-85)', async () => {
    const { a: eva, b: fin, conversation: withFin } = await friends(['eva', 'fin']);
    const gia = await api.account('gia');
    await api.call(gia, 'GET', '/social/me');
    await api.call(eva, 'PUT', `/social/connections/${gia.id}`, { action: 'request' });
    await api.call(gia, 'PUT', `/social/connections/${eva.id}`, { action: 'accept' });
    const withGia = (await api.call<{ id: string }>(eva, 'POST', '/messages/conversations', { userId: gia.id })).body.id;

    // Fin's text, forwarded by Eva to Gia.
    const text = (await api.call<ChatMessage>(fin, 'POST', `/messages/conversations/${withFin}/messages`, { requestId: randomUUID(), text: 'See you at 7' })).body;
    const requestId = randomUUID();
    const forwarded = await api.call<ChatMessage>(eva, 'POST', `/messages/conversations/${withFin}/messages/${text.id}/forward`, { requestId, to: withGia });
    expect(forwarded.status).toBe(201);
    expect(forwarded.body).toMatchObject({ kind: 'text', text: 'See you at 7', mine: true });
    // A retry is the same message, not a second one.
    expect((await api.call<ChatMessage>(eva, 'POST', `/messages/conversations/${withFin}/messages/${text.id}/forward`, { requestId, to: withGia })).body.id).toBe(forwarded.body.id);

    // Fin's photo: Eva's forward is a copy; Fin unsending the original leaves Gia's.
    const photo = (await api.call<ChatMessage>(fin, 'POST', `/messages/conversations/${withFin}/messages`, { requestId: randomUUID(), mediaIds: [await upload(fin)], text: 'Look' })).body;
    const copy = (await api.call<ChatMessage>(eva, 'POST', `/messages/conversations/${withFin}/messages/${photo.id}/forward`, { requestId: randomUUID(), to: withGia })).body;
    expect(copy).toMatchObject({ kind: 'media', text: 'Look', media: [{ kind: 'image' }] });
    expect(copy.media![0].id).not.toBe(photo.media![0].id);
    await api.call(fin, 'DELETE', `/messages/conversations/${withFin}/messages/${photo.id}`);
    const atGia = (await api.call<MessagesPage>(gia, 'GET', `/messages/conversations/${withGia}/messages`)).body.messages.at(-1)!;
    expect(atGia).toMatchObject({ kind: 'media', media: [{ url: expect.stringContaining(`media/${eva.id}/`) }] });
    expect([...files.keys()].some((key) => atGia.media![0].url.includes(key))).toBe(true);

    // Not from a conversation one is not in, and never an unsent message.
    expect((await api.call(gia, 'POST', `/messages/conversations/${withFin}/messages/${text.id}/forward`, { requestId: randomUUID(), to: withGia })).status).toBe(404);
    expect((await api.call(eva, 'POST', `/messages/conversations/${withFin}/messages/${photo.id}/forward`, { requestId: randomUUID(), to: withGia })).status).toBe(404);
  });

  it('sends a meal scan to a friend: a copy of its photo with what the AI saw (LP-85)', async () => {
    const { a: hana, b: ian, conversation } = await friends(['hana', 'ian']);
    const scanId = (await api.call<MealGuess>(hana, 'POST', '/nutrition/meal-guess?today=2026-12-01', { photo: jpeg(), consent: true })).body.scanId!;
    const shared = await api.call<ChatMessage>(hana, 'POST', `/messages/conversations/${conversation}/scans`, { requestId: randomUUID(), scanId });
    expect(shared.status).toBe(201);
    expect(shared.body).toMatchObject({ kind: 'media', text: 'Khinkali 400 g · about 800 kcal', media: [{ kind: 'image', width: 640, height: 480 }] });
    const seen = (await api.call<MessagesPage>(ian, 'GET', `/messages/conversations/${conversation}/messages`)).body.messages.at(-1)!;
    expect(seen).toMatchObject({ kind: 'media', mine: false, text: 'Khinkali 400 g · about 800 kcal' });
    // Someone else's scan cannot be sent.
    expect((await api.call(ian, 'POST', `/messages/conversations/${conversation}/scans`, { requestId: randomUUID(), scanId })).status).toBe(404);
  });
});

