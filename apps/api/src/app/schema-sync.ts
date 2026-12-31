import { createHash } from 'node:crypto';
import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';

/**
 * LP-379: indexes are built when they change, not at every start.
 *
 * Mongoose sends every collection's and every index's command each time the server starts: 426 of
 * them, about 15 times a day, for a database that has them all. In production that is off, and
 * this compares a fingerprint of the schemas' indexes with the one last built: one read. Anywhere
 * else (development, tests) Mongoose builds them as it always did.
 */
export const schemaSyncOn = () => process.env['NODE_ENV'] === 'production' || process.env['SCHEMA_SYNC'] === 'true';

/** One row: the fingerprint of the indexes this database was last given. Written so the account plan's test finds it. */
export const SCHEMA_STATE = { collection: 'schema_state' } as const;
const ROW = 'indexes';

/**
 * Indexes the schemas no longer declare (Mongoose never drops one by itself). Each was the start
 * of a longer index of the same collection, or served no query in the code. Never put a unique,
 * TTL, partial or sparse index here without reading what it guarantees.
 */
export const DROPPED_INDEXES: Readonly<Record<string, readonly string[]>> = {
  ai_chat_messages: ['userId_1'],
  auth_email_tokens: ['userId_1'],
  auth_sessions: ['userId_1'],
  board_contributions: ['userId_1'],
  board_tasks: ['userId_1'],
  boards: ['userId_1'],
  cash_balances: ['userId_1'],
  cheat_meals: ['userId_1'],
  food_posts: ['userId_1', 'deleted_1', 'audience_1_deleted_1_createdAt_-1__id_-1'],
  foods: ['userId_1', 'archived_1'],
  loan_payments: ['userId_1'],
  loans: ['userId_1'],
  meal_entries: ['userId_1', 'foodId_1', 'savedMealId_1', 'cheatMealId_1', 'mealLogId_1', 'userId_1_day_-1', 'userId_1_foodId_1'],
  meal_plans: ['userId_1'],
  meal_scans: ['userId_1'],
  post_reports: ['userId_1'],
  progress_photos: ['userId_1'],
  push_devices: ['userId_1'],
  saved_meals: ['userId_1'],
  social_profiles: ['discoverable_1'],
  spend_payments: ['userId_1', 'userId_1_cardLast4_1_at_1'],
  stock_targets: ['userId_1'],
  training_external_workouts: ['userId_1'],
  weigh_ins: ['userId_1'],
};

/** Every index the schemas declare, and every one to drop, as one short text. */
export function indexFingerprint(connection: Connection): string {
  const declared = Object.values(connection.models)
    .map((model) => `${model.collection.name} ${model.schema.indexes().map((index) => JSON.stringify(index)).sort().join(' ')}`)
    .sort();
  return createHash('sha256').update(JSON.stringify([declared, DROPPED_INDEXES])).digest('hex');
}

/** What Mongo answers when there is nothing to drop: no such index, or no such collection. */
const NOT_THERE = new Set([26, 27]);

@Injectable()
export class SchemaSync implements OnApplicationBootstrap {
  private readonly logger = new Logger(SchemaSync.name);
  /** The run started at boot; a test waits for it. */
  done: Promise<unknown> = Promise.resolve();

  constructor(@InjectConnection() private readonly connection: Connection) {}

  /** Never holds up the start: as before, requests are answered while an index is built. */
  onApplicationBootstrap(): void {
    if (schemaSyncOn()) this.done = this.run().catch((error: Error) => this.logger.error(`indexes not checked: ${error.message}`));
  }

  /** Builds what is missing, then drops what is listed. Answers whether there was anything to do. */
  async run(): Promise<boolean> {
    const state = this.connection.collection<{ _id: string; fingerprint: string; at: Date }>(SCHEMA_STATE.collection);
    const fingerprint = indexFingerprint(this.connection);
    if (process.env['FORCE_INDEXES'] !== 'true' && (await state.findOne({ _id: ROW }))?.fingerprint === fingerprint) return false;

    let failed = 0;
    const attempt = async (what: string, work: () => Promise<unknown>) => {
      try {
        await work();
      } catch (error) {
        if (NOT_THERE.has((error as { code?: number }).code ?? 0)) return;
        failed += 1;
        this.logger.error(`${what}: ${(error as Error).message}`);
      }
    };
    // One after another: a small database should not build dozens at once.
    for (const model of Object.values(this.connection.models)) await attempt(`indexes of ${model.collection.name}`, () => model.createIndexes());
    // The old ones go only once everything that replaces them is there.
    if (!failed)
      for (const [collection, names] of Object.entries(DROPPED_INDEXES))
        for (const name of names) await attempt(`drop ${collection}.${name}`, () => this.connection.collection(collection).dropIndex(name));
    // Unique indexes are guarantees: with one missing, nothing is written down and the next start tries again.
    if (failed) return true;
    await state.updateOne({ _id: ROW }, { $set: { fingerprint, at: new Date() } }, { upsert: true });
    this.logger.log('indexes brought up to date');
    return true;
  }
}
