import { CACHE_SCHEMA } from './schema';
import { CACHE_SHELL_KEYS, offlineModuleOf, type CacheStore } from './types';

/** Unused cached reads are dropped after this (decision 2026-11-14): the refresh-token lifetime. */
export const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/**
 * LP-137: at most this many kept reads per account. The app keeps every screen seen in Training,
 * Food and Social, so the least recently used go first once there are more.
 */
export const CACHE_MAX_ENTRIES = 800;
/** LP-380: a read moves an entry's `touchedAt` at most this often. It only decides what is pruned, in weeks. */
const TOUCH_EVERY_MS = 24 * 60 * 60 * 1000;
/**
 * LP-380: the same answer again is not written again for this long. While the app runs, "last
 * updated" is right all the same (`Written.confirmedAt`); after a restart it is at most this much early.
 */
export const SAME_FOR_MS = 10 * 60 * 1000;
interface Written {
  /** The length and a hash of the JSON stored. */
  mark: string;
  at: number;
  confirmedAt: number;
}

/** Enough to tell one answer from the next (cyrb53, 53 bits, beside its length); nothing secret depends on it. */
function markOf(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    a = Math.imul(a ^ code, 2654435761);
    b = Math.imul(b ^ code, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return `${text.length}:${4294967296 * (2097151 & b) + (a >>> 0)}`;
}

/**
 * Cached reads for offline use (spec 027). Keys are `<module>:<what>`, and only the modules in
 * `OFFLINE_MODULES` may write: money, banking, investments and work are online-only, and a key
 * for them throws rather than being stored. Reading or writing an entry refreshes it; anything
 * untouched for 30 days is pruned when the account's store opens.
 */
export class OfflineCache {
  /** What this app wrote, by key. One object per account's store, so a sign-out forgets it. */
  private readonly written = new Map<string, Written>();

  constructor(
    private readonly store: CacheStore,
    private readonly now: () => number = Date.now,
  ) {}

  private check(key: string) {
    if (!offlineModuleOf(key) && !(CACHE_SHELL_KEYS as readonly string[]).includes(key)) throw new Error(`"${key}" may not be stored on this device.`);
  }

  async get<V>(key: string): Promise<V | undefined> {
    return (await this.getEntry<V>(key))?.value;
  }

  /** The kept value and when it was fetched (LP-137: "last updated"). */
  async getEntry<V>(key: string): Promise<{ value: V; savedAt: number } | undefined> {
    this.check(key);
    const entry = await this.store.get(key);
    if (!entry) return undefined;
    // Spec 034: a copy in another shape is only a copy: drop it, the server has the original.
    const now = this.now();
    if (entry.touchedAt < now - CACHE_TTL_MS || (entry.schema ?? 1) !== CACHE_SCHEMA) {
      this.written.delete(key);
      await this.store.remove(key);
      return undefined;
    }
    if (entry.touchedAt < now - TOUCH_EVERY_MS) await this.store.put({ ...entry, touchedAt: now });
    const savedAt = entry.savedAt ?? entry.touchedAt;
    return { value: entry.value as V, savedAt: Math.max(savedAt, this.written.get(key)?.confirmedAt ?? 0) };
  }

  async put<V>(key: string, value: V): Promise<void> {
    this.check(key);
    const now = this.now();
    const mark = markOf(JSON.stringify(value) ?? '');
    const last = this.written.get(key);
    if (last && last.mark === mark && now - last.at < SAME_FOR_MS && now >= last.at) {
      last.confirmedAt = now;
      return;
    }
    // Written down before it is stored, so the same answer twice at once is one write; a failure is not.
    this.written.set(key, { mark, at: now, confirmedAt: now });
    try {
      await this.store.put({ key, value, touchedAt: now, schema: CACHE_SCHEMA, savedAt: now });
    } catch (error) {
      this.written.delete(key);
      throw error;
    }
  }

  remove(key: string): Promise<void> {
    this.check(key);
    this.written.delete(key);
    return this.store.remove(key);
  }

  async prune(): Promise<number> {
    this.written.clear();
    const old = await this.store.prune(this.now() - CACHE_TTL_MS);
    return old + (await this.store.trim(CACHE_MAX_ENTRIES));
  }

  count(): Promise<number> {
    return this.store.count();
  }
}
