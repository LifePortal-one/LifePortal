/** LP-623: a payment's receipt, with the storage and the AI stubbed. */
import type { ReceiptView, BoughtProducts, SpendCategory, SpendPayment } from '@life-portal/shared-types';
import { storageKeysIn } from '@life-portal/shared-domain';
import { CONFIG } from '../apps/api/src/config/configuration';
import { AnthropicGuesser, type PhotoTask } from '../apps/api/src/nutrition/meal-guess';
import { StorageService } from '../apps/api/src/storage/storage.module';
import { startApi, type TestApi } from './harness';

const TODAY = '2027-01-02';
type Account = Awaited<ReturnType<TestApi['account']>>;
let api: TestApi;
const files = new Map<string, Uint8Array>();
const asked: { photos: string[]; task: PhotoTask }[] = [];
let answer: unknown;

beforeAll(async () => {
  api = await startApi();
  Object.assign(api.app.get(CONFIG), { anthropicApiKey: 'test-key' });
  const storage = api.app.get(StorageService);
  Object.defineProperty(storage, 'configured', { get: () => true, configurable: true });
  storage.write = async (key, _type, bytes) => void files.set(key, bytes);
  storage.delete = async (key) => files.delete(key) || true;
  storage.presignGet = async (key) => `https://files.test/${key}?signed`;
  storage.read = async (key) => files.get(key) ?? null;
  const claude = api.app.get(AnthropicGuesser);
  Object.defineProperty(claude, 'available', { value: true, configurable: true });
  claude.ask = async (_model, photos, task) => {
    asked.push({ photos, task });
    return { json: answer, refused: false, usage: { inputTokens: 1, outputTokens: 1, costMicros: 1, ms: 1 } };
  };
});
afterAll(() => api?.close());

function jpeg(width = 600, height = 1600): string {
  const sof = [0xff, 0xc0, 0x00, 0x0b, 0x08, height >> 8, height & 0xff, width >> 8, width & 0xff, 0x01, 0x01, 0x11, 0x00];
  return Buffer.from([0xff, 0xd8, ...sof, 0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x00, 0xff, 0xd9]).toString('base64');
}
async function ok<T>(who: Account, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const response = await api.call<T>(who, method, path, body);
  if (response.status >= 300) throw new Error(`${method} ${path}: ${response.status} ${JSON.stringify(response.body)}`);
  return response.body;
}
const line = (printed: string, name: string, amount: number, category: string, over = {}) => ({ printed, name, amount, count: 1, unit: 'pcs', category, unsure: false, ...over });

