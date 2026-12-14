/**
 * Environment configuration. Every secret arrives via env and is validated at boot so a
 * misconfigured deploy fails loudly instead of half-working (constitution: Secrets).
 */
export interface AppConfig {
  /**
   * Resolved from `API_PORT`, falling back to `PORT`, then 3333.
   *
   * `API_PORT` exists because `PORT` is not API-specific: `next dev`/`next start` read it too,
   * so a single shared `PORT` makes whichever app starts second die with EADDRINUSE. The `PORT`
   * fallback is kept because managed hosts (Render, Railway, Fly) inject it and expect the
   * process to bind it — there only the API runs, so there is nothing to collide with.
   */
  port: number;
  /** The only account with developer privileges. Never assigned by registration. */
  developerUserId?: string;
  /** Canonical API origin enabling the MCP OAuth server. */
  mcpOAuthIssuer?: string;
  mongoUri: string;
  jwtSecret: string;
  /**
   * Token lifetimes in **seconds**, not `ms`-style strings. `@nestjs/jwt` types `expiresIn`
   * as `number | StringValue`, and a plain `string` from env does not satisfy that union, so
   * seconds keep the config honest without a cast.
   */
  accessTokenTtlSeconds: number;
  refreshTokenTtlSeconds: number;
  /** When set, registration requires this code. Keeps a public deploy from being open. */
  registrationInviteCode?: string;
  corsOrigins: string[];
  /**
   * Reverse-proxy hops in front of the API (`TRUST_PROXY_HOPS`, default 1 for Render; 0 when
   * clients connect directly). Decides which X-Forwarded-For entry is `req.ip`.
   */
  trustProxyHops: number;
  /**
   * Issue #29 (`WEB_PROXY_SECRET`): the secret Vercel's `/api` rewrite sends as `x-lp-proxy`. With
   * it, such requests take the visitor's address from `x-real-ip`. Unset: they all carry
   * Vercel's address, as any request does. At least 32 characters.
   */
  webProxySecret?: string;
  finnhubApiKey?: string;
  /**
   * Sent as `User-Agent` on every Open Food Facts request.
   *
   * The API needs no key, but it does require a custom agent — a generic one risks being
   * treated as a bot and blocked. `OFF_USER_AGENT` overrides this outright; otherwise an
   * `OFF_CONTACT_EMAIL`, if set, becomes the contact in the default agent. No address is
   * hard-coded, so nothing personal ships in the repo.
   */
  offUserAgent: string;
  /**
   * USDA FoodData Central key (spec 050), for the developer's import of basic foods. Free from
   * api.data.gov; absent means the public `DEMO_KEY`, which allows about 30 requests an hour, so
   * the import still finishes, a page an hour at a time.
   */
  usdaApiKey: string;
  /**
   * Spec 052: the meal guess's providers. Either, both or neither; a provider without a key is
   * simply not offered. `OPENAI_API_KEY` is the same key the photo check uses.
   */
  anthropicApiKey?: string;
  /**
   * Keyless sign-in to Anthropic (workload identity federation): Render sets
   * `ANTHROPIC_IDENTITY_TOKEN_FILE` when `ANTHROPIC_FEDERATION_RULE_ID` is set, and the SDK
   * exchanges that token itself. True when the rule, the organization id and the token are
   * present. Render provides the token only on a Pro workspace (render.com/docs/oidc).
   */
  anthropicFederation: boolean;
  openaiApiKey?: string;
  /** Skips the scheduled quote refresh — useful locally and in tests. */
  disableSchedules: boolean;
  /**
   * Web Push signing keys. All three or none: absent means the notifications feature is
   * hidden (graceful degradation); a partial set is a misconfiguration and refuses to boot.
   */
  push?: { publicKey: string; privateKey: string; subject: string };
  /**
   * LP-134: Firebase Cloud Messaging (the Android app's notifications), from a service account
   * allowed to send (`FCM_SERVICE_ACCOUNT_JSON`). Absent: the app's notifications stay off.
   */
  fcm?: FcmConfig;
  /**
   * LP-186: Apple's push service for the iPhone app, straight from our server. The Apple .p8 key
   * with "Apple Push Notifications service" enabled: by default the Sign in with Apple key
   * (`APPLE_*`, one key can hold both), or a key of its own with `APNS_KEY_ID` and
   * `APNS_PRIVATE_KEY`. `APNS_TOPIC` defaults to the app's bundle id. Absent: no iPhone pushes.
   */
  apns?: ApnsConfig;
  /**
   * S3-compatible object storage (Cloudflare R2) for post photos and videos. All four or none:
   * absent hides media in posts; a partial set refuses to boot.
   */
  storage?: { endpoint: string; bucket: string; accessKeyId: string; secretAccessKey: string };
  /**
   * Where the web app is served (`WEB_BASE_URL`), for links in emails (issue #27). HTTPS, except
   * plain HTTP on a loopback host for development. Absent means emailed links are unavailable.
   */
  webBaseUrl?: string;
  /**
   * How email is sent (`MAIL_PROVIDER`). `resend` needs `RESEND_API_KEY` and `MAIL_FROM`; `dev`
   * stores messages in the `dev_mail` collection and is refused unless `WEB_BASE_URL` is a
   * loopback address, so it can never run in production. Absent means no email at all.
   */
  mail?: MailConfig;
  /**
   * Continue with Google (issue #28). Needs `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`,
   * `API_PUBLIC_URL` (for the redirect URI) and `WEB_BASE_URL`; all or none. Absent hides the
   * button. `endpoints` is set only by `GOOGLE_OIDC_TEST_BASE`, a loopback fake for tests.
   */
  google?: GoogleConfig;
  /**
   * Sign in with Apple (LP-139). Needs `APPLE_TEAM_ID`, `APPLE_KEY_ID` and `APPLE_PRIVATE_KEY`
   * (the .p8 key with Sign in with Apple enabled: it signs the client secret that exchanges and
   * revokes Apple's tokens, which Apple requires on account deletion). `APPLE_BUNDLE_ID` defaults to
   * the app's. `APPLE_SERVICES_ID` adds Apple's web page (website and Android), with
   * `API_PUBLIC_URL` and `WEB_BASE_URL`. All or none; absent hides the button.
   */
  apple?: AppleConfig;
  /**
   * The automatic photo check (spec 039): `IMAGE_CHECK_PROVIDER=openai` with `OPENAI_API_KEY`,
   * both or neither. Absent means photos are not checked automatically; reports still work.
   */
  imageCheck?: ImageCheckConfig;
  /**
   * LP-262: Microsoft PhotoDNA, matching photos with known child sexual abuse material:
   * `PHOTODNA_KEY` (the Cloud Service's subscription key) and `PHOTODNA_SDK` (where the server
   * finds Microsoft's Edge Hash SDK, which is licensed and never in this public repository). Only
   * both turn it on; the key alone does not, so it can be saved before the SDK is in place.
   */
  photoDna?: PhotoDnaConfig;
  /**
   * LP-268: chat photos and video stills are matched with PhotoDNA too (`PHOTODNA_CHATS=on`).
   * Off until a lawyer confirms scanning private messages for people in the EU.
   */
  photoDnaChats: boolean;
  /** LP-69: Stripe for Plus on the web. Absent: no "Get Plus" button, nothing charged. */
  stripe?: StripeConfig;
  /** Paddle, the merchant of record for Plus on the web (owner, 2026-12-01): the account everyone pays through. Wins over Stripe when set. */
  paddle?: PaddleConfig;
  /** Paddle's sandbox (LP-94): test payments, for the developer and the team only. */
  paddleSandbox?: PaddleConfig;
  /**
   * LP-71: Plus in the native apps, through RevenueCat. `secretKey` (server only) reads a person's
   * subscriber; the webhook's `Authorization` value; the entitlement's identifier; the public SDK
   * keys the apps start RevenueCat with. Absent: the webhook answers 404 and the apps sell nothing.
   */
  revenueCat?: { secretKey: string; webhookAuth: string; entitlement: string; appleKey?: string; googleKey?: string };
  /**
   * LP-287: Trybe's Orders API key (`TRYBE_ORDERS_API_KEY`, `sk_…`). Plus payments of accounts
   * that came through a creator's link are reported to Trybe with it. Unset: nothing is sent.
   */
  trybeOrdersApiKey?: string;
  /**
   * LP-279: Trybe's read-only Brand API key (`TRYBE_BRAND_API_KEY`, `tk_live_…`), for the creators'
   * commission figures in Menu → Creators. Unset: the page says the figures are unavailable.
   */
  trybeBrandApiKey?: string;
}

