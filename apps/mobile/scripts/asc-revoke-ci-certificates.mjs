#!/usr/bin/env node
// LP-494: before an iOS release, revoke the development certificates that Xcode made through the App
// Store Connect API on earlier CI runs. Each GitHub Mac starts empty, so Xcode's automatic signing
// creates a new "Created via API" Apple Development certificate every release, and once Apple's limit
// is reached the archive fails ("Your account has reached the maximum number of certificates").
// Only those are revoked: a certificate made by hand (in Xcode or the developer portal) has a person's
// name and is left alone. Installed apps are not affected. Never fails the run: it prints what it did.
//
// Usage: node asc-revoke-ci-certificates.mjs <AuthKey.p8 path>  (env: KEY_ID, ISSUER)
import { readFileSync } from 'node:fs';
import { createPrivateKey, sign } from 'node:crypto';

const API = 'https://api.appstoreconnect.apple.com/v1';
const CI_NAME = /created via api/i;
const DEVELOPMENT_TYPES = new Set(['DEVELOPMENT', 'IOS_DEVELOPMENT']);

const b64url = (value) => Buffer.from(value).toString('base64url');

/** A 20-minute App Store Connect token (ES256), as Apple documents it. */
function token(keyPath, keyId, issuer) {
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: 'ES256', kid: keyId, typ: 'JWT' }));
  const body = b64url(JSON.stringify({ iss: issuer, iat: now, exp: now + 1200, aud: 'appstoreconnect-v1' }));
  const key = createPrivateKey(readFileSync(keyPath, 'utf8'));
  const signature = sign('sha256', Buffer.from(`${head}.${body}`), { key, dsaEncoding: 'ieee-p1363' });
  return `${head}.${body}.${b64url(signature)}`;
}

async function main() {
  const [keyPath] = process.argv.slice(2);
  const { KEY_ID: keyId, ISSUER: issuer } = process.env;
  if (!keyPath || !keyId || !issuer) {
    console.log('No App Store Connect key: nothing revoked.');
    return;
  }
  const headers = { Authorization: `Bearer ${token(keyPath, keyId, issuer)}` };
  const listed = await fetch(`${API}/certificates?limit=200`, { headers });
  if (!listed.ok) {
    console.log(`Could not list certificates (${listed.status}): nothing revoked.`);
    return;
  }
  const { data = [] } = await listed.json();
  const leftovers = data.filter(
    (cert) => DEVELOPMENT_TYPES.has(cert.attributes?.certificateType) && CI_NAME.test(`${cert.attributes?.name ?? ''} ${cert.attributes?.displayName ?? ''}`),
  );
  let revoked = 0;
  for (const cert of leftovers) {
    const gone = await fetch(`${API}/certificates/${cert.id}`, { method: 'DELETE', headers });
    if (gone.ok || gone.status === 404) revoked += 1;
    else console.log(`Could not revoke certificate ${cert.id} (${gone.status}).`);
  }
  console.log(`Development certificates made by earlier CI runs: ${leftovers.length}, revoked ${revoked}.`);
}

main().catch((error) => console.log(`Revoking CI certificates failed: ${error instanceof Error ? error.message : String(error)}`));
