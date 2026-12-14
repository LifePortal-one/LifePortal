import { Schema } from 'mongoose';
import { KeptPerPerson } from './kept-per-person';

/** What a schema's own hooks are told, run as Mongoose runs them after a write. */
function write(schema: Schema, op: string, filter: Record<string, unknown> = {}, doc?: unknown) {
  const hooks = (schema as unknown as { s: { hooks: { _posts: Map<string, { fn: (this: unknown, doc: unknown) => void }[]> } } }).s.hooks._posts.get(op) ?? [];
  for (const { fn } of hooks) if (fn.length < 3) fn.call({ getFilter: () => filter }, doc);
}

beforeEach(() => {
  process.env['KEEP_IN_MEMORY'] = 'true';
});
afterAll(() => {
  delete process.env['KEEP_IN_MEMORY'];
});

const make = (limits = {}) => {
  let reads = 0;
  return { kept: new KeptPerPerson<number>({ forMs: 100, people: 10, each: 10, ...limits }), read: async () => ++reads };
};

describe('answers kept per person (LP-441)', () => {
  it('are read once, for all who ask at once too, until they are too old', async () => {
    const { kept, read } = make();
    expect(await Promise.all([kept.get('ana', 'k', read, undefined, 0), kept.get('ana', 'k', read, undefined, 0)])).toEqual([1, 1]);
    expect(await kept.get('ana', 'other', read, undefined, 0)).toBe(2);
    expect(await kept.get('beka', 'k', read, undefined, 0)).toBe(3);
    expect(await kept.get('ana', 'k', read, undefined, 99)).toBe(1);
    expect(await kept.get('ana', 'k', read, undefined, 100)).toBe(4);
  });

  it('are dropped by every kind of write to that person’s rows and only theirs; everyone’s when nobody is named', async () => {
    const { kept, read } = make();
    const schema = new Schema({ userId: String });
    kept.watch(schema);
    const ana = () => kept.get('ana', 'k', read, undefined, 0);
    const beka = () => kept.get('beka', 'k', read, undefined, 0);
    const other = await beka();
    const own: [string, Record<string, unknown>, unknown?][] = [
      ['updateOne', { _id: 's', userId: 'ana' }],
      ['findOneAndUpdate', { userId: 'ana', day: 'd' }],
      ['deleteOne', { userId: 'ana' }],
      ['deleteMany', { userId: 'ana' }],
      ['save', {}, { _id: 's', userId: 'ana' }],
      ['insertMany', {}, [{ userId: 'ana' }, { userId: 'ana' }]],
    ];
    for (const [op, filter, doc] of own) {
      const before = await ana();
      write(schema, op, filter, doc);
      expect([op, (await ana()) > before, await beka()]).toEqual([op, true, other]);
    }
    const anyone: typeof own = [
      ['updateOne', { _id: 's' }],
      ['bulkWrite', {}],
      ['insertMany', {}, [{ userId: 'ana' }, { userId: 'beka' }]],
    ];
    for (const [op, filter, doc] of anyone) {
      const before = await beka();
      write(schema, op, filter, doc);
      expect([op, (await beka()) > before]).toEqual([op, true]);
    }
  });

  it('never include one that was being read while the person was written, or that failed', async () => {
    const { kept, read } = make();
    let done: (value: number) => void = () => undefined;
    const slow = kept.get('ana', 'k', () => new Promise<number>((resolve) => (done = resolve)), undefined, 0);
    kept.forget('ana');
    done(-1);
    expect(await slow).toBe(-1);
    expect(await kept.get('ana', 'k', read, undefined, 0)).toBe(1);

    await expect(kept.get('ana', 'bad', () => Promise.reject(new Error('down')), undefined, 0)).rejects.toThrow('down');
    expect(await kept.get('ana', 'bad', read, undefined, 0)).toBe(2);
  });

  it('are given but not kept when the person was written after their rows were first read', async () => {
    const { kept, read } = make({ people: 2 });
    const asOf = kept.asOf();
    kept.forget('beka');
    expect([await kept.get('ana', 'k', read, asOf, 0), await kept.get('ana', 'k', read, asOf, 0)]).toEqual([1, 1]);
    kept.forget('ana');
    expect([await kept.get('ana', 'k', read, asOf, 0), await kept.get('ana', 'k', read, kept.asOf(), 0)]).toEqual([2, 3]);
    expect(await kept.get('ana', 'k', read, asOf, 0)).toBe(3);
    // One more person than are remembered apart, and nobody named: the same for everyone. Somebody else: no.
    for (const [who, dropped] of [['gio', true], ['nino', false], [undefined, true]] as const) {
      const before = kept.asOf();
      kept.forget(who);
      const first = await kept.get('gio', String(who), read, before, 0);
      expect([who, await kept.get('gio', String(who), read, before, 0)]).toEqual([who, dropped ? first + 1 : first]);
    }
  });

  it('are few: a person’s oldest goes first, and the person whose answers were read longest ago', async () => {
    const { kept, read } = make({ people: 2, each: 2 });
    for (const who of ['ana', 'beka', 'gio']) await kept.get(who, 'k', read, undefined, 0);
    expect(await kept.get('beka', 'k', read, undefined, 0)).toBe(2);
    expect(await kept.get('ana', 'k', read, undefined, 0)).toBe(4);
    await kept.get('ana', 'k2', read, undefined, 0);
    await kept.get('ana', 'k3', read, undefined, 0);
    expect(await kept.get('ana', 'k', read, undefined, 0)).toBe(7);
  });

  it('are not kept where rows are changed behind its back (the tests)', async () => {
    process.env['KEEP_IN_MEMORY'] = 'false';
    const { kept, read } = make();
    expect([await kept.get('ana', 'k', read, undefined, 0), await kept.get('ana', 'k', read, undefined, 0)]).toEqual([1, 2]);
  });
});
