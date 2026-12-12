import { Test } from '@nestjs/testing';
import { getConnectionToken } from '@nestjs/mongoose';
import mongoose from 'mongoose';

/**
 * The whole app's dependency wiring, without a database. `npm run check` once passed while the
 * API could not boot (a provider one module could not see); this is that failure, caught here.
 * The connection is replaced by one that never connects, and nothing is initialised, so no
 * query runs: it only proves every provider can be built.
 */
describe('the app module', () => {
  const saved = { ...process.env };
  afterAll(() => {
    process.env = saved;
  });

  it('resolves every provider', async () => {
    process.env['MONGODB_URI'] = 'mongodb://127.0.0.1:1/none';
    process.env['JWT_SECRET'] = 'x'.repeat(40);
    process.env['DISABLE_SCHEDULES'] = 'true';
    const { AppModule } = await import('./app.module');
    const connection = mongoose.createConnection();
    try {
      const app = await Test.createTestingModule({ imports: [AppModule] })
        .overrideProvider(getConnectionToken())
        .useValue(connection)
        .compile();
      expect(app).toBeDefined();

      // LP-379: an index that is only the beginning of another costs every write and serves nothing.
      const { DROPPED_INDEXES } = await import('./schema-sync');
      const useless: string[] = [];
      const declared = new Map<string, Set<string>>();
      for (const model of Object.values(connection.models)) {
        const indexes = model.schema.indexes().map(([fields, options]) => ({ keys: Object.entries(fields).map(([field, way]) => `${field}_${way}`), options: options as Record<string, unknown> }));
        const name = model.collection.name;
        declared.set(name, new Set(indexes.map(({ keys }) => keys.join('_'))));
        const plain = (options: Record<string, unknown>) => !['unique', 'sparse', 'partialFilterExpression', 'expireAfterSeconds'].some((key) => options[key] !== undefined);
        for (const index of indexes)
          if (plain(index.options) && indexes.some((other) => other !== index && other.keys.length > index.keys.length && !other.options['partialFilterExpression'] && !other.options['sparse'] && index.keys.every((key, at) => other.keys[at] === key)))
            useless.push(`${name} ${index.keys.join('_')}`);
      }
      expect(useless).toEqual([]);
      for (const [name, dropped] of Object.entries(DROPPED_INDEXES)) for (const index of dropped) expect([name, index, declared.get(name)?.has(index)]).toEqual([name, index, false]);
    } finally {
      await connection.close().catch(() => undefined);
    }
  }, 60_000);
});
