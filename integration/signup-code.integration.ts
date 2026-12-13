/**
 * LP-48: sign-up through the real API, Mongo and the development mail sink. With email, the answer
 * is the same whether or not the address has an account; the account is made only from the code.
 */
import { randomUUID } from 'node:crypto';
import type { AuthSession, SignupPending, User } from '@life-portal/shared-types';
import { roomInWindow, startApi, type TestApi } from './harness';

let api: TestApi;
beforeAll(async () => {
  api = await startApi();
});
afterAll(() => api?.close());

let n = 0;
const from = () => ({ 'X-Forwarded-For': `10.48.${Math.floor(n / 250)}.${n++ % 250}` });
const address = () => `s-${randomUUID().slice(0, 8)}@int.test`;
const start = (email: string, extra: Record<string, unknown> = {}) =>
  api.call<SignupPending>(null, 'POST', '/auth/register', { email, password: `pw-${randomUUID()}`, name: 'Sam', adult: true, ...extra }, from());
const confirm = (email: string, code: string) => api.call<AuthSession & { code?: string }>(null, 'POST', '/auth/register/confirm', { email, code }, from());
const mail = (email: string) => api.db.collection('dev_mail').find({ to: email }).toArray();

async function settle() {
  await new Promise((resolve) => setTimeout(resolve, 300));
}

it('answers a new and a registered address identically, and makes nothing yet', async () => {
  const taken = (await api.account('taken')).email;
  const fresh = address();
  const [a, b] = [await start(fresh), await start(taken)];
  expect([a.status, b.status]).toEqual([201, 201]);
  expect(a.body).toEqual({ pending: 'code', email: fresh, minutes: 30 });
  expect(b.body).toEqual({ pending: 'code', email: taken, minutes: 30 });
  expect(await api.db.collection('users').countDocuments({ email: fresh })).toBe(0);
});

it('emails the registered address that it already has an account, never a code', async () => {
  const taken = (await api.account('owner')).email;
  await api.db.collection('dev_mail').deleteMany({ to: taken });
  await start(taken);
  await settle();
  const subjects = (await mail(taken)).map((m) => m['subject']);
  expect(subjects).toContain('You already have a LifePortal account');
  expect(subjects.some((s) => /code$/.test(String(s)))).toBe(false);
});

it('makes a confirmed account from the code, once, recording the terms agreed to', async () => {
  const email = address();
  expect((await start(email, { agreed: true })).status).toBe(201);
  const code = await api.signupCode(email);
  const made = await confirm(email, code);
  expect(made.status).toBe(200);
  expect(made.body.user.email).toBe(email);
  const me = await api.call<User>({ accessToken: made.body.accessToken }, 'GET', '/auth/me');
  expect(me.body.emailVerifiedAt).toEqual(expect.any(String));
  const row = await api.db.collection('users').findOne({ email });
  expect(row?.['agreedVersion']).toEqual(expect.any(String));
  expect((await confirm(email, code)).body.code).toBe('SIGNUP_CODE_INVALID');
  expect(await api.db.collection('signup_codes').countDocuments({ email })).toBe(0);
});

it('ends the sign-up after five wrong codes', async () => {
  const email = address();
  await start(email);
  const code = await api.signupCode(email);
  const wrongCode = code === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++) expect((await confirm(email, wrongCode)).body.code).toBe('SIGNUP_CODE_INVALID');
  expect((await confirm(email, code)).body.code).toBe('SIGNUP_CODE_INVALID');
  expect(await api.db.collection('users').countDocuments({ email })).toBe(0);
});

it('replaces the code when someone signs up again', async () => {
  const email = address();
  await start(email);
  const first = await api.signupCode(email);
  await api.db.collection('dev_mail').deleteMany({ to: email });
  await start(email);
  const second = await api.signupCode(email);
  if (first !== second) expect((await confirm(email, first)).status).toBe(400);
  expect((await confirm(email, second)).status).toBe(200);
});

it('limits sign-ups to 5 an hour per address, new or registered alike', async () => {
  const email = address();
  await roomInWindow();
  for (let i = 0; i < 5; i++) expect((await start(email)).status).toBe(201);
  expect((await start(email)).status).toBe(429);
  // Its own sign-up was the first of the five.
  const taken = (await api.account('limited')).email;
  for (let i = 0; i < 4; i++) expect((await start(taken)).status).toBe(201);
  expect((await start(taken)).status).toBe(429);
});

it('refuses a sign-up that does not confirm 16 or older (owner, 2026-12-08)', async () => {
  const refused = await api.call<{ code?: string }>(null, 'POST', '/auth/register', { email: `teen-${randomUUID().slice(0, 8)}@int.test`, password: `pw-${randomUUID()}`, name: 'T', agreed: true }, from());
  expect(refused.status).toBe(400);
  expect(refused.body.code).toBe('ADULT_REQUIRED');
  const no = await api.call(null, 'POST', '/auth/register', { email: `teen-${randomUUID().slice(0, 8)}@int.test`, password: `pw-${randomUUID()}`, name: 'T', agreed: true, adult: false }, from());
  expect(no.status).toBe(400);
});
