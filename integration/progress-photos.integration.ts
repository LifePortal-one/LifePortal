/**
 * Spec 055: progress photos through the real API and Mongo, storage stubbed. Consent first; free
 * has one slot a day with no angle; Plus chooses angles, puts one photo per angle a day, and gives
 * the earlier single-slot photos an angle. Private to the owner; gone with the photo.
 */
import type { ProgressAnalysis, ProgressAnalysisAccess, ProgressPhoto, ProgressPhotosView } from '@life-portal/shared-types';
import { MealGuessService, type MealGuesser } from '../apps/api/src/nutrition/meal-guess';
import { CONFIG } from '../apps/api/src/config/configuration';
import { AiCoreService } from '../apps/api/src/ai/ai-core';
import { StorageService } from '../apps/api/src/storage/storage.module';
import { startApi, type TestApi } from './harness';

let api: TestApi;
const files = new Map<string, Uint8Array>();
const TODAY = '2026-12-02';

beforeAll(async () => {
  api = await startApi();
  const storage = api.app.get(StorageService);
  Object.defineProperty(storage, 'configured', { get: () => true, configurable: true });
  storage.write = async (key, _type, bytes) => {
    files.set(key, bytes);
  };
  storage.delete = async (key) => files.delete(key) || true;
  storage.presignGet = async (key) => `https://files.test/${key}?signed`;
  storage.read = async (key) => files.get(key) ?? null;
  Object.assign(api.app.get(CONFIG), { anthropicApiKey: 'test-key', openaiApiKey: 'test-key' });
  for (const provider of ['anthropic', 'openai'] as const) {
    const guesser = api.app.get(MealGuessService).guesser(provider) as MealGuesser & { available: boolean };
    Object.defineProperty(guesser, 'available', { value: true, configurable: true });
    guesser.ask = async (_model, photos, task) => {
      asked.push({ photos: photos.length, name: task.name });
      return {
        json: { summary: 'Your shoulders look broader and your waist looks about 3% leaner.', bodyFat: 'lower', muscle: 'higher', areas: [{ area: 'Shoulders', change: 'look fuller' }, { area: 'Waist', change: 'down 2 kg' }], photoNotes: '' },
        refused: false,
        usage: { inputTokens: 3000, outputTokens: 200, costMicros: 900, ms: 900 },
      };
    };
  }
});
const asked: { photos: number; name: string }[] = [];
afterAll(() => api?.close());

function jpeg(width = 600, height = 800): string {
  const sof = [0xff, 0xc0, 0x00, 0x0b, 0x08, height >> 8, height & 0xff, width >> 8, width & 0xff, 0x01, 0x01, 0x11, 0x00];
  return Buffer.from([0xff, 0xd8, ...sof, 0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x00, 0xff, 0xd9]).toString('base64');
}
const keysOf = (userId: string) => [...files.keys()].filter((key) => key.startsWith(`progress/${userId}/`));

