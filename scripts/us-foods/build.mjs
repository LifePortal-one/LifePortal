/**
 * LP-528: turns USDA's Branded Foods download (one JSON file of several gigabytes, on stdin) into
 * the small list the server loads: one line of JSON per barcode, gzipped, and a manifest.
 *
 *   unzip -p branded.zip | node scripts/us-foods/build.mjs <date> <out folder>
 *
 * Needs no install: Node runs the shared TypeScript file as it is.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { usPackagedFood } from '../../libs/shared/domain/src/lib/packaged-foods.ts';

/** Fewer than this and the download changed shape: publish nothing. */
const LEAST = Number(process.env.US_FOODS_LEAST ?? 250_000);
const [date, out] = process.argv.slice(2);
if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '') || !out) throw new Error('Usage: build.mjs <YYYY-MM-DD> <out folder>');

/** Each object inside the file's one top-level array, without holding the file. */
async function* foods(stream) {
  let depth = 0;
  let inString = false;
  let escaped = false;
  let pieces = [];
  for await (const chunk of stream) {
    let start = depth >= 2 ? 0 : -1;
    for (let index = 0; index < chunk.length; index += 1) {
      const byte = chunk[index];
      if (inString) {
        if (escaped) escaped = false;
        else if (byte === 0x5c) escaped = true;
        else if (byte === 0x22) inString = false;
      } else if (byte === 0x22) inString = true;
      else if (byte === 0x7b) {
        depth += 1;
        if (depth === 2) start = index;
      } else if (byte === 0x7d) {
        depth -= 1;
        if (depth === 1) {
          pieces.push(chunk.subarray(start, index + 1));
          yield JSON.parse(Buffer.concat(pieces).toString('utf8'));
          pieces = [];
          start = -1;
        }
      }
    }
    if (start >= 0) pieces.push(chunk.subarray(start));
  }
}

const count = { products: 0, kept: 0, older: 0, millilitres: 0, noServing: 0 };
const leftOut = {};
const countries = {};
const kept = new Map();
for await (const food of foods(process.stdin)) {
  count.products += 1;
  countries[food.marketCountry ?? 'unknown'] = (countries[food.marketCountry ?? 'unknown'] ?? 0) + 1;
  const row = usPackagedFood(food);
  if (typeof row === 'string') {
    leftOut[row] = (leftOut[row] ?? 0) + 1;
    continue;
  }
  // The same barcode comes once for each time its label changed. The US label wins, then the newest.
  const us = !food.marketCountry || food.marketCountry === 'United States' ? 1 : 0;
  const at = Math.max(Date.parse(food.modifiedDate) || 0, Date.parse(food.publicationDate) || 0);
  const rank = [us, at, food.fdcId];
  const before = kept.get(row.code);
  if (before) {
    count.older += 1;
    const newer = rank.map((value, index) => value - before.rank[index]).find((difference) => difference !== 0) ?? 0;
    if (newer <= 0) continue;
  }
  kept.set(row.code, { rank, line: JSON.stringify(row), ml: row.unit === 'ml', serving: row.servingSize != null });
}
const rows = [...kept.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([, row]) => row);
count.kept = rows.length;
count.millilitres = rows.filter((row) => row.ml).length;
count.noServing = rows.filter((row) => !row.serving).length;
console.log(JSON.stringify({ date, count, leftOut, countries }, null, 2));
for (const row of rows.filter((_, index) => index % Math.max(1, Math.floor(rows.length / 12)) === 0)) console.log(row.line);
if (rows.length < LEAST) throw new Error(`Only ${rows.length} products: the download changed. Nothing is published.`);

mkdirSync(out, { recursive: true });
const file = `us-foods-${date}.ndjson.gz`;
const packed = gzipSync(rows.map((row) => row.line).join('\n') + '\n', { level: 9 });
writeFileSync(join(out, file), packed);
writeFileSync(join(out, 'manifest.json'), JSON.stringify({ date, count: rows.length, file, sha256: createHash('sha256').update(packed).digest('hex') }) + '\n');
console.log(`${file}: ${(packed.length / 1e6).toFixed(1)} MB`);
