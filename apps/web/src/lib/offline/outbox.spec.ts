import { ApiError, NetworkError } from '../api';
import { CACHE_TTL_MS, OfflineCache } from './cache';
import { memoryDb } from './memory-store';
import { backoff, classify, HOLD_AFTER_MS, Outbox, PATIENCE_MS, type EnqueueInput } from './outbox';
import type { OutboxItem } from './types';

/** A server that records what it got and answers from a script. */
function fixture() {
  const db = memoryDb();
  let now = 1_000_000;
  const timers: { at: number; fn: () => void }[] = [];
  const received: string[] = [];
  const done: string[] = [];
  let answer: (item: OutboxItem) => unknown = () => ({ ok: true });
  const outbox = new Outbox({
    store: db.outbox,
    send: async (item) => {
      received.push(item.id);
      const result = answer(item);
      if (result instanceof Error) throw result;
      return result;
    },
    now: () => now,
    random: () => 1,
    setTimer: (fn, ms) => {
      const timer = { at: now + ms, fn };
      timers.push(timer);
      return timer;
    },
    clearTimer: (handle) => {
      const index = timers.indexOf(handle as (typeof timers)[number]);
      if (index >= 0) timers.splice(index, 1);
    },
    onDone: (item) => done.push(item.id),
  });
  const write = (id: string, extra: Partial<EnqueueInput> = {}): EnqueueInput => ({
    id,
    kind: 'training.set',
    method: 'POST',
    path: `/training/x/${id}`,
    body: { id },
    ...extra,
  });
  /** Moves the clock and fires due timers. */
  const advance = async (ms: number) => {
    now += ms;
    for (const timer of timers.filter((t) => t.at <= now)) {
      timers.splice(timers.indexOf(timer), 1);
      timer.fn();
    }
    await outbox.drain();
  };
  return {
    db,
    outbox,
    write,
    received,
    done,
    advance,
    timers,
    setAnswer: (fn: (item: OutboxItem) => unknown) => (answer = fn),
    reopen: () =>
      new Outbox({ store: db.outbox, send: async (item) => {
        received.push(item.id);
        return answer(item);
      }, now: () => now, random: () => 1 }),
  };
}

const states = (outbox: Outbox) => outbox.getSnapshot().items.map((item) => `${item.id}:${item.state}`);

describe('classify', () => {
  it.each([
    [new NetworkError(), 'transient'],
    [new TypeError('fetch failed'), 'transient'],
    [new ApiError('down', 503), 'transient'],
    [new ApiError('slow', 408), 'transient'],
    [new ApiError('busy', 429), 'transient'],
    [new ApiError('running', 409, undefined, 'IDEMPOTENCY_IN_PROGRESS'), 'transient'],
    [new ApiError('changed', 409, undefined, 'PLAN_CHANGED'), 'conflict'],
    [new ApiError('expired', 401), 'auth'],
    [new ApiError('bad', 400), 'error'],
    [new ApiError('gone', 404), 'error'],
  ])('%s → %s', (error, expected) => {
    expect(classify(error)).toBe(expected);
  });

  it('backs off 1 s, 2 s, 4 s … up to a minute, with jitter', () => {
    expect([1, 2, 3, 7, 20].map((n) => backoff(n, 1))).toEqual([1000, 2000, 4000, 60_000, 60_000]);
    expect(backoff(1, 0)).toBe(500);
  });
});

