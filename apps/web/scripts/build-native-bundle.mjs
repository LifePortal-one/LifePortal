/**
 * LP-130: builds the copy of the web app that the iPhone and Android apps carry.
 *
 *   node apps/web/scripts/build-native-bundle.mjs           # for the website's deploy
 *   node apps/web/scripts/build-native-bundle.mjs --mobile  # into apps/mobile/www, for `cap sync`
 *
 * Both run `next build` with `LP_NATIVE_BUILD=1` (static files into `apps/web/.next-native`, see
 * next.config.js). The default then zips it into `public/app-bundles/<id>.zip` with
 * `public/app-bundles/latest.json` beside it, so the same Vercel deploy that publishes the website
 * publishes the bundle the apps download (`lib/live-update.ts`). The bundle is the app's code, as
 * public as the website's own scripts; it holds no data and no secret.
 */
import { execFileSync, execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipSync } from 'fflate';

const web = join(dirname(fileURLToPath(import.meta.url)), '..');
const root = join(web, '../..');
// With `output: 'export'` and its own `distDir`, Next writes the static files there.
const out = join(web, '.next-native');
const toMobile = process.argv.includes('--mobile');

const sha = (process.env.VERCEL_GIT_COMMIT_SHA || safe(() => execSync('git rev-parse HEAD', { cwd: root }).toString().trim()) || 'local').slice(0, 7);
const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12);
const id = process.env.LP_BUNDLE_ID || `${stamp}-${sha}`;
const { minNativeBuild } = JSON.parse(readFileSync(join(root, 'apps/mobile/min-native-build.json'), 'utf8'));

rmSync(out, { recursive: true, force: true });
execFileSync('npx', ['next', 'build'], {
  cwd: web,
  stdio: 'inherit',
  env: {
    ...process.env,
    LP_NATIVE_BUILD: '1',
    LP_BUNDLE_ID: id,
    // The app is not on the website's origin, so it calls the API by its full address: the API's
    // own, not the website's /api, which Vercel serves from the US before forwarding to the API in
    // Frankfurt (a detour on every request; LP-147). Bundles update live, so a move is one deploy.
    NEXT_PUBLIC_API_URL: process.env.LP_NATIVE_API_URL || 'https://api.lifeportal.one/api',
    NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL || 'https://lifeportal.one',
  },
});
if (!existsSync(join(out, 'index.html'))) throw new Error('The native build wrote no index.html');
// Not part of the app: bundles published by earlier builds, the website's service worker (the app
// has its own copy and must never register it) and the developer's meal-photo test set.
for (const extra of ['app-bundles', 'sw.js', 'meal-tests']) rmSync(join(out, extra), { recursive: true, force: true });
// LP-501: 20 MB the apps fetch from the website when first needed, not with every live update.
for (const name of existsSync(join(out, 'pose')) ? readdirSync(join(out, 'pose')) : []) if (/\.(wasm|task)$/.test(name)) rmSync(join(out, 'pose', name));
writeFileSync(join(out, 'lp-bundle.json'), JSON.stringify({ id, minNativeBuild }));

if (toMobile) {
  const www = join(root, 'apps/mobile/www');
  rmSync(www, { recursive: true, force: true });
  cpSync(out, www, { recursive: true });
  console.log(`Native bundle ${id} copied to apps/mobile/www.`);
} else {
  const files = {};
  for (const file of walk(out)) files[relative(out, file).split('\\').join('/')] = readFileSync(file);
  const zip = zipSync(files, { level: 9 });
  const target = join(web, 'public/app-bundles');
  rmSync(target, { recursive: true, force: true });
  mkdirSync(target, { recursive: true });
  writeFileSync(join(target, `${id}.zip`), zip);
  const sha256 = createHash('sha256').update(zip).digest('hex');
  writeFileSync(join(target, 'latest.json'), JSON.stringify({ id, url: `/app-bundles/${id}.zip`, sha256, minNativeBuild }));
  console.log(`Native bundle ${id}: ${(zip.length / 1e6).toFixed(1)} MB, sha256 ${sha256}.`);
}

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* walk(path);
    else yield path;
  }
}

function safe(run) {
  try {
    return run();
  } catch {
    return '';
  }
}
