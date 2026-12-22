import type { AiTier, EntitlementSource } from '@life-portal/shared-types';
import { addDays } from './dates';

/** A person's stored entitlement, as the rules need it. Days are YYYY-MM-DD. */
/** LP-247: what one source says about Plus; absent `until` means until it is ended. */
export interface PlusGrant {
  active: boolean;
  until?: string;
}

export interface EntitlementFacts {
  /**
   * Plus as last worked out from `plusSources` (kept for older rows and for reading at a glance).
   * Never decides Plus on its own when `plusSources` is there.
   */
  plus?: { source: EntitlementSource; until?: string; active: boolean };
  /**
   * LP-247: Plus per source (the developer's gift, Paddle, Stripe, the App Store, Google Play),
   * each written only by its own source. Plus is on while any of them is current.
   */
  plusSources?: Partial<Record<EntitlementSource, PlusGrant>>;
  trialStartedOn?: string;
  trialUntil?: string;
  trialOffers?: number;
  lastTrialOfferOn?: string;
}

/** Every source's grant, a row from before LP-247 included (its single `plus`). */
export function plusGrants(facts: EntitlementFacts | undefined): [EntitlementSource, PlusGrant][] {
  const grants = Object.entries(facts?.plusSources ?? {}).filter((entry): entry is [EntitlementSource, PlusGrant] => !!entry[1]);
  const legacy = facts?.plus;
  if (legacy && !grants.some(([source]) => source === legacy.source)) grants.push([legacy.source, { active: legacy.active, ...(legacy.until ? { until: legacy.until } : {}) }]);
  return grants;
}

/** When two sources are equally good, the one shown: a gift, then the web, then the stores. */
const SOURCE_ORDER: EntitlementSource[] = ['comp', 'creator', 'paddle', 'stripe', 'apple', 'google', 'trial'];

/**
 * LP-247: Plus on `today`, from every source at once. On while any source is current; the one
 * shown is the one that lasts longest (no end date beats any date). When none is current, the
 * one that ended last, as ended. Pure: "today" is explicit.
 */
export function currentPlus(facts: EntitlementFacts | undefined, today: string): { source: EntitlementSource; until?: string; active: boolean } | undefined {
  const grants = plusGrants(facts);
  if (!grants.length) return undefined;
  const better = (a: [EntitlementSource, PlusGrant], b: [EntitlementSource, PlusGrant]) => {
    const ua = a[1].until ?? '9999-12-31';
    const ub = b[1].until ?? '9999-12-31';
    return ua !== ub ? (ua > ub ? a : b) : SOURCE_ORDER.indexOf(a[0]) <= SOURCE_ORDER.indexOf(b[0]) ? a : b;
  };
  const current = grants.filter(([, grant]) => grant.active && (!grant.until || today <= grant.until));
  const [source, grant] = (current.length ? current : grants).reduce(better);
  return { source, active: current.length > 0, ...(grant.until ? { until: grant.until } : {}) };
}

/** Spec 053: the tier on `today`. Plus wins over a trial; nothing current means Free. */
export function effectiveTier(facts: EntitlementFacts | undefined, today: string): AiTier {
  if (currentPlus(facts, today)?.active) return 'plus';
  if (facts?.trialUntil && today <= facts.trialUntil) return 'trial';
  return 'free';
}

