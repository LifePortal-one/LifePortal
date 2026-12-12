#!/usr/bin/env node
/**
 * LP-357: what every Mongo command did, from the server's own log.
 *
 * Start a throwaway mongod that logs every command with its plan (`--slowms -1`), run anything
 * against it (the integration suite, `measure.mjs`), then:
 *
 *   node scripts/perf/mongo-plans.mjs <mongod.log> [--since ISO] [--bad] [--boot] [--unused <indexes.json>] [--json]
 *
 * Groups `find/aggregate/count/distinct/update/delete/findAndModify` by collection, command and
 * filter shape (keys only, never values) and prints, per shape: how often, the index the planner
 * chose, the most keys/documents examined for how many returned, and whether it sorted in memory.
 *
 * --bad      only collection scans, in-memory sorts and reads that examine 5x what they return
 * --boot     counts of the commands a start runs (create, createIndexes, ...) and their time span
 * --unused   indexes of `indexes.json` (see README) no logged command used
 */
import { createReadStream, readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const value = (name) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : undefined);
const file = args[0];
if (!file || file.startsWith('--')) throw new Error('usage: mongo-plans.mjs <mongod.log> [--bad|--boot|--unused <indexes.json>|--json]');
const since = value('since') ? Date.parse(value('since')) : 0;

const LEAF = new Set(['$oid', '$date', '$numberLong', '$numberInt', '$numberDouble', '$uuid', '$binary', '$regularExpression']);
/** `{ userId: 'x', day: { $gte: 'y' } }` -> `{userId,day:{$gte}}`. */
export function shape(v, depth = 0) {
  if (v === null || typeof v !== 'object' || depth > 6) return '';
  if (Array.isArray(v)) {
    const inner = [...new Set(v.slice(0, 20).map((item) => shape(item, depth + 1)).filter(Boolean))].slice(0, 3);
    return `[${inner.join('|')}]`;
  }
  const keys = Object.keys(v);
  if (keys.length === 1 && LEAF.has(keys[0])) return '';
  return `{${keys.map((key) => { const inner = shape(v[key], depth + 1); return inner && inner !== '{}' && inner !== '[]' ? `${key}:${inner}` : key; }).join(',')}}`;
}
const KINDS = { find: 'filter', count: 'query', distinct: 'query', findAndModify: 'query', findandmodify: 'query' };

function describe(attr) {
  const command = attr.command ?? {};
  // A write op inside an update/delete command is logged on its own with `q`.
  if (attr.type === 'update' || attr.type === 'remove') return command.q ? { kind: attr.type === 'remove' ? 'delete' : 'update', q: shape(command.q) } : undefined;
  for (const [name, at] of Object.entries(KINDS)) if (name in command) return { kind: name.toLowerCase(), q: shape(command[at] ?? {}), sort: command.sort && Object.keys(command.sort).length ? shape1(command.sort) : undefined, limit: command.limit, proj: command.projection ? Object.keys(command.projection).length : 0 };
  if ('aggregate' in command) {
    const pipeline = Array.isArray(command.pipeline) ? command.pipeline : [];
    const stages = pipeline.map((stage) => Object.keys(stage)[0]);
    const match = pipeline[0]?.$match;
    const sort = pipeline.find((stage) => stage.$sort)?.$sort;
    return { kind: 'aggregate', q: `${match ? shape(match) : '{}'} ${stages.join('>')}`, sort: sort ? shape1(sort) : undefined };
  }
  return undefined;
}
const shape1 = (o) => Object.entries(o).map(([k, d]) => `${k}:${typeof d === 'object' ? (d.$numberInt ?? d.$meta ?? '?') : d}`).join(',');

