/**
 * LP-377: answers that hardly change. Every component that mounts asks SWR for its key again, so a
 * feed read `/portal` once for each card that came into view. One of these, answered this recently,
 * is not read again only because something drew it; a write that changes it, a pull or coming back
 * to the app still reads it at once.
 */
const FIVE_MINUTES = 5 * 60_000;
const FRESH_FOR: [RegExp, number][] = [
  [/^\/(themes\/active|notifications\/config|media\/config)$/, 60 * 60_000],
  [/^\/(portal|pages|posts\/for-you\/metrics|follows\/suggested|training\/profile|training\/plans|training\/exercises\/offline|nutrition\/profile|nutrition\/brands|nutrition\/library)$/, FIVE_MINUTES],
  [/^\/ai\/plan(\?|$)/, FIVE_MINUTES],
];

const answeredAt = new Map<string, number>();

export function noteAnswer(path: string, now = Date.now()) {
  if (FRESH_FOR.some(([pattern]) => pattern.test(path))) answeredAt.set(path, now);
}

/** Whether `path` was answered so recently that drawing it again is no reason to ask again. */
export function isFresh(path: string, now = Date.now()): boolean {
  const at = answeredAt.get(path);
  return at !== undefined && now >= at && now - at < (FRESH_FOR.find(([pattern]) => pattern.test(path))?.[1] ?? 0);
}

/** Another account, or none: nothing known is fresh for it. */
export function forgetFreshness() {
  answeredAt.clear();
}
