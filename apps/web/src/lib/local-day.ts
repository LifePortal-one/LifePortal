'use client';

import { useEffect, useState } from 'react';
import type { MealSlot } from '@life-portal/shared-types';
import { addDays, localMealContext } from '@life-portal/shared-domain';

/**
 * The browser clock, read in exactly one place.
 *
 * Which day a meal belongs to is the eater's question, not the server's: the API may be in
 * another timezone, and a 01:20 snack belongs to the day that is ending. Both rules live in the
 * domain library (`localMealContext`); this wrapper is the only thing in the web app allowed to
 * call `new Date()` for them, so a component can never quietly disagree.
 */
export function mealContextNow(dayStartHour = 4): { day: string; slot: MealSlot } {
  return localMealContext(new Date(), dayStartHour);
}

/** Today, as the eater's clock sees it. Sent as `?today=` so the API projects the right day. */
export function todayLocal(dayStartHour = 4): string {
  return mealContextNow(dayStartHour).day;
}

/**
 * Today for a screen that stays open (LP-442): looked at again every minute and when the app comes
 * back, since a tab is never unmounted and a phone keeps the app overnight. `null` until mounted:
 * the server's HTML cannot know the eater's day.
 */
export function useToday(dayStartHour = 4): string | null {
  const [today, setToday] = useState<string | null>(null);
  useEffect(() => {
    const look = () => setToday(todayLocal(dayStartHour));
    look();
    // A phone stops timers in the background, so coming back is asked about by itself.
    const timer = window.setInterval(look, 60_000);
    document.addEventListener('visibilitychange', look);
    window.addEventListener('focus', look);
    window.addEventListener('pageshow', look);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', look);
      window.removeEventListener('focus', look);
      window.removeEventListener('pageshow', look);
    };
  }, [dayStartHour]);
  return today;
}

/**
 * LP-443: the day of figures that may be a kept copy, short enough for Home's narrowest card
 * ("12 Dec"), or nothing when they are today's (or their day, or today, is not known).
 */
export function pastDayLabel(day: string | undefined, today: string | null): string | undefined {
  if (!day || !today || day >= today) return undefined;
  return new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
}

/** The day a meal goes on, beside the meal: "Today", "Yesterday" or "Mon 8 Dec". */
export function dayLabel(day: string, today: string): string {
  if (day === today) return 'Today';
  if (day === addDays(today, -1)) return 'Yesterday';
  return new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
}
