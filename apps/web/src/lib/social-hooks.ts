'use client';
import { useEffect, useState } from 'react';
import { mealContextNow } from './local-day';
import type { SWRConfiguration } from 'swr';
import { useApi } from './hooks';
export const SOCIAL_REFRESH = {
  revalidateOnFocus: true,
  // LP-375: no timer. A profile, friends, a feed and a post are read again when they are opened,
  // when the app comes back, when pulled, and after what you do; nobody sits watching them change.
  dedupingInterval: 1000,
};
export function useSocialApi<T>(path: string | null, options?: SWRConfiguration) {
  const [today, setToday] = useState<string | null>(null);
  useEffect(() => {
    const update = () => setToday(mealContextNow().day);
    update();
    const timer = window.setInterval(update, 60000);
    return () => window.clearInterval(timer);
  }, []);
  return useApi<T>(
    path && today
      ? `${path}${path.includes('?') ? '&' : '?'}today=${today}`
      : null,
    { ...(options as SWRConfiguration<T>), ...SOCIAL_REFRESH },
  );
}
