#!/usr/bin/env node
/**
 * LP-357: an evening in the app, step by step, and what each step costs the phone and the API.
 *
 * Like ui-requests.mjs (built web app, 390×844 Chromium, the seeded account, local only), but for
 * every main screen and action, and per step it also counts what the page wrote to IndexedDB and
 * the main thread's work. Requests carry `x-perf-tag: uj:<step>`, so trace-report.mjs gives the
 * operations of each step.
 *
 *   LP_WEB=http://localhost:4241 LP_CREDS=tmp/perf-audit/creds.json node scripts/perf/ui-journey.mjs \
 *     --out tmp/perf-audit/journey.json [--native] [--latency 300] [--cpu 4] [--live off] [--only cold,feed] [--shots dir]
 *
 *   --native     Capacitor's bridge reports "ios" (no plugins), so the app keeps its offline copies
 *                as the phone apps do. Requests, IndexedDB and rendering only: not a phone.
 *   --latency    Milliseconds added to every API request: shows which requests wait for others.
 *   --cpu        CPU slowdown (Chromium's throttling).
 *   --live off   Refuses the live socket, as while it is down.
 *
 * It writes: a chat message, a like, a food, sets, and finishes and starts a workout.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';

const WEB = (process.env.LP_WEB || '').replace(/\/+$/, '');
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(WEB) || !process.env.LP_CREDS) {
  console.error('LP_WEB must be a localhost web app and LP_CREDS the file seed.mjs wrote.');
  process.exit(2);
}
const has = (name) => process.argv.includes(`--${name}`);
const flag = (name, fallback) => (has(name) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback);
const OUT = flag('out', '');
const SHOTS = flag('shots', '');
const ONLY = flag('only', '').split(',').filter(Boolean);
const LATENCY = Number(flag('latency', 0));
const CPU = Number(flag('cpu', 1));
const IDLE = Number(flag('idle', 60));
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const creds = JSON.parse(readFileSync(process.env.LP_CREDS, 'utf8'));
const login = await (await fetch(`${creds.api}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: creds.email, password: creds.password }) })).json();

const browser = await chromium.launch();
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, serviceWorkers: 'block' });
const page = await context.newPage();
await page.addInitScript(
  ([access, refresh, native]) => {
    if (!window.localStorage.getItem('lp.refreshToken')) {
      window.localStorage.setItem('lp.accessToken', access);
      window.localStorage.setItem('lp.refreshToken', refresh);
    }
    window.localStorage.setItem('lp.consent', JSON.stringify({ v: 1, marketing: false, at: new Date().toISOString().slice(0, 10) }));
    if (native) window.CapacitorCustomPlatform = { name: 'ios', plugins: {} };
    const idb = (window.__idb = { rows: [] });
    for (const name of ['get', 'getAll', 'put', 'delete', 'count']) {
      const original = IDBObjectStore.prototype[name];
      IDBObjectStore.prototype[name] = function (...args) {
        const row = { op: name, store: this.name };
        if (name === 'put') {
          row.key = args[0]?.key ?? args[0]?.kind;
          row.bytes = JSON.stringify(args[0])?.length ?? 0;
        } else if (typeof args[0] === 'string') row.key = args[0];
        idb.rows.push(row);
        return original.apply(this, args);
      };
    }
  },
  [login.accessToken, login.refreshToken, has('native')],
);
const cdp = await context.newCDPSession(page);
await cdp.send('Performance.enable');
if (CPU > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU });
if (flag('live', 'on') === 'off') await page.routeWebSocket(/\/api\/live/, (ws) => ws.close());

let step = 'none';
let began = Date.now();
const seen = [];
const apiOrigin = new URL(creds.api).origin;
await page.route(`${apiOrigin}/**`, async (route) => {
  const request = route.request();
  if (request.method() === 'OPTIONS') return route.continue();
  const url = new URL(request.url());
  const row = { step, method: request.method(), path: url.pathname.replace(/^\/api/, '') + url.search, start: Date.now() - began };
  seen.push(row);
  request.__row = row;
  if (LATENCY) await new Promise((resolve) => setTimeout(resolve, LATENCY));
  return route.continue({ headers: { ...request.headers(), 'x-perf-tag': `uj:${row.step}` } }).catch(() => undefined);
});
page.on('response', (response) => {
  const row = seen.findLast((each) => each.status === undefined && response.url().endsWith(each.path) && response.request().method() === each.method);
  if (!row) return;
  row.status = response.status();
  row.end = Date.now() - began;
  void response.body().then((body) => (row.bytes = body.length)).catch(() => undefined);
});
page.on('pageerror', (error) => console.log('  page error:', String(error).slice(0, 160)));

const quiet = async (ms = 1500) => {
  for (let last = -1, still = 0; still < ms; ) {
    await page.waitForTimeout(250);
    const now = seen.length * 1000 + seen.filter((row) => row.status === undefined).length;
    if (last === now && !seen.some((row) => row.status === undefined && Date.now() - began - row.start < 8000)) still += 250;
    else still = 0;
    last = now;
  }
};
const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
async function pull() {
  await page.evaluate(() => window.scrollTo(0, 0));
  await touch('touchStart', 195, 220);
  for (let y = 230; y <= 620; y += 15) {
    await touch('touchMove', 195, y);
    await page.waitForTimeout(16);
  }
  await page.waitForTimeout(120);
  await touch('touchEnd');
}
/** The app's own navigation (no reload): a link put on the page and pressed, or history. */
const tab = (name) => page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name }).first().click();
const go = (path) =>
  page.evaluate((to) => {
    // The service worker's message is the app's own way to be told "open this" without a reload.
    const link = [...document.querySelectorAll('a[href]')].find((a) => a.getAttribute('href') === to);
    if (link) link.click();
    else navigator.serviceWorker?.dispatchEvent(new MessageEvent('message', { data: { type: 'navigate', url: to } }));
  }, path);
