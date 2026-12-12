import { BadRequestException, ConflictException, UnprocessableEntityException, type CallHandler, type ExecutionContext } from '@nestjs/common';
import { lastValueFrom, of, throwError } from 'rxjs';
import { FakeModel } from '../training/fake-model.testing';
import { IdempotencyInterceptor, STALE_RUNNING_MS } from './idempotency.interceptor';

const T0 = Date.parse('2026-11-14T12:00:00.000Z');

function fixture() {
  const keys = new FakeModel([['userId', 'key']]);
  const interceptor = new IdempotencyInterceptor(keys as never);
  let now = T0;
  interceptor.now = () => now;
  const headers: Record<string, string> = {};
  const call = (
    handler: () => unknown,
    { key = 'op-0001-abcdef', user = 'user-a', method = 'POST', url = '/api/things', body = { a: 1 } as unknown } = {},
  ) => {
    const request = { method, url, originalUrl: url, body, user: { userId: user }, headers: { 'idempotency-key': key } };
    const context = {
      getType: () => 'http',
      switchToHttp: () => ({ getRequest: () => request, getResponse: () => ({ setHeader: (n: string, v: string) => (headers[n] = v) }) }),
    } as unknown as ExecutionContext;
    let runs = 0;
    const next: CallHandler = {
      handle: () => {
        runs++;
        try {
          return of(handler());
        } catch (error) {
          return throwError(() => error);
        }
      },
    };
    return { result: lastValueFrom(interceptor.intercept(context, next), { defaultValue: undefined }), runs: () => runs };
  };
  return { keys, interceptor, call, headers, tick: (ms: number) => (now += ms) };
}

describe('IdempotencyInterceptor (spec 027)', () => {
  it('runs a write once and replays its result for the same key', async () => {
    const f = fixture();
    let created = 0;
    const handler = () => ({ id: `row-${++created}` });
    const first = f.call(handler);
    expect(await first.result).toEqual({ id: 'row-1' });
    const again = f.call(handler);
    expect(await again.result).toEqual({ id: 'row-1' });
    expect(again.runs()).toBe(0);
    expect(created).toBe(1);
    expect(f.headers['Idempotent-Replayed']).toBe('true');
  });

  it('replays a refusal (4xx) the same way, without running again', async () => {
    const f = fixture();
    const refuse = () => {
      throw new BadRequestException('Reps are required.');
    };
    await expect(f.call(refuse).result).rejects.toBeInstanceOf(BadRequestException);
    const again = f.call(() => 'should not run');
    await expect(again.result).rejects.toMatchObject({ status: 400 });
    expect(again.runs()).toBe(0);
  });

  it('keeps nothing after a server error, so the write can be retried', async () => {
    const f = fixture();
    await expect(f.call(() => {
      throw new Error('database down');
    }).result).rejects.toThrow('database down');
    expect(f.keys.docs).toHaveLength(0);
    expect(await f.call(() => 'ok').result).toBe('ok');
  });

  it('does not keep a conflict (409), so the same write runs again once it is resolved (spec 028)', async () => {
    const f = fixture();
    await expect(f.call(() => {
      throw new ConflictException({ code: 'SESSION_CONFLICT', message: 'Another workout is open.' });
    }).result).rejects.toBeInstanceOf(ConflictException);
    expect(f.keys.docs).toHaveLength(0);
    const again = f.call(() => ({ id: 'started' }));
    expect(await again.result).toEqual({ id: 'started' });
    expect(again.runs()).toBe(1);
  });

  it('refuses the same key for a different write', async () => {
    const f = fixture();
    await f.call(() => 'first').result;
    await expect(f.call(() => 'second', { body: { a: 2 } }).result).rejects.toBeInstanceOf(UnprocessableEntityException);
    await expect(f.call(() => 'third', { url: '/api/other' }).result).rejects.toBeInstanceOf(UnprocessableEntityException);
  });

  it('keeps keys per user', async () => {
    const f = fixture();
    expect(await f.call(() => 'a', { user: 'user-a' }).result).toBe('a');
    expect(await f.call(() => 'b', { user: 'user-b' }).result).toBe('b');
  });

  it('answers 409 while the first attempt is running, and takes over a stale one', async () => {
    const f = fixture();
    f.keys.docs.push({
      _id: undefined as never,
      userId: 'user-a',
      key: 'op-0001-abcdef',
      fingerprint: '',
      state: 'running',
      startedAt: new Date(T0),
      expiresAt: new Date(T0 + 1),
    });
    // Same fingerprint as the call below.
    const probe = f.call(() => 'x', { key: 'probe-key-0001' });
    await probe.result;
    f.keys.docs[0]['fingerprint'] = f.keys.docs[1]['fingerprint'];
    await expect(f.call(() => 'y').result).rejects.toBeInstanceOf(ConflictException);
    f.tick(STALE_RUNNING_MS + 1);
    const taken = f.call(() => 'z');
    expect(await taken.result).toBe('z');
    expect(taken.runs()).toBe(1);
  });

  it('answers before the answer is stored, and shutdown waits for it (LP-379)', async () => {
    const f = fixture();
    const update = f.keys.updateOne.bind(f.keys);
    let release = () => undefined as void;
    f.keys.updateOne = (async (...args: Parameters<typeof update>) => {
      await new Promise<void>((resolve) => (release = resolve));
      return update(...args);
    }) as never;
    expect(await f.call(() => 'saved').result).toBe('saved');
    expect(f.keys.docs[0]['state']).toBe('running');
    // A repeat that comes meanwhile waits for it rather than being refused.
    const again = f.call(() => 'twice');
    let stopped = false;
    const stop = f.interceptor.beforeApplicationShutdown().then(() => (stopped = true));
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect(stopped).toBe(false);
    release();
    await stop;
    expect(f.keys.docs[0]['state']).toBe('done');
    expect(await again.result).toBe('saved');
    expect(again.runs()).toBe(0);
  });

  it('a write whose answer cannot be stored is never run again at once (LP-379)', async () => {
    const f = fixture();
    const update = f.keys.updateOne.bind(f.keys);
    let failures = 1;
    f.keys.updateOne = (async (...args: Parameters<typeof update>) => {
      if (failures-- > 0) throw new Error('database away');
      return update(...args);
    }) as never;
    expect(await f.call(() => 'one').result).toBe('one');
    const second = f.call(() => 'two');
    expect(await second.result).toBe('one');
    expect(second.runs()).toBe(0);

    failures = 2;
    const key = 'op-0002-abcdef';
    expect(await f.call(() => 'three', { key }).result).toBe('three');
    const third = f.call(() => 'four', { key });
    await expect(third.result).rejects.toBeInstanceOf(ConflictException);
    expect(third.runs()).toBe(0);
  });

  it('ignores reads, missing keys and anonymous requests, and refuses a malformed key', async () => {
    const f = fixture();
    expect(await f.call(() => 'read', { method: 'GET' }).result).toBe('read');
    expect(await f.call(() => 'anon', { user: '' }).result).toBe('anon');
    expect(f.keys.docs).toHaveLength(0);
    expect(() => f.call(() => 'bad', { key: 'short' })).toThrow(UnprocessableEntityException);
  });
});