export type ImageCheckConfig = { provider: 'openai'; apiKey: string };

export type PhotoDnaConfig = { key: string; sdk: string; sdkSha384?: string };

/** See `AppConfig.photoDna`. Exported for its unit test. */
export function photoDnaConfig(env: NodeJS.ProcessEnv): PhotoDnaConfig | undefined {
  const key = env['PHOTODNA_KEY']?.trim() || '';
  const sdk = env['PHOTODNA_SDK']?.trim() || '';
  const sdkSha384 = env['PHOTODNA_SDK_SHA384']?.trim() || '';
  return key && sdk ? { key, sdk, ...(sdkSha384 ? { sdkSha384 } : {}) } : undefined;
}

/** See `AppConfig.imageCheck`. Exported for its unit test. */
export function imageCheckConfig(env: NodeJS.ProcessEnv): ImageCheckConfig | undefined {
  const provider = env['IMAGE_CHECK_PROVIDER']?.trim().toLowerCase() || '';
  const apiKey = env['OPENAI_API_KEY']?.trim() || '';
  if (!provider) return undefined;
  if (provider !== 'openai') throw new Error(`IMAGE_CHECK_PROVIDER must be "openai", got "${provider}".`);
  if (!apiKey) throw new Error('IMAGE_CHECK_PROVIDER=openai needs OPENAI_API_KEY.');
  return { provider, apiKey };
}

