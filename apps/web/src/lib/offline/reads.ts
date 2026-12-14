import { addDays } from '@life-portal/shared-domain';
import type { FoodPost, NutritionDay, NutritionLibrary, PostPage, SocialProfile } from '@life-portal/shared-types';
import { api, ApiError, NetworkError } from '../api';
import { keptOwnPage, keptOwnPost, keptOwnProfile } from './own-posts';
import { capFoods, emptyDayFrom } from './nutrition-overlay';
import { waitForOfflineCache } from './runtime';
import { keptSeen, seenReadKey } from './seen-reads';
import { nativePlatform } from '../native';
import { setFromDevice } from './device-copies';
import { readEngagement } from '../engagement';
import { readGiven } from '../given-answers';
import { readShell } from '../shell-read';
import { todayLocal } from '../local-day';

/**
 * Which reads are kept on the device for offline use (specs 028 and 029), and under what cache
 * key. Exact paths only: a search or a date range is never kept, so the cache holds what the
 * offline screens need and not a copy of every request. The one query string kept is the Food
 * day (`?today=&day=`), one copy per day. Only allowlisted modules can be listed here at all
 * (`OfflineCache` refuses anything else).
 */
const NUTRITION_DAY = /^\/nutrition\?today=(\d{4}-\d{2}-\d{2})&day=(\d{4}-\d{2}-\d{2})$/;

const READS: [RegExp, (match: RegExpMatchArray) => string][] = [
  [/^\/training\/profile$/, () => 'training:profile'],
  [/^\/training\/plans$/, () => 'training:plans'],
  [/^\/training\/plans\/([0-9a-f]{24})$/, (m) => `training:plan:${m[1]}`],
  [/^\/training\/sessions\/current$/, () => 'training:current'],
  [/^\/training\/sessions$/, () => 'training:history'],
  [/^\/training\/sessions\/([0-9a-f]{24})$/, (m) => `training:session:${m[1]}`],
  [/^\/training\/exercises\/offline$/, () => 'training:exercises'],
  // Issue #25: the finish sheet's body weight, offline too.
  [/^\/training\/weigh-ins\/recent$/, () => 'training:weigh-ins'],
  // The day-start hour decides which day a workout belongs to.
  [/^\/nutrition\/profile$/, () => 'nutrition:profile'],
  // Spec 029: the Food day, one copy per day viewed.
  [NUTRITION_DAY, (m) => `nutrition:day:${m[2]}`],
  // LP-378: the foods, recipes and weigh-ins, apart from the days.
  [/^\/nutrition\/library$/, () => 'nutrition:library'],
];
const LIBRARY = '/nutrition/library';

/**
 * Spec 033 (issue #20 S3): reads kept only in part, through a filter. The person's own posts
 * only: `keep` returns what may be kept, or `undefined`, and then any older copy is removed too.
 * A refusal from the server (the post deleted, say) removes the copy as well.
 */
const FILTERED: [RegExp, (match: RegExpMatchArray) => string, (data: unknown) => unknown][] = [
  [/^\/posts\/([0-9a-f]{24})$/, (m) => `social:post:${m[1]}`, (data) => keptOwnPost(data as FoodPost)],
  [
    /^\/posts\?authorId=([0-9a-f]{24})&preview=([a-z]+)$/,
    (m) => `social:own-posts:${m[1]}:${m[2]}`,
    (data) => keptOwnPage(data as PostPage),
  ],
  // The own profile's header (the day is only for its food diary, which is not kept).
  [
    /^\/social\/me\?preview=(normal|friend|stranger)&today=\d{4}-\d{2}-\d{2}$/,
    (m) => `social:me:${m[1]}`,
    (data) => keptOwnProfile(data as SocialProfile),
  ],
];

function filteredRead(path: string): { key: string; keep: (data: unknown) => unknown } | undefined {
  for (const [pattern, key, keep] of FILTERED) {
    const match = path.match(pattern);
    if (match) return { key: key(match), keep };
  }
  return undefined;
}

/** Days of Food kept on the device, counting back from today (owner's choice on #18). */
export const NUTRITION_DAYS_KEPT = 14;
/** LP-380: which kept day is the newest (`{ latest: 'YYYY-MM-DD' }`). Before that, the whole day a second time. */
const LATEST_NUTRITION = 'nutrition:day:latest';

/**
 * What is kept for a Food day: nothing for a day more than 14 days back. `latest` names the newest copy, for a day never opened.
 */
async function keepNutritionDay(match: RegExpMatchArray, data: NutritionDay, put: (key: string, value: unknown) => Promise<void>) {
  const [, today, day] = match;
  if (day < addDays(today, -NUTRITION_DAYS_KEPT)) return;
  await put(`nutrition:day:${day}`, data);
  await put(LATEST_NUTRITION, { latest: day });
}

