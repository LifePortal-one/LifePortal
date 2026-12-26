/**
 * Boots the real API in this process against a throwaway database (issue #22).
 *
 * Every test file gets its own database, `lp-int-<random>`, dropped by `close()`. Environment
 * variables are set *before* the app module is loaded, because some modules read the config at
 * import time. Nothing here needs a secret: the JWT secret is random per run.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { Connection } from 'mongoose';

export interface Account {
  id: string;
  email: string;
  accessToken: string;
  refreshToken: string;
}

export interface Answer<T = Record<string, unknown>> {
  status: number;
  body: T;
}

export interface TestApi {
  url: string;
  app: INestApplication;
  db: Connection;
  call<T = Record<string, unknown>>(
    /** Only its access token is sent. */
    who: (Pick<Account, 'accessToken'> & Partial<Account>) | null,
    method: string,
    path: string,
    body?: unknown,
    headers?: Record<string, string>,
  ): Promise<Answer<T>>;
  /** Registers an account with every feature on (the `internal` cohort) and signs it in. */
  account(name?: string): Promise<Account>;
  /**
   * LP-373: how many database commands `work` caused, once whatever came before it has settled, so a
   * test can hold that a list does not cost more for every row in it.
   */
  counted<T>(work: () => Promise<T>): Promise<{ result: T; commands: string[] }>;
  /** LP-48: the code the last sign-up for this address was emailed (from `dev_mail`). */
  signupCode(email: string): Promise<string>;
  /** LP-48: signs up with the emailed code, as the web app does; answers what the confirm answered. */
  signUp<T = Record<string, unknown>>(body: { email: string; password: string; name: string; agreed?: boolean; inviteCode?: string }, headers?: Record<string, string>): Promise<Answer<T>>;
  close(): Promise<void>;
}

/**
 * LP-402: the sign-in limits count in windows on the clock (`rate-limit-rules.ts`), so a test that
 * spends a limit across the end of one finds attempts left. Waits for the next window when this one
 * ends within 20 seconds. All the windows start on a quarter hour, so this serves the hourly ones too.
 */
export async function roomInWindow(needMs = 20_000): Promise<void> {
  const quarter = 15 * 60_000;
  const left = quarter - (Date.now() % quarter);
  if (left < needMs) await new Promise((resolve) => setTimeout(resolve, left + 50));
}

export function mongoBase(): string {
  const uri = process.env['INTEGRATION_MONGODB_URI']?.trim();
  if (!uri) {
    throw new Error(
      'INTEGRATION_MONGODB_URI is not set. Start a throwaway Mongo, e.g.\n' +
        '  docker run -d --name lp-int-mongo -p 27020:27017 mongo:7\n' +
        'and run: INTEGRATION_MONGODB_URI=mongodb://127.0.0.1:27020 npm run test:integration\n' +
        'Never point it at a database you care about: each test file creates and drops its own.',
    );
  }
  return uri.replace(/\/+$/, '');
}

