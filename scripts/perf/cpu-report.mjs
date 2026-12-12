#!/usr/bin/env node
/**
 * LP-357: where the API's CPU goes, from a V8 profile (`node --cpu-prof`).
 *
 *   node scripts/perf/cpu-report.mjs <file.cpuprofile> [--from 0.3] [--top 25]
 *
 * `--from` skips that fraction of the profile's time (start-up). Prints self time by package
 * (idle and GC apart) and the functions with the most self time.
 */
import { readFileSync } from 'node:fs';
const args = process.argv.slice(2);
const opt = (name, fallback) => Number(args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : fallback);
const profile = JSON.parse(readFileSync(args[0], 'utf8'));
const nodes = new Map(profile.nodes.map((node) => [node.id, node]));
const start = profile.startTime + (profile.endTime - profile.startTime) * opt('from', 0);
const self = new Map();
let at = profile.startTime;
for (let i = 0; i < profile.samples.length; i += 1) {
  at += profile.timeDeltas[i];
  if (at >= start) self.set(profile.samples[i], (self.get(profile.samples[i]) ?? 0) + (profile.timeDeltas[i + 1] ?? 0));
}
const where = (frame) => {
  const { url, functionName } = frame;
  if (functionName === '(garbage collector)') return 'GC';
  if (functionName === '(idle)') return 'idle';
  if (functionName === '(program)') return 'native/program';
  const pkg = /node_modules\/((?:@[^/]+\/)?[^/]+)(?!.*node_modules)/.exec(url)?.[1];
  if (pkg) return pkg;
  if (url.startsWith('node:')) return `node:${url.slice(5).split('/').slice(0, 2).join('/')}`;
  if (url.includes('main.js') || url.includes('webpack')) return 'app';
  return url ? 'other' : 'builtin';
};
const packages = new Map();
const functions = new Map();
let busy = 0;
for (const [id, us] of self) {
  const frame = nodes.get(id).callFrame;
  const pkg = where(frame);
  packages.set(pkg, (packages.get(pkg) ?? 0) + us);
  if (pkg === 'idle') continue;
  busy += us;
  const name = `${pkg}  ${frame.functionName || '(anonymous)'}  ${frame.url.split('/').slice(-2).join('/')}:${frame.lineNumber + 1}`;
  functions.set(name, (functions.get(name) ?? 0) + us);
}
const print = (map, n) => [...map].sort((a, b) => b[1] - a[1]).slice(0, n).forEach(([name, us]) => console.log(`${((100 * us) / busy).toFixed(1).padStart(5)}%  ${(us / 1000).toFixed(0).padStart(6)} ms  ${name}`));
console.log(`busy ${(busy / 1000).toFixed(0)} ms, idle ${((packages.get('idle') ?? 0) / 1000).toFixed(0)} ms`);
packages.delete('idle');
print(packages, 18);
console.log();
print(functions, opt('top', 25));
