/**
 * LP-379: in production the server builds its indexes when the schemas change, not at every start.
 * `SCHEMA_SYNC` turns the same thing on here. Also what every answer says about being kept.
 */
import { randomUUID } from 'node:crypto';
import { startApi, type TestApi } from './harness';

let api: TestApi;
let sync: { done: Promise<unknown>; run(): Promise<boolean> };
beforeAll(async () => {
  api = await startApi({ SCHEMA_SYNC: 'true' });
  const { SchemaSync } = await import('../apps/api/src/app/schema-sync');
  sync = api.app.get(SchemaSync, { strict: false });
  await sync.done;
});
afterAll(async () => {
  await api?.close();
  delete process.env['SCHEMA_SYNC'];
});

const names = async (collection: string) => (await api.db.collection(collection).indexes()).map((index) => String(index.name)).sort();

it('builds every declared index at the first start, unique ones included', async () => {
  for (const model of Object.values(api.db.models)) {
    const declared = model.schema.indexes().map(([fields, options]) => (options as { name?: string }).name ?? Object.entries(fields).map(([field, way]) => `${field}_${way}`).join('_'));
    const built = declared.length ? await names(model.collection.name) : [];
    expect([model.collection.name, declared.filter((name) => !built.includes(name))]).toEqual([model.collection.name, []]);
  }
  expect(await api.db.collection('schema_state').countDocuments()).toBe(1);
}, 60_000);

it('sends one read at the next start, and nothing else', async () => {
  const again = await api.counted(() => sync.run());
  expect(again.result).toBe(false);
  expect(again.commands).toEqual(['schema_state.find']);
});

it('drops an index no schema has any more once the schemas changed, and keeps the others', async () => {
  await api.db.collection('meal_entries').createIndex({ foodId: 1 });
  await api.db.collection('meal_entries').createIndex({ day: 1 }, { name: 'made_by_hand' });
  await api.db.collection('schema_state').updateOne({}, { $set: { fingerprint: 'of an older version' } });
  expect(await sync.run()).toBe(true);
  const left = await names('meal_entries');
  expect(left).not.toContain('foodId_1');
  // Only what is listed is ever dropped.
  expect(left).toContain('made_by_hand');
  expect(await sync.run()).toBe(false);
});

it('tries again at the next start when a unique index could not be built', async () => {
  const settings = api.db.collection('user_settings');
  const unique = (await settings.indexes()).find((index) => index.unique)!;
  await settings.dropIndex(unique.name!);
  const twice = randomUUID();
  await settings.insertMany([{ userId: twice }, { userId: twice }]);
  await api.db.collection('schema_state').updateOne({}, { $set: { fingerprint: 'of an older version' } });
  const { Logger } = await import('@nestjs/common');
  const quiet = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  expect(await sync.run()).toBe(true);
  expect(quiet).toHaveBeenCalled();
  quiet.mockRestore();
  expect((await api.db.collection('schema_state').findOne({}))?.['fingerprint']).toBe('of an older version');
  await settings.deleteMany({ userId: twice });
  expect(await sync.run()).toBe(true);
  expect((await settings.indexes()).some((index) => index.unique && index.name === unique.name)).toBe(true);
});

it('tells browsers and proxies to keep no answer, unless the route says otherwise', async () => {
  const person = await api.account();
  const mine = await fetch(`${api.url}/settings`, { headers: { authorization: `Bearer ${person.accessToken}` } });
  expect(mine.headers.get('cache-control')).toBe('private, no-store');
  expect(mine.headers.get('etag')).toBeNull();
  expect((await fetch(`${api.url}/settings`)).headers.get('cache-control')).toBe('private, no-store');
});

it('lets a payment in by a token stored the old way, and stores it the new way from then on', async () => {
  const person = await api.account('bank');
  const made = (await api.call<{ token: string }>(person, 'POST', '/spending/tokens', { label: 'Phone', expiresAt: '2099-01-01' })).body;
  const tokens = api.db.collection('ingest_tokens');
  const stored = await tokens.findOne({ userId: person.id });
  expect(stored?.['secretHash']).toMatch(/^sha256:/);
  const { hash } = await import('bcryptjs');
  const secret = made.token.split('_').slice(2).join('_');
  await tokens.updateOne({ _id: stored!._id }, { $set: { secretHash: await hash(secret, 4) } });
  const send = (token: string) => api.call(null, 'POST', '/spending/ingest', { raw: 'Payment: GEL 12.50 at Shop' }, { 'x-ingest-token': token });
  expect((await send(made.token)).status).toBeLessThan(300);
  expect((await tokens.findOne({ userId: person.id }))?.['secretHash']).toMatch(/^sha256:/);
  expect((await send(made.token)).status).toBeLessThan(300);
  expect((await send(`${made.token.slice(0, -2)}${made.token.endsWith('aa') ? 'bb' : 'aa'}`)).status).toBe(401);
});
