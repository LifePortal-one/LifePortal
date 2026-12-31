'use client';

import { registerPlugin } from '@capacitor/core';
import type { IngestTokenCreated } from '@life-portal/shared-types';
import { api, externalApiUrl } from './api';
import { nativePluginAvailable } from './native';

/**
 * LP-570: payments logged by the iPhone itself. The app's "Log payment" action (an App Intent,
 * `LpPaymentsPlugin.swift`) is run by the person's own shortcut when a notification arrives, and
 * sends its text to `POST /spending/ingest`. It signs in with an ordinary capture token, made here
 * and kept in the phone's Keychain, so there is nothing to copy and it can be revoked like any
 * other. Only the token is kept on the phone: money stays online-only, so a payment that cannot be
 * sent is not queued, and Shortcuts says it failed.
 */
export interface PaymentCapture {
  /** iOS 16 or later (App Intents). */
  supported: boolean;
  /** The token this phone holds; absent when capture is off. */
  tokenId?: string;
}

interface LpPaymentsPlugin {
  status(): Promise<PaymentCapture>;
  setToken(options: { url: string; token: string; tokenId: string }): Promise<void>;
  clear(): Promise<void>;
  openShortcuts(): Promise<void>;
}

const LpPayments = registerPlugin<LpPaymentsPlugin>('LpPayments');
const NAME = 'LpPayments';

export async function paymentCapture(): Promise<PaymentCapture> {
  if (!nativePluginAvailable(NAME)) return { supported: false };
  return LpPayments.status().catch(() => ({ supported: false }));
}

export async function startPaymentCapture(expiresAt: string): Promise<void> {
  const created = await api.post<IngestTokenCreated>('/spending/tokens', { label: 'LifePortal on iPhone', expiresAt });
  try {
    await LpPayments.setToken({ url: `${externalApiUrl()}/spending/ingest`, token: created.token, tokenId: created.id });
  } catch (error) {
    // A token nobody holds must not stay valid.
    await api.delete(`/spending/tokens/${created.id}`).catch(() => undefined);
    throw error;
  }
}

export async function stopPaymentCapture(tokenId: string): Promise<void> {
  await api.delete(`/spending/tokens/${tokenId}`);
  await LpPayments.clear();
}

/**
 * The ready-made shortcut (LP-570), shared from the owner's phone. An iCloud link is a frozen copy:
 * after changing the shortcut, share it again and put the new link here. It holds no token.
 */
export const PAYMENT_SHORTCUT_URL = 'https://www.icloud.com/shortcuts/25edc232139e45fbb32beb2d22900f03';

export const openShortcuts = () => LpPayments.openShortcuts().catch(() => undefined);

/** Sign-out: the phone forgets its token. */
export async function clearNativePayments(): Promise<void> {
  if (nativePluginAvailable(NAME)) await LpPayments.clear().catch(() => undefined);
}