const shapes = new Map();
const boot = new Map();
let first;
let last;
for await (const line of createInterface({ input: createReadStream(file) })) {
  if (!line.includes('"Slow query"')) continue;
  let entry;
  try { entry = JSON.parse(line); } catch { continue; }
  const at = Date.parse(entry.t.$date);
  if (at < since) continue;
  const { attr } = entry;
  if (attr.command && typeof attr.command !== 'object') continue;
  const name = attr.command ? Object.keys(attr.command)[0] : attr.type;
  if (['create', 'createIndexes', 'listIndexes', 'listCollections'].includes(name)) {
    first ??= at;
    last = at;
    const row = boot.get(name) ?? { name, n: 0, ms: 0, max: 0 };
    row.n += 1; row.ms += attr.durationMillis ?? 0; row.max = Math.max(row.max, attr.durationMillis ?? 0);
    boot.set(name, row);
    continue;
  }
  // A find of more than 101 documents is continued by getMore: one more command, counted on its find.
  const more = 'getMore' in (attr.command ?? {}) && attr.originatingCommand;
  const d = describe(more ? { ...attr, command: attr.originatingCommand } : attr);
  if (more && d) {
    const collection = attr.ns.slice(attr.ns.indexOf('.') + 1);
    const row = shapes.get([collection, d.kind, d.q, d.sort ?? '', d.limit ? 'limit' : ''].join(' | '));
    if (row) { row.more += 1; row.moreDocs = Math.max(row.moreDocs, attr.nreturned ?? 0); row.bytes = Math.max(row.bytes, attr.reslen ?? 0); }
    continue;
  }
  if (!d || !attr.ns || /\.(system|\$cmd)/.test(attr.ns) || /^(admin|config|local)\./.test(attr.ns)) continue;
  const collection = attr.ns.slice(attr.ns.indexOf('.') + 1);
  const key = [collection, d.kind, d.q, d.sort ?? '', d.limit ? 'limit' : ''].join(' | ');
  const row = shapes.get(key) ?? { collection, kind: d.kind, q: d.q, sort: d.sort, limit: d.limit, n: 0, more: 0, moreDocs: 0, plans: {}, keys: 0, docs: 0, returned: 0, sortMem: 0, bytes: 0, unprojected: 0, ms: 0 };
  row.n += 1;
  const plan = attr.planSummary ?? 'none';
  row.plans[plan] = (row.plans[plan] ?? 0) + 1;
  if ((attr.docsExamined ?? 0) >= row.docs) { row.docs = attr.docsExamined ?? 0; row.returned = attr.nreturned ?? attr.nMatched ?? attr.ndeleted ?? 0; }
  row.keys = Math.max(row.keys, attr.keysExamined ?? 0);
  if (attr.hasSortStage) row.sortMem += 1;
  if (d.kind === 'find' && !d.proj) row.unprojected += 1;
  row.bytes = Math.max(row.bytes, attr.reslen ?? 0);
  row.ms = Math.max(row.ms, attr.durationMillis ?? 0);
  shapes.set(key, row);
}

const rows = [...shapes.values()].sort((a, b) => a.collection.localeCompare(b.collection) || b.n - a.n);
const scan = (row) => Object.keys(row.plans).some((plan) => plan.includes('COLLSCAN'));
const bad = (row) => scan(row) || row.sortMem > 0 || (row.docs > 20 && row.docs > 5 * Math.max(1, row.returned) && !['aggregate', 'count'].includes(row.kind));

if (flag('boot')) {
  console.table([...boot.values()]);
  console.log(`span ${last - first} ms`);
} else if (value('unused')) {
  const used = new Set();
  for (const row of rows) for (const plan of Object.keys(row.plans)) for (const m of plan.matchAll(/(?:IXSCAN|COUNT_SCAN|DISTINCT_SCAN|EXPRESS_IXSCAN) (\{[^}]*\})/g)) used.add(`${row.collection} ${m[1].replace(/\s/g, '')}`);
  const list = JSON.parse(readFileSync(value('unused'), 'utf8'));
  const touched = new Set(rows.map((row) => row.collection));
  for (const { c, ix } of list) for (const index of ix) {
    if (index.n === '_id_') continue;
    const k = `{${Object.entries(index.k).map(([field, dir]) => `${field}:${typeof dir === 'string' ? `"${dir}"` : dir}`).join(',')}}`;
    if (!used.has(`${c} ${k}`)) console.log(`${c}  ${k}${index.u ? '  unique' : ''}${index.ttl !== undefined ? '  ttl' : ''}${index.p ? '  partial' : ''}${touched.has(c) ? '' : '  (collection never touched)'}`);
  }
} else if (flag('json')) console.log(JSON.stringify(rows, null, 1));
else for (const row of rows) {
  if (flag('bad') && !bad(row)) continue;
  const marks = [scan(row) && 'COLLSCAN', row.sortMem && 'SORT-IN-MEMORY'].filter(Boolean).join(' ');
  console.log(`${row.collection} ${row.kind} ${row.q}${row.sort ? ` sort(${row.sort})` : ''}${row.limit ? ` limit ${row.limit}` : ''}\n    n=${row.n} keys≤${row.keys} docs≤${row.docs}→${row.returned}${row.more ? ` getMore×${row.more} (+${row.moreDocs} docs)` : ''} ${marks} ${Object.entries(row.plans).map(([plan, n]) => `${plan}×${n}`).join(' ; ')}`);
}