it('needs consent, keeps one free photo a day, and keeps angles for Plus', async () => {
  const me = await api.account();
  const view = (await api.call<ProgressPhotosView>(me, 'GET', `/training/progress?today=${TODAY}`)).body;
  expect(view).toMatchObject({ consented: false, plus: false, angles: [], unassigned: 0, photos: [] });
  expect((await api.call<{ code: string }>(me, 'PUT', `/training/progress/photos?today=${TODAY}`, { day: TODAY, photo: jpeg() })).body.code).toBe('CONSENT_REQUIRED');

  expect((await api.call(me, 'POST', '/training/progress/consent')).status).toBe(204);
  const first = await api.call<ProgressPhoto>(me, 'PUT', `/training/progress/photos?today=${TODAY}`, { day: '2026-11-20', photo: jpeg(), thumb: jpeg(150, 200) });
  expect(first.status).toBe(200);
  expect(first.body).toMatchObject({ day: '2026-11-20', width: 600, height: 800, photoUrl: expect.stringContaining(`progress/${me.id}/`) });
  // A second photo the same day replaces the first, files included.
  await api.call(me, 'PUT', `/training/progress/photos?today=${TODAY}`, { day: '2026-11-20', photo: jpeg(), thumb: jpeg(150, 200) });
  await api.call(me, 'PUT', `/training/progress/photos?today=${TODAY}`, { day: TODAY, photo: jpeg() });
  expect(keysOf(me.id)).toHaveLength(3);
  // Free: no angles, no tomorrow.
  expect((await api.call<{ code: string }>(me, 'PUT', `/training/progress/photos?today=${TODAY}`, { day: TODAY, angle: 'front', photo: jpeg() })).body.code).toBe('PLUS_REQUIRED');
  expect((await api.call<{ code: string }>(me, 'PUT', '/training/progress/angles', { angles: ['front'] })).body.code).toBe('PLUS_REQUIRED');
  expect((await api.call(me, 'PUT', `/training/progress/photos?today=${TODAY}`, { day: '2026-12-03', photo: jpeg() })).status).toBe(400);

  let listed = (await api.call<ProgressPhotosView>(me, 'GET', `/training/progress?today=${TODAY}`)).body;
  expect(listed.photos.map((photo) => photo.day)).toEqual([TODAY, '2026-11-20']);
  expect(listed.photos[0]).not.toHaveProperty('photoUrl');
  expect(listed.unassigned).toBe(2);

  // Plus: angles, one photo per angle a day, and the earlier photos given an angle.
  await api.app.get(AiCoreService).setPaidPlus(me.id, 'paddle', true);
  // Plus starts with front, side and back, before choosing anything.
  expect((await api.call<ProgressPhotosView>(me, 'GET', `/training/progress?summary=1&today=${TODAY}`)).body.angles).toEqual(['front', 'side', 'back']);
  expect((await api.call<{ angles: string[] }>(me, 'PUT', `/training/progress/angles?today=${TODAY}`, { angles: ['front', 'side', 'front'] })).body.angles).toEqual(['front', 'side']);
  await api.call(me, 'PUT', `/training/progress/photos?today=${TODAY}`, { day: TODAY, angle: 'side', photo: jpeg() });
  expect((await api.call<{ assigned: number }>(me, 'POST', `/training/progress/assign?today=${TODAY}`, { angle: 'front' })).body.assigned).toBe(2);
  listed = (await api.call<ProgressPhotosView>(me, 'GET', `/training/progress?today=${TODAY}`)).body;
  expect(listed).toMatchObject({ plus: true, angles: ['front', 'side'], unassigned: 0 });
  expect(listed.photos.map((photo) => photo.angle).sort()).toEqual(['front', 'front', 'side']);
  const fronts = (await api.call<ProgressPhotosView>(me, 'GET', `/training/progress?today=${TODAY}&angle=front`)).body.photos;
  expect(fronts.map((photo) => photo.day)).toEqual([TODAY, '2026-11-20']);

  // Moving a photo into a taken slot replaces what was there.
  const side = listed.photos.find((photo) => photo.angle === 'side')!;
  await api.call(me, 'PATCH', `/training/progress/photos/${side.id}?today=${TODAY}`, { angle: 'front' });
  expect((await api.call<ProgressPhotosView>(me, 'GET', `/training/progress?today=${TODAY}&angle=front`)).body.photos).toHaveLength(2);

  // Choosing none is a choice: the single slot again, not the defaults.
  await api.call(me, 'PUT', `/training/progress/angles?today=${TODAY}`, { angles: [] });
  expect((await api.call<ProgressPhotosView>(me, 'GET', `/training/progress?summary=1&today=${TODAY}`)).body.angles).toEqual([]);
  await api.call(me, 'PUT', `/training/progress/angles?today=${TODAY}`, { angles: ['front', 'side'] });

  // Nobody else can read or delete one; deleting removes its files.
  const other = await api.account();
  expect((await api.call(other, 'GET', `/training/progress/photos/${side.id}`)).status).toBe(404);
  expect((await api.call(other, 'DELETE', `/training/progress/photos/${side.id}`)).status).toBe(404);
  const before = keysOf(me.id).length;
  expect((await api.call(me, 'DELETE', `/training/progress/photos/${side.id}`)).status).toBe(204);
  expect(keysOf(me.id)).toHaveLength(before - 1);
});

it('analyses two photos of one angle for paid Plus only, in words, and forgets it with a photo', async () => {
  const me = await api.account();
  await api.call(me, 'POST', '/training/progress/consent');
  const a = (await api.call<ProgressPhoto>(me, 'PUT', `/training/progress/photos?today=${TODAY}`, { day: '2026-10-01', photo: jpeg() })).body;
  const b = (await api.call<ProgressPhoto>(me, 'PUT', `/training/progress/photos?today=${TODAY}`, { day: TODAY, photo: jpeg() })).body;
  const ask = (consent: unknown) => api.call<ProgressAnalysis & { code?: string }>(me, 'POST', `/training/progress/analyses?today=${TODAY}`, { beforeId: b.id, afterId: a.id, consent });

  // Free, and then the free week: no analysis, not even once.
  expect((await api.call<ProgressAnalysisAccess>(me, 'GET', `/training/progress/analysis?today=${TODAY}`)).body).toMatchObject({ available: false });
  expect((await ask(true)).body.code).toBe('AI_NOT_IN_TIER');
  await api.db.collection('entitlements').updateOne({ userId: me.id }, { $set: { userId: me.id, trialStartedOn: TODAY } }, { upsert: true });
  expect((await ask(true)).body.code).toBe('AI_NOT_IN_TIER');

  await api.app.get(AiCoreService).setPaidPlus(me.id, 'paddle', true);
  expect((await api.call<ProgressAnalysisAccess>(me, 'GET', `/training/progress/analysis?today=${TODAY}`)).body).toMatchObject({ available: true, provider: expect.any(String) });
  expect((await ask(false)).status).toBe(400);
  const done = await ask(true);
  expect(done.status).toBe(200);
  // Earlier first whatever the order asked; two photos sent once; numbers taken out.
  expect(done.body).toMatchObject({ beforeId: a.id, afterId: b.id, beforeDay: '2026-10-01', afterDay: TODAY, bodyFat: 'lower', muscle: 'higher' });
  expect(done.body.summary).not.toMatch(/\d/);
  expect(done.body.areas).toEqual([{ area: 'Shoulders', change: 'look fuller' }, { area: 'Waist', change: 'down' }]);
  expect(asked.at(-1)).toEqual({ photos: 2, name: 'progress_analysis' });
  expect((await api.call<ProgressAnalysis[]>(me, 'GET', '/training/progress/analyses')).body).toHaveLength(1);

  // Deleting either photo deletes the analysis.
  await api.call(me, 'DELETE', `/training/progress/photos/${a.id}`);
  expect((await api.call<ProgressAnalysis[]>(me, 'GET', '/training/progress/analyses')).body).toHaveLength(0);
});