export interface StripeConfig {
  secretKey: string;
  webhookSecret: string;
  /** Stripe price ids for Plus, monthly, by currency; a currency without one is not offered. */
  prices: Partial<Record<'usd' | 'eur', string>>;
  /** Stripe Tax computes and collects VAT/sales tax (needs Stripe Tax set up in the dashboard). */
  automaticTax: boolean;
}

/**
 * LP-69: all or nothing. A secret key without the webhook secret or a price would take money
 * without ever turning Plus on, so it refuses to boot instead.
 */
export function stripeConfig(env: NodeJS.ProcessEnv): StripeConfig | undefined {
  const secretKey = env['STRIPE_SECRET_KEY']?.trim() || '';
  if (!secretKey) return undefined;
  const webhookSecret = env['STRIPE_WEBHOOK_SECRET']?.trim() || '';
  const prices = {
    ...(env['STRIPE_PRICE_PLUS_USD']?.trim() ? { usd: env['STRIPE_PRICE_PLUS_USD'].trim() } : {}),
    ...(env['STRIPE_PRICE_PLUS_EUR']?.trim() ? { eur: env['STRIPE_PRICE_PLUS_EUR'].trim() } : {}),
  };
  if (!webhookSecret) throw new Error('STRIPE_SECRET_KEY needs STRIPE_WEBHOOK_SECRET.');
  if (!Object.keys(prices).length) throw new Error('STRIPE_SECRET_KEY needs STRIPE_PRICE_PLUS_USD and/or STRIPE_PRICE_PLUS_EUR.');
  return { secretKey, webhookSecret, prices, automaticTax: env['STRIPE_AUTOMATIC_TAX'] === 'true' };
}

export interface PaddleConfig {
  /** Server-side API key (secret). */
  apiKey: string;
  /** The notification destination's secret, for `Paddle-Signature`. */
  webhookSecret: string;
  /** Client-side token: public by design, given to the browser for Paddle.js. */
  clientToken: string;
  prices: Partial<Record<'usd' | 'eur', string>>;
  /** The yearly prices (LP-91), per currency; a currency without one is sold monthly only. */
  yearPrices?: Partial<Record<'usd' | 'eur', string>>;
  /** Paddle's sandbox (test cards, sandbox-api.paddle.com) instead of live. */
  sandbox: boolean;
}

