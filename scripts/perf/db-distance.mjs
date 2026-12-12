#!/usr/bin/env node
/**
 * LP-357: how far the database is from the API, from outside, with no secret: the time of a public
 * route that runs no query (`/health`) against one that runs exactly one (`/public/creators/bio/:name`
 * for a name nobody has). Interleaved, one at a time, on a warm connection; the difference between
 * the fastest and the median answers is one database round trip plus a little CPU.
 *
 *   node scripts/perf/db-distance.mjs [--api https://life-portal.onrender.com/api] [--n 25]
 *
 * Reads only, and few: do not raise --n past 50 against production.
 */
const args = process.argv.slice(2);
const opt = (name, fallback) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : fallback);
const api = opt('api', 'https://life-portal.onrender.com/api');
const n = Math.min(Number(opt('n', 25)), 50);
const routes = { health: '/health', oneQuery: '/public/creators/bio/zz_nobody_here' };
const times = Object.fromEntries(Object.keys(routes).map((name) => [name, []]));
for (let i = 0; i < n + 3; i += 1) {
  for (const [name, path] of Object.entries(routes)) {
    const started = performance.now();
    const answer = await fetch(api + path);
    await answer.text();
    if (!answer.ok) throw new Error(`${path} answered ${answer.status}`);
    if (i >= 3) times[name].push(performance.now() - started);
  }
  await new Promise((resolve) => setTimeout(resolve, 150));
}
const at = (list, p) => list.sort((a, b) => a - b)[Math.floor((list.length - 1) * p)];
const row = (list) => ({ min: at(list, 0), p25: at(list, 0.25), p50: at(list, 0.5), p95: at(list, 0.95) });
const a = row(times.health);
const b = row(times.oneQuery);
const r = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Math.round(v * 10) / 10]));
console.table({ health: r(a), oneQuery: r(b), difference: r({ min: b.min - a.min, p25: b.p25 - a.p25, p50: b.p50 - a.p50, p95: b.p95 - a.p95 }) });
