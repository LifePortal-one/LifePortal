import type { Schema } from 'mongoose';
import type { FeatureAccess, UserCohort } from '@life-portal/shared-types';
import { keepsInMemory } from '../common/keep-in-memory';
import { watchWrites } from '../common/watch-writes';

/**
 * LP-397: what decides an account's access (its group, its own switches, a suspension, a disabled
 * page), kept for a few seconds. Every request read it once, and For You read it for every author
 * it shows. In this process only, never stored.
 *
 * A change must count at once, as with a sign-in that ended (`auth/live-sessions.ts`): every write
 * to an account made through its schema drops it here (`watchAccounts`), whoever writes and
 * whatever was changed, and a read that was already under way then is not kept. The time limit is
 * only for what this process cannot see: another one during a deploy, or a change made straight in
 * the database. Code that writes `users` around the schema calls `forget()` itself.
 */
export const ACCOUNT_FOR_MS = 15_000;
const MAX_KEPT = 5_000;

export interface AccountRow {
  cohort?: UserCohort;
  featureOverrides?: Partial<FeatureAccess>;
  suspendedAt?: Date;
  disabledAt?: Date;
  kind?: string;
}

const kept = new Map<string, { until: number; row: AccountRow }>();
let generation = 0;

export const keptAccounts = {
  generation: () => generation,
  get(id: string, now = Date.now()): AccountRow | undefined {
    const found = kept.get(id);
    if (!found) return undefined;
    if (found.until > now) return found.row;
    kept.delete(id);
    return undefined;
  },
  /** Keeps a row read when the generation was `asked`, unless an account changed since. */
  keep(id: string, row: AccountRow, asked: number, now = Date.now()): void {
    if (!keepsInMemory() || asked !== generation) return;
    if (kept.size >= MAX_KEPT) kept.delete(kept.keys().next().value as string);
    kept.set(id, { until: now + ACCOUNT_FOR_MS, row });
  },
  /** One account, or all of them when it is not known which changed. Call it after the write. */
  forget(id?: string): void {
    generation += 1;
    if (id) kept.delete(id);
    else kept.clear();
  },
};

/** Drops an account from here after every write made through this schema. */
export const watchAccounts = (schema: Schema) => watchWrites(schema, (id) => keptAccounts.forget(id));
