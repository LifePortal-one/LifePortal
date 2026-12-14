import { Types } from 'mongoose';

/**
 * A tiny in-memory stand-in for a Mongoose model, for the training service specs. It supports
 * the query shapes those services use (equality, `$in`, `$ne`, `$lt`, `$exists`, `$or`, `$elemMatch`,
 * `$addToSet`, `$push`, `$[name]` array filters,
 * sort/limit/skip/select/lean) and unique indexes, which is what the invariants under test
 * depend on. It is not a general Mongo emulator.
 */
type Doc = Record<string, unknown> & { _id: Types.ObjectId };

/** A deep copy that keeps ObjectIds and Dates intact (`structuredClone` strips their class). */
function clone<T>(value: T): T {
  if (value instanceof Types.ObjectId) return new Types.ObjectId(value.toHexString()) as T;
  if (value instanceof Date) return new Date(value.getTime()) as T;
  if (Array.isArray(value)) return value.map(clone) as T;
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, clone(v)])) as T;
  }
  return value;
}
type Filter = Record<string, unknown>;

const same = (a: unknown, b: unknown) => {
  if (a instanceof Date && b instanceof Date) return a.getTime() === b.getTime();
  if (Array.isArray(a) && !Array.isArray(b)) return a.some((item) => same(item, b));
  return String(a) === String(b);
};

const compare = (a: unknown, b: unknown) => {
  const av = a instanceof Date ? a.getTime() : a;
  const bv = b instanceof Date ? b.getTime() : b;
  return (av as number) < (bv as number) ? -1 : (av as number) > (bv as number) ? 1 : 0;
};

function matchesValue(value: unknown, condition: unknown): boolean {
  if (condition && typeof condition === 'object' && !(condition instanceof Date) && !(condition instanceof Types.ObjectId) && !Array.isArray(condition)) {
    return Object.entries(condition as Record<string, unknown>).every(([op, arg]) => {
      switch (op) {
        case '$in': return (arg as unknown[]).some((item) => (item === null ? value == null : same(value, item)));
        case '$ne': return !same(value, arg);
        case '$lt': return value !== undefined && compare(value, arg) < 0;
        case '$gte': return value !== undefined && compare(value, arg) >= 0;
        case '$lte': return value !== undefined && compare(value, arg) <= 0;
        case '$exists': return (value !== undefined) === arg;
        case '$regex': return typeof value === 'string' && new RegExp(arg as string).test(value);
        case '$elemMatch': return Array.isArray(value) && value.some((item) => matches(item as Doc, arg as Filter));
        default: throw new Error(`fake model: unsupported operator ${op}`);
      }
    });
  }
  return same(value, condition);
}

function walk(value: unknown, parts: string[]): unknown[] {
  if (!parts.length) return [value];
  if (Array.isArray(value) && !/^\d+$/.test(parts[0])) return value.flatMap((item) => walk(item, parts));
  const [part, ...rest] = parts;
  return walk((value as Record<string, unknown> | undefined)?.[part], rest);
}

export function matches(doc: Doc, filter: Filter): boolean {
  return Object.entries(filter).every(([key, condition]) => {
    if (key === '$or') return (condition as Filter[]).some((branch) => matches(doc, branch));
    // Like Mongo, a dotted path reaches through arrays ("workouts.exercises.exerciseId").
    const values = walk(doc, key.split('.'));
    if (values.length === 1) return matchesValue(values[0], condition);
    // Like Mongo, `$ne` across an array means no element equals it.
    const negated = Boolean(condition && typeof condition === 'object' && '$ne' in (condition as object));
    return negated ? values.every((value) => matchesValue(value, condition)) : values.some((value) => matchesValue(value, condition));
  });
}