const visible = (locator) => locator.filter({ visible: true }).first();
/** Pressed in the page: the rest timer and the tab bar may lie over it. */
const tickSet = () => page.evaluate(() => [...document.querySelectorAll('button[aria-label^="Mark set"]')].find((b) => b.offsetParent && !b.disabled).click());
const focusAgain = () => page.evaluate(() => { window.dispatchEvent(new Event('focus')); document.dispatchEvent(new Event('visibilitychange')); });
const scroll = async (times) => {
  for (let i = 0; i < times; i++) {
    await page.mouse.wheel(0, 900);
    await page.waitForTimeout(350);
  }
};

const STEPS = {
  'cold-home': async () => { await page.goto(`${WEB}/`, { waitUntil: 'load' }); await quiet(2500); },
  'refresh-home': async () => { await pull(); await quiet(2000); },
  'idle-home': async () => { await page.waitForTimeout(IDLE * 1000); },
  'return-home': async () => { await page.waitForTimeout(6000); step = 'return-home'; await focusAgain(); await quiet(); },
  'feed-scroll': async () => { await scroll(14); await quiet(); },
  'tab-messages': async () => { await tab(/Messages/); await quiet(); },
  'open-chat': async () => { await go(`/messages/${creds.chatId}`); await quiet(1250); },
  'idle-chat': async () => { await page.waitForTimeout(IDLE * 1000); },
  'send-message': async () => {
    await visible(page.getByRole('textbox', { name: 'Message' })).fill('See you at the gym');
    await visible(page.getByRole('button', { name: 'Send' })).click();
    await quiet(1250);
  },
  'back-to-messages': async () => { await page.goBack(); await quiet(); },
  'tab-search': async () => { await tab(/Search/); await quiet(); },
  'tab-portal': async () => { await tab(/Portal|Profile|Menu|You/); await quiet(); },
  'idle-portal': async () => { await page.waitForTimeout(IDLE * 1000); },
  'tab-home-again': async () => { await tab(/Home/); await quiet(); },
  'open-post': async () => { await go(`/posts/${creds.otherPostId}`); await quiet(); },
  // By its pressed state: "1 like" beside it opens the list of who liked it.
  'like-post': async () => { await visible(page.locator('button[aria-pressed]').filter({ hasText: /^\s*Like/ })).click(); await quiet(); },
  'idle-post': async () => { await page.waitForTimeout(IDLE * 1000); },
  'open-friend-portal': async () => { await go(`/people/${creds.friendId}`); await quiet(); },
  'open-food': async () => { await go('/nutrition'); await quiet(); },
  'log-food': async () => {
    await visible(page.getByRole('button', { name: 'Log food' })).click();
    const sheet = page.getByRole('dialog').first();
    await sheet.getByText(/ g( · | ·|$)/).first().click();
    await page.waitForTimeout(500);
    await visible(page.getByRole('button', { name: 'Record meal' })).click();
    await quiet();
  },
  // Home opened within 30 s of the meal: does its Food card know? (PERF-045)
  'home-after-food': async () => {
    const kcal = () => page.evaluate(() => [...document.querySelectorAll('main')].map((m) => m.innerText).join(' ').match(/([\d,]+)\s*(?:\/|of)?\s*[\d,]*\s*kcal/)?.[0]);
    const day = await kcal();
    await tab(/Home/);
    await quiet();
    console.log(`\n  (Food said ${day}; Home says ${await kcal()})`);
  },
  'open-training': async () => { await go('/training'); await quiet(); },
  'idle-workout': async () => { await page.waitForTimeout(IDLE * 1000); },
  'log-set': async () => { await tickSet(); await quiet(); },
  'log-3-sets': async () => {
    for (let i = 0; i < 3; i++) {
      await tickSet();
      await page.waitForTimeout(250);
    }
    await quiet();
  },
  'training-plans': async () => { await visible(page.getByRole('tab', { name: 'Plans' })).click(); await quiet(); },
  'training-history': async () => { await visible(page.getByRole('tab', { name: 'History' })).click(); await quiet(); },
  'training-exercises': async () => { await visible(page.getByRole('tab', { name: 'Exercises' })).click(); await quiet(); },
  'finish-workout': async () => {
    await visible(page.getByRole('tab', { name: 'Workout' })).click();
    await page.waitForTimeout(300);
    await visible(page.getByRole('button', { name: 'Finish', exact: true })).click();
    await page.waitForTimeout(600);
    await visible(page.getByRole('button', { name: /Confirm & finish/ })).click();
    await quiet(2500);
  },
  'start-workout': async () => {
    await page.getByRole('button', { name: 'Done' }).filter({ visible: true }).first().click({ timeout: 2000 }).catch(() => undefined);
    await page.waitForTimeout(500);
    await visible(page.getByRole('button', { name: /^(Start|Play)/ })).click();
    await quiet(2000);
  },
  'cold-training': async () => { await page.goto(`${WEB}/training`, { waitUntil: 'load' }); await quiet(2500); },
  'cold-food': async () => { await page.goto(`${WEB}/nutrition`, { waitUntil: 'load' }); await quiet(2500); },
};

