import { CACHE_TTL_MS, OfflineCache, SAME_FOR_MS } from './cache';
import { memoryDb } from './memory-store';

/** LP-380: the phone's storage is written when something changed, not for every answer. */
function fixture() {
  const { cache: store } = memoryDb();
  const put = jest.spyOn(store, 'put');
  const clock = { now: 1_700_000_000_000 };
  return { store, put, clock, cache: new OfflineCache(store, () => clock.now) };
}
const KEY = 'training:current';

it('writes the same answer once, and still knows when it was last confirmed', async () => {
  const f = fixture();
  await f.cache.put(KEY, { sets: 1 });
  for (let second = 10; second <= 60; second += 10) {
    f.clock.now += 10_000;
    await f.cache.put(KEY, { sets: 1 });
  }
  expect(f.put).toHaveBeenCalledTimes(1);
  expect((await f.cache.getEntry(KEY))?.savedAt).toBe(f.clock.now);
  await f.cache.put(KEY, { sets: 2 });
  expect(f.put).toHaveBeenCalledTimes(2);
  // After a restart the time on disk is at most this much early.
  f.clock.now += SAME_FOR_MS;
  await f.cache.put(KEY, { sets: 2 });
  expect(f.put).toHaveBeenCalledTimes(3);
});

it('reading writes nothing, but an entry in use never ages out', async () => {
  const f = fixture();
  await f.cache.put(KEY, { sets: 1 });
  await f.cache.getEntry(KEY);
  expect(f.put).toHaveBeenCalledTimes(1);
  for (let week = 0; week < 6; week += 1) {
    f.clock.now += 7 * 24 * 60 * 60 * 1000;
    expect(await f.cache.get(KEY)).toEqual({ sets: 1 });
  }
  expect(f.clock.now - 1_700_000_000_000).toBeGreaterThan(CACHE_TTL_MS);
});

it('writes again after a removal and after a write that failed', async () => {
  const f = fixture();
  await f.cache.put(KEY, { sets: 1 });
  await f.cache.remove(KEY);
  await f.cache.put(KEY, { sets: 1 });
  expect(await f.cache.get(KEY)).toEqual({ sets: 1 });
  f.put.mockRejectedValueOnce(new Error('full'));
  await expect(f.cache.put(KEY, { sets: 2 })).rejects.toThrow('full');
  await f.cache.put(KEY, { sets: 2 });
  expect(await f.cache.get(KEY)).toEqual({ sets: 2 });
});
