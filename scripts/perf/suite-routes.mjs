#!/usr/bin/env node
/**
 * LP-357: one line per route from a trace, whatever the tags: how often it answered well, its
 * operations (middle and highest), the operations after the answer, and the biggest answer. Made
 * for the integration suite's trace (jest.trace.config.cjs), where every test's data is small: the
 * counts say what a route does at least, not what a year of history costs.
 *
 *   node scripts/perf/suite-routes.mjs <trace.ndjson> [--json]
 */
import { readFileSync } from 'node:fs';

const rows = readFileSync(process.argv[2], 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));
const by = new Map();
for (const row of rows) {
  if (row.status >= 400 || !row.route) continue;
  const key = `${row.method} ${row.route}`;
  (by.get(key) ?? by.set(key, []).get(key)).push(row);
}
const at = (values, share) => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * share))];
const late = (row) => (Array.isArray(row.late) ? row.late.length : (row.late ?? 0));
const out = [...by].map(([route, list]) => ({
  route,
  n: list.length,
  queries: at(list.map((row) => row.queries), 0.5),
  max: Math.max(...list.map((row) => row.queries)),
  late: Math.max(...list.map(late)),
  cpuMs: Math.round(at(list.map((row) => row.cpuMs), 0.5) * 10) / 10,
  bytes: Math.max(...list.map((row) => row.bytes ?? 0)),
}));
out.sort((a, b) => b.max - a.max);
if (process.argv.includes('--json')) console.log(JSON.stringify(out, null, 1));
else for (const row of out) console.log(`${row.route.padEnd(66)} n=${String(row.n).padEnd(4)} q=${row.queries}/${row.max}`.padEnd(88), `late=${row.late} bytes=${row.bytes}`);
