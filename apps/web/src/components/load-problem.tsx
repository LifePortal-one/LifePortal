'use client';

import { useSyncExternalStore, type ReactNode } from 'react';
import { loadErrorKind, loadErrorMessage, type LoadErrorKind } from '../lib/load-error';
import { oldestDeviceCopy, onDeviceCopies } from '../lib/offline/device-copies';
import { KeepsPlace } from './keeps-place';

/**
 * Issue #34: a read that failed, said for what it was (offline, unreachable, a server error), with
 * a way to try again. `LoadProblem` stands in for a screen with nothing to show; `LoadProblemBar`
 * sits above content that is still on screen from the last good read, so a failed refresh never
 * blanks what was already loaded. Both sit on the page's own colour, so they read over a wallpaper.
 */
const HINT: Partial<Record<LoadErrorKind, string>> = {
  offline: 'It reads again by itself once you’re back online.',
  unreachable: 'Trying again by itself.',
  server: 'Trying again by itself.',
};

export function LoadProblem({ error, onRetry, children }: { error: unknown; onRetry: () => void; children?: ReactNode }) {
  const kind = loadErrorKind(error);
  return (
    <div className="mx-auto max-w-lg rounded-lg bg-surface">
    <div role="alert" className="rounded-lg border border-danger-solid/40 bg-danger-solid/10 px-4 py-4 text-sm">
      <p className="font-medium text-danger">{loadErrorMessage(kind, error)}</p>
      {HINT[kind] && <p className="mt-1 text-danger/80">{HINT[kind]}</p>}
      {children}
      <button type="button" className="btn mt-3" onClick={onRetry}>
        Try again
      </button>
    </div>
    </div>
  );
}

/**
 * LP-412: while `OfflineCopyBar` says "Offline · last updated …" above the screen, a bar whose reason
 * is also "offline" would only repeat it. Any other reason is still said here.
 */
function useSaidAbove(error: unknown): boolean {
  const offlineBar = useSyncExternalStore(onDeviceCopies, () => oldestDeviceCopy() !== undefined, () => false);
  return offlineBar && loadErrorKind(error) === 'offline';
}

/** LP-387: the bar over a list someone may have scrolled down, which it must not move. */
export function LoadProblemBarAbove(props: { error: unknown; onRetry: () => void }) {
  // Decided out here too, so `KeepsPlace` comes and goes with the bar.
  const saidAbove = useSaidAbove(props.error);
  if (saidAbove) return null;
  return (
    <KeepsPlace>
      <LoadProblemBar {...props} />
    </KeepsPlace>
  );
}

export function LoadProblemBar({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const saidAbove = useSaidAbove(error);
  if (saidAbove) return null;
  const kind = loadErrorKind(error);
  return (
    <div className="mb-3 rounded-lg bg-surface">
    <div role="status" className="flex items-center gap-3 rounded-lg border border-warning-solid/40 bg-warning-solid/10 px-3 py-2 text-sm text-warning">
      <span className="flex-1">{loadErrorMessage(kind, error)} Showing what was last loaded.</span>
      <button type="button" className="shrink-0 underline" onClick={onRetry}>
        Try again
      </button>
    </div>
    </div>
  );
}