describe('Outbox (spec 027)', () => {
  it('sends in order and removes an item only once acknowledged', async () => {
    const f = fixture();
    await f.outbox.enqueue(f.write('a'));
    await f.outbox.enqueue(f.write('b'));
    await f.outbox.drain();
    expect(f.received).toEqual(['a', 'b']);
    expect(f.done).toEqual(['a', 'b']);
    expect(f.db.outboxRows.size).toBe(0);
    expect(f.outbox.getSnapshot().lastSyncedAt).toBeDefined();
  });

  it('ignores a second enqueue with the same id', async () => {
    const f = fixture();
    f.setAnswer(() => new NetworkError());
    await f.outbox.enqueue(f.write('a'));
    await f.outbox.enqueue(f.write('a'));
    expect(f.db.outboxRows.size).toBe(1);
  });

  it('keeps writes through a "reload" and sends them once the connection is back', async () => {
    const f = fixture();
    f.setAnswer(() => new NetworkError());
    await f.outbox.enqueue(f.write('a'));
    await f.outbox.enqueue(f.write('b'));
    await f.outbox.drain();
    expect(f.outbox.getSnapshot().offline).toBe(true);
    // Only "a" was tried: "b" never overtakes it.
    expect(f.received.every((id) => id === 'a')).toBe(true);

    const reloaded = f.reopen();
    await reloaded.load();
    expect(reloaded.getSnapshot().items.map((item) => item.id)).toEqual(['a', 'b']);
    f.setAnswer(() => ({ ok: true }));
    f.received.length = 0;
    await reloaded.retryAll();
    expect(f.received).toEqual(['a', 'b']);
    expect(f.db.outboxRows.size).toBe(0);
  });

  it('retries a transient failure with backoff, then succeeds', async () => {
    const f = fixture();
    let calls = 0;
    f.setAnswer(() => (++calls < 3 ? new ApiError('down', 503) : { ok: true }));
    await f.outbox.enqueue(f.write('a'));
    await f.outbox.drain();
    expect(f.outbox.getSnapshot().items[0]).toMatchObject({ attempts: 1, state: 'pending' });
    await f.advance(999);
    expect(calls).toBe(1);
    await f.advance(1);
    expect(calls).toBe(2);
    await f.advance(2000);
    expect(calls).toBe(3);
    expect(f.db.outboxRows.size).toBe(0);
  });

  it('marks a refusal as error and a 409 as conflict, keeps both, and carries on with the rest', async () => {
    const f = fixture();
    f.setAnswer((item) =>
      item.id === 'a' ? new ApiError('Reps are required.', 400) : item.id === 'b' ? new ApiError('changed', 409, undefined, 'PLAN_CHANGED') : { ok: true },
    );
    await f.outbox.enqueue(f.write('a'));
    await f.outbox.enqueue(f.write('b'));
    await f.outbox.enqueue(f.write('c'));
    await f.outbox.drain();
    expect(states(f.outbox)).toEqual(['a:error', 'b:conflict']);
    expect(f.outbox.getSnapshot().items[0].lastError).toBe('Reps are required.');
  });

  it('holds an item whose dependency failed, and discarding the dependency discards it too', async () => {
    const f = fixture();
    f.setAnswer((item) => (item.id === 'workout' ? new ApiError('nope', 400) : { ok: true }));
    await f.outbox.enqueue(f.write('workout'));
    await f.outbox.enqueue(f.write('set', { dependsOn: ['workout'] }));
    await f.outbox.enqueue(f.write('other'));
    await f.outbox.drain();
    expect(f.received).toEqual(['workout', 'other']);
    expect(states(f.outbox)).toEqual(['workout:error', 'set:pending']);
    await f.outbox.discard('workout');
    expect(f.db.outboxRows.size).toBe(0);
  });

  it('sends a dependent item after its dependency is acknowledged', async () => {
    const f = fixture();
    await f.outbox.enqueue(f.write('set', { dependsOn: ['workout'] }));
    await f.outbox.drain();
    expect(f.received).toEqual(['set']); // "workout" is not in the outbox: already acknowledged.
  });

  it('pauses everything on 401 until the account signs in again', async () => {
    const f = fixture();
    f.setAnswer(() => new ApiError('expired', 401));
    await f.outbox.enqueue(f.write('a'));
    await f.outbox.enqueue(f.write('b'));
    await f.outbox.drain();
    expect(states(f.outbox)).toEqual(['a:auth', 'b:pending']);
    expect(f.received).toEqual(['a']);
    f.setAnswer(() => ({ ok: true }));
    await f.outbox.drain();
    expect(f.received).toEqual(['a']);
    await f.outbox.resumeAuth();
    expect(f.received).toEqual(['a', 'a', 'b']);
    expect(f.db.outboxRows.size).toBe(0);
  });

  it('retries an error item on request', async () => {
    const f = fixture();
    let fail = true;
    f.setAnswer(() => (fail ? new ApiError('bad', 400) : { ok: true }));
    await f.outbox.enqueue(f.write('a'));
    await f.outbox.drain();
    fail = false;
    await f.outbox.retry('a');
    await f.outbox.drain();
    expect(f.db.outboxRows.size).toBe(0);
  });

  it('shares one run between concurrent drains, so nothing is sent twice at once', async () => {
    const f = fixture();
    await f.outbox.enqueue(f.write('a'));
    await Promise.all([f.outbox.drain(), f.outbox.drain(), f.outbox.drain()]);
    expect(f.received).toEqual(['a']);
  });

  it('refuses a write for a module that must stay online-only', async () => {
    const f = fixture();
    await expect(f.outbox.enqueue(f.write('a', { kind: 'loans.payment' }))).rejects.toThrow('may not be stored');
    await expect(f.outbox.enqueue(f.write('b', { kind: 'spending.ingest' }))).rejects.toThrow('may not be stored');
    expect(f.db.outboxRows.size).toBe(0);
  });
});