const results = [];
for (const [name, run] of Object.entries(STEPS)) {
  if (ONLY.length && !ONLY.includes(name)) continue;
  step = name;
  began = Date.now();
  await page.evaluate(() => window.__idb && (window.__idb.rows = [])).catch(() => undefined);
  const before = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
  let failed;
  await run().catch((error) => (failed = String(error).split('\n')[0]));
  const after = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));
  const idb = (await page.evaluate(() => window.__idb?.rows ?? []).catch(() => [])) ?? [];
  const mine = seen.filter((row) => row.step === name);
  // A page load resets Chromium's counters.
  const cpu = (key) => Math.round((after[key] - (after[key] >= before[key] ? before[key] : 0)) * 1000);
  const result = { step: name, ms: Date.now() - began, failed, requests: mine, idb, scriptMs: cpu('ScriptDuration'), taskMs: cpu('TaskDuration'), heapMb: Math.round(after.JSHeapUsedSize / 1e6), nodes: after.Nodes };
  results.push(result);
  const puts = idb.filter((row) => row.op === 'put');
  console.log(`\n== ${name}: ${mine.length} requests, ${Math.round(mine.reduce((sum, row) => sum + (row.bytes ?? 0), 0) / 1024)} KB, idb ${idb.length} ops (${puts.length} writes, ${Math.round(puts.reduce((sum, row) => sum + row.bytes, 0) / 1024)} KB), script ${result.scriptMs} ms, ${result.ms} ms${failed ? `  FAILED ${failed}` : ''}`);
  const lines = new Map();
  for (const row of mine) {
    const key = `${row.method} ${row.path.replace(/[0-9a-f]{24}/g, ':id').replace(/\d{4}-\d{2}-\d{2}/g, ':day')} ${row.status ?? '…'}`;
    lines.set(key, [...(lines.get(key) ?? []), row]);
  }
  for (const [key, rows] of lines) console.log(`  ${rows.length > 1 ? rows.length + 'x ' : ''}${key}  @${rows.slice(0, 6).map((row) => row.start).join(',')}${rows.length > 6 ? '…' : ''}`);
  if (has('idb')) {
    const keys = new Map();
    for (const row of puts) keys.set(row.key, [(keys.get(row.key)?.[0] ?? 0) + 1, (keys.get(row.key)?.[1] ?? 0) + row.bytes]);
    for (const [key, [count, bytes]] of keys) console.log(`    write ${count}x ${key} ${Math.round(bytes / 1024)} KB`);
  }
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${String(results.length).padStart(2, '0')}-${name}.png` });
}
if (OUT) writeFileSync(OUT, JSON.stringify(results, null, 1));
await browser.close();
