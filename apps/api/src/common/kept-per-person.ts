import type { Schema } from 'mongoose';
import { keepsInMemory } from './keep-in-memory';
import { watchWrites } from './watch-writes';

/**
 * LP-441: small answers about one person that take a long read to work out, kept in this process
 * until something they were worked out from is written (`watch()` the schemas it reads), and for
 * `forMs` at most. Keep the answer, never the rows. Never stored, and nobody else's is touched by
 * a write. The time limit is for what this process cannot see: a change made straight in the
 * database. Code that writes around a watched schema calls `forget()` itself.
 */
export class KeptPerPerson<T> {
  private readonly people = new Map<string, Map<string, { until: number; answer: Promise<T> }>>();
  /** Counts the writes, and says at which one each person's rows last changed (nobody's before `since`). */
  private writes = 0;
  private since = 0;
  private readonly changed = new Map<string, number>();

  constructor(private readonly limits: { forMs: number; people: number; each: number }) {}

  /** Drops a person's answers after every write to their rows; everyone's when it is not known whose. */
  watch(schema: Schema): void {
    watchWrites(schema, (_id, userId) => this.forget(userId));
  }

  forget(userId?: string): void {
    this.writes += 1;
    if (userId && this.changed.size < this.limits.people) {
      this.changed.set(userId, this.writes);
      this.people.delete(userId);
      return;
    }
    // Everyone's, or too many people to remember apart: nothing read before now is kept.
    this.since = this.writes;
    this.changed.clear();
    if (userId) this.people.delete(userId);
    else this.people.clear();
  }

  /** Where the writes stand. Ask before the first read an answer is made of, and give it to `get()`. */
  asOf(): number {
    return this.writes;
  }

  /** `asOf`: when the rows `read` may use were first read. An answer from before a write is given, not kept. */
  get(userId: string, key: string, read: () => Promise<T>, asOf = this.writes, now = Date.now()): Promise<T> {
    if (!keepsInMemory()) return read();
    // A write while `read` is under way takes `mine` out of `people`, so that answer is never found again.
    const mine = this.people.get(userId) ?? new Map<string, { until: number; answer: Promise<T> }>();
    const found = mine.get(key);
    if (found && found.until > now) return found.answer;
    if (asOf < Math.max(this.since, this.changed.get(userId) ?? 0)) return read();
    const asked = { until: now + this.limits.forMs, answer: read() };
    mine.delete(key);
    mine.set(key, asked);
    if (mine.size > this.limits.each) mine.delete(mine.keys().next().value as string);
    // Used last goes last: the person not seen for longest is dropped first.
    this.people.delete(userId);
    this.people.set(userId, mine);
    if (this.people.size > this.limits.people) this.people.delete(this.people.keys().next().value as string);
    asked.answer.catch(() => {
      if (mine.get(key) === asked) mine.delete(key);
    });
    return asked.answer;
  }
}