/** One Paddle account's settings from env names starting with `prefix`. All or nothing, like Stripe: a half-set Paddle would take money without ever giving Plus. */
function paddleSet(env: NodeJS.ProcessEnv, prefix: string, sandbox: boolean): PaddleConfig | undefined {
  const read = (name: string) => env[`${prefix}${name}`]?.trim() || '';
  const apiKey = read('API_KEY');
  if (!apiKey) return undefined;
  const webhookSecret = read('WEBHOOK_SECRET');
  const clientToken = read('CLIENT_TOKEN');
  const pair = (usd: string, eur: string) => ({ ...(read(usd) ? { usd: read(usd) } : {}), ...(read(eur) ? { eur: read(eur) } : {}) });
  const prices = pair('PRICE_PLUS_USD', 'PRICE_PLUS_EUR');
  if (!webhookSecret) throw new Error(`${prefix}API_KEY needs ${prefix}WEBHOOK_SECRET.`);
  if (!clientToken) throw new Error(`${prefix}API_KEY needs ${prefix}CLIENT_TOKEN.`);
  if (!Object.keys(prices).length) throw new Error(`${prefix}API_KEY needs ${prefix}PRICE_PLUS_USD and/or ${prefix}PRICE_PLUS_EUR.`);
  return { apiKey, webhookSecret, clientToken, prices, yearPrices: pair('PRICE_PLUS_YEAR_USD', 'PRICE_PLUS_YEAR_EUR'), sandbox };
}

/**
 * Paddle's two accounts (LP-94): live (`PADDLE_LIVE_*`), which everyone pays through, and the
 * sandbox (`PADDLE_SANDBOX_*`), which only the developer and the team can use. The first names
 * (`PADDLE_*` with `PADDLE_SANDBOX=true` for the sandbox) still work and fill whichever of the
 * two has no names of its own, so nothing set before has to be renamed.
 */
export function paddleConfigs(env: NodeJS.ProcessEnv): { paddle?: PaddleConfig; paddleSandbox?: PaddleConfig } {
  const first = paddleSet(env, 'PADDLE_', env['PADDLE_SANDBOX'] === 'true');
  const paddle = paddleSet(env, 'PADDLE_LIVE_', false) ?? (first && !first.sandbox ? first : undefined);
  const paddleSandbox = paddleSet(env, 'PADDLE_SANDBOX_', true) ?? (first?.sandbox ? first : undefined);
  return { ...(paddle ? { paddle } : {}), ...(paddleSandbox ? { paddleSandbox } : {}) };
}

export interface GoogleConfig {
  clientId: string;
  clientSecret: string;
  /** `${API_PUBLIC_URL}/api/auth/google/callback`: what Google's console must list exactly. */
  redirectUri: string;
  endpoints?: { auth: string; token: string; certs: string };
}

export interface AppleConfig {
  teamId: string;
  keyId: string;
  /** PEM of the .p8 key; `\n` escapes are turned back into new lines. */
  privateKey: string;
  /** The iPhone app's bundle id: the audience of a native sign-in. */
  bundleId: string;
  /** The website's Services ID and its return address; absent means native only. */
  web?: { servicesId: string; redirectUri: string };
}

export type MailConfig = { provider: 'resend'; apiKey: string; from: string } | { provider: 'dev'; from: string };

function positiveInt(name: string, value: string | undefined, fallback: number): number {
  if (value == null || value.trim() === '') return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new Error(`${name} must be a positive whole number of seconds, got "${value}".`);
  }
  return parsed;
}

/** See `AppConfig.offUserAgent`. Open Food Facts asks for `AppName/Version (contact)`. */
function openFoodFactsUserAgent(): string {
  const explicit = process.env['OFF_USER_AGENT']?.trim();
  if (explicit) return explicit;
  const contact = process.env['OFF_CONTACT_EMAIL']?.trim();
  return contact
    ? `LifePortal/1.0 (${contact})`
    : 'LifePortal/1.0 (self-hosted personal dashboard)';
}

function required(name: string, value: string | undefined): string {
  if (!value || !value.trim()) {
    throw new Error(
      `Missing required environment variable ${name}. Copy .env.example to .env and fill it in.`,
    );
  }
  return value.trim();
}

function oauthIssuer(): string | undefined {
  const value = process.env['MCP_OAUTH_ISSUER']?.trim();
  if (!value) return undefined;
  const url = new URL(value);
  if (url.username || url.password || url.search || url.hash || url.pathname !== '/' ||
      (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)))) {
    throw new Error('MCP_OAUTH_ISSUER must be an HTTPS origin (HTTP loopback is allowed for development).');
  }
  return url.origin;
}

