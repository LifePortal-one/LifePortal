'use client';

import { createContext } from 'react';

/**
 * Which tab a query is read from, so pull-to-refresh refetches what is on screen and not the four
 * tabs kept mounted out of sight (`tab-host.tsx`). `useApi` registers its key under the nearest
 * scope; the shell and pages outside the tabs have none, and are always on screen. Display only: a
 * write still revalidates what it touches wherever it is shown.
 */
export const RefreshScope = createContext<string | null>(null);

/**
 * LP-364: what a read does when its tab opens again.
 * - `refresh` (the default): reads again after `STALE_AFTER_MS` out of sight.
 * - `feed`: stays as the reader left it, so they find their place; after `FEED_STALE_AFTER_MS` the
 *   feed starts again from the top, as if pulled.
 * - `keep`: never only because the tab opened (it has its own timer, like a post's counts, of which
 *   a feed has one per card).
 * All three read again when something asked for that very read while it was hidden.
 */
export type OnReturn = 'refresh' | 'feed' | 'keep';

/** The scope of a reader outside the tabs (the shell, a page over them): always on screen. */
const OUTSIDE = '';
/** Scope → key → how each of its readers behaves on return. */
const mounted = new Map<string, Map<string, OnReturn[]>>();
let active: string | null = null;

/** Keys somebody wanted read while they were out of sight; refetched when their tab opens. */
const stale = new Set<string>();

/** LP-156: when each tab was last left, so one long out of sight is refreshed on return. */
const leftAt = new Map<string, number>();
/** A tab away longer than this reads again when it opens (its reads do not refresh while hidden). */
export const STALE_AFTER_MS = 30_000;
/** A feed left longer than this starts again from the top; until then the reader keeps their place. */
export const FEED_STALE_AFTER_MS = 15 * 60_000;

/** The tab on screen; reads of other tabs do not refresh on their own (`useApi`). */
export function isRefreshScopeActive(scope: string | null): boolean {
  // Until the tab host has said which tab is shown, the first screen's reads go ahead.
  return !started || scope === null || scope === active;
}
let started = false;

/**
 * Returns the keys of the newly opened tab to refetch now: all of them the first time it opens,
 * those that went stale when it was out of sight long enough (`OnReturn`), and always those asked
 * for meanwhile. `startOver`: its feed is old enough to begin again from the top.
 */
export function setActiveRefreshScope(scope: string | null, now = Date.now()): { due: string[]; startOver: boolean } {
  const nothing = { due: [], startOver: false };
  // The first screen at start has already read (nothing was paused yet). Also when it is not a tab
  // (LP-364): the tabs mounted behind it must wait, or a start from a link loaded all five.
  if (!started) {
    started = true;
    active = scope;
    if (scope !== null) leftAt.set(scope, now);
    return nothing;
  }
  if (scope === active) return nothing;
  if (active !== null) leftAt.set(active, now);
  active = scope;
  const keys = scope === null ? undefined : mounted.get(scope);
  if (scope === null || !keys) return nothing;
  // Opened for the first time: its reads waited, paused, while it was out of sight.
  const left = leftAt.get(scope);
  const away = left === undefined ? Infinity : now - left;
  const feedIsOld = away > FEED_STALE_AFTER_MS;
  const due = [...keys].filter(([key, readers]) => {
    if (left === undefined || stale.has(key)) return true;
    if (readers.includes('refresh')) return away > STALE_AFTER_MS;
    return readers.includes('feed') && feedIsOld;
  });
  for (const [key] of due) stale.delete(key);
  return {
    due: due.map(([key]) => key),
    startOver: left !== undefined && feedIsOld && due.some(([, readers]) => readers.includes('feed')),
  };
}

/** Somebody asked for `key` while it was out of sight: it is read when its tab opens. */
export function markStale(key: string) {
  stale.add(key);
}

/** The same for every key `matches` picks that only hidden tabs read (`mutate.ts`). */
export function askedFor(matches: (key: string) => boolean) {
  for (const keys of mounted.values()) for (const key of keys.keys()) if (!onScreen(key) && matches(key)) markStale(key);
}

/**
 * A pull or a live event went over everything and left `key` alone. Feeds and their cards keep
 * still (`OnReturn`): it must not cost the reader their place, or one request per card.
 */
export function markSkipped(key: string) {
  if (!staysStill(key)) stale.add(key);
}

const readersOf = (key: string) => [...mounted.values()].flatMap((keys) => keys.get(key) ?? []);

function staysStill(key: string): boolean {
  const readers = readersOf(key);
  return readers.length > 0 && !readers.includes('refresh');
}

/** Whether `key` keeps itself up to date (`keep`) wherever it is read. */
export function keepsItself(key: string): boolean {
  const readers = readersOf(key);
  return readers.length > 0 && readers.every((each) => each === 'keep');
}

/** Notes that a component in `scope` reads `key`; call the result when it stops. */
export function registerRefreshKey(scope: string | null, key: string, onReturn: OnReturn = 'refresh'): () => void {
  const place = scope ?? OUTSIDE;
  let keys = mounted.get(place);
  if (!keys) mounted.set(place, (keys = new Map()));
  const readers = keys.get(key) ?? [];
  if (!readers.length) keys.set(key, readers);
  readers.push(onReturn);
  return () => {
    const at = readers.indexOf(onReturn);
    if (at >= 0) readers.splice(at, 1);
    if (!readers.length && keys.get(key) === readers) keys.delete(key);
  };
}

/** Whether a component that is on screen reads `key`: in the open tab, or outside the tabs. */
export function readOnScreen(key: string): boolean {
  return !!mounted.get(OUTSIDE)?.has(key) || (active !== null && !!mounted.get(active)?.has(key));
}

/**
 * Whether pull-to-refresh should refetch `key`: unless every reader of it sits in a tab that is
 * not on screen. A key nobody reads any more is let through: there is nothing to refetch.
 */
export function onScreen(key: string): boolean {
  if (readOnScreen(key)) return true;
  for (const keys of mounted.values()) if (keys.has(key)) return false;
  return true;
}

/** For tests. */
export function resetRefreshScopes() {
  mounted.clear();
  stale.clear();
  leftAt.clear();
  active = null;
  started = false;
}
