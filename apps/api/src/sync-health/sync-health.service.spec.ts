import type { Model } from 'mongoose';
import type { AccessService } from '../access/access.module';
import { SyncHealthService, type SyncHealthDaily } from './sync-health.service';

/** A model that keeps what `bulkWrite` was given. */
function setup() {
  const writes: unknown[][] = [];
  const daily = { bulkWrite: async (ops: unknown[]) => void writes.push(ops) } as unknown as Model<SyncHealthDaily>;
  return { service: new SyncHealthService(daily, {} as AccessService), writes };
}

const incs = (ops: unknown[]) =>
  (ops as { updateOne: { filter: { day: string; metric: string; key: string }; update: { $inc: { count: number } } } }[]).map(
    ({ updateOne }) => `${updateOne.filter.day} ${updateOne.filter.metric}:${updateOne.filter.key}+${updateOne.update.$inc.count}`,
  );

describe('SyncHealthService', () => {
  const now = new Date('2026-12-12T10:00:00Z');

  it('counts a keyed write once per counter', async () => {
    const { service, writes } = setup();
    service.record({ replayed: true, refusal: 'STALE_EDIT', age: 'under1m' }, now);
    expect(writes).toEqual([]);
    await service.flush();
    expect(incs(writes[0])).toEqual(['2026-12-12 writes:all+1', '2026-12-12 replays:all+1', '2026-12-12 refusals:STALE_EDIT+1', '2026-12-12 age:under1m+1']);
  });

  it("adds a device's storage events by their counts, keeping only known events in range (LP-359)", async () => {
    const { service, writes } = setup();
    service.recordStorage({ stall: 3, direct: 2, reload: 0, stuckAfterReload: 51, bogus: 4 } as never, now);
    await service.flush();
    expect(incs(writes[0])).toEqual(['2026-12-12 storage:stall+3', '2026-12-12 storage:direct+2']);
  });

  it('writes a busy minute once, adding up, and what is left when the server stops (LP-379)', async () => {
    const { service, writes } = setup();
    for (let i = 0; i < 40; i += 1) service.record({ replayed: i === 0 }, now);
    service.record({ replayed: false }, new Date('2026-12-13T00:00:01Z'));
    await service.beforeApplicationShutdown();
    expect(writes).toHaveLength(1);
    expect(incs(writes[0])).toEqual(['2026-12-12 writes:all+40', '2026-12-12 replays:all+1', '2026-12-13 writes:all+1']);
    await service.flush();
    expect(writes).toHaveLength(1);
  });

  it('writes nothing when nothing is left to count', async () => {
    const { service, writes } = setup();
    service.recordStorage({ stall: 1.5 } as never, now);
    await service.flush();
    expect(writes).toEqual([]);
  });
});
