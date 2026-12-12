import { LIVE_FOR_MS, liveSessions } from './live-sessions';
import { SessionsService } from './sessions.service';

const USER = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const OTHER = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const SID = 'cccccccccccccccccccccccc';
const now = new Date('2026-12-12T10:00:00Z');
const later = (ms: number) => new Date(now.getTime() + ms);

/** One session row; `answer` can hold the read back to race it against a sign-out. */
function fixture(expiresAt = later(60 * 60_000)) {
  const row = { revokedAt: null as Date | null, expiresAt };
  let gate: Promise<void> = Promise.resolve();
  const findOne = jest.fn((filter: { expiresAt: { $gt: Date } }) => {
    const found = row.revokedAt === null && row.expiresAt > filter.expiresAt.$gt ? { expiresAt: row.expiresAt } : null;
    return { select: () => ({ lean: async () => (await gate, found) }) };
  });
  const end = jest.fn(async () => {
    row.revokedAt = now;
    return { matchedCount: 1, modifiedCount: 1 };
  });
  const service = new SessionsService({ findOne, updateOne: end, updateMany: end } as never);
  return { service, findOne, hold: () => new Promise<() => void>((ready) => (gate = new Promise<void>((open) => ready(open)))) };
}

beforeEach(() => liveSessions.forget(USER));

describe('is this session still signed in (LP-372)', () => {
  it('asks the database once in half a minute, per person and session', async () => {
    const f = fixture();
    expect(await f.service.isLive(USER, SID, now)).toBe(true);
    expect(await f.service.isLive(USER, SID, later(LIVE_FOR_MS - 1))).toBe(true);
    expect(f.findOne).toHaveBeenCalledTimes(1);
    await f.service.isLive(OTHER, SID, now);
    expect(f.findOne).toHaveBeenCalledTimes(2);
    await f.service.isLive(USER, SID, later(LIVE_FOR_MS));
    expect(f.findOne).toHaveBeenCalledTimes(3);
  });

  it.each([
    ['signing out', (s: SessionsService) => s.revoke(USER, SID, 'logout')],
    ['ending it from another device', (s: SessionsService) => s.revokeOwn(USER, SID)],
    ['ending all of them', (s: SessionsService) => s.revokeAll(USER, 'suspended')],
  ])('refuses it at once after %s', async (_name, end) => {
    const f = fixture();
    expect(await f.service.isLive(USER, SID, now)).toBe(true);
    await end(f.service);
    expect(await f.service.isLive(USER, SID, now)).toBe(false);
  });

  it('does not keep an answer that was read before a sign-out and came back after it', async () => {
    const f = fixture();
    const open = await f.hold();
    const asked = f.service.isLive(USER, SID, now);
    await f.service.revoke(USER, SID, 'logout');
    open();
    await asked;
    expect(await f.service.isLive(USER, SID, now)).toBe(false);
  });

  it('never outlives the session, and never keeps a refusal', async () => {
    const f = fixture(later(5_000));
    expect(await f.service.isLive(USER, SID, now)).toBe(true);
    expect(await f.service.isLive(USER, SID, later(5_000))).toBe(false);
    await f.service.isLive(USER, SID, later(5_000));
    expect(f.findOne).toHaveBeenCalledTimes(3);
  });
});

describe('a pair not used yet (LP-382)', () => {
  function pending() {
    const row: { expiresAt: Date; pendingPair?: string } = { expiresAt: later(60 * 60_000), pendingPair: 'p2' };
    const findOne = jest.fn(() => ({ select: () => ({ lean: async () => ({ ...row }) }) }));
    const updateOne = jest.fn(async (filter: { pendingPair?: string }) => {
      if (filter.pendingPair && filter.pendingPair === row.pendingPair) delete row.pendingPair;
      return { matchedCount: 1, modifiedCount: 1 };
    });
    return { service: new SessionsService({ findOne, updateOne } as never), findOne, updateOne, row };
  }

  it('is not remembered until a token of that pair is used, and that use clears it once', async () => {
    const f = pending();
    // The old pair's access token: live, but not remembered, so the new pair's first use is seen.
    expect(await f.service.isLive(USER, SID, now, 'p1')).toBe(true);
    expect(await f.service.isLive(USER, SID, now, 'p1')).toBe(true);
    expect(f.findOne).toHaveBeenCalledTimes(2);
    expect(f.updateOne).not.toHaveBeenCalled();

    expect(await f.service.isLive(USER, SID, now, 'p2')).toBe(true);
    expect(f.updateOne).toHaveBeenCalledWith(expect.objectContaining({ pendingPair: 'p2' }), { $unset: { pendingPair: 1 } });
    await Promise.resolve();
    expect(f.row.pendingPair).toBeUndefined();
    // Now remembered: the next request asks nothing.
    await f.service.isLive(USER, SID, now, 'p2');
    expect(f.findOne).toHaveBeenCalledTimes(3);
  });
});

it('finds which of 1,200 sign-ins are over in three reads (LP-379)', async () => {
  const ids = Array.from({ length: 1200 }, (_, n) => n.toString(16).padStart(24, '0'));
  const over = new Set([ids[3], ids[700]]);
  const find = jest.fn((filter: { _id: { $in: string[] } }) => ({
    select: () => ({ lean: async () => filter._id.$in.filter((id) => !over.has(id)).map((_id) => ({ _id })) }),
  }));
  const service = new SessionsService({ find } as never);
  expect([...(await service.ended([...ids, 'not-an-id'], now))].sort()).toEqual([ids[3], ids[700], 'not-an-id'].sort());
  expect(find).toHaveBeenCalledTimes(3);
});
