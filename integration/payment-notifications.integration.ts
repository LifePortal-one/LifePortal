/**
 * LP-570: payments from iPhone notifications. Sent by the "Log payment" action with an ordinary
 * capture token; joined with the bank's message for the same payment, whichever comes first.
 */
import { startApi, type Account, type TestApi } from './harness';

let api: TestApi;
beforeAll(async () => {
  api = await startApi();
});
afterAll(() => api?.close());

interface Answer {
  recorded: boolean;
  duplicate: boolean;
  status: string;
  paymentId?: string;
}
type Row = { id: string; amountCents: number; source: string; status: string; merchant?: string; cardLast4?: string; day: string; reportedBalanceCents?: number; twin?: { source: string } };

const at = '2026-12-05T01:30:00+04:00';
const sms = (shop: string, balance = '100.00') => `4.00GEL\n(*1234)\n${shop}>Tbilisi GE\nNashti: ${balance}GEL\n05/12/26 14:30`;

async function phone(name: string) {
  const who = await api.account(name);
  const made = await api.call<{ id: string; token: string }>(who, 'POST', '/spending/tokens', { label: 'LifePortal on iPhone', expiresAt: '2099-01-01' });
  expect(made.status).toBe(201);
  const send = async (source: string, raw: string) => {
    const answer = await api.call<Answer>(null, 'POST', '/spending/ingest', { source, raw, at }, { 'x-ingest-token': made.body.token });
    expect(answer.status).toBe(201);
    return answer.body;
  };
  const rows = async () => (await api.call<Row[]>(who, 'GET', '/spending/payments')).body;
  return { who, send, rows, tokenId: made.body.id };
}
const lastUsed = async (who: Account) => (await api.call<{ lastUsedAt?: string }[]>(who, 'GET', '/spending/tokens')).body[0].lastUsedAt;

it('a Wallet notification is a payment; codes, declines and chatter are not kept', async () => {
  const { who, send, rows } = await phone('notify-one');
  expect(await send('notification', 'Your code: 123456 for 25.00 GEL')).toEqual({ recorded: false, duplicate: false, status: 'ignored' });
  expect((await send('notification', 'Corner Shop\n₾4.00\nDeclined')).status).toBe('ignored');
  expect(await rows()).toEqual([]);
  expect(await lastUsed(who)).toBeUndefined();

  expect((await send('notification', 'TBC Bank\nCorner Shop  Tbilisi\n4,00 ₾')).status).toBe('recorded');
  expect((await send('notification', 'Get 50 GEL cashback this weekend')).status).toBe('unparsed');
  expect(await lastUsed(who)).toBeDefined();
  // 01:30 on the 5th is still the 4th for someone whose day starts at 04:00.
  expect((await rows()).find((row) => row.status === 'recorded')).toMatchObject({ amountCents: 400, source: 'notification', bank: 'tbc', merchant: 'Corner Shop', day: '2026-12-04' });
});

it('a message and a notification of one payment are one row, in either order, and a repeat changes nothing', async () => {
  const { send, rows } = await phone('notify-twin');
  const first = await send('notification', 'TBC Bank\nCorner Shop  Tbilisi\n4,00 ₾');
  expect(await send('sms', sms('CORNER SHOP 12'))).toMatchObject({ recorded: false, duplicate: true, paymentId: first.paymentId });
  expect(await send('sms', sms('CORNER SHOP 12'))).toMatchObject({ duplicate: true, paymentId: first.paymentId });
  expect(await rows()).toEqual([expect.objectContaining({ merchant: 'Corner Shop', cardLast4: '1234', reportedBalanceCents: 10000, twin: expect.objectContaining({ source: 'sms' }) })]);

  // A second, equal coffee: its message, then its notification.
  const second = await send('sms', sms('CORNER SHOP 12', '96.00'));
  expect(second.recorded).toBe(true);
  expect(await send('notification', 'Corner Shop\nGEL 4.00')).toMatchObject({ duplicate: true, paymentId: second.paymentId });
  expect(await rows()).toHaveLength(2);
});

it('the action given a bank message is the message, and pairs with the notification', async () => {
  const { send, rows } = await phone('notify-fallback');
  await send('notification', sms('CORNER SHOP'));
  expect(await rows()).toEqual([expect.objectContaining({ source: 'sms', cardLast4: '1234' })]);
  expect(await send('notification', 'TBC Bank\nCorner Shop  Tbilisi\n4,00 ₾')).toMatchObject({ duplicate: true });
  expect(await rows()).toHaveLength(1);
});

it('both arriving at the same moment are still one', async () => {
  const { send, rows } = await phone('notify-race');
  await Promise.all([send('sms', sms('CORNER SHOP')), send('notification', 'TBC Bank\nCorner Shop  Tbilisi\n4,00 ₾')]);
  expect(await rows()).toHaveLength(1);
});

it('one person’s message never joins another’s payment, and a revoked token sends nothing', async () => {
  const [one, two] = [await phone('notify-a'), await phone('notify-b')];
  await one.send('notification', 'TBC Bank\nCorner Shop  Tbilisi\n4,00 ₾');
  expect((await two.send('sms', sms('CORNER SHOP'))).recorded).toBe(true);
  expect(await one.rows()).toHaveLength(1);

  const made = await api.call<{ id: string; token: string }>(one.who, 'POST', '/spending/tokens', { label: 'old', expiresAt: '2099-01-01' });
  await api.call(one.who, 'DELETE', `/spending/tokens/${made.body.id}`);
  expect((await api.call(null, 'POST', '/spending/ingest', { source: 'notification', raw: 'x' }, { 'x-ingest-token': made.body.token })).status).toBe(401);
});
