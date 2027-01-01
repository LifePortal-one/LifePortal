'use client';

import { useCallback, useContext, useEffect, useState } from 'react';
import useSWR, { mutate as globalMutate, type SWRConfiguration } from 'swr';
import type { Currency, UserSettings } from '@life-portal/shared-types';
import { ApiError, NetworkError } from './api';
import { getWithOfflineCopy, offlineReadKey } from './offline/reads';
import { loadErrorKind, retriesOnItsOwn, retryDelayMs } from './load-error';
import { isRefreshScopeActive, keepsItself, markSkipped, onScreen, type OnReturn, readOnScreen, RefreshScope, registerRefreshKey } from './refresh-scope';
import { mutate } from './mutate';
import { nativePlatform } from './native';
import { seenReadKey } from './offline/seen-reads';
import { waitForOfflineCache } from './offline/runtime';
import { isDeviceCopy } from './offline/device-copies';
import { isFresh, noteAnswer } from './fresh-for';

export type ApiOptions<T> = SWRConfiguration<T> & {
  onReturn?: OnReturn;
  /**
   * LP-427: for a sheet opened over a screen: what that screen is showing is used as it is, and only
   * something else (another day) is read. The screen behind keeps it up to date for both.
   */
  asShown?: boolean;
};

/**
 * SWR bound to the API client.
 *
 * `revalidateOnFocus` is off: this dashboard's data changes when the user changes it, not
 * behind their back, and refetching everything on every tab switch would burn the Finnhub
 * rate limit for no benefit.
 */
export function useApi<T>(path: string | null, options?: ApiOptions<T>) {
  const { onReturn, asShown, ...config } = options ?? {};
  // Which tab reads it, so pull-to-refresh leaves the tabs out of sight alone.
  const scope = useContext(RefreshScope);
  useEffect(() => (path ? registerRefreshKey(scope, path, onReturn) : undefined), [scope, path, onReturn]);
  // Spec 028: the reads offline screens need are kept on the device (`offline/reads.ts`).
  const read = async (key: string) => {
    const answer = answerOf(await getWithOfflineCopy<T>(key));
    // A copy kept on the device is no answer: the next chance to ask is taken.
    if (!isDeviceCopy(key)) noteAnswer(key);
    return answer;
  };
  const result = useSWR<T>(path, read, {
    revalidateOnFocus: false,
    shouldRetryOnError: false,
    ...config,
    // LP-156: a tab out of sight stays mounted; its reads do not refresh on their own (the server
    // was answering five tabs' polling at once). It reads again when it opens (`tab-host.tsx`).
    // So for a hidden tab: no timers and no focus reads, and no second read of what is known.
    isVisible: () => isRefreshScopeActive(scope) && document.visibilityState !== 'hidden',
    revalidateIfStale: isRefreshScopeActive(scope) && (config.revalidateIfStale ?? true) && !(path && (isFresh(path) || (asShown && readOnScreen(path)))),
    // LP-364: SWR asks only the component that read a key first to read it again, and that one may
    // be in a hidden tab while the screen in front shows the same thing: a like on a post opened
    // from Home never showed. So it answers when the key is on screen anywhere. SWR calls this on
    // every render, so it must do nothing else; `mutate.ts` remembers what was asked for.
    isPaused: () => (config.isPaused?.() ?? false) || !(isRefreshScopeActive(scope) || (!!path && readOnScreen(path))),
  });
  // LP-137: in the app, a screen seen before draws its kept copy at once while the fresh answer is
  // on its way (and is replaced when it arrives), instead of a spinner.
  // LP-324: a fresh answer replaces the copy kept in memory, so a screen drawn again before the
  // next answer starts from this one and not from what was kept when the app opened.
  useEffect(() => {
    if (path && result.data !== undefined) rememberKept(path, result.data);
  }, [path, result.data]);
  const kept = useKeptCopy<T>(result.data === undefined && !result.error ? path : null);
  if (result.data !== undefined || kept === undefined) return result;
  return { ...result, data: kept, isLoading: false };
}

/**
 * LP-324: what SWR stores for an answer. An empty answer (204: no open workout) is `null`, never
 * `undefined`, which SWR and `useApi` read as "not answered yet" and then draw the copy kept on
 * the device: a finished workout came back as open, and the sets logged since went missing.
 */
export function answerOf<T>(data: T | undefined): T {
  return (data === undefined ? null : data) as T;
}

/** Kept copies already read this session, so a screen shown again draws them in its first frame. */
const keptInMemory = new Map<string, unknown>();

function rememberKept(path: string, value: unknown) {
  const key = nativePlatform() ? (offlineReadKey(path) ?? seenReadKey(path)) : undefined;
  if (!key) return;
  if (value === null) keptInMemory.delete(key);
  else keptInMemory.set(key, value);
}

