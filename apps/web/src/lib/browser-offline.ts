'use client';

import { useSyncExternalStore } from 'react';

function subscribe(changed: () => void): () => void {
  window.addEventListener('online', changed);
  window.addEventListener('offline', changed);
  return () => {
    window.removeEventListener('online', changed);
    window.removeEventListener('offline', changed);
  };
}

/**
 * Whether the browser says there is no connection, changing on screen when that does (LP-411).
 * Reading `navigator.onLine` while drawing shows the old answer until something else redraws.
 */
export function useBrowserOffline(): boolean {
  return useSyncExternalStore(subscribe, () => navigator.onLine === false, () => false);
}