describe('OfflineCache (spec 027)', () => {
  it('stores only the allowed modules and never money data', async () => {
    const db = memoryDb();
    const cache = new OfflineCache(db.cache, () => 0);
    await cache.put('training:plans', [1]);
    expect(await cache.get('training:plans')).toEqual([1]);
    for (const key of ['loans:list', 'cashflow:x', 'stocks:lots', 'spending:payments', 'items:all', 'boards:work', 'settings:x']) {
      await expect(cache.put(key, 1)).rejects.toThrow('may not be stored');
    }
    expect(db.cacheRows.size).toBe(1);
  });

  it("allows the shell's portal state by exact key only", async () => {
    const cache = new OfflineCache(memoryDb().cache, () => 0);
    await cache.put('shell:portal', { access: {} });
    await expect(cache.put('shell:loans', 1)).rejects.toThrow('may not be stored');
  });

  it('drops entries unused for 30 days, and reading refreshes one', async () => {
    let now = 0;
    const db = memoryDb();
    const cache = new OfflineCache(db.cache, () => now);
    await cache.put('nutrition:foods', ['a']);
    await cache.put('social:drafts', ['b']);
    now = CACHE_TTL_MS - 1;
    await cache.get('nutrition:foods');
    now = CACHE_TTL_MS + 10;
    expect(await cache.prune()).toBe(1);
    expect(await cache.get('nutrition:foods')).toEqual(['a']);
    expect(await cache.get('social:drafts')).toBeUndefined();
  });

  it('keeps the row a STALE_EDIT refusal carried, and a resolved write replaces it in place (spec 030)', async () => {
    const f = fixture();
    f.setAnswer((item) =>
      item.id === 'a'
        ? new ApiError('changed', 409, undefined, 'STALE_EDIT', { code: 'STALE_EDIT', current: { reps: 6, version: 1 } })
        : { ok: true },
    );
    await f.outbox.enqueue(f.write('a', { body: { reps: 8, baseVersion: 0 } }));
    await f.outbox.enqueue(f.write('later', { dependsOn: ['a'] }));
    await f.outbox.drain();
    const refused = f.outbox.getSnapshot().items.find((item) => item.id === 'a');
    expect(refused).toMatchObject({ state: 'conflict', lastErrorCode: 'STALE_EDIT', lastErrorCurrent: { reps: 6, version: 1 } });
    expect(states(f.outbox)).toEqual(['a:conflict', 'later:pending']);

    await f.outbox.replace('a', { id: 'a2', body: { reps: 8, baseVersion: 1 } });
    await f.outbox.drain();
    expect(f.received.slice(-2)).toEqual(['a2', 'later']);
    expect(f.db.outboxRows.size).toBe(0);
  });

  it('remembers whether a write may have reached the server (spec 031)', async () => {
    const f = fixture();
    f.setAnswer(() => new NetworkError(undefined, true));
    await f.outbox.enqueue(f.write('offline'));
    await f.outbox.drain();
    expect(f.outbox.getSnapshot().items[0].maybeSent).toBeUndefined();
    f.setAnswer(() => new NetworkError());
    await f.advance(60_000);
    expect(f.outbox.getSnapshot().items[0].maybeSent).toBe(true);
  });
  it('keeps what a send saved, even when that send then fails (spec 032)', async () => {
    const db = memoryDb();
    const bodies: unknown[] = [];
    let attempt = 0;
    const outbox = new Outbox({
      store: db.outbox,
      now: () => 0,
      random: () => 1,
      setTimer: () => undefined,
      send: async (item, save) => {
        bodies.push(item.body);
        attempt += 1;
        if (attempt === 1) {
          await save({ photos: ['uploaded'] });
          throw new NetworkError();
        }
        return { ok: true };
      },
    });
    await outbox.enqueue({ id: 'draft', kind: 'social.post', method: 'POST', path: '/posts', body: { photos: [] } });
    await outbox.drain();
    expect(outbox.getSnapshot().items[0]).toMatchObject({ body: { photos: ['uploaded'] }, attempts: 1, maybeSent: true });
    expect([...db.outboxRows.values()][0].body).toEqual({ photos: ['uploaded'] });
    await outbox.retry('draft');
    await outbox.drain();
    expect(bodies).toEqual([{ photos: [] }, { photos: ['uploaded'] }]);
    expect(db.outboxRows.size).toBe(0);
  });
  it('holds a write queued more than 30 days ago until the person confirms it (spec 034)', async () => {
    const f = fixture();
    f.setAnswer(() => new NetworkError(undefined, true));
    await f.outbox.enqueue(f.write('old'));
    await f.outbox.enqueue(f.write('after', { dependsOn: ['old'] }));
    await f.outbox.drain();
    expect(f.received).toEqual(['old']);
    f.setAnswer(() => ({ ok: true }));
    await f.advance(HOLD_AFTER_MS + 1);
    expect(states(f.outbox)).toEqual(['old:held', 'after:held']);
    expect(f.received).toEqual(['old']);
    // "Sync now" does not send it either.
    await f.outbox.retryAll();
    expect(f.received).toEqual(['old']);
    await f.outbox.confirm('old');
    await f.outbox.drain();
    expect(f.received).toEqual(['old', 'old']);
    expect(states(f.outbox)).toEqual(['after:held']);
    await f.outbox.confirm('after');
    await f.outbox.drain();
    expect(f.db.outboxRows.size).toBe(0);
  });
});