const LOOPBACK = ['localhost', '127.0.0.1', '[::1]'];

/** See `AppConfig.webBaseUrl`. Exported for its unit test. */
export function webBaseUrl(env: NodeJS.ProcessEnv): string | undefined {
  const value = env['WEB_BASE_URL']?.trim();
  if (!value) return undefined;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`WEB_BASE_URL must be a URL, got "${value}".`);
  }
  const loopback = LOOPBACK.includes(url.hostname);
  if (url.username || url.password || url.search || url.hash || (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback))) {
    throw new Error('WEB_BASE_URL must be an HTTPS URL without credentials, query or fragment (HTTP loopback is allowed for development).');
  }
  return `${url.origin}${url.pathname.replace(/\/+$/, '')}`;
}

/** See `AppConfig.mail`. Exported for its unit test. */
export function mailConfig(env: NodeJS.ProcessEnv, web: string | undefined): MailConfig | undefined {
  const provider = env['MAIL_PROVIDER']?.trim().toLowerCase() || '';
  const apiKey = env['RESEND_API_KEY']?.trim() || '';
  const from = env['MAIL_FROM']?.trim() || '';
  if (!provider) {
    if (apiKey || from) throw new Error('RESEND_API_KEY or MAIL_FROM is set without MAIL_PROVIDER. Set MAIL_PROVIDER=resend.');
    return undefined;
  }
  if (provider === 'dev') {
    const host = web ? new URL(web).hostname : '';
    if (!LOOPBACK.includes(host)) {
      throw new Error('MAIL_PROVIDER=dev only works with a loopback WEB_BASE_URL. It keeps messages in the database and must never run in production.');
    }
    return { provider: 'dev', from: from || 'Life Portal <dev@localhost>' };
  }
  if (provider === 'resend') {
    const missing = [!apiKey && 'RESEND_API_KEY', !from && 'MAIL_FROM'].filter(Boolean);
    if (missing.length) throw new Error(`MAIL_PROVIDER=resend needs ${missing.join(' and ')}.`);
    if (!/@[^@\s>]+\.[^@\s>]+>?$/.test(from)) throw new Error('MAIL_FROM must be an address on your verified domain, e.g. "Life Portal <no-reply@example.com>".');
    return { provider: 'resend', apiKey, from };
  }
  throw new Error(`MAIL_PROVIDER must be "resend" or "dev", got "${provider}".`);
}

/** See `AppConfig.google`. Exported for its unit test. */
export function googleConfig(env: NodeJS.ProcessEnv, web: string | undefined): GoogleConfig | undefined {
  const clientId = env['GOOGLE_CLIENT_ID']?.trim() || '';
  const clientSecret = env['GOOGLE_CLIENT_SECRET']?.trim() || '';
  const apiUrl = env['API_PUBLIC_URL']?.trim() || '';
  if (!clientId && !clientSecret) return undefined;
  const missing = [!clientId && 'GOOGLE_CLIENT_ID', !clientSecret && 'GOOGLE_CLIENT_SECRET', !apiUrl && 'API_PUBLIC_URL', !web && 'WEB_BASE_URL'].filter(Boolean);
  if (missing.length) throw new Error(`Continue with Google needs ${missing.join(', ')}.`);
  if (!clientId.endsWith('.apps.googleusercontent.com') && !env['GOOGLE_OIDC_TEST_BASE']) {
    throw new Error('GOOGLE_CLIENT_ID should end in .apps.googleusercontent.com. Copy it from the Google Cloud console.');
  }
  let api: URL;
  try {
    api = new URL(apiUrl);
  } catch {
    throw new Error(`API_PUBLIC_URL must be a URL, got "${apiUrl}".`);
  }
  const loopback = LOOPBACK.includes(api.hostname);
  if (api.username || api.password || api.search || api.hash || api.pathname !== '/' || (api.protocol !== 'https:' && !(api.protocol === 'http:' && loopback))) {
    throw new Error('API_PUBLIC_URL must be the API\'s HTTPS origin, e.g. https://api.lifeportal.one (HTTP loopback is allowed for development).');
  }
  const config: GoogleConfig = { clientId, clientSecret, redirectUri: `${api.origin}/api/auth/google/callback` };
  const testBase = env['GOOGLE_OIDC_TEST_BASE']?.trim();
  if (testBase) {
    const base = new URL(testBase);
    if (!LOOPBACK.includes(base.hostname) || !loopback) {
      throw new Error('GOOGLE_OIDC_TEST_BASE is for tests only and must be a loopback URL, with a loopback API_PUBLIC_URL.');
    }
    const root = base.href.replace(/\/+$/, '');
    config.endpoints = { auth: `${root}/auth`, token: `${root}/token`, certs: `${root}/certs` };
  }
  return config;
}

