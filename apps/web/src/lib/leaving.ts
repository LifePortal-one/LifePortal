'use client';

import { useEffect, useState } from 'react';

/**
 * LP-510: "Opening Google…" while the browser leaves for a sign-in page. Coming back with the back
 * gesture restores this page exactly as it was left, so the button would stay disabled for good:
 * it is made ready again.
 */
export function useLeaving(): [boolean, (leaving: boolean) => void] {
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    const back = (event: PageTransitionEvent) => {
      if (event.persisted) setLeaving(false);
    };
    window.addEventListener('pageshow', back);
    return () => window.removeEventListener('pageshow', back);
  }, []);
  return [leaving, setLeaving];
}
