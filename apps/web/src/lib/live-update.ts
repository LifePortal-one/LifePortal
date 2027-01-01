'use client';

import { SITE_URL } from './native-build';
import { nativePluginAvailable } from './native';
import { NativeChrome } from './native-chrome';
import { tokens } from './api';
import { signInUnderway } from './native-auth';

/**
 * LP-130: the native app's copy of the web app is replaced whole, in the background. The website's
 * deploy also publishes the copy for the apps (`scripts/build-native-bundle.mjs`):
 * `/app-bundles/latest.json` names the newest bundle, its zip, its SHA-256 and the oldest native
 * build it runs on. The app:
 *
 * 1. tells the updater it started fine (`ready()`), but only once the page has stayed up for
 *    `READY_AFTER_MS`: a bundle that crashes its page at start (2026-12-03: a missing plugin made
 *    one run out of memory, and it had said "ready" first, so it was never rolled back) never says
 *    it, and within ten seconds it is rolled back to the previous one and never fetched again
 *    (capacitor.config.ts);
 * 2. asks for `latest.json` at start and when it comes back after a while; a newer bundle this
 *    native build can run is downloaded, checked against its hash, and set for the next start;
 * 3. applies it at the next start, or when the person returns after half an hour away and is not
 *    typing (a short absence can be the camera, mid-way through a screen).
 */
export interface BundleManifest {
  id: string;
  url: string;
  sha256: string;
  /** The oldest native build (the store build number) this bundle runs on. */
  minNativeBuild: number;
}

const BUILD = process.env.NEXT_PUBLIC_BUILD_ID ?? 'dev';
const CHECK_AFTER_MS = 15 * 60 * 1000;
/** Well inside the updater's 10-second `readyTimeout`, well past the start a broken bundle dies in. */
export const READY_AFTER_MS = 4000;
const APPLY_AFTER_AWAY_MS = 30 * 60 * 1000;

/**
 * Whether the copy built into the app is newer than the one running (a downloaded copy kept from
 * before this app build). Ids start with their UTC build time (`yyyymmddhhmm-sha`), so they sort.
 * The updater only goes back to the built-in copy when the app's build number changes, which a
 * build from Xcode does not do: without this, a developer's build ran yesterday's download.
 */
export function builtInIsNewer(builtIn: string | undefined, running: string | null | undefined): boolean {
  if (!builtIn || !running || !/^\d{12}-/.test(builtIn) || !/^\d{12}-/.test(running)) return false;
  return builtIn.slice(0, 12) > running.slice(0, 12);
}

/** Whether a manifest offers something this app should fetch. Pure, for the test. */
export function wantsBundle(latest: BundleManifest | null, state: { running: string; current: string | null; next: string | null; nativeBuild: number }): boolean {
  if (!latest || !latest.id || !latest.url || !/^[0-9a-f]{64}$/.test(latest.sha256)) return false;
  if (latest.id === state.running || latest.id === state.current || latest.id === state.next) return false;
  // Never back in time: a manifest older than the copy running (say, one that came with a newer
  // app build) would be downloaded, then replaced by the built-in copy again at the next start.
  if (/^\d{12}-/.test(latest.id) && /^\d{12}-/.test(state.running) && latest.id.slice(0, 12) <= state.running.slice(0, 12)) return false;
  return Number.isFinite(state.nativeBuild) && state.nativeBuild >= latest.minNativeBuild;
}

/** What looking for a newer copy came to. `store`: the newest copy needs a newer app from the store. */
export type UpdateOutcome = 'ready' | 'newest' | 'store' | 'failed';

let started = false;
/** Set by `startLiveUpdates()`: done once this copy has told the updater that it works. */
let settled: Promise<void> | undefined;
let checking: Promise<UpdateOutcome> | undefined;
let lastCheck = 0;

/** Asks for the newest copy and, if there is one, leaves it set for the next start. */
function check(): Promise<UpdateOutcome> {
  lastCheck = Date.now();
  checking ??= fetchNewest().finally(() => (checking = undefined));
  return checking;
}

