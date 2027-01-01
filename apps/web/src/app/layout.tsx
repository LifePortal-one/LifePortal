import { ShareIn } from '../components/share-in';
import { APP_NAME } from '../lib/brand';
import './global.css';
import type { Metadata, Viewport } from 'next';
import { headers } from 'next/headers';
import type { ReactNode } from 'react';
import { themeBootScript } from '@life-portal/shared-domain';
import { ErrorWatch } from '../components/error-watch';
import { ThemeLoader } from '../components/theme-loader';
import { ThemeSync } from '../components/theme-preference';
import { AuthProvider } from '../lib/auth-context';
import { PortalShell } from '../components/app-shell';
import { ConsentBanner } from '../components/consent-banner';
import { TrybePixel } from '../components/trybe-pixel';
import { VisitCounter } from '../components/visit-counter';
import { ServiceWorkerRegistration } from '../components/service-worker';
import { NativeShell } from '../components/native-shell';
import { MissingPage } from '../components/missing-page';
import { AppLockScreen } from '../components/app-lock';
import { NATIVE_BUILD } from '../lib/native-build';
import { NavigationWatch, VersionGuard } from '../components/version-guard';

export const metadata: Metadata = {
  title: APP_NAME,
  description: 'Debts, cash flow, assets, work, plans and food in one place.',
  applicationName: APP_NAME,
  // Private dashboard: keep it out of search results even if the URL leaks.
  robots: { index: false, follow: false },
  icons: {
    icon: [
      { url: '/icon.svg', type: 'image/svg+xml' },
      { url: '/favicon-32.png', sizes: '32x32', type: 'image/png' },
      { url: '/favicon.ico', sizes: '16x16 32x32 48x48' },
    ],
    apple: [{ url: '/apple-touch-icon.png', sizes: '180x180' }],
  },
  appleWebApp: {
    capable: true,
    title: APP_NAME,
    // `black-translucent` lets the app paint under the status bar; the safe-area padding in
    // global.css is what keeps the header out from under the clock.
    statusBarStyle: 'black-translucent',
  },
  formatDetection: {
    telephone: false,
    date: false,
    address: false,
    email: false,
  },
};

export const viewport: Viewport = {
  // Android's status bar is this colour (it cannot show the page under it). One per scheme, so the
  // first paint is already right; `ThemeSync` then sets both to the theme actually in use.
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f5f7fa' },
    { media: '(prefers-color-scheme: dark)', color: '#0c0e14' },
  ],
  width: 'device-width',
  initialScale: 1,
  // Zoom is locked off. Installed on a phone this is an app, not a page: a stray pinch left the
  // header scrolled off-centre with no chrome to reset it, and iOS zoomed in on its own every time
  // a sub-16px input took focus. `.field` is 16px on coarse pointers so nothing needs zooming to
  // read, and `touch-action: pan-x pan-y` on the body covers the browsers that ignore these two.
  // See docs/DECISIONS.md.
  maximumScale: 1,
  userScalable: false,
  viewportFit: 'cover',
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Issue #33: the per-request nonce from `proxy.ts`. Reading it renders every page on request.
  // LP-130: the native apps' copy has no server and no per-request nonce (its policy is fixed).
  const nonce = NATIVE_BUILD ? undefined : ((await headers()).get('x-nonce') ?? undefined);
  return (
    // LP-265: the native apps' copy is marked from the start, so the desktop layout (`desk:`) never
    // applies inside them, not even for a frame on an iPad.
    <html lang="en" suppressHydrationWarning {...(process.env.NEXT_PUBLIC_NATIVE_BUILD ? { 'data-app': '' } : {})}>
      <head>
        {/* Resolve the saved preference before the first paint. No user data is interpolated. */}
        <script
          nonce={nonce}
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var p=localStorage.getItem('lp.theme.v1');document.documentElement.dataset.theme=p==='light'||p==='dark'?p:matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'}catch(e){}})()`,
          }}
        />
        {/* Spec 037: the kept colour theme, before the first paint. Values are re-checked. */}
        <script nonce={nonce} dangerouslySetInnerHTML={{ __html: themeBootScript() }} />
      </head>
      <body>
        <ThemeSync />
        <VisitCounter />
        <AuthProvider>
          <ThemeLoader />
          <ErrorWatch />
          <PortalShell>{children}</PortalShell>
          {/* LP-290: the cookie choice, on the public website pages only (never in the apps). */}
          <ConsentBanner />
          {/* LP-287: Trybe's attribution pixel, only after that choice, public pages, signed out. */}
          <TrybePixel />
          {/* LP-151: photos shared to the app from another app. */}
          <ShareIn />
        </AuthProvider>
        <ServiceWorkerRegistration />
        <NativeShell />
        {NATIVE_BUILD && <MissingPage />}
        <AppLockScreen />
        <VersionGuard />
        <NavigationWatch />
      </body>
    </html>
  );
}
