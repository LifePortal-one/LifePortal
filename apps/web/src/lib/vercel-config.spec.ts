import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Issue #29: Vercel reads `vercel.json` only from the project's Root Directory. Production builds
 * with Root Directory `apps/web`, so the `/api` proxy route must be in `apps/web/vercel.json`; the
 * repo-root copy serves a project rooted at the repository. Exactly one is read, so they must not
 * drift apart.
 */
const read = (path: string) => JSON.parse(readFileSync(join(__dirname, path), 'utf8'));
const web = read('../../vercel.json');
const root = read('../../../../vercel.json');

describe('vercel.json', () => {
  it('has the same /api route at the repo root and in apps/web', () => {
    expect(web.routes).toEqual(root.routes);
  });

  it('forwards /api to the API with the proxy secret from the environment', () => {
    const [route] = web.routes;
    expect(route.src).toBe('^/api/(.*)$');
    expect(route.dest).toMatch(/^https:\/\/[^/]+\/api\/\$1$/);
    expect(route.transforms).toEqual([
      expect.objectContaining({ type: 'request.headers', op: 'set', target: { key: 'x-lp-proxy' }, args: '$LP_PROXY_SECRET', env: ['LP_PROXY_SECRET'] }),
    ]);
  });

  it('installs from the root lockfile and builds the native apps\' bundle before the website', () => {
    // Without this, Vercel installs nothing in apps/web (it has no package.json) and every
    // dependency comes from the build cache; a build without the cache fails with NEXT_NO_VERSION.
    expect(Object.keys(web).sort()).toEqual(['$schema', 'buildCommand', 'git', 'installCommand', 'regions', 'routes']);
    // LP-441: a page is made in the region nearer its reader: Washington, beside the API, or Frankfurt.
    expect(web.regions).toEqual(['iad1', 'fra1']);
    // LP-130: the bundle lands in public/, so the website's own build publishes it.
    expect(web.buildCommand).toBe('node scripts/build-native-bundle.mjs && npx next build');
    expect(web.installCommand).toMatch(/^cd \.\.\/\.\. && npm ci\b/);
  });

  it('LP-130: serves the bundle manifest fresh and to the apps\' origin, and bundles as immutable', () => {
    const latest = web.routes.find((route: { src: string }) => route.src === '^/app-bundles/latest\\.json$');
    expect(latest).toMatchObject({ continue: true, headers: { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' } });
    const zip = web.routes.find((route: { src: string }) => route.src === '^/app-bundles/[^/]+\\.zip$');
    expect(zip.headers['Cache-Control']).toContain('immutable');
  });

  it("does not deploy Claude's session branches, in both copies", () => {
    expect(web.git).toEqual({ deploymentEnabled: { 'claude/**': false } });
    expect(root.git).toEqual(web.git);
  });
});