/** The last day of a trial started on `today` that lasts `days` days (today counts as day 1). */
export function trialEnd(today: string, days: number): string {
  const date = new Date(`${today}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + Math.max(1, days) - 1);
  return date.toISOString().slice(0, 10);
}

/** At most this many gentle reminders that a free week is waiting, this far apart. */
export const TRIAL_REMINDERS = 3;
export const TRIAL_REMINDER_GAP_DAYS = 21;

/**
 * Whether to show the "a free week is waiting" card now: the trial was never used, the person
 * is not on Plus, fewer than three reminders so far, and at least three weeks since the last.
 */
export function offerTrialNow(facts: EntitlementFacts | undefined, today: string): boolean {
  if (facts?.trialStartedOn) return false;
  if (effectiveTier(facts, today) !== 'free') return false;
  if ((facts?.trialOffers ?? 0) >= TRIAL_REMINDERS) return false;
  if (!facts?.lastTrialOfferOn) return true;
  return daysBetween(facts.lastTrialOfferOn, today) >= TRIAL_REMINDER_GAP_DAYS;
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
}

/** How far through its month `today` is, 0 to 1 (the 15th of a 30-day month is 0.5). */
export function monthShare(today: string): number {
  const [year, month, day] = today.split('-').map(Number);
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return Math.min(1, Math.max(0, day / days));
}

/** The first day of the month after `today`'s. */
export function nextMonthStart(today: string): string {
  const [year, month] = today.split('-').map(Number);
  return new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 10);
}

export type UsageWarning = 'pace' | 'p90' | 'p100';

/**
 * Spec 053 (LP-64): which warning to send after some use, if any, and at most one of each a month.
 * The pace warning compares use with time: projected = used ÷ share of the month passed. It warns
 * when the projection runs out before the month ends and at least half is used, so 70% by the 15th
 * warns and 70% by the 22nd does not. 90% and 100% always warn, once each.
 */
export function usageWarning(usedShare: number, today: string, warned: Partial<Record<UsageWarning, boolean>>): UsageWarning | null {
  if (usedShare >= 1) return warned.p100 ? null : 'p100';
  if (usedShare >= 0.9) return warned.p90 ? null : 'p90';
  if (warned.pace || usedShare < 0.5) return null;
  const projected = usedShare / Math.max(monthShare(today), 1 / 31);
  return projected > 1.05 ? 'pace' : null;
}

/** Estimated revenue in cents from paying people, less fees: web card about 2.9% + 30¢, stores 15%. */
export function netRevenueCents(priceCents: number, source: EntitlementSource): number {
  if (source === 'stripe') return Math.max(0, Math.round(priceCents * 0.971 - 30));
  // Paddle (merchant of record): 5% + 50¢, taxes already taken out of the price by Paddle.
  if (source === 'paddle') return Math.max(0, Math.round(priceCents * 0.95 - 50));
  if (source === 'apple' || source === 'google') return Math.round(priceCents * 0.85);
  return 0;
}

const HOUR_MS = 3_600_000;

/**
 * LP-336: the hidden rate limit. `times` are when this account's recent photos were read (ms);
 * at most `perHour` in any rolling hour, so a photo exactly an hour old no longer counts. When
 * refused, `retryAt` is the first moment the next photo is allowed. Pure: "now" is explicit.
 */
export function photoRate(times: number[], now: number, perHour: number): { allowed: true } | { allowed: false; retryAt: number } {
  const recent = times.filter((at) => at > now - HOUR_MS && at <= now).sort((a, b) => a - b);
  if (recent.length < perHour) return { allowed: true };
  // Allowed again once all but `perHour - 1` of them are an hour old.
  return { allowed: false, retryAt: recent[recent.length - perHour] + HOUR_MS };
}

/** LP-336: a monthly or daily allowance: `null` is no limit. */
export function withinAllowance(used: number, limit: number | null): boolean {
  return limit === null || used < limit;
}

/** LP-499: how many more photos the month's and the day's allowances take; `null` is no limit. */
export function photosLeft(usedMonth: number, perMonth: number | null, usedDay: number, perDay: number | null): number | null {
  const left = [perMonth === null ? null : perMonth - usedMonth, perDay === null ? null : perDay - usedDay].filter((each): each is number => each !== null);
  return left.length ? Math.max(0, Math.min(...left)) : null;
}

/**
 * LP-336 follow-up: the hidden daily stop. `photosToday` were read on the person's `today`; at
 * `perDay` the next waits for their next day, which `retryAt` names (YYYY-MM-DD: it starts at the
 * person's own day start, which only the browser knows). Pure: "today" is explicit.
 */
export function photoDayStop(photosToday: number, perDay: number, today: string): { allowed: true } | { allowed: false; retryAt: string } {
  return photosToday < perDay ? { allowed: true } : { allowed: false, retryAt: addDays(today, 1) };
}

/**
 * LP-336: days on which an account reached the daily stop (`threshold` photos read or more; per
 * row when the stop depends on the account's tier), on or after `since`, newest first (the
 * developer's abuse list).
 */
export function flaggedPhotoDays<T extends { day: string; photos: number }>(rows: T[], since: string, threshold: number | ((row: T) => number)): T[] {
  const stopOf = typeof threshold === 'number' ? () => threshold : threshold;
  return rows.filter((row) => row.day >= since && row.photos >= stopOf(row)).sort((a, b) => (a.day === b.day ? b.photos - a.photos : a.day < b.day ? 1 : -1));
}