/** See `AppConfig.apple`. Exported for its unit test. */
export function appleConfig(env: NodeJS.ProcessEnv, web: string | undefined): AppleConfig | undefined {
  const teamId = env['APPLE_TEAM_ID']?.trim() || '';
  const keyId = env['APPLE_KEY_ID']?.trim() || '';
  const privateKey = (env['APPLE_PRIVATE_KEY'] ?? '').replace(/\\n/g, '\n').trim();
  if (!teamId && !keyId && !privateKey) return undefined;
  const missing = [!teamId && 'APPLE_TEAM_ID', !keyId && 'APPLE_KEY_ID', !privateKey && 'APPLE_PRIVATE_KEY'].filter(Boolean);
  if (missing.length) throw new Error(`Sign in with Apple needs ${missing.join(', ')}.`);
  if (!privateKey.includes('BEGIN PRIVATE KEY')) throw new Error('APPLE_PRIVATE_KEY must be the whole .p8 file, BEGIN and END lines included.');
  const config: AppleConfig = { teamId, keyId, privateKey, bundleId: env['APPLE_BUNDLE_ID']?.trim() || 'one.lifeportal.app' };
  const servicesId = env['APPLE_SERVICES_ID']?.trim();
  if (servicesId) {
    const apiUrl = env['API_PUBLIC_URL']?.trim();
    if (!apiUrl || !web) throw new Error('APPLE_SERVICES_ID needs API_PUBLIC_URL and WEB_BASE_URL.');
    config.web = { servicesId, redirectUri: `${new URL(apiUrl).origin}/api/auth/apple/callback` };
  }
  return config;
}

const BASE64URL = /^[A-Za-z0-9_-]+$/;

export interface ApnsConfig {
  teamId: string;
  keyId: string;
  privateKey: string;
  /** The app's bundle id, the `apns-topic` of every push. */
  topic: string;
}

/** See `AppConfig.apns`. Exported for its unit test. */
export function apnsConfig(env: NodeJS.ProcessEnv, apple: AppleConfig | undefined): ApnsConfig | undefined {
  const keyId = env['APNS_KEY_ID']?.trim() || '';
  const privateKey = (env['APNS_PRIVATE_KEY'] ?? '').replace(/\\n/g, '\n').trim();
  const topic = env['APNS_TOPIC']?.trim() || apple?.bundleId || 'one.lifeportal.app';
  if (keyId || privateKey) {
    const teamId = env['APNS_TEAM_ID']?.trim() || apple?.teamId || env['APPLE_TEAM_ID']?.trim() || '';
    if (!keyId || !privateKey || !teamId) throw new Error('APNS_KEY_ID and APNS_PRIVATE_KEY go together, with APNS_TEAM_ID or APPLE_TEAM_ID.');
    if (!privateKey.includes('BEGIN PRIVATE KEY')) throw new Error('APNS_PRIVATE_KEY must be the whole .p8 file, BEGIN and END lines included.');
    return { teamId, keyId, privateKey, topic };
  }
  return apple ? { teamId: apple.teamId, keyId: apple.keyId, privateKey: apple.privateKey, topic } : undefined;
}

