'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { updateNow, type UpdateOutcome } from '../lib/live-update';
import { keepWanted, pageMissing, takeWanted } from '../lib/missing-page';
import { nativePlatform } from '../lib/native';
import { PortalMark } from './portal-loader';

type State = 'fine' | 'updating' | Exclude<UpdateOutcome, 'ready'>;
const SAYS: Record<Exclude<State, 'fine' | 'updating'>, string> = {
  failed: 'This page needs the new version of the app, which could not be downloaded. Check your connection and try again.',
  store: 'This page needs a newer app. Update LifePortal in the store, then open it again.',
  newest: 'This page does not exist.',
};

/** LP-594: in the apps, a page this copy does not have gets the newest copy and then opens. */
export function MissingPage() {
  const router = useRouter();
  const [state, setState] = useState<State>('fine');
  const looked = useRef(false);

  const update = useCallback(async () => {
    setState('updating');
    keepWanted(window.location.pathname + window.location.search, window.sessionStorage, Date.now());
    const outcome = await updateNow().catch(() => 'failed' as const);
    takeWanted(window.sessionStorage, Date.now());
    setState(outcome);
  }, []);

  // A page that is missing is always a whole load: the router falls back to one.
  useEffect(() => {
    if (!nativePlatform() || looked.current) return;
    looked.current = true;
    const wanted = takeWanted(window.sessionStorage, Date.now());
    if (wanted && window.location.pathname === '/') {
      router.replace(wanted);
      return;
    }
    void pageMissing(window.location.pathname).then((missing) => (missing ? update() : undefined));
  }, [router, update]);

  if (state === 'fine') return null;
  return (
    <div role={state === 'updating' ? 'status' : 'alert'} className="fixed inset-0 z-[90] flex flex-col items-center justify-center gap-6 bg-surface px-8 text-center">
      {state === 'updating' ? (
        <>
          <PortalMark />
          <p className="text-sm text-ink-muted">Getting the new version…</p>
        </>
      ) : (
        <>
          <p className="max-w-xs text-ink">{SAYS[state]}</p>
          <div className="flex flex-wrap justify-center gap-2">
            {state === 'failed' && <button type="button" className="btn-primary min-h-11" onClick={() => void update()}>Try again</button>}
            {/* A whole load: this page is Home's file under another address. */}
            <button type="button" className="btn-ghost min-h-11" onClick={() => window.location.replace('/')}>Back to Home</button>
          </div>
        </>
      )}
    </div>
  );
}