/**
 * At most 2,000 foods are kept (the owner's cap). Meals waiting to be sent carry their own
 * provisional facts, so trimming the foods never loses what a pending meal needs.
 */
const asKept = (path: string, data: unknown) => (path === LIBRARY && data ? capFoods(data as NutritionLibrary) : (data ?? null));

export function offlineReadKey(path: string): string | undefined {
  for (const [pattern, key] of READS) {
    const match = path.match(pattern);
    if (match) return key(match);
  }
  return undefined;
}

/**
 * LP-374: keeps what a screen now shows for `path` (a write's answer put into it), so the copy used
 * without a connection is not older than the screen. Only for the plainly listed reads.
 */
export function keepAnswer(path: string, data: unknown): void {
  const day = path.match(NUTRITION_DAY);
  const key = offlineReadKey(path);
  if (!key) return;
  void waitForOfflineCache()
    .then((cache) => cache && (day ? keepNutritionDay(day, data as NutritionDay, (k, v) => cache.put(k, v)) : cache.put(key, asKept(path, data))))
    .catch(() => undefined);
}

/**
 * What is asked of the server for `path`. LP-416: Home is for the person's own day, named at every
 * read; without one the server takes the UTC day, which is tomorrow on a New York evening. It is
 * added here and not in the key, so Home keeps its cards and its place when the day turns.
 */
function requestFor(path: string): string {
  if (path === '/dashboard') return `${path}?today=${todayLocal()}`;
  return NUTRITION_DAY.test(path) ? `${path}&library=0` : path;
}

export { isDeviceCopy, oldestDeviceCopy, onDeviceCopies, forgetDeviceCopies } from './device-copies';

/**
 * GET with a kept copy: every answer to a listed path is kept, and when the request gets no
 * answer at all the kept copy is returned instead. A refusal from the server (`ApiError`) is
 * never hidden behind an old copy.
 */
export async function getWithOfflineCopy<T>(path: string): Promise<T> {
  // LP-137: inside the app, everything seen in Training, Food and Social is kept; on the website
  // only the listed reads, and posts only the person's own.
  const seen = nativePlatform() ? seenReadKey(path) : undefined;
  const filtered = offlineReadKey(path) || seen ? undefined : filteredRead(path);
  const key = offlineReadKey(path) ?? seen ?? filtered?.key;
  try {
    const data = (await (readGiven(path) ?? readShell(requestFor(path)) ?? readEngagement(path) ?? api.get<T>(requestFor(path)))) as T;
    setFromDevice(path, undefined);
    if (seen && !offlineReadKey(path)) {
      void waitForOfflineCache()
        .then((cache) => cache?.put(seen, keptSeen(data ?? null)))
        .catch(() => undefined);
      return data;
    }
    if (filtered) {
      const kept = filtered.keep(data);
      void waitForOfflineCache()
        .then((cache) => (kept === undefined ? cache?.remove(filtered.key) : cache?.put(filtered.key, kept)))
        .catch(() => undefined);
      return data;
    }
    keepAnswer(path, data);
    return data;
  } catch (error) {
    // The server's verdict on a kept post (deleted, or no longer the person's): forget the copy.
    if (filtered && error instanceof ApiError)
      void waitForOfflineCache()
        .then((cache) => cache?.remove(filtered.key))
        .catch(() => undefined);
    if (!key || !(error instanceof NetworkError)) throw error;
    const cache = await waitForOfflineCache();
    const entry = await cache?.getEntry<T>(key).catch(() => undefined);
    let kept = entry?.value;
    let savedAt = entry?.savedAt;
    const day = path.match(NUTRITION_DAY);
    if (kept === undefined && day) {
      // A day never opened on this device (a new day, say): the latest copy's foods, meals and
      // targets with nothing eaten yet, so food can still be logged.
      const named = await cache?.getEntry<NutritionDay | { latest: string }>(LATEST_NUTRITION).catch(() => undefined);
      const latest =
        named && 'latest' in named.value
          ? await cache?.getEntry<NutritionDay>(`nutrition:day:${named.value.latest}`).catch(() => undefined)
          : (named as { value: NutritionDay; savedAt: number } | undefined);
      if (latest) {
        kept = emptyDayFrom(latest.value, day[2], day[1]) as Awaited<T>;
        savedAt = latest.savedAt;
      }
    }
    if (kept === undefined) throw error;
    setFromDevice(path, savedAt ?? Date.now());
    return kept as T;
  }
}