describe('a stuck storage (LP-359)', () => {
  class Stuck extends Error {}

  /** An outbox whose store stops answering when `stuck` is set. */
  function stuckFixture() {
    const db = memoryDb();
    const received: { id: string; key: string }[] = [];
    const done: string[] = [];
    const counted: string[] = [];
    let stuck = false;
    let answer: () => unknown = () => ({ ok: true });
    const guard = <A extends unknown[], R>(fn: (...args: A) => Promise<R>) => (...args: A) => (stuck ? Promise.reject(new Stuck()) : fn(...args));
    const outbox = new Outbox({
      store: { all: guard(db.outbox.all), put: guard(db.outbox.put), remove: guard(db.outbox.remove) },
      send: async (item) => {
        received.push({ id: item.id, key: item.id });
        const result = answer();
        if (result instanceof Error) throw result;
        return result;
      },
      onDone: (item) => done.push(item.id),
      // Retries never fire on their own here.
      setTimer: () => undefined,
      clearTimer: () => undefined,
      stalled: (error) => error instanceof Stuck,
      onStall: () => counted.push('stall'),
      onDirect: () => counted.push('direct'),
    });
    const write = (id: string, extra: Partial<EnqueueInput> = {}): EnqueueInput => ({ id, kind: 'nutrition.entry', method: 'POST', path: `/nutrition/entries`, body: { id }, ...extra });
    return { db, outbox, write, received, done, counted, stick: (value: boolean) => (stuck = value), setAnswer: (fn: () => unknown) => (answer = fn) };
  }

  it('sends a new write straight to the server, under its own id, and reports it done', async () => {
    const f = stuckFixture();
    f.stick(true);
    await f.outbox.enqueue(f.write('meal-1'));
    expect(f.received).toEqual([{ id: 'meal-1', key: 'meal-1' }]);
    expect(f.done).toEqual(['meal-1']);
    expect(f.counted).toEqual(['stall', 'direct']);
    expect(f.outbox.count()).toBe(0);
  });

  it('fails with the storage error when there is no connection either', async () => {
    const f = stuckFixture();
    f.stick(true);
    f.setAnswer(() => new NetworkError());
    await expect(f.outbox.enqueue(f.write('meal-1'))).rejects.toBeInstanceOf(Stuck);
    expect(f.done).toEqual([]);
    expect(f.counted).toEqual(['stall']);
  });

  it('passes a refusal on as the server said it', async () => {
    const f = stuckFixture();
    f.stick(true);
    f.setAnswer(() => new ApiError('no such food', 404));
    await expect(f.outbox.enqueue(f.write('meal-1'))).rejects.toMatchObject({ status: 404 });
  });

  it('never overtakes an earlier write that still waits, or one it depends on', async () => {
    const f = stuckFixture();
    f.setAnswer(() => new NetworkError());
    await f.outbox.enqueue(f.write('start'));
    await f.outbox.drain();
    expect(f.outbox.count(['pending'])).toBe(1);
    f.stick(true);
    f.setAnswer(() => ({ ok: true }));
    const before = f.received.length;
    await expect(f.outbox.enqueue(f.write('set', { dependsOn: ['start'] }))).rejects.toBeInstanceOf(Stuck);
    await expect(f.outbox.enqueue(f.write('meal'))).rejects.toBeInstanceOf(Stuck);
    expect(f.received.length).toBe(before);
  });

  it('does not send a write it already holds', async () => {
    const f = stuckFixture();
    f.setAnswer(() => new NetworkError());
    await f.outbox.enqueue(f.write('meal-1'));
    await f.outbox.drain();
    f.stick(true);
    const before = f.received.length;
    await f.outbox.enqueue(f.write('meal-1'));
    expect(f.received.length).toBe(before);
  });

  it('keeps every other store error as it was', async () => {
    const f = stuckFixture();
    const outbox = new Outbox({
      store: { ...f.db.outbox, put: () => Promise.reject(new Error('quota')) },
      send: async () => ({ ok: true }),
      stalled: (error) => error instanceof Stuck,
    });
    await expect(outbox.enqueue(f.write('meal-1'))).rejects.toThrow('quota');
  });
});