it('keeps a receipt, reads it only when allowed, splits by it, and deletes its files', async () => {
  const who = await api.account('receipt-ana');
  const other = await api.account('receipt-bo');
  const pay = (amountCents: number) => ok<SpendPayment>(who, 'POST', `/spending/payments?today=${TODAY}`, { amountCents, currency: 'GEL', merchant: 'Corner Shop', at: `${TODAY}T12:00:00+04:00` });
  const payment = await pay(2_000);
  const food = await ok<SpendCategory>(who, 'POST', '/spending/categories', { name: 'Food at home' });
  const chores = await ok<SpendCategory>(who, 'POST', '/spending/categories', { name: 'Cleaning' });
  const number = (await ok<SpendCategory[]>(who, 'GET', '/spending/categories')).map((each) => each.id);
  const path = `/spending/payments/${payment.id}/receipt`;

  expect(await ok<ReceiptView>(who, 'GET', path)).toEqual({ canKeep: true, canRead: true, allowed: false });
  expect((await api.call(who, 'POST', `${path}/photos`, { photo: Buffer.from('not a photo').toString('base64') })).status).toBe(400);
  const kept = await ok<ReceiptView>(who, 'POST', `${path}/photos`, { photo: jpeg() });
  expect(kept.receipt).toMatchObject({ items: [], photos: [{ width: 600, height: 1600, url: expect.stringContaining('signed') }] });
  expect(JSON.stringify(kept)).not.toContain('"key"');
  for (let more = 0; more < 3; more += 1) await ok(who, 'POST', `${path}/photos`, { photo: jpeg() });
  expect((await api.call(who, 'POST', `${path}/photos`, { photo: jpeg() })).status).toBe(400);
  expect(files.size).toBe(4);

  // Nobody else's, whatever they ask.
  for (const [method, tail, body] of [['GET', ''], ['DELETE', ''], ['POST', '/photos', { photo: jpeg() }], ['POST', `/read?today=${TODAY}`, {}]] as const) expect((await api.call(other, method, `${path}${tail}`, body)).status).toBe(404);

  // Not sent before the yes, which is not the yes for shops.
  await ok(who, 'PUT', `/spending/sorting/allowed?today=${TODAY}`, { allowed: true });
  expect((await api.call(who, 'POST', `${path}/read?today=${TODAY}`, {})).status).toBe(403);
  asked.length = 0;
  await ok(who, 'PUT', '/spending/receipts/allowed', { allowed: true });
  const code = (id: string) => `C${number.indexOf(id) + 1}`;
  answer = { receipt: true, currency: 'GEL', other: 0, items: [line('KVERCXI', 'Eggs', 12, code(food.id), { count: 2 }), line('SAPONI', 'Soap', 7.5, code(chores.id), { unsure: true })] };
  const read = await ok<ReceiptView>(who, 'POST', `${path}/read?today=${TODAY}`, {});
  expect(read.receipt?.items).toEqual([{ name: 'Eggs', printed: 'KVERCXI', cents: 1200, count: 2, categoryId: food.id }, { name: 'Soap', printed: 'SAPONI', cents: 750, categoryId: chores.id, unsure: true }]);
  const mine = asked.filter((each) => each.task.name === 'receipt');
  expect(mine).toHaveLength(1);
  expect(mine[0].photos).toHaveLength(4);
  // The photos and the categories: no payment, shop or person.
  for (const secret of [who.id, 'receipt-ana', payment.id, 'Corner Shop', '20.00', '2000']) expect(mine[0].task.prompt + mine[0].task.system).not.toContain(secret);

  // A line is corrected, and a category that joins another takes its products along.
  await ok(who, 'PUT', path, { items: [read.receipt!.items[0], { name: 'Soap', cents: 800, categoryId: chores.id }], otherCents: 0 });
  await ok(who, 'DELETE', `/spending/categories/${chores.id}?into=${food.id}`);
  expect((await ok<ReceiptView>(who, 'GET', path)).receipt?.items[1]).toEqual({ name: 'Soap', cents: 800, categoryId: food.id });
  expect((await api.call(who, 'PUT', path, { items: [{ name: 'Soap', cents: 1.5 }], otherCents: 0 })).status).toBe(400);

  const found = await ok<BoughtProducts>(who, 'GET', '/spending/receipts/products?q=kverc');
  expect(found).toMatchObject({ found: 1, receipts: 1, rows: [{ name: 'Eggs', shop: 'Corner Shop', day: TODAY, cents: 1200, count: 2, paymentId: payment.id }] });
  expect((await ok<BoughtProducts>(other, 'GET', '/spending/receipts/products')).receipts).toBe(0);

  // No receipt in the photo: said so, and what was there stays.
  answer = { receipt: false, currency: 'GEL', other: 0, items: [] };
  expect((await api.call(who, 'POST', `${path}/read?today=${TODAY}`, {})).status).toBe(400);
  expect((await ok<ReceiptView>(who, 'GET', path)).receipt?.items).toHaveLength(2);

  const second = await pay(500);
  await ok(who, 'POST', `/spending/payments/${second.id}/receipt/photos`, { photo: jpeg() });
  expect(files.size).toBe(5);
  await ok(who, 'DELETE', `/spending/payments/${second.id}/receipt`);
  expect(files.size).toBe(4);
  await ok(who, 'DELETE', `/spending/payments/${payment.id}`);
  expect(files.size).toBe(0);
  expect(await api.db.collection('spend_receipts').countDocuments()).toBe(0);

  // Deleting an account finds these files by their key.
  const last = await pay(700);
  await ok(who, 'POST', `/spending/payments/${last.id}/receipt/photos`, { photo: jpeg() });
  expect([...storageKeysIn(await api.db.collection('spend_receipts').find().toArray())]).toEqual([...files.keys()]);
});
