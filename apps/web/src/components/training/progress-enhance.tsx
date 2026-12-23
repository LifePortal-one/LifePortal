'use client';

import clsx from 'clsx';
import { useEffect, useRef, useState } from 'react';
import type { ProgressPhoto } from '@life-portal/shared-types';
import { NotAlignable, PhotoPair, type CompareBackground, type EnhancedPair } from '../../lib/photo-enhance';

/** LP-501: the one switch. What it does is decided for the person; there is nothing to tune. */
export function EnhanceSwitch({ checked, onChange, className }: { checked: boolean; onChange: (on: boolean) => void; className?: string }) {
  return (
    <label className={clsx('flex cursor-pointer items-start gap-3 rounded-xl border border-border p-3', className)}>
      <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-accent-solid" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      <span className="min-w-0">
        <span className="block text-sm font-medium">Enhance</span>
        <span className="block text-xs text-ink-faint">Lines your photos up and evens out the light, on your phone. Your body is never reshaped and your originals stay as they are.</span>
      </span>
    </label>
  );
}

export type EnhanceState = { /** Which two photos `pair` shows. */ key?: string; state: 'off' | 'working' | 'ready' | 'failed'; pair?: EnhancedPair; message?: string };

/** The two photos lined up, redrawn when the background changes. */
export function useEnhancedPair(on: boolean, before: ProgressPhoto | undefined, after: ProgressPhoto | undefined, background: CompareBackground, own: Blob | null): EnhanceState {
  const [result, setResult] = useState<EnhanceState>({ state: 'off' });
  const work = useRef<{ key: string; pair: PhotoPair } | null>(null);
  const latest = useRef({ before, after });
  latest.current = { before, after };
  // The ids, not the objects: a refetch signs new links, which change nothing here.
  const key = before?.photoUrl && after?.photoUrl ? `${before.id}:${after.id}` : null;
  useEffect(() => {
    const { before: first, after: second } = latest.current;
    if (!on || !key || !first?.photoUrl || !second?.photoUrl) {
      setResult({ state: on ? 'working' : 'off' });
      return;
    }
    let stopped = false;
    let made: EnhancedPair | null = null;
    if (work.current?.key !== key) work.current = { key, pair: new PhotoPair({ ...first, photoUrl: first.photoUrl }, { ...second, photoUrl: second.photoUrl }) };
    // Another background keeps the last picture until it is drawn; two other photos never do.
    setResult((now) => ({ ...(now.key === key && now.pair ? { key, pair: now.pair } : {}), state: 'working' }));
    const release = (pair: EnhancedPair | null) => pair && [pair.beforeUrl, pair.afterUrl].forEach((url) => URL.revokeObjectURL(url));
    work.current.pair
      .show(background, own ?? undefined)
      .then((pair) => {
        made = pair;
        if (stopped) return release(pair);
        setResult({ key, state: 'ready', pair });
      })
      .catch((error: unknown) => {
        if (stopped) return;
        setResult({
          state: 'failed',
          message:
            error instanceof NotAlignable
              ? 'These two could not be lined up: the pose is too different, or not enough of your body shows. They are shown as taken.'
              : 'Enhance did not work just now. Your photos are shown as taken.',
        });
      });
    return () => {
      stopped = true;
      // Shown until the next pair is drawn over it.
      if (made) setTimeout(() => release(made), 5000);
    };
  }, [on, key, background, own]);
  return result.pair && result.key !== key ? { state: 'working' } : result;
}
