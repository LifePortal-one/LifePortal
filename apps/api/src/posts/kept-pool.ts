import type { Schema } from 'mongoose';
import { keepsInMemory } from '../common/keep-in-memory';
import { watchWrites } from '../common/watch-writes';

/**
 * LP-397: the newest public posts For You ranks from. They are the same for everyone (each viewer
 * leaves out their own, blocked and hidden authors afterwards), and were read and parsed again for
 * every opening of Home. Kept in this process until a post is written, half a minute at most. It
 * only says which posts to rank: every post shown is read again, and checked, when it is served.
 */
export const POOL_FOR_MS = 30_000;

/** Changes with every write to a post. */
let version = 0;

export function watchPosts(schema: Schema): void {
  watchWrites(schema, () => {
    version += 1;
  });
}

export class KeptPool<T> {
  private kept?: { until: number; version: number; pool: Promise<T> };

  async get(read: () => Promise<T>, now = Date.now()): Promise<T> {
    if (!keepsInMemory()) return read();
    if (this.kept && this.kept.version === version && this.kept.until > now) return this.kept.pool;
    const asked = { until: now + POOL_FOR_MS, version, pool: read() };
    this.kept = asked;
    asked.pool.catch(() => {
      if (this.kept === asked) this.kept = undefined;
    });
    return asked.pool;
  }
}
