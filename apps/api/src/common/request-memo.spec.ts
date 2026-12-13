import { Types } from 'mongoose';
import { NutritionService } from '../nutrition/nutrition.service';
import { copyOf, forgetRequest, perRequest, perRequestAlways, requestMemo, withRequestMemo } from './request-memo';

/** LP-325: a screen's call reads the same thing once, and only a GET shares anything. */
describe('perRequest', () => {
  it('reads once inside one request, and every time outside one', async () => {
    const read = jest.fn(async () => ({ n: 1 }));
    await withRequestMemo(async () => {
      const [a, b] = await Promise.all([perRequest('k', read), perRequest('k', read)]);
      expect(a).toBe(b);
      await perRequest('other', read);
    });
    expect(read).toHaveBeenCalledTimes(2);
    await perRequest('k', read);
    await perRequest('k', read);
    expect(read).toHaveBeenCalledTimes(4);
  });

  it('does not keep a failed read', async () => {
    let calls = 0;
    const read = async () => {
      calls += 1;
      if (calls === 1) throw new Error('down');
      return 'ok';
    };
    await withRequestMemo(async () => {
      await expect(perRequest('k', read)).rejects.toThrow('down');
      await expect(perRequest('k', read)).resolves.toBe('ok');
    });
  });

  it('shares nothing in a write: a POST reads again after it changes something', async () => {
    const read = jest.fn(async () => 1);
    for (const method of ['GET', 'POST']) {
      read.mockClear();
      await new Promise<void>((done) =>
        requestMemo()({ method } as never, {} as never, () => {
          void Promise.all([perRequest('k', read), perRequest('k', read)]).then(() => done());
        }),
      );
      expect(read).toHaveBeenCalledTimes(method === 'GET' ? 1 : 2);
    }
  });
});

describe('perRequestAlways (LP-372)', () => {
  it('shares in a write too, until the answer is dropped or the request is old', async () => {
    jest.useFakeTimers();
    try {
      const read = jest.fn(async () => 1);
      await withRequestMemo(async () => {
        await perRequestAlways('access:u', read);
        await perRequestAlways('access:u', read);
        expect(read).toHaveBeenCalledTimes(1);
        forgetRequest('access:u');
        await perRequestAlways('access:u', read);
        expect(read).toHaveBeenCalledTimes(2);
        // Work left running behind the answer must not live on an old one.
        jest.setSystemTime(Date.now() + 10_001);
        await perRequestAlways('access:u', read);
        expect(read).toHaveBeenCalledTimes(3);
      }, false);
    } finally {
      jest.useRealTimers();
    }
  });
});

describe('copyOf', () => {
  it('copies plain data and keeps an ObjectId an ObjectId', () => {
    const id = new Types.ObjectId();
    const shared = { id, day: new Date(0), list: [{ a: 1 }], byKey: new Map([['x', { b: 2 }]]) };
    const copy = copyOf(shared);
    copy.list[0].a = 9;
    copy.byKey.get('x')!.b = 9;
    expect(shared.list[0].a).toBe(1);
    expect(shared.byKey.get('x')!.b).toBe(2);
    expect(copy.id).toBe(id);
    expect(JSON.stringify(copy.id)).toBe(JSON.stringify(id));
    expect(copy.day).toEqual(shared.day);
  });
});

describe('the private-sharing baseline', () => {
  it('runs once for everyone in a process, however many ask at once (LP-397)', async () => {
    const foods = { updateMany: jest.fn().mockResolvedValue({}) };
    const profiles = { updateMany: jest.fn().mockResolvedValue({}) };
    const service = new NutritionService(
      {} as never, {} as never, foods as never, {} as never, {} as never, profiles as never,
      {} as never, {} as never, {} as never, {} as never, {} as never,
    );
    await Promise.all([service.ensurePrivateSharing(), service.ensurePrivateSharing()]);
    await service.ensurePrivateSharing();
    expect(foods.updateMany).toHaveBeenCalledTimes(1);
    expect(profiles.updateMany).toHaveBeenCalledTimes(1);
    // Every account's rows, and never the shared catalogue's, which belong to nobody.
    expect(foods.updateMany.mock.calls[0][0]).toEqual({ userId: { $exists: true }, privacyVersion: { $ne: 1 } });
  });

  it('tries again when it failed', async () => {
    const foods = { updateMany: jest.fn().mockRejectedValueOnce(new Error('down')).mockResolvedValue({}) };
    const profiles = { updateMany: jest.fn().mockResolvedValue({}) };
    const service = new NutritionService(
      {} as never, {} as never, foods as never, {} as never, {} as never, profiles as never,
      {} as never, {} as never, {} as never, {} as never, {} as never,
    );
    await expect(service.ensurePrivateSharing()).rejects.toThrow('down');
    await service.ensurePrivateSharing();
    expect(foods.updateMany).toHaveBeenCalledTimes(2);
  });
});
