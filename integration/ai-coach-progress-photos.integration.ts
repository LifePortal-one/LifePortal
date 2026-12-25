/**
 * LP-521: the coach looks at progress photos only when the person allowed it for that company, on
 * paid Plus, never in the look-back and never anyone else's. Through the real API and Mongo, with
 * the models and storage stubbed.
 */
import type { AiChatMessage, AiChatSendResult, AiChatView, ProgressPhoto } from '@life-portal/shared-types';
import { CONFIG } from '../apps/api/src/config/configuration';
import { AiChatService } from '../apps/api/src/ai/ai-chat';
import type { ChatProvider } from '../apps/api/src/ai/chat-providers';
import { MealGuessService, type MealGuesser } from '../apps/api/src/nutrition/meal-guess';
import { StorageService } from '../apps/api/src/storage/storage.module';
import { startApi, type Account, type TestApi } from './harness';

const TODAY = new Date().toISOString().slice(0, 10);
let api: TestApi;
type Execute = (name: string, input: unknown) => Promise<string>;
let script: (execute: Execute) => Promise<string>;
const files = new Map<string, Uint8Array>();
const asked: { photos: number; name: string; prompt: string }[] = [];

beforeAll(async () => {
  api = await startApi();
  Object.assign(api.app.get(CONFIG), { anthropicApiKey: 'test-key', openaiApiKey: 'test-key' });
  const storage = api.app.get(StorageService);
  Object.defineProperty(storage, 'configured', { get: () => true, configurable: true });
  storage.write = async (key, _type, bytes) => void files.set(key, bytes);
  storage.delete = async (key) => files.delete(key) || true;
  storage.presignGet = async (key) => `https://files.test/${key}?signed`;
  storage.read = async (key) => files.get(key) ?? null;
  for (const name of ['anthropic', 'openai'] as const) {
    const provider = api.app.get(AiChatService).provider(name) as ChatProvider & { available: boolean };
    Object.defineProperty(provider, 'available', { value: true, configurable: true });
    provider.turn = async (_model, _turn, execute) => ({ text: await script(execute), usage: { inputTokens: 100, outputTokens: 10, costMicros: 10 } });
    const guesser = api.app.get(MealGuessService).guesser(name) as MealGuesser & { available: boolean };
    Object.defineProperty(guesser, 'available', { value: true, configurable: true });
    guesser.ask = async (_model, photos, task) => {
      asked.push({ photos: photos.length, name: task.name, prompt: task.prompt });
      return { json: { answer: 'The upper chest looks a little behind, at about 18% body fat.' }, refused: false, usage: { inputTokens: 3000, outputTokens: 200, costMicros: 900, ms: 900 } };
    };
  }
});
afterAll(() => api?.close());

function jpeg(width = 600, height = 800): string {
  const sof = [0xff, 0xc0, 0x00, 0x0b, 0x08, height >> 8, height & 0xff, width >> 8, width & 0xff, 0x01, 0x01, 0x11, 0x00];
  return Buffer.from([0xff, 0xd8, ...sof, 0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x00, 0xff, 0xd9]).toString('base64');
}
async function person(name: string, plus: boolean) {
  const who = await api.account(name);
  if (plus) await api.db.collection('entitlements').updateOne({ userId: who.id }, { $set: { userId: who.id, plus: { source: 'comp', active: true } } }, { upsert: true });
  const view = (await api.call<AiChatView>(who, 'GET', `/ai/chat?today=${TODAY}`)).body;
  await api.call(who, 'POST', '/ai/chat/consent', { provider: view.provider });
  await api.call(who, 'POST', '/training/progress/consent');
  const photo = (await api.call<ProgressPhoto>(who, 'PUT', `/training/progress/photos?today=${TODAY}`, { day: TODAY, photo: jpeg(), ...(plus ? { angle: 'front' } : {}) })).body;
  return { who, photo };
}
const say = async (who: Account, text: string) => {
  const sent = await api.call<AiChatSendResult>(who, 'POST', `/ai/chat/messages?today=${TODAY}`, { text });
  expect(sent.status).toBe(200);
  return sent.body.messages[1];
};
const look = (id: string) => async (execute: Execute) => execute('look_at_progress_photos', { photoIds: [id], question: 'Is the chest behind?' });
const view = async (who: Account) => (await api.call<AiChatView>(who, 'GET', `/ai/chat?today=${TODAY}`)).body;

it('asks first, looks once allowed, and stops when told to', async () => {
  const { who, photo } = await person('photo-ana', true);
  script = async (execute) => execute('get_progress_photos', {});
  expect((await say(who, 'Which photos do I have?')).text).toContain(`${photo.id} | ${TODAY} | front`);

  script = look(photo.id);
  const first = await say(who, 'Check my progress photos');
  expect(first.text).toContain('Not looked at yet');
  expect(first.cards).toMatchObject([{ kind: 'progressAccess', status: 'proposed', provider: expect.any(String) }]);
  expect(asked).toHaveLength(0);
  expect((await view(who)).progressPhotos).toBeUndefined();

  const allowed = await api.call<AiChatMessage>(who, 'POST', `/ai/chat/messages/${first.id}/cards/${first.cards![0].id}/log`);
  expect(allowed.body.cards![0]).toMatchObject({ kind: 'progressAccess', status: 'logged' });
  expect((await view(who)).progressPhotos).toBe(true);
  const second = await say(who, 'You can look now');
  expect(second.cards).toBeUndefined();
  // Words only: a figure that slips through is taken out.
  expect(second.text).toContain('upper chest looks a little behind');
  expect(second.text).not.toContain('18%');
  expect(asked).toMatchObject([{ photos: 1, name: 'progress_look' }]);
  expect(asked[0].prompt).not.toContain(who.id);

  // Somebody else's photo is never read.
  const { photo: theirs } = await person('photo-bo', true);
  script = look(theirs.id);
  expect((await say(who, 'And this one?')).text).toContain('could not be looked at');
  // The Monday look-back is the app's own request.
  script = look(photo.id);
  const review = (await api.call<AiChatSendResult>(who, 'POST', `/ai/chat/review?today=${TODAY}`)).body;
  expect(review.messages[1].text).toContain('Not in the look-back');
  expect(asked).toHaveLength(1);

  expect((await api.call(who, 'DELETE', '/ai/chat/progress-photos')).status).toBe(204);
  expect((await view(who)).progressPhotos).toBeUndefined();
  expect((await say(who, 'Look again')).text).toContain('Not looked at yet');
  expect(asked).toHaveLength(1);
});

it('is part of paid Plus', async () => {
  const { who, photo } = await person('photo-free', false);
  script = look(photo.id);
  const reply = await say(who, 'Check my progress photos');
  expect(reply.text).toContain('part of Plus');
  expect(reply.cards).toBeUndefined();
  expect(asked).toHaveLength(1);
});