/** `env` is applied last, so a file can turn something on (an invite code, Google) for its own API. */
export async function startApi(env: Record<string, string> = {}): Promise<TestApi> {
  const dbName = `lp-int-${randomBytes(6).toString('hex')}`;
  // Commands are announced (`counted` below listens to them).
  process.env['MONGODB_URI'] = `${mongoBase()}/${dbName}?monitorCommands=true`;
  process.env['JWT_SECRET'] = randomBytes(32).toString('hex');
  process.env['DISABLE_SCHEDULES'] = 'true';
  delete process.env['REGISTRATION_INVITE_CODE'];
  delete process.env['MCP_OAUTH_ISSUER'];
  // #27: emailed links go to the development sink (`dev_mail`), which only runs on loopback.
  process.env['WEB_BASE_URL'] = 'http://localhost:4200';
  process.env['MAIL_PROVIDER'] = 'dev';
  delete process.env['RESEND_API_KEY'];
  delete process.env['MAIL_FROM'];
  for (const key of ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'API_PUBLIC_URL', 'GOOGLE_OIDC_TEST_BASE', 'WEB_PROXY_SECRET']) delete process.env[key];
  Object.assign(process.env, env);

  const { NestFactory } = await import('@nestjs/core');
  const { getConnectionToken } = await import('@nestjs/mongoose');
  const { AppModule } = await import('../apps/api/src/app/app.module');
  const { configureApp } = await import('../apps/api/src/app/configure-app');
  const { loadConfig } = await import('../apps/api/src/config/configuration');

  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: ['error'], rawBody: true });
  configureApp(app, loadConfig());
  await app.listen(0, '127.0.0.1');
  const address = app.getHttpServer().address() as { port: number };
  const url = `http://127.0.0.1:${address.port}/api`;
  const db = app.get<Connection>(getConnectionToken());
  if (!db.name.startsWith('lp-int-')) throw new Error(`Refusing to run against database ${db.name}.`);

  const call: TestApi['call'] = async (who, method, path, body, headers = {}) => {
    const response = await fetch(url + path, {
      method,
      headers: {
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(who ? { authorization: `Bearer ${who.accessToken}` } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    let parsed: unknown = text;
    try {
      parsed = text ? JSON.parse(text) : undefined;
    } catch {
      // not JSON; keep the text
    }
    return { status: response.status, body: parsed as never };
  };

  const signupCode: TestApi['signupCode'] = async (email) => {
    // The send is not awaited by the sign-up's answer, so the message can land a moment later.
    for (let tries = 0; tries < 300; tries += 1) {
      const mail = await db.collection('dev_mail').findOne({ to: email.toLowerCase(), subject: /is your LifePortal code$/ }, { sort: { createdAt: -1 } });
      if (mail) return /^(\d{6})/.exec(String(mail['subject']))?.[1] ?? '';
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error(`no sign-up code was emailed to ${email}`);
  };

  const signUp: TestApi['signUp'] = async (body, headers = {}) => {
    // Owner, 2026-12-08: every sign-up confirms 16 or older.
    const started = await call(null, 'POST', '/auth/register', { adult: true, ...(body as object) }, headers);
    if (started.status >= 300) return started as never;
    const code = await signupCode(body.email);
    return call(null, 'POST', '/auth/register/confirm', { email: body.email, code }, headers) as never;
  };

  const account: TestApi['account'] = async (name = 'person') => {
    const email = `${name}-${randomUUID().slice(0, 8)}@int.test`;
    const password = `pw-${randomUUID()}`;
    // #27: sign-in is rate-limited per IP. Each test account comes from its own address (the
    // API trusts one proxy hop), so a file that makes many accounts is never throttled.
    const from = { 'X-Forwarded-For': `10.${randomBytes(3).join('.')}` };
    const registered = await signUp({ email, password, name }, from);
    if (registered.status >= 300) throw new Error(`register ${registered.status}: ${JSON.stringify(registered.body)}`);
    await db.collection('users').updateOne({ email }, { $set: { cohort: 'internal' } });
    const login = await call<{ accessToken: string; refreshToken: string }>(null, 'POST', '/auth/login', { email, password }, from);
    const sub = JSON.parse(Buffer.from(login.body.accessToken.split('.')[1], 'base64url').toString()).sub as string;
    return { id: sub, email, accessToken: login.body.accessToken, refreshToken: login.body.refreshToken };
  };

  const QUIET = /^(hello|ping|endSessions|killCursors)$/;
  const counted: TestApi['counted'] = async (work) => {
    let commands: string[] = [];
    let last = Date.now();
    const heard = (event: { commandName: string; command: Record<string, unknown> }) => {
      if (QUIET.test(event.commandName)) return;
      last = Date.now();
      commands.push(`${String(event.command[event.commandName])}.${event.commandName}`);
    };
    const client = db.getClient();
    client.on('commandStarted', heard);
    try {
      // LP-543: what earlier requests left running (a slow CI runner) settles first: 400 ms of quiet, at most 5 s.
      for (const from = Date.now(); Date.now() - last < 400 && Date.now() - from < 5_000; ) await new Promise((resolve) => setTimeout(resolve, 25));
      commands = [];
      const result = await work();
      return { result, commands: [...commands] };
    } finally {
      client.off('commandStarted', heard);
    }
  };

  return {
    url,
    app,
    db,
    call,
    counted,
    account,
    signupCode,
    signUp,
    async close() {
      // LP-379: counts kept in memory are saved at shutdown, which would bring the dropped database back.
      const { SyncHealthService } = await import('../apps/api/src/sync-health/sync-health.service');
      await app.get(SyncHealthService, { strict: false }).flush();
      await db.dropDatabase();
      await app.close();
    },
  };
}