function useKeptCopy<T>(path: string | null): T | undefined {
  const key = path && nativePlatform() ? (offlineReadKey(path) ?? seenReadKey(path)) : undefined;
  const [kept, setKept] = useState<{ key: string; value: T } | undefined>(() =>
    key && keptInMemory.has(key) ? { key, value: keptInMemory.get(key) as T } : undefined,
  );
  useEffect(() => {
    if (!key || keptInMemory.has(key)) return;
    let live = true;
    void waitForOfflineCache()
      .then((cache) => cache?.get<T>(key))
      .then((value) => {
        if (value === undefined || value === null) return;
        keptInMemory.set(key, value);
        if (live) setKept({ key, value });
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [key]);
  if (!key) return undefined;
  if (kept?.key === key) return kept.value;
  return keptInMemory.has(key) ? (keptInMemory.get(key) as T) : undefined;
}

/**
 * A read kept on this phone (the app only, LP-137), for a screen that fetches outside `useApi`:
 * synchronously when it was already read this session, else from the device. Undefined on the
 * website or when nothing is kept.
 */
export function keptCopyNow<T>(path: string): T | undefined {
  const key = nativePlatform() ? (offlineReadKey(path) ?? seenReadKey(path)) : undefined;
  return key && keptInMemory.has(key) ? (keptInMemory.get(key) as T) : undefined;
}

export async function loadKeptCopy<T>(path: string): Promise<T | undefined> {
  const key = nativePlatform() ? (offlineReadKey(path) ?? seenReadKey(path)) : undefined;
  if (!key) return undefined;
  if (keptInMemory.has(key)) return keptInMemory.get(key) as T;
  const value = await waitForOfflineCache()
    .then((cache) => cache?.get<T>(key))
    .catch(() => undefined);
  if (value === undefined || value === null) return undefined;
  keptInMemory.set(key, value);
  return value;
}

/** Sign-out: nothing kept for the last account stays in memory. */
export function forgetKeptInMemory() {
  keptInMemory.clear();
}

/**
 * Issue #34: for a screen that must come back on its own after a failed read (Home, the shell).
 * Reads again when the app becomes visible or the network returns, and retries a dropped request
 * or a 5xx with backoff while visible. A 4xx, an ended session or being offline are not retried:
 * the next attempt would answer the same, and coming back online reads again anyway.
 */
export const RECOVERS: SWRConfiguration = {
  revalidateOnFocus: true,
  revalidateOnReconnect: true,
  shouldRetryOnError: true,
  onErrorRetry: (error, _key, _config, revalidate, { retryCount }) => {
    if (!retriesOnItsOwn(loadErrorKind(error))) return;
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    const delay = retryDelayMs(retryCount);
    if (delay === undefined) return;
    setTimeout(() => void revalidate({ retryCount }), delay);
  },
};

/**
 * The currency a new record should default to.
 *
 * Records are stored in the currency they were entered in, so a form has to pick a starting
 * point; the user's display currency is the one they are thinking in. SWR dedupes the request,
 * so a page with six forms still fetches settings once.
 */
export function useDefaultCurrency(): Currency {
  const { data } = useApi<UserSettings>('/settings');
  return (data?.displayCurrency as Currency) ?? 'GEL';
}

/**
 * Refetches what is on screen — the pull-to-refresh gesture's one job.
 *
 * Broader than `revalidateLinked` on purpose: the gesture is the owner saying "show me what is
 * true now" about the whole page, spending and settings included, not about a write's ripple.
 * But only the page in front of them: the other tabs stay mounted out of sight, and refetching
 * them too made every pull wait for the slowest read in the app. They refresh when opened.
 */
export function refreshAll(): Promise<unknown> {
  return globalMutate((key) => {
    if (typeof key !== 'string') return true;
    // LP-373: a feed card's counts come with the feed this same pull refreshes.
    if (keepsItself(key)) return false;
    if (onScreen(key)) return true;
    markSkipped(key);
    return false;
  });
}

/**
 * Live updates: refetches the reads under `prefix` that are on screen now, and marks the rest to
 * read again when their tab opens (a hidden tab's reads are paused, `useApi`).
 */
export function revalidateLive(prefix: string | RegExp): Promise<unknown> {
  return globalMutate((key) => {
    if (typeof key !== 'string' || !(typeof prefix === 'string' ? key.startsWith(prefix) : prefix.test(key))) return false;
    if (onScreen(key)) return true;
    markSkipped(key);
    return false;
  });
}

/**
 * Refetches every query whose key starts with `prefix`; those only a hidden tab reads are read when
 * it opens (`useApi`). One prefix over many cards (`/posts`) leaves the hidden cards' counts alone.
 */
export function revalidate(prefix: string): Promise<unknown> {
  return mutate(
    (key) => typeof key === 'string' && key.startsWith(prefix) && (key === prefix || readOnScreen(key) || !keepsItself(key)),
  );
}

/**
 * Refetches everything that a write could plausibly have changed.
 *
 * Cross-widget links mean a single edit ripples: changing the monthly repayment alters the
 * loan scenarios, the cash projection *and* the dashboard. Rather than track that graph,
 * writes revalidate the affected roots — cheap, and impossible to get subtly wrong.
 */
export function revalidateLinked(): Promise<unknown> {
  return mutate(
    (key) =>
      typeof key === 'string' &&
      [
        '/dashboard',
        '/loans',
        '/cashflow',
        '/spending',
        '/money',
        '/items',
        '/stocks',
        '/personal',
        '/wishlist',
        '/boards',
        '/nutrition',
      ].some((root) => key.startsWith(root)),
  );
}

/**
 * Wraps a write so components get `pending` and `error` without repeating try/catch.
 * Re-throws nothing: callers check `error` and the UI stays mounted.
 */
export function useAction() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(
    async (fn: () => Promise<unknown>, options?: { revalidate?: boolean }) => {
      setPending(true);
      setError(null);
      try {
        await fn();
        if (options?.revalidate !== false) await revalidateLinked();
        return true;
      } catch (caught) {
        setError(
          caught instanceof ApiError
            ? caught.message
            : caught instanceof NetworkError
              ? 'This needs a connection. Try again when you are back online.'
              : caught instanceof Error && caught.message
                ? caught.message
                : 'Something went wrong.',
        );
        return false;
      } finally {
        setPending(false);
      }
    },
    [],
  );

  return {
    run,
    pending,
    error,
    clearError: useCallback(() => setError(null), []),
  };
}