export interface FcmConfig {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

/** See `AppConfig.fcm`. The whole service-account JSON Firebase gives, in one variable. */
export function fcmConfig(env: NodeJS.ProcessEnv): FcmConfig | undefined {
  const raw = env['FCM_SERVICE_ACCOUNT_JSON']?.trim();
  if (!raw) return undefined;
  let parsed: { project_id?: unknown; client_email?: unknown; private_key?: unknown };
  try {
    parsed = JSON.parse(raw) as typeof parsed;
  } catch {
    throw new Error('FCM_SERVICE_ACCOUNT_JSON must be the service account JSON file, as one line.');
  }
  const { project_id: projectId, client_email: clientEmail, private_key: privateKey } = parsed;
  if (typeof projectId !== 'string' || typeof clientEmail !== 'string' || typeof privateKey !== 'string' || !privateKey.includes('PRIVATE KEY')) {
    throw new Error('FCM_SERVICE_ACCOUNT_JSON needs project_id, client_email and private_key.');
  }
  return { projectId, clientEmail, privateKey };
}

/** See `AppConfig.push`. Exported for its unit test. */
export function pushConfig(env: NodeJS.ProcessEnv): AppConfig['push'] {
  const values = {
    VAPID_PUBLIC_KEY: env['VAPID_PUBLIC_KEY']?.trim() || '',
    VAPID_PRIVATE_KEY: env['VAPID_PRIVATE_KEY']?.trim() || '',
    VAPID_SUBJECT: env['VAPID_SUBJECT']?.trim() || '',
  };
  const missing = Object.entries(values).filter(([, value]) => !value).map(([name]) => name);
  if (missing.length === 3) return undefined;
  if (missing.length) {
    throw new Error(`Push notifications need all three VAPID variables; missing ${missing.join(', ')}.`);
  }
  if (!BASE64URL.test(values.VAPID_PUBLIC_KEY) || !BASE64URL.test(values.VAPID_PRIVATE_KEY)) {
    throw new Error('VAPID keys must be base64url. Generate them with `npx web-push generate-vapid-keys`.');
  }
  if (!/^(mailto:|https:\/\/)/.test(values.VAPID_SUBJECT)) {
    throw new Error('VAPID_SUBJECT must start with mailto: or https://.');
  }
  return {
    publicKey: values.VAPID_PUBLIC_KEY,
    privateKey: values.VAPID_PRIVATE_KEY,
    subject: values.VAPID_SUBJECT,
  };
}

/** See `AppConfig.storage`. Exported for its unit test. */
export function storageConfig(env: NodeJS.ProcessEnv): AppConfig['storage'] {
  const values = {
    R2_ENDPOINT: env['R2_ENDPOINT']?.trim() || '',
    R2_BUCKET: env['R2_BUCKET']?.trim() || '',
    R2_ACCESS_KEY_ID: env['R2_ACCESS_KEY_ID']?.trim() || '',
    R2_SECRET_ACCESS_KEY: env['R2_SECRET_ACCESS_KEY']?.trim() || '',
  };
  const missing = Object.entries(values).filter(([, value]) => !value).map(([name]) => name);
  if (missing.length === 4) return undefined;
  if (missing.length) {
    throw new Error(`Media storage needs all four R2 variables; missing ${missing.join(', ')}.`);
  }
  const url = new URL(values.R2_ENDPOINT);
  if (url.protocol !== 'https:' || url.pathname !== '/' || url.search) {
    throw new Error('R2_ENDPOINT must be an HTTPS origin such as https://<account>.r2.cloudflarestorage.com.');
  }
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(values.R2_BUCKET)) {
    throw new Error('R2_BUCKET must be a bucket name: lowercase letters, digits and hyphens.');
  }
  return {
    endpoint: url.origin,
    bucket: values.R2_BUCKET,
    accessKeyId: values.R2_ACCESS_KEY_ID,
    secretAccessKey: values.R2_SECRET_ACCESS_KEY,
  };
}

function webProxySecret(value: string | undefined): string | undefined {
  const secret = value?.trim();
  if (!secret) return undefined;
  if (secret.length < 32) {
    throw new Error('WEB_PROXY_SECRET must be at least 32 characters. Generate one with `openssl rand -hex 32`.');
  }
  return secret;
}

function proxyHops(value: string | undefined): number {
  if (value == null || value.trim() === '') return 1;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 0 || parsed > 5) {
    throw new Error(`TRUST_PROXY_HOPS must be a whole number from 0 to 5, got "${value}".`);
  }
  return parsed;
}

