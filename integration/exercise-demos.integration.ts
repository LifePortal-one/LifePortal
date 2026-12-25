/**
 * LP-259 (spec 064): exercise demo clips through the real API and Mongo. Only the team gets an
 * upload key, the key opens nothing else, an exercise is shown only when all four clips are
 * stored, a new set replaces the old one, and storage keys never leave the API.
 */
import { DEMO_FIGURES, DEMO_MODES, type Exercise, type ExerciseListItem } from '@life-portal/shared-types';
import { CONFIG } from '../apps/api/src/config/configuration';
import { StorageService } from '../apps/api/src/storage/storage.module';
import { startApi, type Account, type TestApi } from './harness';

let api: TestApi;
beforeAll(async () => {
  api = await startApi();
});
afterAll(() => api?.close());

const clips = DEMO_FIGURES.flatMap((figure) => DEMO_MODES.map((mode) => ({ figure, mode, bytes: 50_000 })));

async function uploadKey(who: Account) {
  const { token } = (await api.call<{ token: string }>(who, 'POST', '/mcp/token')).body;
  const answer = await api.call<{ result?: { key: string } }>(null, 'POST', '/mcp/call', { token, tool: 'get_exercise_demo_upload_key', arguments: {} });
  return answer.body.result?.key;
}

it('uploads, shows, replaces and guards the clips', async () => {
  const files = new Map<string, { bytes: number; contentType: string }>();
  const storage = api.app.get(StorageService);
  Object.defineProperty(storage, 'configured', { get: () => true, configurable: true });
  storage.presignPut = async (key, type, bytes) => ({ url: `https://files.test/${key}?bytes=${bytes}`, headers: { 'content-type': type } });
  storage.presignGet = async (key) => `https://files.test/${key}?signed`;
  storage.head = async (key) => files.get(key) ?? null;
  storage.delete = async (key) => files.delete(key) || true;

  const owner = await api.account('demo-owner');
  const other = await api.account('demo-other');
  api.app.get<{ developerUserId?: string }>(CONFIG).developerUserId = owner.id;
  expect(await uploadKey(other)).toBeUndefined();
  const key = await uploadKey(owner);
  expect(key).toBeDefined();
  const headers = { 'x-demo-upload-key': key! };
  const send = <T>(path: string, body: unknown, given: Record<string, string> = headers) => api.call<T>(null, 'POST', `/training/exercise-demos/${path}`, body, given);

  const found = (await api.call<{ items: ExerciseListItem[] } | ExerciseListItem[]>(owner, 'GET', '/training/exercises?q=plank')).body;
  const plank = (Array.isArray(found) ? found : found.items).find((row) => row.name === 'Plank')!;
  const read = async () => (await api.call<Exercise>(other, 'GET', `/training/exercises/${plank.id}`)).body;
  const upload = async () => {
    const made = await send<{ version: string; links: { url: string }[] }>('links', { exercise: 'fedb:Plank', clips });
    expect(made.status).toBe(201);
    return { version: made.body.version, keys: made.body.links.map((link) => new URL(link.url).pathname.slice(1)) };
  };

  // No key, a changed key, a session instead of a key; and the key is not a session.
  expect((await send('links', { exercise: 'fedb:Plank', clips }, {})).status).toBe(401);
  expect((await send('links', { exercise: 'fedb:Plank', clips }, { 'x-demo-upload-key': `${key}x` })).status).toBe(401);
  expect((await api.call(owner, 'POST', '/training/exercise-demos/links', { exercise: 'fedb:Plank', clips })).status).toBe(401);
  expect((await api.call({ accessToken: key! }, 'GET', '/training/exercises')).status).toBe(401);

  expect((await send('links', { exercise: 'fedb:Nothing', clips })).status).toBe(404);
  expect((await send('links', { exercise: 'fedb:Plank', clips: clips.slice(1) })).status).toBe(400);
  expect((await send('links', { exercise: 'fedb:Plank', clips: [clips[0], clips[0], clips[1], clips[2]] })).status).toBe(400);
  expect((await send('links', { exercise: 'fedb:Plank', clips: clips.map((clip) => ({ ...clip, bytes: 2_000_000 })) })).status).toBe(400);

  const first = await upload();
  first.keys.slice(1).forEach((each) => files.set(each, { bytes: 50_000, contentType: 'video/mp4' }));
  expect((await send('finish', { exercise: 'fedb:Plank', version: first.version })).status).toBe(400);
  expect((await read()).demo).toBeUndefined();

  files.set(first.keys[0], { bytes: 50_000, contentType: 'video/mp4' });
  expect((await send('finish', { exercise: 'fedb:Plank', version: first.version })).status).toBe(201);
  const shown = await read();
  expect(shown.demo?.female.dark).toBe(`https://files.test/exercise-demos/${plank.id}/${first.version}/female-dark.mp4?signed`);

  // The figure is the reader's own, from their Food profile; without one they are asked on the screen.
  expect(shown.demo?.figure).toBeUndefined();
  await api.call(other, 'PUT', '/nutrition/profile', { sex: 'female' });
  expect((await read()).demo?.figure).toBe('female');
  await api.call(other, 'PUT', '/nutrition/profile', { sex: null });
  expect((await read()).demo?.figure).toBeUndefined();

  const second = await upload();
  second.keys.forEach((each) => files.set(each, { bytes: 50_000, contentType: 'video/mp4' }));
  expect((await send('finish', { exercise: 'fedb:Plank', version: second.version })).status).toBe(201);
  expect([...files.keys()].sort()).toEqual([...second.keys].sort());

  // Leaving the team ends the key.
  api.app.get<{ developerUserId?: string }>(CONFIG).developerUserId = other.id;
  expect((await send('links', { exercise: 'fedb:Plank', clips })).status).toBe(403);
});
