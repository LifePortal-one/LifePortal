#!/usr/bin/env node
/**
 * LP-357 part 5: opens the website the way production serves it (the API on the page's own address,
 * the session in an HttpOnly cookie, the access token only in memory) and lists what a page load asks:
 * how many requests are refused and sent again. `ui-journey.mjs` uses an absolute API address, where the
 * token is kept in storage, so it never shows this. Local only.
 *
 *   NEXT_PUBLIC_API_URL=/api npx nx build web && npx next start apps/web -p 4241
 *   CORS_ORIGINS=http://localhost:4242 WEB_BASE_URL=http://localhost:4242 scripts/perf/api.sh lp-perf-1 <trace> 3341
 *   LP_CREDS=tmp/perf-audit/creds.json node scripts/perf/cookie-start.mjs [--path /] [--latency 130]
 */
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const flag = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`);
  return at > 0 ? process.argv[at + 1] : fallback;
};
const creds = JSON.parse(readFileSync(process.env.LP_CREDS ?? '', 'utf8'));
const LATENCY = Number(flag('latency', 0));
// What Vercel does: `/api` goes to the API, the rest to the website.
const proxy = http
  .createServer((request, response) => {
    const api = request.url.startsWith('/api/');
    const send = () =>
      request.pipe(
        http
          .request({ host: '127.0.0.1', port: api ? Number(new URL(creds.api).port) : 4241, path: request.url, method: request.method, headers: { ...request.headers, 'x-forwarded-proto': 'http' } }, (answer) => {
            response.writeHead(answer.statusCode, answer.headers);
            answer.pipe(response);
          })
          .on('error', () => response.destroy()),
      );
    if (api && LATENCY) setTimeout(send, LATENCY);
    else send();
  })
  .listen(4242);
const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, serviceWorkers: 'block' });
const page = await context.newPage();
await page.addInitScript(() => window.localStorage.setItem('lp.consent', JSON.stringify({ v: 1, marketing: false, at: new Date().toISOString().slice(0, 10) })));
await page.goto('http://localhost:4242/login');
await page.locator('input[type=email]').fill(creds.email);
await page.locator('input[type=password]').fill(creds.password);
await page.locator('input[type=password]').press('Enter');
await page.waitForURL((url) => !url.pathname.startsWith('/login'));
await page.waitForTimeout(5000);
for (const round of [1, 2, 3]) {
  const rows = [];
  let began = Date.now();
  const onRequest = (request) => new URL(request.url()).pathname.startsWith('/api/') && rows.push({ request, at: Date.now() - began });
  const onResponse = (response) => {
    const row = rows.find((each) => each.request === response.request());
    if (row) Object.assign(row, { status: response.status(), end: Date.now() - began });
  };
  page.on('request', onRequest);
  page.on('response', onResponse);
  began = Date.now();
  await page.goto(`http://localhost:4242${flag('path', '/')}`);
  await page.waitForTimeout(6000);
  page.off('request', onRequest);
  page.off('response', onResponse);
  const refused = rows.filter((row) => row.status === 401);
  const refresh = rows.filter((row) => row.request.url().endsWith('/auth/refresh'));
  const firstGood = Math.min(...rows.filter((row) => row.status === 200 && !row.request.url().endsWith('/auth/refresh')).map((row) => row.end));
  console.log(`load ${round}: ${rows.length} requests, ${refused.length} refused (401), ${refresh.length} renewals; first asked ${rows[0]?.at} ms, renewal ${refresh[0]?.at}–${refresh[0]?.end} ms, first answer ${firstGood} ms`);
  if (round === 1) console.log('  refused: ' + refused.map((row) => new URL(row.request.url()).pathname.replace('/api', '')).join(' '));
}
await browser.close();
proxy.close();
process.exit(0);
