#!/usr/bin/env node
/**
 * LP-357: how many CORS preflights a cross-origin client (the iOS and Android apps) pays, counted
 * at a tiny local server that answers as `configure-app.ts` does (credentials, max-age 7200).
 *
 *   node scripts/perf/preflights.mjs        needs Playwright's browsers (npx playwright install webkit chromium)
 *
 * No API and no data: the server answers every request with `{}`.
 */
import { createServer } from 'node:http';
import { chromium, webkit } from '@playwright/test';

const seen = [];
const api = createServer((req, res) => {
  seen.push(`${req.method} ${req.url}`);
  const headers = { 'access-control-allow-origin': req.headers.origin ?? '*', 'access-control-allow-credentials': 'true', vary: 'Origin' };
  if (req.method === 'OPTIONS') {
    res.writeHead(204, { ...headers, 'access-control-allow-methods': 'GET,HEAD,PUT,PATCH,POST,DELETE', 'access-control-allow-headers': req.headers['access-control-request-headers'] ?? '', 'access-control-max-age': '7200' });
    return res.end();
  }
  res.writeHead(200, { ...headers, 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end('{}');
}).listen(3351);
const page = createServer((_req, res) => res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>x</title>')).listen(3352);
const counted = (step) => {
  const options = seen.filter((line) => line.startsWith('OPTIONS')).length;
  const rest = seen.length - options;
  seen.length = 0;
  return { step, requests: rest, preflights: options };
};
for (const [name, engine] of Object.entries({ webkit, chromium })) {
  const browser = await engine.launch().catch(() => null);
  if (!browser) { console.log(`${name}: not installed, skipped`); continue; }
  const tab = await (await browser.newContext()).newPage();
  await tab.goto('http://127.0.0.1:3352/');
  const get = (paths, extra = {}) => tab.evaluate(async ([list, headers]) => {
    for (const path of list) await fetch(`http://localhost:3351${path}`, { headers: { authorization: 'Bearer x', ...headers }, credentials: 'include' });
  }, [paths, extra]);
  const rows = [];
  const home = ['/auth/me', '/portal', '/dashboard?today=2026-12-12', '/posts/for-you', '/messages/unread'];
  await get(home); rows.push(counted('5 different addresses, first time'));
  await get(home); rows.push(counted('the same 5 again'));
  await get(['/dashboard?today=2026-12-13']); rows.push(counted('same path, another query string'));
  await get(['/auth/me'], { 'x-lp-act-as': 'p' }); rows.push(counted('same address, one more header'));
  await tab.reload(); seen.length = 0;
  await get(home); rows.push(counted('the same 5 after a reload'));
  const other = await (await browser.newContext()).newPage();
  await other.goto('http://127.0.0.1:3352/');
  await other.evaluate(async (list) => { for (const path of list) await fetch(`http://localhost:3351${path}`, { headers: { authorization: 'Bearer x' }, credentials: 'include' }); }, home);
  rows.push(counted('the same 5 in a fresh profile (app restart)'));
  console.log(name); console.table(rows);
  await browser.close();
}
api.close(); page.close();
