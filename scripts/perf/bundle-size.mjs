#!/usr/bin/env node
/**
 * LP-357: what `apps/web/src/app/layout.tsx` makes every page download, and what would be left if
 * some files were loaded later.
 *
 *   node scripts/perf/bundle-size.mjs [--entry apps/web/src/app/layout.tsx] [--cut page-library.tsx,ai-chat.tsx]
 *
 * It bundles the entry with esbuild and adds up only what is imported statically (a dynamic
 * `import()` does not count). React and Next.js are left out. The sizes rank files and packages;
 * the Next.js build splits differently, so check a change with the real build and ui-journey.mjs.
 */
import { createRequire } from 'node:module';
import { gzipSync } from 'node:zlib';

const { build } = createRequire(`${process.cwd()}/package.json`)('esbuild');
const flag = (name, fallback) => (process.argv.includes(`--${name}`) ? process.argv[process.argv.indexOf(`--${name}`) + 1] : fallback);
const entry = flag('entry', 'apps/web/src/app/layout.tsx');
const cut = flag('cut', '').split(',').filter(Boolean);
const kb = (bytes) => Math.round(bytes / 1024);

async function measure(files) {
  const later = {
    name: 'later',
    setup: (b) =>
      b.onLoad({ filter: /\.tsx?$/ }, ({ path }) =>
        files.some((file) => path.endsWith(`/${file}`)) ? { contents: 'module.exports = new Proxy({}, { get: () => () => null })', loader: 'js' } : undefined,
      ),
  };
  const result = await build({
    entryPoints: [entry],
    bundle: true,
    minify: true,
    write: false,
    metafile: true,
    format: 'esm',
    splitting: true,
    outdir: 'out',
    jsx: 'automatic',
    tsconfig: 'tsconfig.base.json',
    loader: { '.css': 'empty' },
    define: { 'process.env.NODE_ENV': '"production"' },
    external: ['next/*', 'react', 'react-dom', 'react/*'],
    plugins: [later],
    logLevel: 'error',
  });
  const { outputs } = result.metafile;
  const chunks = new Set();
  const walk = (name) => {
    if (chunks.has(name)) return;
    chunks.add(name);
    for (const each of outputs[name]?.imports ?? []) if (each.kind === 'import-statement' && !each.external) walk(each.path);
  };
  walk(Object.keys(outputs).find((name) => outputs[name].entryPoint === entry));
  const packages = {};
  const sources = {};
  let raw = 0;
  let gzip = 0;
  for (const name of chunks) {
    const file = result.outputFiles.find((each) => each.path.endsWith(`/${name.split('/').pop()}`));
    raw += file.contents.length;
    gzip += gzipSync(file.contents).length;
    for (const [source, { bytesInOutput }] of Object.entries(outputs[name].inputs)) {
      const inside = source.split('node_modules/').pop();
      const group = source.includes('node_modules/') ? inside.split('/').slice(0, inside.startsWith('@') ? 2 : 1).join('/') : source.split('/').slice(0, source.startsWith('libs/') ? 3 : 2).join('/');
      packages[group] = (packages[group] ?? 0) + bytesInOutput;
      if (!source.includes('node_modules/')) sources[source] = (sources[source] ?? 0) + bytesInOutput;
    }
  }
  return { raw, gzip, packages, sources };
}

const top = (sizes, count) =>
  Object.entries(sizes)
    .sort((a, b) => b[1] - a[1])
    .slice(0, count)
    .map(([name, bytes]) => `  ${String(kb(bytes)).padStart(5)} KB  ${name}`)
    .join('\n');

const today = await measure([]);
console.log(`${entry}: ${kb(today.raw)} KB, ${kb(today.gzip)} KB gzip\n\nPackages\n${top(today.packages, 15)}\n\nFiles\n${top(today.sources, 25)}`);
if (cut.length) {
  const left = await measure(cut);
  console.log(`\nWith ${cut.join(', ')} loaded later: ${kb(left.raw)} KB, ${kb(left.gzip)} KB gzip (${kb(today.gzip - left.gzip)} KB gzip less)`);
}