export function loadConfig(): AppConfig {
  const jwtSecret = required('JWT_SECRET', process.env['JWT_SECRET']);
  if (jwtSecret.length < 32) {
    throw new Error('JWT_SECRET must be at least 32 characters. Generate one with `openssl rand -hex 32`.');
  }

  const web = webBaseUrl(process.env);
  return {
    port: positiveInt('API_PORT', process.env['API_PORT'] ?? process.env['PORT'], 3333),
    mcpOAuthIssuer: oauthIssuer(),
    developerUserId: process.env['DEVELOPER_USER_ID']?.trim() || undefined,
    mongoUri: required('MONGODB_URI', process.env['MONGODB_URI']),
    jwtSecret,
    accessTokenTtlSeconds: positiveInt('ACCESS_TOKEN_TTL_SECONDS', process.env['ACCESS_TOKEN_TTL_SECONDS'], 900),
    refreshTokenTtlSeconds: positiveInt('REFRESH_TOKEN_TTL_SECONDS', process.env['REFRESH_TOKEN_TTL_SECONDS'], 2_592_000),
    registrationInviteCode: process.env['REGISTRATION_INVITE_CODE']?.trim() || undefined,
    corsOrigins: (process.env['CORS_ORIGINS'] ?? 'http://localhost:4200,http://localhost:3000')
      .split(',')
      .map((o) => o.trim())
      .filter(Boolean),
    trustProxyHops: proxyHops(process.env['TRUST_PROXY_HOPS']),
    webProxySecret: webProxySecret(process.env['WEB_PROXY_SECRET']),
    finnhubApiKey: process.env['FINNHUB_API_KEY']?.trim() || undefined,
    offUserAgent: openFoodFactsUserAgent(),
    usdaApiKey: process.env['USDA_API_KEY']?.trim() || 'DEMO_KEY',
    anthropicApiKey: process.env['ANTHROPIC_API_KEY']?.trim() || undefined,
    // Render writes the token file only on a Pro workspace or higher; without it the rule alone
    // cannot sign in, so it does not count.
    anthropicFederation: !!(
      process.env['ANTHROPIC_FEDERATION_RULE_ID']?.trim() &&
      process.env['ANTHROPIC_ORGANIZATION_ID']?.trim() &&
      (process.env['ANTHROPIC_IDENTITY_TOKEN_FILE']?.trim() || process.env['ANTHROPIC_IDENTITY_TOKEN']?.trim())
    ),
    openaiApiKey: process.env['OPENAI_API_KEY']?.trim() || undefined,
    disableSchedules: process.env['DISABLE_SCHEDULES'] === 'true',
    push: pushConfig(process.env),
    fcm: fcmConfig(process.env),
    storage: storageConfig(process.env),
    webBaseUrl: web,
    mail: mailConfig(process.env, web),
    google: googleConfig(process.env, web),
    apple: appleConfig(process.env, web),
    apns: apnsConfig(process.env, appleConfig(process.env, web)),
    imageCheck: imageCheckConfig(process.env),
    photoDna: photoDnaConfig(process.env),
    photoDnaChats: process.env['PHOTODNA_CHATS']?.trim().toLowerCase() === 'on',
    stripe: stripeConfig(process.env),
    ...paddleConfigs(process.env),
    revenueCat: revenueCatConfig(process.env),
    trybeOrdersApiKey: process.env['TRYBE_ORDERS_API_KEY']?.trim() || undefined,
    trybeBrandApiKey: process.env['TRYBE_BRAND_API_KEY']?.trim() || undefined,
  };
}

export const CONFIG = 'APP_CONFIG';

/** LP-71: the secret key and the webhook's value together, or neither (nothing half set up). */
export function revenueCatConfig(env: NodeJS.ProcessEnv): AppConfig['revenueCat'] {
  const secretKey = env['REVENUECAT_SECRET_KEY']?.trim();
  const webhookAuth = env['REVENUECAT_WEBHOOK_AUTH']?.trim();
  if (!secretKey && !webhookAuth) return undefined;
  if (!secretKey || !webhookAuth) throw new Error('REVENUECAT_SECRET_KEY and REVENUECAT_WEBHOOK_AUTH must be set together.');
  const appleKey = env['REVENUECAT_APPLE_KEY']?.trim();
  const googleKey = env['REVENUECAT_GOOGLE_KEY']?.trim();
  return {
    secretKey,
    webhookAuth,
    entitlement: env['REVENUECAT_ENTITLEMENT']?.trim() || 'plus',
    ...(appleKey ? { appleKey } : {}),
    ...(googleKey ? { googleKey } : {}),
  };
}
