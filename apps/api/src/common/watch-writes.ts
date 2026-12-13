import type { Schema } from 'mongoose';

const WRITES = ['updateOne', 'updateMany', 'replaceOne', 'findOneAndUpdate', 'findOneAndReplace', 'findOneAndDelete', 'deleteOne', 'deleteMany'];

/**
 * Calls `changed` after every write made through `schema`, whoever makes it (LP-397): with the id
 * when the write named one row by it, without when it may have been any. For what is kept in
 * memory (`keep-in-memory.ts`). A write straight to the collection is not seen.
 */
export function watchWrites(schema: Schema, changed: (id?: string) => void): void {
  schema.post(WRITES as never, { query: true, document: false } as never, function (this: { getFilter(): Record<string, unknown> }) {
    const id = this.getFilter()['_id'];
    const one = typeof id === 'string' || (id as { _bsontype?: string } | undefined)?._bsontype === 'ObjectId';
    changed(one ? String(id) : undefined);
  } as never);
  schema.post('save', (doc) => changed(String(doc._id)));
  schema.post('insertMany', () => changed());
  schema.post('bulkWrite', () => changed());
}