class FakeQuery<T> implements PromiseLike<T> {
  private sortSpec?: Record<string, 1 | -1>;
  private limitN?: number;
  private skipN = 0;
  constructor(private readonly rows: () => Doc[], private readonly single: boolean) {}
  sort(spec: Record<string, 1 | -1>) { this.sortSpec = spec; return this; }
  limit(n: number) { this.limitN = n; return this; }
  skip(n: number) { this.skipN = n; return this; }
  select() { return this; }
  batchSize(_n: number) { return this; }
  lean<R = T>() { return this as unknown as FakeQuery<R>; }
  private run(): T {
    let rows = this.rows();
    if (this.sortSpec) {
      const spec = Object.entries(this.sortSpec);
      rows = [...rows].sort((a, b) => {
        for (const [key, dir] of spec) {
          const c = compare(a[key], b[key]);
          if (c) return c * dir;
        }
        return 0;
      });
    }
    rows = rows.slice(this.skipN, this.limitN === undefined ? undefined : this.skipN + this.limitN);
    const copies = rows.map((row) => clone(row));
    return (this.single ? (copies[0] ?? null) : copies) as T;
  }
  then<A, B>(ok?: ((value: T) => A | PromiseLike<A>) | null, fail?: ((reason: unknown) => B | PromiseLike<B>) | null) {
    return Promise.resolve().then(() => this.run()).then(ok, fail);
  }
}

export class FakeModel {
  readonly docs: Doc[] = [];
  constructor(private readonly unique: string[][] = []) {}

  private violates(doc: Doc, ignore?: Doc) {
    if (this.docs.some((other) => other !== ignore && same(other._id, doc._id))) return true;
    return this.unique.some((keys) => {
      const partial = keys[keys.length - 1]?.startsWith('?') ? keys[keys.length - 1].slice(1) : undefined;
      const fields = partial ? keys.slice(0, -1) : keys;
      if (partial) {
        const [field, value] = partial.split('=');
        if (String(doc[field]) !== value) return false;
      }
      return this.docs.some(
        (other) =>
          other !== ignore &&
          (!partial || String(other[partial.split('=')[0]]) === partial.split('=')[1]) &&
          fields.every((field) => other[field] !== undefined && same(other[field], doc[field])),
      );
    });
  }

  find(filter: Filter = {}) { return new FakeQuery<Doc[]>(() => this.docs.filter((doc) => matches(doc, filter)), false); }
  findOne(filter: Filter = {}) { return new FakeQuery<Doc | null>(() => this.docs.filter((doc) => matches(doc, filter)), true); }

  async create(input: Record<string, unknown>) {
    const doc = { _id: new Types.ObjectId(), createdAt: new Date(), ...clone(input) } as Doc;
    if (this.violates(doc)) throw Object.assign(new Error('E11000 duplicate key'), { code: 11000 });
    this.docs.push(doc);
    return { ...doc, toObject: () => clone(doc) };
  }

  private apply(doc: Doc, update: Record<string, Record<string, unknown>>, arrayFilters: Filter[] = []) {
    // Dotted paths ("snapshot.machineName") reach into embedded documents, as in Mongo.
    const parent = (path: string) => {
      const parts = path.split('.');
      const last = parts.pop() as string;
      let at = doc as Record<string, unknown>;
      for (const part of parts) at = (at[part] ??= {}) as Record<string, unknown>;
      return { at, last };
    };
    for (const [path, value] of Object.entries(update['$set'] ?? {})) {
      // `list.$[name].field`: every element the matching array filter selects.
      const filtered = /^(.+)\.\$\[(\w+)\]\.(.+)$/.exec(path);
      if (filtered) {
        const [, list, name, field] = filtered;
        const spec = arrayFilters.find((item) => Object.keys(item).some((key) => key.startsWith(`${name}.`)));
        const own = Object.fromEntries(Object.entries(spec ?? {}).map(([key, arg]) => [key.slice(name.length + 1), arg]));
        for (const item of (parent(list).at[parent(list).last] as Doc[] | undefined) ?? []) {
          if (matches(item, own)) (item as Record<string, unknown>)[field] = clone(value);
        }
        continue;
      }
      const { at, last } = parent(path);
      at[last] = clone(value);
    }
    for (const [path, value] of Object.entries(update['$addToSet'] ?? {})) {
      const { at, last } = parent(path);
      const list = ((at[last] as unknown[] | undefined) ??= []);
      if (!list.some((item) => same(item, value))) list.push(clone(value));
    }
    for (const [path, value] of Object.entries(update['$push'] ?? {})) {
      const { at, last } = parent(path);
      ((at[last] as unknown[] | undefined) ??= []).push(clone(value));
    }
    for (const path of Object.keys(update['$unset'] ?? {})) {
      const { at, last } = parent(path);
      delete at[last];
    }
    for (const [path, value] of Object.entries(update['$inc'] ?? {})) {
      const { at, last } = parent(path);
      at[last] = ((at[last] as number | undefined) ?? 0) + (value as number);
    }
  }

