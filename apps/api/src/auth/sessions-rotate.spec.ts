import { pairId, REFRESH_GRACE_MS, type SessionState } from './session-rules';
import { SessionsService } from './sessions.service';

const USER = '6ad7abe3ddd445ee5d691800';
const SID = '6ad7abe3ddd445ee5d691801';
const now = new Date('2026-12-12T12:00:00Z');
const longAgo = new Date(now.getTime() - REFRESH_GRACE_MS - 60_000);

describe('a lost answer whose reissue matched nothing (LP-383)', () => {
  /** The row changes between this refresh's read and its reissue, which then matches nothing. */
  function raced(change: Partial<SessionState>) {
    const row: SessionState = {
      expiresAt: new Date(now.getTime() + 60 * 60_000),
      previousHash: 'old',
      rotatedAt: longAgo,
      pendingPair: pairId('lost'),
    };
    const findOne = jest.fn(() => ({ select: () => ({ lean: async () => ({ ...row }) }) }));
    const findOneAndUpdate = jest
      .fn()
      .mockResolvedValueOnce(null)
      .mockImplementationOnce(async () => {
        Object.assign(row, change);
        return null;
      });
    const updateOne = jest.fn(async () => ({ matchedCount: 1, modifiedCount: 1 }));
    const service = new SessionsService({ findOne, findOneAndUpdate, updateOne } as never);
    const rotate = () => service.rotate({ id: SID, userId: USER, presentedHash: 'old', nextHash: 'next', expiresAt: row.expiresAt, now });
    return { rotate, updateOne };
  }

  it('keeps the session when another refresh with the same token was reissued first', async () => {
    const f = raced({ rotatedAt: now, pendingPair: pairId('winner') });
    expect(await f.rotate()).toBe('REFRESH_SUPERSEDED');
    expect(f.updateOne).not.toHaveBeenCalled();
  });

  it('still ends the session when the pair was used in between', async () => {
    const f = raced({ pendingPair: undefined });
    expect(await f.rotate()).toBe('REFRESH_REUSED');
    expect(f.updateOne).toHaveBeenCalledWith(
      expect.objectContaining({ _id: SID, userId: USER }),
      { $set: expect.objectContaining({ revokedReason: 'replay' }) },
    );
  });

  it('only says the session ended when it was signed out in between', async () => {
    const f = raced({ revokedAt: now });
    expect(await f.rotate()).toBe('SESSION_ENDED');
    expect(f.updateOne).not.toHaveBeenCalled();
  });
});
