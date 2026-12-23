'use client';

import { goBack } from '../lib/screen-nav';

import { useEffect } from 'react';
import { onNativePushTap } from '../lib/native-push';
import { usePathname, useRouter } from 'next/navigation';
import { inAppPath } from '../lib/app-links';
import { googleBinding } from '../lib/google-signin';
import { orphanedReturnPath } from '../lib/native-auth';
import { nativePlatform } from '../lib/native';
import { NATIVE_BUILD, SITE_URL } from '../lib/native-build';
import { startLiveUpdates } from '../lib/live-update';
import { startTextScale } from '../lib/text-scale';
import { startKeyboardReveal } from '../lib/keyboard-reveal';
import { requestWidgetLog, startWidgetSync } from '../lib/native-widgets';
import { requestWidgetStart, widgetStartFrom } from '../lib/training-workout';

/**
 * LP-70: inside the native app, marks the page (`<html data-native="ios|android">`, for styles;
 * on any Android also `data-os="android"`, LP-148
 * that differ there) and takes the launch screen away as soon as the app has drawn, instead of
 * after the shell's fixed fallback time, and starts the bundle updates (LP-130). Does nothing in a
 * browser.
 */
export function NativeShell() {
  const router = useRouter();
  // LP-141: a lifeportal.one link opened from another app (Messages, a browser, a notification)
  // arrives here; it opens its screen inside the app. The launch link too, when the link started it.
  useEffect(() => {
    if (!nativePlatform()) return;
    const open = (address: string | undefined) => {
      const signIn = orphanedReturnPath(address, googleBinding());
      if (signIn) {
        window.location.assign(signIn);
        return;
      }
      const path = address ? inAppPath(address, SITE_URL) : null;
      if (path) openWidgetPath(router, path);
    };
    let removed = false;
    let remove: (() => Promise<void>) | undefined;
    void import('@capacitor/app')
      .then(async ({ App }) => {
        // The launch link stays the same for the app's life: a reload of the page (a live update)
        // must not open it again, or a widget's Start would start another workout.
        const launch = (await App.getLaunchUrl())?.url;
        let seen: string | null = null;
        try {
          seen = sessionStorage.getItem('lp.launchUrl');
          if (launch) sessionStorage.setItem('lp.launchUrl', launch);
        } catch {
          // No storage: open it, as before.
        }
        if (launch !== seen) open(launch);
        return App.addListener('appUrlOpen', ({ url }) => open(url));
      })
      .then((handle) => {
        if (removed) void handle.remove();
        else remove = () => handle.remove();
      })
      .catch(() => undefined);
    return () => {
      removed = true;
      void remove?.();
    };
  }, [router]);

  // LP-143: the home-screen and lock-screen widgets are kept up to date while the app runs.
  useEffect(() => startWidgetSync((path) => openWidgetPath(router, path)), [router]);

  // LP-134: a tapped notification in the Android app opens its screen.
  useEffect(() => onNativePushTap((path) => router.push(path)), [router]);

  // LP-152: the phone's text size, on iPhone (app and Safari) and in the Android app.
  useEffect(() => startTextScale(), []);
  // In the apps, a field the keyboard would cover is scrolled above it.
  useEffect(() => (nativePlatform() ? startKeyboardReveal() : undefined), []);

  useEffect(() => {
    // LP-148: Android (app or browser) draws glass over a wallpaper differently (global.css).
    if (/Android/i.test(navigator.userAgent)) document.documentElement.dataset['os'] = 'android';
    const platform = nativePlatform();
    if (!platform) return;
    document.documentElement.dataset['native'] = platform;
    void import('@capacitor/splash-screen').then(({ SplashScreen }) => SplashScreen.hide({ fadeOutDuration: 150 })).catch(() => undefined);
    // LP-130: only the copy the app carries updates itself; a build that opens the website does not.
    if (NATIVE_BUILD) void startLiveUpdates().catch(() => undefined);
    // LP-140: no "‹ › Done" bar above the iPhone keyboard; the keyboard's own swipe closes it.
    if (platform === 'ios') {
      void import('@capacitor/keyboard').then(({ Keyboard }) => Keyboard.setAccessoryBarVisible({ isVisible: false })).catch(() => undefined);
    }
    // LP-140: Android's back button (and back gesture) closes the dialog on top, else goes back
    // the way the shell's arrow does, and at the start of the history leaves the app in the
    // background (as Android apps do) instead of closing it.
    let removed = false;
    let remove: (() => Promise<void>) | undefined;
    if (platform === 'android') {
      void import('@capacitor/app')
        .then(({ App }) =>
          App.addListener('backButton', ({ canGoBack }) => androidBack(canGoBack, () => void App.minimizeApp())),
        )
        .then((handle) => {
          if (removed) void handle.remove();
          else remove = () => handle.remove();
        })
        .catch(() => undefined);
    }
    return () => {
      removed = true;
      void remove?.();
    };
  }, []);
  // LP-129: predictive back. On Home with no dialog open, Android handles back itself (it shows
  // the back-to-home preview and puts the app in the background); everywhere else the app does.
  const pathname = usePathname();
  useEffect(() => {
    if (nativePlatform() !== 'android') return;
    let last: boolean | undefined;
    const update = () => {
      const handled = pathname !== '/' || !!document.querySelector('[aria-modal="true"]');
      if (handled === last) return;
      last = handled;
      void import('@capacitor/app').then(({ App }) => App.toggleBackButtonHandler({ enabled: handled })).catch(() => undefined);
    };
    update();
    // A dialog opening or closing changes who handles back.
    const watch = new MutationObserver(update);
    watch.observe(document.body, { childList: true });
    return () => watch.disconnect();
  }, [pathname]);
  return null;
}

/**
 * LP-140: one press of Android's back. A dialog (every one is `aria-modal`, `Modal` and
 * `FolderSheet` alike) is closed the way Escape closes it, so only the top one goes; otherwise the
 * history goes back one step, a `popstate` like the shell's arrow; with nothing behind, `leave`.
 */
export function androidBack(canGoBack: boolean, leave: () => void): void {
  if (document.querySelector('[aria-modal="true"]')) {
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    return;
  }
  // LP-263: sliding, like the shell's arrow.
  if (canGoBack && window.history.length > 1) goBack();
  else leave();
}

/**
 * Opens one of the app's screens. LP-143: the widgets' Start and + open screens that are already
 * mounted (tabs never unmount), so those are told as well.
 */
function openWidgetPath(router: { push: (path: string) => void }, path: string) {
  const query = path.includes('?') ? path.slice(path.indexOf('?')) : '';
  const start = path.startsWith('/training?') ? widgetStartFrom(query) : null;
  if (start) {
    router.push('/training');
    requestWidgetStart(start);
    return;
  }
  if (path.startsWith('/nutrition?') && new URLSearchParams(query).get('log') === '1') {
    router.push('/nutrition');
    requestWidgetLog();
    return;
  }
  router.push(path);
}