  async updateOne(
    filter: Filter,
    update: Record<string, Record<string, unknown>>,
    options: { upsert?: boolean; arrayFilters?: Filter[] } = {},
  ) {
    const doc = this.docs.find((row) => matches(row, filter));
    if (doc) this.apply(doc, update, options.arrayFilters);
    else if (options.upsert) {
      // Like Mongo: the filter's plain equality fields seed the new document.
      const seeded = Object.fromEntries(Object.entries(filter).filter(([key, value]) => !key.startsWith('$') && (typeof value !== 'object' || value === null)));
      const created = { _id: new Types.ObjectId(), createdAt: new Date(), ...seeded, ...clone(update['$setOnInsert'] ?? {}) } as Doc;
      this.apply(created, update);
      this.docs.push(created);
    }
    return { matchedCount: doc ? 1 : 0, upsertedCount: !doc && options.upsert ? 1 : 0 };
  }

  async updateMany(filter: Filter, update: Record<string, Record<string, unknown>>) {
    const rows = this.docs.filter((row) => matches(row, filter));
    for (const row of rows) this.apply(row, update);
    return { matchedCount: rows.length };
  }

  /** As asked with `returnDocument: 'after'`: the changed row, or null when none matches. */
  findOneAndUpdate(filter: Filter, update: Record<string, Record<string, unknown>>, _options?: unknown) {
    const doc = this.docs.find((row) => matches(row, filter));
    if (doc) this.apply(doc, update);
    return new FakeQuery<Doc | null>(() => (doc ? [doc] : []), true);
  }

  findById(id: unknown) { return this.findOne({ _id: id }); }

