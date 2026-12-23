'use client';

import { API_URL, request } from './api';
import { nativePlatform } from './native';
import { duringSignIn, inAppReturnPath, LpAuth, openAuthSession } from './native-auth';
import { newBinding } from './google-signin';
import { trybeStartParams } from './trybe';

/**
 * Sign in with Apple (LP-139). Everything after Apple is Google's path (issue #28): a one-time
 * code that only this browser's binding secret can trade, on the same return page, with the same
 * rules for an email that already has an account.
 *
 * - iPhone app: Apple's own sheet, over a one-time nonce the API hands out.
 * - Android app: Apple's web page in a Custom Tab, back through the app's address.
 * - Website: a full-page trip to Apple's page.
 */
export function startApple(options: { returnTo?: string } = {}): Promise<void> {
  return duringSignIn(() => start(options));
}

async function start(options: { returnTo?: string }): Promise<void> {
  const binding = await newBinding();
  const platform = nativePlatform();
  if (platform === 'ios') {
    const { nonce } = await request<{ nonce: string }>('/auth/apple/native/start', {
      method: 'POST',
      body: { binding, ...(options.returnTo ? { returnTo: options.returnTo } : {}) },
      anonymous: true,
    });
    const answer = await LpAuth.signInWithApple({ nonce });
    const { code } = await request<{ code: string }>('/auth/apple/native', { method: 'POST', body: { nonce, ...answer }, anonymous: true });
    window.location.assign(inAppReturnPath(`#code=${encodeURIComponent(code)}`));
    return;
  }
  const query = new URLSearchParams({ binding });
  if (options.returnTo) query.set('returnTo', options.returnTo);
  // LP-341: a new account keeps the creator link's code in this page's address, without consent.
  trybeStartParams(query);
  if (platform === 'android') {
    query.set('app', '1');
    window.location.assign(inAppReturnPath(await openAuthSession(`${API_URL}/auth/apple/start?${query}`)));
    return;
  }
  window.location.assign(`${API_URL}/auth/apple/start?${query}`);
}