/** LP-501: what lining photos up needs: how the phone was held, and the joints found on the device. */
it('keeps how the phone was held and the joints found, for the owner alone', async () => {
  const me = await api.account();
  const other = await api.account('other');
  await api.call(me, 'POST', '/training/progress/consent');
  const camera = { down: [0.02, 0.99, 0.1], focal: 0.72 };
  const put = (body: object) => api.call<ProgressPhoto>(me, 'PUT', `/training/progress/photos?today=${TODAY}`, { day: TODAY, photo: jpeg(), ...body });
  expect((await put({ camera: { down: [0, 5, 0], focal: 0.7 } })).status).toBe(400);
  expect((await put({ camera: { down: [0, 1], focal: 0.7 } })).status).toBe(400);
  const photo = (await put({ camera })).body;
  expect(photo.camera).toEqual(camera);
  expect(photo).not.toHaveProperty('pose');

  const pose = Array.from({ length: 33 }, (_, index) => index / 40);
  const path = `/training/progress/photos/${photo.id}/pose`;
  expect((await api.call(other, 'PUT', path, { pose })).status).toBe(404);
  expect((await api.call(me, 'PUT', path, { pose: [0.5, 0.5] })).status).toBe(400);
  expect((await api.call(me, 'PUT', path, { pose })).status).toBe(204);
  const listed = (await api.call<ProgressPhotosView>(me, 'GET', `/training/progress?today=${TODAY}&full=1`)).body.photos[0];
  expect(listed).toMatchObject({ pose, camera, photoUrl: expect.stringContaining('signed') });
  // Nobody found is an answer too, so it is not looked for again.
  expect((await api.call(me, 'PUT', path, { pose: [] })).status).toBe(204);
  expect((await api.call<ProgressPhoto>(me, 'GET', `/training/progress/photos/${photo.id}`)).body.pose).toEqual([]);
});

/** LP-505: photos from before the app. Old days added today are still found, and nothing is replaced. */
it('adds older photos without replacing one, and pages by day whatever the order they came in', async () => {
  const me = await api.account();
  await api.call(me, 'POST', '/training/progress/consent');
  const put = (day: string, more: object = {}) => api.call<ProgressPhoto & { code?: string }>(me, 'PUT', `/training/progress/photos?today=${TODAY}`, { day, photo: jpeg(), ...more });
  const day = (index: number) => new Date(Date.UTC(2026, 7, 1 + index)).toISOString().slice(0, 10);
  // The newest days first in, the oldest last: the opposite of taking them.
  for (let index = 64; index >= 0; index--) expect((await put(day(index), { keepExisting: true })).status).toBe(200);
  const page = async (before = '') => (await api.call<ProgressPhotosView>(me, 'GET', `/training/progress?today=${TODAY}${before && `&before=${before}`}`)).body;
  const first = await page();
  const second = await page(first.nextCursor);
  expect(second.nextCursor).toBeUndefined();
  expect([...first.photos, ...second.photos].map((photo) => photo.day)).toEqual(Array.from({ length: 65 }, (_, index) => day(64 - index)));

  const files = keysOf(me.id);
  const refused = await put(day(3), { keepExisting: true });
  expect([refused.status, refused.body.code]).toEqual([409, 'SLOT_TAKEN']);
  expect(keysOf(me.id)).toEqual(files);
  expect((await put(day(3))).status).toBe(200);
  expect(keysOf(me.id)).toHaveLength(65);
});

/** LP-514: the rows went and the files stayed. */
it('deletes the files with the account', async () => {
  const me = await api.account('leaver');
  await api.call(me, 'POST', '/training/progress/consent');
  await api.call(me, 'PUT', `/training/progress/photos?today=${TODAY}`, { day: TODAY, photo: jpeg(), thumb: jpeg(150, 200) });
  expect(keysOf(me.id)).toHaveLength(2);
  // As someone who signed up with Google: the address confirms it, in place of a password.
  await api.db.collection('users').updateOne({ email: me.email }, { $unset: { passwordHash: 1 } });
  expect((await api.call(me, 'POST', '/account/delete', { confirmEmail: me.email })).status).toBe(200);
  expect(keysOf(me.id)).toEqual([]);
});