  /** Like Mongo's: the first match keeps its `_id` and takes the new fields; else an upsert inserts. */
  async replaceOne(filter: Filter, replacement: Record<string, unknown>, options: { upsert?: boolean } = {}) {
    const index = this.docs.findIndex((row) => matches(row, filter));
    if (index >= 0) {
      this.docs[index] = { _id: this.docs[index]['_id'], ...replacement };
      return { matchedCount: 1, modifiedCount: 1, upsertedCount: 0 };
    }
    if (!options.upsert) return { matchedCount: 0, modifiedCount: 0, upsertedCount: 0 };
    await this.create(replacement);
    return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1 };
  }

  /** All or up to the first that breaks a unique index, like an ordered `insertMany`. */
  async insertMany(rows: Record<string, unknown>[]) {
    const made = [];
    for (const row of rows) made.push(await this.create(row));
    return made;
  }

  /** `$match`, `$sort` and a `$group` of `$first` and `$sum: 1`: what the services under test ask. */
  async aggregate<T>(stages: Record<string, Record<string, unknown>>[]): Promise<T[]> {
    let rows: Doc[] = this.docs.map((doc) => clone(doc));
    for (const stage of stages) {
      const [[op, arg]] = Object.entries(stage);
      if (op === '$match') rows = rows.filter((row) => matches(row, arg));
      else if (op === '$sort')
        rows.sort((a, b) => Object.entries(arg as Record<string, 1 | -1>).map(([key, dir]) => compare(a[key], b[key]) * dir).find(Boolean) ?? 0);
      else if (op === '$group') {
        const groups = new Map<unknown, Doc[]>();
        for (const row of rows) {
          const key = row[String(arg['_id']).slice(1)];
          groups.set(key, [...(groups.get(key) ?? []), row]);
        }
        rows = [...groups].map(([key, members]) => {
          const out: Record<string, unknown> = { _id: key };
          for (const [field, spec] of Object.entries(arg)) {
            if (field === '_id') continue;
            const [kind, of] = Object.entries(spec as Record<string, unknown>)[0];
            const values = () => members.map((member) => member[String(of).slice(1)]);
            out[field] = kind === '$first' ? values()[0] : kind === '$max' ? values().sort(compare).pop() : members.length;
          }
          return out as Doc;
        });
      } else throw new Error(`fake model: unsupported stage ${op}`);
    }
    return rows as T[];
  }

  async deleteOne(filter: Filter) {
    const index = this.docs.findIndex((row) => matches(row, filter));
    if (index >= 0) this.docs.splice(index, 1);
    return { deletedCount: index >= 0 ? 1 : 0 };
  }

  async deleteMany(filter: Filter) {
    const keep = this.docs.filter((row) => !matches(row, filter));
    const deletedCount = this.docs.length - keep.length;
    this.docs.splice(0, this.docs.length, ...keep);
    return { deletedCount };
  }

  async distinct(field: string, filter: Filter = {}) {
    const values = this.docs.filter((doc) => matches(doc, filter)).map((doc) => doc[field]);
    return values.filter((value, index) => values.findIndex((other) => same(other, value)) === index);
  }

  async exists(filter: Filter = {}) {
    const doc = this.docs.find((row) => matches(row, filter));
    return doc ? { _id: doc._id } : null;
  }

  async countDocuments(filter: Filter = {}) {
    return this.docs.filter((doc) => matches(doc, filter)).length;
  }

  async bulkWrite(ops: { updateOne: { filter: Filter; update: Record<string, Record<string, unknown>>; upsert?: boolean } }[]) {
    let upsertedCount = 0;
    let modifiedCount = 0;
    const upsertedIds: Record<number, unknown> = {};
    for (const [index, { updateOne }] of ops.entries()) {
      const doc = this.docs.find((row) => matches(row, updateOne.filter));
      if (doc) {
        this.apply(doc, updateOne.update);
        modifiedCount++;
      } else if (updateOne.upsert) {
        const created = { _id: new Types.ObjectId(), ...updateOne.filter, ...(updateOne.update['$setOnInsert'] ?? {}) } as Doc;
        this.apply(created, updateOne.update);
        this.docs.push(created);
        upsertedIds[index] = created._id;
        upsertedCount++;
      }
    }
    return { upsertedCount, modifiedCount, upsertedIds };
  }
}

/** A stand-in for `MediaService`: copies "succeed", signing returns a fake link, deletes are recorded. */
export function fakeMedia() {
  const deleted: string[] = [];
  return {
    deleted,
    copyForTraining: async (_userId: string, mediaId: string, kind: string, ownerId: string) => {
      if (mediaId === 'bad'.padEnd(24, '0')) throw new Error('That photo can no longer be used.');
      return { key: `training/${kind}/${ownerId}-${mediaId}.jpg`, width: 800, height: 600 };
    },
    signKey: async (key: string) => `https://signed.test/${key}`,
    deleteKey: async (key?: string) => {
      if (key) deleted.push(key);
    },
    copyStored: async (from: string, prefix: string) => {
      if (from.includes('broken')) throw new Error('That photo can no longer be used.');
      return `${prefix}copy.jpg`;
    },
  };
}
