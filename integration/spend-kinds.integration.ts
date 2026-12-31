/** LP-576 through the real API and Mongo: transfers are kept, named, and never spending by themselves. */
import type { BankImportResult, SpendPayment } from '@life-portal/shared-types';
import { CashflowService } from '../apps/api/src/cashflow/cashflow.service';
import { SpendingService } from '../apps/api/src/spending/spending.service';
import { startApi, type TestApi } from './harness';

let api: TestApi;
beforeAll(async () => {
  api = await startApi();
});
afterAll(() => api?.close());

const TODAY = '2026-12-07';
const TEXTS = [
  'Gadaricxva:\n2600.00 GEL\nTBC CARD\n04/12/2026',
  'Charicxva: 1000.00 USD\nTBC CARD\n04/12/2026',
  'Sakutar angarishebze gadaricxva:\n1000.00 USD\n04/12/2026',
  'განაღდება: GEL10.00\nCard:***1111\n05.12.2026',
  'გასავალი: GEL500.00\nGE00***0000GEL\n06.12.2026',
  'გადახდა: GEL4.00\nCard:***1111\nCorner Cafe\n06.12.2026',
];

it('keeps transfers out of spending until they are explained, in both sums', async () => {
  const ana = await api.account('ana');
  // One rate for every day asked about: 2.6 lari to the dollar.
  await api.db.collection('fx_rate_history').deleteMany({});
  await api.db.collection('fx_rate_history').insertOne({ base: 'GEL', points: [{ date: '2026-12-01', rates: { USD: 2.6, EUR: 3 } }] });
  const result = (await api.call<BankImportResult>(ana, 'POST', '/spending/import', { text: TEXTS.join('\n'), save: true })).body;
  expect(result).toMatchObject({ found: 6, saved: 6, unread: [] });
  expect((await api.call<BankImportResult>(ana, 'POST', '/spending/import', { text: TEXTS.join('\n'), save: true })).body).toMatchObject({ already: 6, saved: 0 });

  type Overview = { payments: (SpendPayment & { allocations: unknown[] })[]; ladder: { extraCents: number } };
  const overview = async () => (await api.call<Overview>(ana, 'GET', `/spending?today=${TODAY}`)).body;
  const { payments } = await overview();
  const of = (rows: SpendPayment[], amountCents: number, direction = 'out') => rows.find((row) => row.amountCents === amountCents && row.direction === direction) as SpendPayment & { allocations: unknown[] };
  expect(of(payments, 260000)).toMatchObject({ kind: 'transfer', allocations: [], likelyPair: { amountCents: 100000, currency: 'USD' } });
  expect(of(payments, 100000, 'in').likelyPair).toEqual({ amountCents: 260000, currency: 'GEL' });
  expect(of(payments, 100000)).toMatchObject({ kind: 'own', allocations: [] });
  expect(of(payments, 1000)).toMatchObject({ kind: 'cash', allocations: [] });
  expect(of(payments, 400).allocations).toHaveLength(1);
  expect(of(payments, 400).kind).toBeUndefined();

  // Cash flow reads the rows itself, so its rule is checked on its own.
  const cashflow = api.app.get(CashflowService, { strict: false }) as unknown as { readOutByDay(userId: string, currency: string): Promise<Record<string, number>> };
  expect(await cashflow.readOutByDay(ana.id, 'GEL')).toEqual({ '2026-12-06': 400 });

  const rent = of(payments, 50000);
  expect((await api.call(ana, 'PUT', `/spending/payments/${rent.id}/decision?today=${TODAY}`, { kind: 'custom', purpose: 'Rent' })).status).toBe(200);
  expect(of((await overview()).payments, 50000).allocations).toHaveLength(1);
  expect(await cashflow.readOutByDay(ana.id, 'GEL')).toEqual({ '2026-12-06': 50400 });

  // The owner can say a transfer was a purchase, and the other way round.
  const cash = of(payments, 1000);
  const changed = (await api.call<SpendPayment>(ana, 'PATCH', `/spending/payments/${cash.id}`, { kind: 'payment' })).body;
  expect(changed.kind).toBeUndefined();
  expect(of((await overview()).payments, 1000).allocations).toHaveLength(1);
  expect((await api.call(ana, 'PATCH', `/spending/payments/${cash.id}`, { kind: 'gift' })).status).toBe(400);
});

it('reads again the texts that waited, and never keeps a code or an ad', async () => {
  const ben = await api.account('ben');
  const row = (raw: string) => ({ userId: ben.id, amountCents: 0, currency: 'GEL', at: '2026-12-05T10:00:00Z', day: '2026-12-05', direction: 'out', source: 'sms', raw, status: 'unparsed', createdAt: new Date(), updatedAt: new Date() });
  await api.db.collection('spend_payments').insertMany([row(TEXTS[0]), row('Something of 5.00 GEL nobody can read')]);
  expect(await api.app.get(SpendingService, { strict: false }).readWaiting()).toBe(1);
  const stored = await api.db.collection('spend_payments').find({ userId: ben.id }).toArray();
  expect(stored.map((each) => [each.status, each.kind, each.amountCents, each.day])).toEqual([['recorded', 'transfer', 260000, '2026-12-05'], ['unparsed', undefined, 0, '2026-12-05']]);
  expect(Object.values(stored[0])).not.toContain(null);

  const { token } = (await api.call<{ token: string }>(ben, 'POST', '/spending/tokens', { label: 'Phone', expiresAt: '2027-06-01' })).body;
  const send = async (raw: string) => {
    return (await api.call<{ status: string }>(null, 'POST', '/spending/ingest', { raw }, { 'x-ingest-token': token })).body;
  };
  expect((await send('Code: 11111\nSHOP\nUSD0.00 (***2222)')).status).toBe('ignored');
  expect((await send('Win for $1!\nhttps://go.bog.app/x/y\n#OFF 12345')).status).toBe('ignored');
  expect((await send(TEXTS[4])).status).toBe('recorded');
  expect(await api.db.collection('spend_payments').countDocuments({ userId: ben.id })).toBe(3);
});
