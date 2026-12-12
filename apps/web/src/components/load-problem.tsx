'use client';

import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { loadErrorKind, loadErrorMessage, type LoadErrorKind } from '../lib/load-error';

/**
 * Issue #34: a read that failed, said for what it was (offline, unreachable, a server error), with
 * a way to try again. `LoadProblem` stands in for a screen with nothing to show; `LoadProblemBar`
 * sits above content that is still on screen from the last good read, so a failed refresh never
 * blanks what was already loaded.
 */
const HINT: Partial<Record<LoadErrorKind, string>> = {
  offline: 'It reads again by itself once you’re back online.',
  unreachable: 'Trying again by itself.',
  server: 'Trying again by itself.',
};

export function LoadProblem({ error, onRetry, children }: { error: unknown; onRetry: () => void; children?: ReactNode }) {
  const kind = loadErrorKind(error);
  return (
    <div role="alert" className="mx-auto max-w-lg rounded-lg border border-danger-solid/40 bg-danger-solid/10 px-4 py-4 text-sm">
      <p className="font-medium text-danger">{loadErrorMessage(kind, error)}</p>
      {HINT[kind] && <p className="mt-1 text-danger/80">{HINT[kind]}</p>}
      {children}
      <button type="button" className="btn mt-3" onClick={onRetry}>
        Try again
      </button>
    </div>
  );
}

/**
 * LP-387: the bar over a list someone may have scrolled down. Coming and going above what they
 * read, it must not move it. Chrome's scroll anchoring sees to that; Safari has none, so there the
 * page is scrolled by the bar's height, before paint.
 */
export function LoadProblemBarAbove(props: { error: unknown; onRetry: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = box.current;
    if (!node || (typeof CSS !== 'undefined' && CSS.supports('overflow-anchor', 'auto'))) return;
    const shift = (direction: 1 | -1) => {
      const { top, height } = node.getBoundingClientRect();
      // Not from a tab out of sight: the scroll belongs to the one in front.
      if (top < 0 && height && !node.closest('[inert]')) window.scrollBy(0, direction * height);
    };
    shift(1);
    return () => shift(-1);
  }, []);
  return (
    <div ref={box} className="flow-root">
      <LoadProblemBar {...props} />
    </div>
  );
}

export function LoadProblemBar({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  const kind = loadErrorKind(error);
  return (
    <div role="status" className="mb-3 flex items-center gap-3 rounded-lg border border-warning-solid/40 bg-warning-solid/10 px-3 py-2 text-sm text-warning">
      <span className="flex-1">{loadErrorMessage(kind, error)} Showing what was last loaded.</span>
      <button type="button" className="shrink-0 underline" onClick={onRetry}>
        Try again
      </button>
    </div>
  );
}