async function fetchNewest(): Promise<UpdateOutcome> {
  try {
    const [{ LiveUpdate }, { App }] = await Promise.all([import('@capawesome/capacitor-live-update'), import('@capacitor/app')]);
    const response = await fetch(`${SITE_URL}/app-bundles/latest.json`, { cache: 'no-store' });
    if (!response.ok) return 'failed';
    const latest = (await response.json()) as BundleManifest;
    const [current, next, info] = await Promise.all([LiveUpdate.getCurrentBundle(), LiveUpdate.getNextBundle(), App.getInfo()]);
    const state = { running: BUILD, current: current.bundleId, next: next.bundleId, nativeBuild: Number(info.build) };
    if (!wantsBundle(latest, state)) {
      if (next.bundleId === latest.id && current.bundleId !== latest.id && BUILD !== latest.id) return 'ready';
      return wantsBundle(latest, { ...state, nativeBuild: Infinity }) || state.nativeBuild < latest.minNativeBuild ? 'store' : 'newest';
    }
    const { bundleIds } = await LiveUpdate.getBundles();
    if (!bundleIds.includes(latest.id)) {
      await LiveUpdate.downloadBundle({ url: new URL(latest.url, SITE_URL).href, bundleId: latest.id, checksum: latest.sha256 });
    }
    await LiveUpdate.setNextBundle({ bundleId: latest.id });
    return 'ready';
  } catch {
    // No connection, or a bad download: the app keeps the copy it has and tries again later.
    return 'failed';
  }
}

/**
 * LP-594: the person opened a page this copy does not have, so the newest copy goes in now rather
 * than at the next start. Resolves only when there was nothing to go to: otherwise the app reloads
 * (at Home: the caller keeps the address).
 */
export async function updateNow(): Promise<Exclude<UpdateOutcome, 'ready'>> {
  // A copy that is replaced before it has said it works counts as broken, and is never used again.
  if (!settled) void startLiveUpdates().catch(() => undefined);
  await settled;
  const outcome = await check();
  if (outcome !== 'ready') return outcome;
  const { LiveUpdate } = await import('@capawesome/capacitor-live-update');
  await LiveUpdate.reload();
  return new Promise(() => undefined);
}

export async function startLiveUpdates(): Promise<void> {
  if (started) return;
  started = true;
  // Set before anything is awaited, so `updateNow()` can never run ahead of it.
  settled = (async () => {
    const { LiveUpdate } = await import('@capawesome/capacitor-live-update');
    await new Promise((resolve) => setTimeout(resolve, READY_AFTER_MS));
    await LiveUpdate.ready();
  })();
  await settled;
  const [{ LiveUpdate }, { App }] = await Promise.all([import('@capawesome/capacitor-live-update'), import('@capacitor/app')]);

  // A newer copy came with the app itself (a new build): it wins over an older download.
  if (nativePluginAvailable('NativeChrome')) {
    try {
      const [{ id: builtIn }, { bundleId: running }] = await Promise.all([NativeChrome.builtInBundle(), LiveUpdate.getCurrentBundle()]);
      if (builtInIsNewer(builtIn, running) && !signInUnderway()) {
        await LiveUpdate.reset();
        await LiveUpdate.reload();
        return;
      }
    } catch {
      // Carry on with the copy running.
    }
  }

  let hiddenAt: number | null = null;
  const look = async () => {
    // LP-315: signed out there is nothing to lose, so the new copy goes in at once. A fresh
    // install otherwise signed up on its store release's screens, which the server can outgrow.
    if ((await check()) === 'ready' && applyNow()) await LiveUpdate.reload().catch(() => undefined);
  };
  void look();

  void App.addListener('appStateChange', ({ isActive }) => {
    if (!isActive) {
      hiddenAt = Date.now();
      return;
    }
    const away = hiddenAt === null ? 0 : Date.now() - hiddenAt;
    hiddenAt = null;
    void (async () => {
      if ((away >= APPLY_AFTER_AWAY_MS && !typing() && !signInUnderway()) || applyNow()) {
        const next = await LiveUpdate.getNextBundle().catch(() => ({ bundleId: null }));
        if (next.bundleId) {
          await LiveUpdate.reload();
          return;
        }
      }
      if (Date.now() - lastCheck >= CHECK_AFTER_MS) await look();
    })();
  });
}

/**
 * LP-315: whether a downloaded copy may be applied right away: nobody signed in, not typing, and
 * not in the middle of a sign-in: its sheet is open over this page and answers to it (LP-510), or the
 * hand-off page (`/auth/…`) holds a one-time ticket in memory. Pure, for the test.
 */
export function applyNowAllowed(state: { signedIn: boolean; path: string; typing: boolean; signingIn: boolean }): boolean {
  return !state.signedIn && !state.signingIn && !state.typing && !state.path.startsWith('/auth/');
}

const applyNow = () => applyNowAllowed({ signedIn: tokens.present, path: window.location.pathname, typing: typing(), signingIn: signInUnderway() });

function typing(): boolean {
  const el = document.activeElement as HTMLElement | null;
  return !!el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);
}