describe('a storage that is silent before it fails (LP-361)', () => {
  class Stuck extends Error {}
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

  /** An outbox whose store answers only when told to, and whose patience runs out only when told to. */
  function silentFixture() {
    const db = memoryDb();
    const received: OutboxItem[] = [];
    const done: string[] = [];
    const counted: string[] = [];
    const timers: { ms: number; fn: () => void }[] = [];
    let answer: () => unknown = () => ({ ok: true });
    let open!: () => void;
    let fail!: (error: Error) => void;
    const gate: Promise<void> = new Promise((resolve, reject) => {
      open = resolve;
      fail = reject;
    });
    gate.catch(() => undefined);
    const outbox = new Outbox({
      store: { ...db.outbox, all: () => gate.then(() => db.outbox.all()) },
      send: async (item) => {
        received.push(item);
        const result = await answer();
        if (result instanceof Error) throw result;
        return result;
      },
      onDone: (item) => done.push(item.id),
      setTimer: (fn, ms) => {
        const timer = { ms, fn };
        timers.push(timer);
        return timer;
      },
      clearTimer: (timer) => void timers.splice(timers.indexOf(timer as (typeof timers)[number]) >>> 0, 1),
      stalled: (error) => error instanceof Stuck,
      onStall: () => counted.push('stall'),
      onDirect: () => counted.push('direct'),
    });
    const write = (id: string): EnqueueInput => ({ id, kind: 'nutrition.entry', method: 'POST', path: '/nutrition/entries', body: { id } });
    const runOut = () => timers.find((timer) => timer.ms === PATIENCE_MS)?.fn();
    return { db, outbox, write, received, done, counted, timers, runOut, answerStore: () => open(), failStore: () => fail(new Stuck()), setAnswer: (fn: () => unknown) => (answer = fn) };
  }

  it('sends the write once patience runs out, without waiting for the store to fail', async () => {
    const f = silentFixture();
    const saving = f.outbox.enqueue(f.write('meal-1'));
    await settle();
    expect(f.received).toEqual([]);
    f.runOut();
    await saving;
    expect(f.received.map((item) => item.id)).toEqual(['meal-1']);
    expect(f.done).toEqual(['meal-1']);
    expect(f.counted).toEqual(['stall', 'direct']);
    f.failStore();
    await settle();
    expect(f.received.length).toBe(1);
  });

  it('keeps nothing when the store answers after the server did', async () => {
    const f = silentFixture();
    const saving = f.outbox.enqueue(f.write('meal-1'));
    f.runOut();
    await saving;
    f.answerStore();
    await settle();
    expect(await f.db.outbox.all()).toEqual([]);
    expect(f.received.length).toBe(1);
    expect(f.done).toEqual(['meal-1']);
  });

  it('keeps nothing that the server refused', async () => {
    const f = silentFixture();
    f.setAnswer(() => new ApiError('no such food', 404));
    const saving = f.outbox.enqueue(f.write('meal-1'));
    f.runOut();
    await expect(saving).rejects.toMatchObject({ status: 404 });
    f.answerStore();
    await settle();
    expect(await f.db.outbox.all()).toEqual([]);
  });

  it('is kept after all when there is no connection and the store answers late', async () => {
    const f = silentFixture();
    f.setAnswer(() => new NetworkError());
    const saving = f.outbox.enqueue(f.write('meal-1'));
    f.runOut();
    await settle();
    f.answerStore();
    await saving;
    // No answer does not mean it did not arrive.
    expect(await f.db.outbox.all()).toMatchObject([{ id: 'meal-1', state: 'pending', maybeSent: true }]);
  });

  it('fails with the storage error when there is no connection and the store fails too', async () => {
    const f = silentFixture();
    f.setAnswer(() => new NetworkError('offline', true));
    const saving = f.outbox.enqueue(f.write('meal-1'));
    f.runOut();
    await settle();
    f.failStore();
    await expect(saving).rejects.toBeInstanceOf(Stuck);
    expect(f.counted).toEqual(['stall']);
  });

  it('leaves no timer behind when the store answers in time', async () => {
    const f = silentFixture();
    f.answerStore();
    await f.outbox.enqueue(f.write('meal-1'));
    await f.outbox.drain();
    expect(f.timers).toEqual([]);
    expect(f.counted).toEqual([]);
    expect(f.done).toEqual(['meal-1']);
  });
});
