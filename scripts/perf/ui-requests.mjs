#!/usr/bin/env node
/**
 * LP-357: what the web app really asks the API for, per user action, at phone size.
 *
 * Opens the built web app (npx next start) signed in as the seeded account and writes, per step,
 * every API request the page made: method, path, status, ms, and the CORS preflights beside them.
 * Every request of a step carries `x-perf-tag: ui:<step>`, so the API tracer's lines
 * (trace-preload.cjs) can be joined to the step by tag.
 *
 *   LP_WEB=http://localhost:4241 LP_CREDS=tmp/perf-audit/creds.json \
 *     node scripts/perf/ui-requests.mjs --out tmp/perf-audit/measured/ui.json [--idle 60]
 *
 * Steps: the day's first start on Home, the app opened again, pull-to-refresh on Home, then Home
 * left alone for --idle seconds
 * (what polling costs). Add steps to STEPS for other screens. Local only.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const WEB = (process.env.LP_WEB || '').replace(/\/+$/, '');
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(WEB) || !process.env.LP_CREDS) {
  console.error('LP_WEB must be a localhost web app and LP_CREDS the file seed.mjs wrote.');
  process.exit(2);
}
const flag = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`);
  return at > 0 ? process.argv[at + 1] : fallback;
};
const OUT = flag('out', '');
const IDLE = Number(flag('idle', 60));
const creds = JSON.parse(readFileSync(process.env.LP_CREDS, 'utf8'));
const login = await (await fetch(`${creds.api}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: creds.email, password: creds.password }) })).json();

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
const page = await context.newPage();
await page.addInitScript(
  ([access, refresh]) => {
    window.localStorage.setItem('lp.accessToken', access);
    window.localStorage.setItem('lp.refreshToken', refresh);
    window.localStorage.setItem('lp.consent', JSON.stringify({ v: 1, marketing: false, at: new Date().toISOString().slice(0, 10) }));
  },
  [login.accessToken, login.refreshToken],
);

let step = 'none';
const seen = [];
const apiOrigin = new URL(creds.api).origin;
// The tag rides on API requests only: a custom header on the page's own documents would change them.
await page.route(`${apiOrigin}/**`, (route) => {
  const request = route.request();
  if (request.method() === 'OPTIONS') return route.continue();
  return route.continue({ headers: { ...request.headers(), 'x-perf-tag': `ui:${step}` } });
});
page.on('requestfinished', async (request) => {
  if (!request.url().startsWith(apiOrigin)) return;
  const response = await request.response();
  const timing = request.timing();
  const url = new URL(request.url());
  seen.push({ step, method: request.method(), path: url.pathname.replace(/^\/api/, '') + url.search, status: response?.status() ?? 0, ms: Math.round(timing.responseEnd), at: Date.now() });
});
page.on('requestfailed', (request) => {
  if (request.url().startsWith(apiOrigin)) seen.push({ step, method: request.method(), path: new URL(request.url()).pathname, status: -1, failed: request.failure()?.errorText });
});

const quiet = async (ms) => {
  // Waits until no API request has finished for `ms`.
  for (let last = seen.length, still = 0; still < ms; ) {
    await page.waitForTimeout(250);
    if (seen.length === last) still += 250;
    else {
      last = seen.length;
      still = 0;
    }
  }
};
async function pull() {
  const cdp = await context.newCDPSession(page);
  const touch = (type, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: 195, y }] });
  await page.evaluate(() => window.scrollTo(0, 0));
  await touch('touchStart', 220);
  for (let y = 230; y <= 620; y += 15) {
    await touch('touchMove', y);
    await page.waitForTimeout(16);
  }
  await page.waitForTimeout(120);
  await touch('touchEnd', 620);
}

const STEPS = [
  ['cold-home', async () => { await page.goto(`${WEB}/`, { waitUntil: 'load' }); await quiet(2500); }],
  ['reopen-home', async () => { await page.goto(`${WEB}/`, { waitUntil: 'load' }); await quiet(2500); }],
  ['refresh-home', async () => { await pull(); await quiet(2500); }],
  [`idle-home-${IDLE}s`, async () => { await page.waitForTimeout(IDLE * 1000); }],
];
for (const [name, run] of STEPS) {
  step = name;
  const from = Date.now();
  await run();
  const mine = seen.filter((row) => row.step === name);
  const real = mine.filter((row) => row.method !== 'OPTIONS');
  console.log(`\n== ${name}: ${real.length} requests, ${mine.length - real.length} preflights, ${Date.now() - from} ms`);
  const counts = new Map();
  for (const row of real) counts.set(`${row.method} ${row.path} ${row.status}`, (counts.get(`${row.method} ${row.path} ${row.status}`) ?? 0) + 1);
  for (const [key, count] of counts) console.log(`  ${count > 1 ? count + 'x ' : ''}${key}`);
}
if (OUT) writeFileSync(OUT, JSON.stringify(seen, null, 1));
await browser.close();
