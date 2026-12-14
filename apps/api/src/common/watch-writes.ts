import type { Schema } from 'mongoose';

const WRITES = ['updateOne', 'updateMany', 'replaceOne', 'findOneAndUpdate', 'findOneAndReplace', 'findOneAndDelete', 'deleteOne', 'deleteMany'];

const owner = (userId: unknown) => (typeof userId === 'string' && userId ? userId : undefined);

/**
 * Calls `changed` after every write made through `schema`, whoever makes it (LP-397): with the id
 * when the write named one row by it, without when it may have been any; and with the person whose
 * rows they were, when the write said so (LP-441). For what is kept in memory
 * (`keep-in-memory.ts`). A write straight to the collection is not seen.
 */
export function watchWrites(schema: Schema, changed: (id?: string, userId?: string) => void): void {
  schema.post(WRITES as never, { query: true, document: false } as never, function (this: { getFilter(): Record<string, unknown> }) {
    const { _id: id, userId } = this.getFilter();
    const one = typeof id === 'string' || (id as { _bsontype?: string } | undefined)?._bsontype === 'ObjectId';
    changed(one ? String(id) : undefined, owner(userId));
  } as never);
  schema.post('save', (doc) => changed(String(doc._id), owner((doc as { userId?: unknown }).userId)));
  schema.post('insertMany', (docs: unknown) => {
    const owners = new Set((Array.isArray(docs) ? docs : []).map((doc: { userId?: unknown }) => owner(doc.userId)));
    changed(undefined, owners.size === 1 ? [...owners][0] : undefined);
  });
  schema.post('bulkWrite', () => changed());
}
