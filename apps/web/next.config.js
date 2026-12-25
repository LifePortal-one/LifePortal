//@ts-check

const fs = require('fs');
const path = require('path');

/**
 * LP-501: the pose reader's WebAssembly, served by this site from the installed package (its version
 * is in the name, and `lib/photo-pose.ts` asks for the same one). Copied here so that it need not be
 * kept in the repository; the model beside it is.
 */
const vision = path.join(__dirname, '../../node_modules/@mediapipe/tasks-vision');
const visionVersion = JSON.parse(fs.readFileSync(path.join(vision, 'package.json'), 'utf8')).version;
for (const kind of ['js', 'wasm']) {
  const copy = path.join(__dirname, `public/pose/vision-${visionVersion}.${kind}`);
  if (!fs.existsSync(copy)) fs.copyFileSync(path.join(vision, `wasm/vision_wasm_internal.${kind}`), copy);
}

/**
 * LP-130: `LP_NATIVE_BUILD=1` builds the copy of the app the iPhone and Android apps carry
 * (`apps/mobile`): plain files (`output: 'export'`, into `.next-native/`), no server. Files that only work
 * with a server end in `.web.ts(x)` (the CSP proxy, `/app-version`, a post's preview) and are left
 * out of it; pages with an id in their address are built once, as `_`, by a `layout.native.tsx`
 * the website never sees, and the native shell serves that template for every id
 * (docs/modules/native.md).
 */
const native = process.env.LP_NATIVE_BUILD === '1';

/**
 * Plain Next config, deliberately not wrapped in `@nx/next`'s `withNx`.
 *
 * Next 16 builds with Turbopack, which bundles the config file's transitive requires.
 * `withNx` pulls in `nx/src/adapter/ngcli-adapter`, which requires `@angular-devkit/architect`
 * — a package this workspace has no reason to install — so the build fails with ten
 * module-not-found errors. Nothing here needs `withNx`: workspace libraries resolve through
 * the `tsconfig.base.json` path aliases, which Next reads natively.
 *
 * @type {import('next').NextConfig}
 */
const nextConfig = {
  // `name.web.tsx` is the website's alone, `name.native.tsx` the native build's alone.
  pageExtensions: native ? ['native.tsx', 'native.ts', 'tsx', 'ts'] : ['web.tsx', 'web.ts', 'tsx', 'ts'],
  // Its own build folder, so it can run before the website's build in the same deploy.
  ...(native ? { output: 'export', images: { unoptimized: true }, distDir: '.next-native' } : { rewrites }),
  // LP-128: which deployment this build is. Next.js uses it to notice a newer deployment and load
  // the page in full instead of failing a navigation; `VersionGuard` compares it with the live one.
  ...(process.env.VERCEL_DEPLOYMENT_ID && !native ? { deploymentId: process.env.VERCEL_DEPLOYMENT_ID } : {}),
  // LP-526: since Next 16.5 a tap that cannot fetch its page reloads the whole site; before, the screen
  // already loaded stayed. With this it stays, and the page is fetched when the connection is back.
  // The apps have every page on the phone, so their build does not need it.
  ...(native ? {} : { experimental: { useOffline: true } }),
  env: {
    NEXT_PUBLIC_BUILD_ID: process.env.LP_BUNDLE_ID || process.env.VERCEL_DEPLOYMENT_ID || process.env.VERCEL_GIT_COMMIT_SHA || 'dev',
    NEXT_PUBLIC_NATIVE_BUILD: native ? '1' : '',
  },
  // The monorepo root, so file tracing follows imports out of `apps/web` into `libs/`.
  outputFileTracingRoot: path.join(__dirname, '../../'),
};

/** Rewrites need a server, so the native build has none. */
async function rewrites() {
  return [
    // Spec 046: a portal's address, `/@username`, is served by `/u/[username]`.
    { source: '/@:username', destination: '/u/:username' },
    // Serve the local browser and API from one development origin.
    ...(process.env.NODE_ENV === 'development'
      ? [
          {
            source: '/api/:path*',
            // API_DEV_TARGET: another API port, when 3333 is taken by a second checkout.
            destination: `${process.env.API_DEV_TARGET ?? 'http://127.0.0.1:3333/api'}/:path*`,
          },
        ]
      : []),
  ];
}

module.exports = nextConfig;
