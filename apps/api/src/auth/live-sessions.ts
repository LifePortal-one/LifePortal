/**
 * LP-372: which sign-in sessions were found live a moment ago, so a screen's dozen requests ask
 * the database once instead of once each. In this process only, never stored.
 *
 * Signing out must count at once (issue #27), so every path that ends a session calls `forget()`
 * **after** its write. A read that started before that write may still answer "live": `generation`
 * changes with every `forget()`, and an answer from an older generation is not kept. Only a live
 * session is remembered, never past its own end and never longer than `LIVE_FOR_MS`.
 */
export const LIVE_FOR_MS = 30_000;
const MAX_KEPT = 5_000;

const kept = new Map<string, number>();
let generation = 0;

const keyOf = (userId: string, sessionId: string) => `${userId}:${sessionId}`;

export const liveSessions = {
  generation: () => generation,
  has(userId: string, sessionId: string, now: number): boolean {
    const until = kept.get(keyOf(userId, sessionId));
    if (until === undefined) return false;
    if (until > now) return true;
    kept.delete(keyOf(userId, sessionId));
    return false;
  },
  /** Remembers a live session, unless one was ended since `asked` (the generation before the read). */
  remember(userId: string, sessionId: string, expiresAt: number, now: number, asked: number): void {
    if (asked !== generation) return;
    if (kept.size >= MAX_KEPT) kept.delete(kept.keys().next().value as string);
    kept.set(keyOf(userId, sessionId), Math.min(now + LIVE_FOR_MS, expiresAt));
  },
  /**
   * LP-382: this one session must be read again (its pair rotated). Nothing ended, so the
   * generation stays: a read already under way may still keep it, which only delays the check.
   */
  drop(userId: string, sessionId: string): void {
    kept.delete(keyOf(userId, sessionId));
  },
  /** Every session of an account must be asked about again. Call it after the write that ends one. */
  forget(userId: string): void {
    generation += 1;
    for (const key of kept.keys()) if (key.startsWith(`${userId}:`)) kept.delete(key);
  },
};
