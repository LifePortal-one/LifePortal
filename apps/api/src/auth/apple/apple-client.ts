import { createCipheriv, createDecipheriv, createHash, createPrivateKey, createPublicKey, randomBytes, sign, verify, type webcrypto } from 'node:crypto';
import type { AppleConfig } from '../../config/configuration';

/**
 * Talks to Apple for Sign in with Apple (LP-139), with Node's own crypto: no Apple SDK runs on a
 * server. It checks the identity token Apple signs (RS256, against Apple's published keys), makes
 * the short-lived client secret Apple wants instead of a password (an ES256 JWT signed with the
 * .p8 key), trades the one-time code for a refresh token, and revokes that token when an account
 * is deleted (Apple requires it).
 */
export const APPLE_ISSUER = 'https://appleid.apple.com';
const KEYS_URL = `${APPLE_ISSUER}/auth/keys`;
const TOKEN_URL = `${APPLE_ISSUER}/auth/token`;
const REVOKE_URL = `${APPLE_ISSUER}/auth/revoke`;

export class AppleTokenError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AppleTokenError';
  }
}

export interface AppleClaims {
  sub: string;
  email?: string;
  emailVerified: boolean;
  /** A "Hide My Email" relay address (`…@privaterelay.appleid.com`). */
  privateEmail: boolean;
  /** The client id the token was issued to (bundle id or Services ID). */
  audience: string;
}

type Fetch = typeof fetch;
let keyCache: { at: number; keys: (webcrypto.JsonWebKey & { kid?: string })[] } | null = null;

const b64url = (input: Buffer | string) => Buffer.from(input).toString('base64url');
const sha256hex = (value: string) => createHash('sha256').update(value).digest('hex');

async function appleKeys(fetchImpl: Fetch, kid: string): Promise<webcrypto.JsonWebKey | undefined> {
  const fresh = keyCache && Date.now() - keyCache.at < 60 * 60_000;
  let key = fresh ? keyCache?.keys.find((k) => k.kid === kid) : undefined;
  if (key) return key;
  // An unknown key id refetches once: Apple rotates its keys.
  const response = await fetchImpl(KEYS_URL);
  if (!response.ok) throw new AppleTokenError(`Apple's keys answered ${response.status}.`);
  const body = (await response.json()) as { keys?: (webcrypto.JsonWebKey & { kid?: string })[] };
  keyCache = { at: Date.now(), keys: body.keys ?? [] };
  key = keyCache.keys.find((k) => k.kid === kid);
  return key;
}

/**
 * Verifies an identity token: Apple's signature, issuer, one of `audiences`, not expired, and the
 * nonce. `expectedNonce` is compared with the token's `nonce` as is and as its SHA-256 (the iPhone
 * app sends Apple the hash, Apple's web page the value itself).
 */
export async function verifyAppleIdToken(
  token: string,
  input: { audiences: string[]; expectedNonce: string; now?: number },
  fetchImpl: Fetch = fetch,
): Promise<AppleClaims> {
  const parts = token.split('.');
  if (parts.length !== 3) throw new AppleTokenError('Not a JWT.');
  const [head, body, signature] = parts as [string, string, string];
  let header: { alg?: string; kid?: string };
  let payload: Record<string, unknown>;
  try {
    header = JSON.parse(Buffer.from(head, 'base64url').toString('utf8'));
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    throw new AppleTokenError('Unreadable token.');
  }
  if (header.alg !== 'RS256' || !header.kid) throw new AppleTokenError('Unexpected algorithm.');
  const jwk = await appleKeys(fetchImpl, header.kid);
  if (!jwk) throw new AppleTokenError('Unknown signing key.');
  const valid = verify('RSA-SHA256', Buffer.from(`${head}.${body}`), createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(signature, 'base64url'));
  if (!valid) throw new AppleTokenError('Bad signature.');

  const now = Math.floor((input.now ?? Date.now()) / 1000);
  if (payload['iss'] !== APPLE_ISSUER) throw new AppleTokenError('Wrong issuer.');
  const audience = typeof payload['aud'] === 'string' ? payload['aud'] : '';
  if (!input.audiences.includes(audience)) throw new AppleTokenError('Wrong audience.');
  if (typeof payload['exp'] !== 'number' || payload['exp'] < now - 30) throw new AppleTokenError('Expired.');
  const nonce = payload['nonce'];
  if (typeof nonce !== 'string' || (nonce !== input.expectedNonce && nonce !== sha256hex(input.expectedNonce))) {
    throw new AppleTokenError('The nonce does not match.');
  }
  if (typeof payload['sub'] !== 'string' || !payload['sub']) throw new AppleTokenError('No subject.');
  const truthy = (value: unknown) => value === true || value === 'true';
  return {
    sub: payload['sub'],
    email: typeof payload['email'] === 'string' ? payload['email'].toLowerCase() : undefined,
    emailVerified: truthy(payload['email_verified']),
    privateEmail: truthy(payload['is_private_email']),
    audience,
  };
}

/** LP-139: what Apple tells us about one of our Sign in with Apple users. */
export type AppleNoticeType = 'email-disabled' | 'email-enabled' | 'consent-revoked' | 'account-delete';
export interface AppleNotice {
  type: AppleNoticeType;
  sub: string;
}

