'use client';

import { registerPlugin } from '@capacitor/core';
import { nativePlatform } from './native';

/**
 * LP-139: sign-in pages the app's web view may not show (Google refuses web views) open in the
 * system's secure browser: on iPhone an authentication sheet (`LpAuthPlugin.swift`), on Android a
 * Custom Tab. Either ends when the page sends the browser to `one.lifeportal.app://auth/…`, and
 * that address comes back here. What it carries is a one-time code that only this web view's
 * binding secret can trade, as on the website.
 */
export const APP_SCHEME = 'one.lifeportal.app';

export interface LpAuthPlugin {
  signInWithApple(options: { nonce: string }): Promise<{ identityToken: string; authorizationCode?: string; name?: string }>;
  openAuthSession(options: { url: string; scheme: string }): Promise<{ url: string }>;
}

export const LpAuth = registerPlugin<LpAuthPlugin>('LpAuth');

/**
 * Whether this app build carries the sign-in sheets (an older build running a newer bundle does
 * not). `true` in a browser, which needs none.
 */
export function nativeAuthAvailable(): boolean {
  const platform = nativePlatform();
  if (!platform) return true;
  const capacitor = (window as Window & { Capacitor?: { isPluginAvailable?: (name: string) => boolean } }).Capacitor;
  return Boolean(capacitor?.isPluginAvailable?.(platform === 'ios' ? 'LpAuth' : 'Browser'));
}

export class AuthCancelled extends Error {
  constructor() {
    super('Sign-in was cancelled.');
    this.name = 'AuthCancelled';
  }
}

let underway = false;

/**
 * LP-510: whether a sign-in sheet is open (or has just answered). Its answer comes back to this very
 * page, so nothing may restart the page meanwhile: a live update did, the answer arrived with nobody
 * waiting for it, and the person was left signed out with no message.
 */
export const signInUnderway = () => underway;

/** Runs a sign-in. On success it stays "underway": the page is about to be replaced by the return page. */
export async function duringSignIn<T>(run: () => Promise<T>): Promise<T> {
  underway = true;
  try {
    return await run();
  } catch (error) {
    underway = false;
    throw error;
  }
}

/** Whether a failed sign-in was the person closing the sheet, which needs no message. */
export const wasCancelled = (error: unknown) => error instanceof AuthCancelled || (error as { code?: string } | null)?.code === 'cancelled';

/** Opens `url` in the secure browser and resolves the `one.lifeportal.app://` address it ends on. */
export async function openAuthSession(url: string): Promise<string> {
  const platform = nativePlatform();
  if (platform === 'ios') {
    try {
      return (await LpAuth.openAuthSession({ url, scheme: APP_SCHEME })).url;
    } catch (error) {
      if ((error as { code?: string }).code === 'cancelled') throw new AuthCancelled();
      throw error;
    }
  }
  const [{ App }, { Browser }] = await Promise.all([import('@capacitor/app'), import('@capacitor/browser')]);
  return new Promise<string>((resolve, reject) => {
    let done = false;
    const handles: { remove: () => Promise<void> }[] = [];
    const finish = (run: () => void) => {
      if (done) return;
      done = true;
      for (const handle of handles) void handle.remove();
      run();
    };
    void App.addListener('appUrlOpen', ({ url: opened }) => {
      if (!opened.startsWith(`${APP_SCHEME}://auth`)) return;
      finish(() => resolve(opened));
      void Browser.close().catch(() => undefined);
    }).then((handle) => handles.push(handle));
    // The tab closed by hand. The return address can arrive just after, so wait a moment.
    void Browser.addListener('browserFinished', () => {
      setTimeout(() => finish(() => reject(new AuthCancelled())), 800);
    }).then((handle) => handles.push(handle));
    Browser.open({ url }).catch((error: unknown) => finish(() => reject(error)));
  });
}

/**
 * The in-app page an `one.lifeportal.app://auth/google#…` address stands for. The query makes it a new
 * page load every time: from "Try again" on that same page, a new fragment alone loads nothing.
 */
export function inAppReturnPath(address: string): string {
  const hash = address.includes('#') ? address.slice(address.indexOf('#')) : '';
  return `/auth/google?at=${Date.now()}${hash}`;
}

/**
 * LP-510: a sign-in answer that arrived with nobody waiting (Android ended the app, or its page
 * restarted, while the browser was open): the page to finish it on, else `null`. Only while this
 * device still keeps the secret of a sign-in it started; without it the code is useless anyway.
 */
export function orphanedReturnPath(address: string | undefined, binding: string | null): string | null {
  if (!address?.startsWith(`${APP_SCHEME}://auth`) || !binding || underway) return null;
  return inAppReturnPath(address);
}
