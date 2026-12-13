import { Schema } from 'mongoose';
import { ACCOUNT_FOR_MS, keptAccounts } from '../access/kept-accounts';
import { KeptPool, POOL_FOR_MS, watchPosts } from '../posts/kept-pool';
import { watchWrites } from './watch-writes';

/** What a schema's own hooks are told, run as Mongoose runs them after a write. */
async function write(schema: Schema, op: string, filter: Record<string, unknown> = {}, doc?: unknown) {
  const hooks = (schema as unknown as { s: { hooks: { _posts: Map<string, { fn: (this: unknown, doc: unknown) => void }[]> } } }).s.hooks._posts.get(op) ?? [];
  for (const { fn } of hooks) if (fn.length < 3) fn.call({ getFilter: () => filter }, doc);
}

beforeEach(() => {
  process.env['KEEP_IN_MEMORY'] = 'true';
  keptAccounts.forget();
});
afterAll(() => {
  delete process.env['KEEP_IN_MEMORY'];
});

describe('watchWrites', () => {
  it('names the row a write was for, or says it may have been any', async () => {
    const schema = new Schema({ name: String });
    const told: (string | undefined)[] = [];
    watchWrites(schema, (id) => told.push(id));
    for (const op of ['updateOne', 'findOneAndUpdate', 'replaceOne', 'deleteOne']) await write(schema, op, { _id: 'a' });
    for (const op of ['updateMany', 'deleteMany', 'insertMany', 'bulkWrite']) await write(schema, op, { _id: { $in: ['a'] } });
    await write(schema, 'updateOne', { email: 'x' });
    await write(schema, 'save', {}, { _id: 'b' });
    expect(told).toEqual(['a', 'a', 'a', 'a', undefined, undefined, undefined, undefined, undefined, 'b']);
  });
});

describe('accounts kept for a few seconds', () => {
  it('answers until it is forgotten or too old', () => {
    keptAccounts.keep('a', { cohort: 'production' }, keptAccounts.generation(), 0);
    expect(keptAccounts.get('a', ACCOUNT_FOR_MS - 1)).toEqual({ cohort: 'production' });
    expect(keptAccounts.get('a', ACCOUNT_FOR_MS)).toBeUndefined();
    keptAccounts.keep('a', {}, keptAccounts.generation());
    keptAccounts.forget('b');
    expect(keptAccounts.get('a')).toEqual({});
    keptAccounts.forget('a');
    expect(keptAccounts.get('a')).toBeUndefined();
  });

  it('never keeps what was read while an account was being changed', () => {
    const asked = keptAccounts.generation();
    keptAccounts.forget('a');
    keptAccounts.keep('a', { cohort: 'internal' }, asked);
    expect(keptAccounts.get('a')).toBeUndefined();
  });

  it('keeps nothing where rows are changed behind its back', () => {
    process.env['KEEP_IN_MEMORY'] = 'false';
    keptAccounts.keep('a', {}, keptAccounts.generation());
    expect(keptAccounts.get('a')).toBeUndefined();
  });
});

describe('the pool For You ranks from', () => {
  it('is read again after any post is written, when it is old, and when reading it failed', async () => {
    const schema = new Schema({});
    watchPosts(schema);
    const pool = new KeptPool<number>();
    let reads = 0;
    const read = async () => ++reads;
    expect(await Promise.all([pool.get(read, 0), pool.get(read, 0)])).toEqual([1, 1]);
    expect(await pool.get(read, POOL_FOR_MS - 1)).toBe(1);
    expect(await pool.get(read, POOL_FOR_MS)).toBe(2);
    await write(schema, 'updateOne', { _id: 'p' });
    expect(await pool.get(read, POOL_FOR_MS)).toBe(3);
    await write(schema, 'updateOne', { _id: 'p' });
    await expect(pool.get(async () => Promise.reject(new Error('down')), POOL_FOR_MS)).rejects.toThrow('down');
    expect(await pool.get(read, POOL_FOR_MS)).toBe(4);
  });
});