/**
 * Verifies Apple's server-to-server notification (`{payload}` posted to our endpoint): signed by
 * Apple like an identity token, issued by Apple, to one of our client ids, recent. Its `events`
 * claim is a JSON string with the event's `type` and the person's `sub`.
 */
export async function verifyAppleNotice(token: string, input: { audiences: string[]; now?: number }, fetchImpl: Fetch = fetch): Promise<AppleNotice> {
  const parts = token.split('.');
  if (parts.length !== 3) throw new AppleTokenError('Not a JWT.');
  const [head, body, signature] = parts as [string, string, string];
  let header: { alg?: string; kid?: string };
  let payload: Record<string, unknown>;
  try {
    header = JSON.parse(Buffer.from(head, 'base64url').toString('utf8'));
    payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  } catch {
    throw new AppleTokenError('Unreadable token.');
  }
  if (header.alg !== 'RS256' || !header.kid) throw new AppleTokenError('Unexpected algorithm.');
  const jwk = await appleKeys(fetchImpl, header.kid);
  if (!jwk) throw new AppleTokenError('Unknown signing key.');
  if (!verify('RSA-SHA256', Buffer.from(`${head}.${body}`), createPublicKey({ key: jwk, format: 'jwk' }), Buffer.from(signature, 'base64url'))) {
    throw new AppleTokenError('Bad signature.');
  }
  if (payload['iss'] !== APPLE_ISSUER) throw new AppleTokenError('Wrong issuer.');
  if (!input.audiences.includes(typeof payload['aud'] === 'string' ? payload['aud'] : '')) throw new AppleTokenError('Wrong audience.');
  // A notice is sent right away; a day-old one (a replay) is not acted on.
  const now = Math.floor((input.now ?? Date.now()) / 1000);
  if (typeof payload['iat'] !== 'number' || payload['iat'] < now - 24 * 3600) throw new AppleTokenError('Too old.');
  let events: { type?: unknown; sub?: unknown };
  try {
    events = typeof payload['events'] === 'string' ? JSON.parse(payload['events']) : (payload['events'] as typeof events) ?? {};
  } catch {
    throw new AppleTokenError('Unreadable events.');
  }
  const types: AppleNoticeType[] = ['email-disabled', 'email-enabled', 'consent-revoked', 'account-delete'];
  if (!types.includes(events.type as AppleNoticeType) || typeof events.sub !== 'string' || !events.sub) throw new AppleTokenError('Unknown event.');
  return { type: events.type as AppleNoticeType, sub: events.sub };
}

/** The client secret Apple asks for: an ES256 JWT from the team's key, valid for five minutes. */
export function appleClientSecret(config: AppleConfig, clientId: string, now = Date.now()): string {
  const iat = Math.floor(now / 1000);
  const header = b64url(JSON.stringify({ alg: 'ES256', kid: config.keyId }));
  const payload = b64url(JSON.stringify({ iss: config.teamId, iat, exp: iat + 300, aud: APPLE_ISSUER, sub: clientId }));
  const signature = sign('sha256', Buffer.from(`${header}.${payload}`), { key: createPrivateKey(config.privateKey), dsaEncoding: 'ieee-p1363' });
  return `${header}.${payload}.${b64url(signature)}`;
}

/** Trades the one-time authorization code for Apple's refresh token (for revoking later). */
export async function appleRefreshToken(
  config: AppleConfig,
  input: { clientId: string; code: string; redirectUri?: string },
  fetchImpl: Fetch = fetch,
): Promise<string | undefined> {
  const form = new URLSearchParams({
    client_id: input.clientId,
    client_secret: appleClientSecret(config, input.clientId),
    code: input.code,
    grant_type: 'authorization_code',
  });
  if (input.redirectUri) form.set('redirect_uri', input.redirectUri);
  const response = await fetchImpl(TOKEN_URL, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form });
  if (!response.ok) return undefined;
  const body = (await response.json()) as { refresh_token?: string };
  return body.refresh_token;
}

/** Revokes a refresh token. Resolves whether Apple accepted it; never throws. */
export async function revokeAppleToken(config: AppleConfig, input: { clientId: string; refreshToken: string }, fetchImpl: Fetch = fetch): Promise<boolean> {
  try {
    const form = new URLSearchParams({
      client_id: input.clientId,
      client_secret: appleClientSecret(config, input.clientId),
      token: input.refreshToken,
      token_type_hint: 'refresh_token',
    });
    const response = await fetchImpl(REVOKE_URL, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: form });
    return response.ok;
  } catch {
    return false;
  }
}

/** Seals a provider secret at rest (AES-256-GCM, key from `JWT_SECRET`), as MCP client records are. */
export function sealSecret(value: string, jwtSecret: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', createHash('sha256').update(`apple:${jwtSecret}`).digest(), iv);
  const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64');
}

/** `undefined` when it cannot be opened (the secret changed): the caller carries on without it. */
export function openSecret(sealed: string, jwtSecret: string): string | undefined {
  try {
    const data = Buffer.from(sealed, 'base64');
    const decipher = createDecipheriv('aes-256-gcm', createHash('sha256').update(`apple:${jwtSecret}`).digest(), data.subarray(0, 12));
    decipher.setAuthTag(data.subarray(12, 28));
    return Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString('utf8');
  } catch {
    return undefined;
  }
}

/** For tests: forget Apple's cached keys. */
export function resetAppleKeysForTests(): void {
  keyCache = null;
}
