import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import type { AuthSessionInfo, RefreshRefusal } from '@life-portal/shared-types';
import { AuthSessionRecord, type SessionRevokeReason } from './schemas/auth-session.schema';
import { liveSessions } from './live-sessions';
import { pairId, refreshFailure, type SessionState } from './session-rules';


/**
 * Sign-in sessions (issue #27). Every query is scoped by `userId` as well as the session id, so
 * one account can never see or end another's sessions.
 */
@Injectable()
export class SessionsService {
  constructor(@InjectModel(AuthSessionRecord.name) private readonly sessions: Model<AuthSessionRecord>) {}

  async create(input: { id: Types.ObjectId; userId: string; tokenHash: string; device: string; expiresAt: Date }) {
    const now = new Date();
    await this.sessions.create({
      _id: input.id,
      userId: input.userId,
      tokenHash: input.tokenHash,
      device: input.device.slice(0, 80),
      lastUsedAt: now,
      expiresAt: input.expiresAt,
    });
  }

  /**
   * Swaps the session's token for a new one, atomically: the filter requires the presented hash
   * to be the current one, so of two simultaneous refreshes with one token exactly one wins.
   * Returns `null` when it rotated; otherwise why not (`refreshFailure`). A replay revokes the session.
   */
  async rotate(input: {
    id: string;
    userId: string;
    presentedHash: string;
    nextHash: string;
    expiresAt: Date;
    now?: Date;
  }): Promise<RefreshRefusal | null> {
    const now = input.now ?? new Date();
    if (!Types.ObjectId.isValid(input.id)) return 'SESSION_ENDED';
    const filter = { _id: input.id, userId: input.userId };
    const rotated = await this.sessions.findOneAndUpdate(
      { ...filter, tokenHash: input.presentedHash, revokedAt: null, expiresAt: { $gt: now } },
      {
        $set: {
          tokenHash: input.nextHash,
          previousHash: input.presentedHash,
          rotatedAt: now,
          lastUsedAt: now,
          expiresAt: input.expiresAt,
          pendingPair: pairId(input.nextHash),
        },
      },
      { projection: { _id: 1 } },
    );
    if (rotated) {
      // LP-382: the next request must read `pendingPair`, not the kept answer.
      liveSessions.drop(input.userId, input.id);
      return null;
    }

    const readState = () =>
      this.sessions.findOne(filter).select('revokedAt expiresAt previousHash rotatedAt pendingPair').lean<SessionState>();
    const state = await readState();
    let failure = refreshFailure(state, input.presentedHash, now);
    if (failure.code === 'ANSWER_LOST') {
      // LP-382: the same rotation again, for a phone that never got the first answer. The filter
      // requires the same pair, still unused: a use in between makes this a replay after all.
      const reissued = await this.sessions.findOneAndUpdate(
        { ...filter, previousHash: input.presentedHash, pendingPair: state?.pendingPair, revokedAt: null },
        { $set: { tokenHash: input.nextHash, rotatedAt: now, lastUsedAt: now, expiresAt: input.expiresAt, pendingPair: pairId(input.nextHash) } },
        { projection: { _id: 1 } },
      );
      if (reissued) {
        liveSessions.drop(input.userId, input.id);
        return null;
      }
      // LP-383: a miss is either that use, or a simultaneous refresh with the same token that was
      // reissued first. Only the row as it is now tells them apart; the second is an ordinary race.
      failure = refreshFailure(await readState(), input.presentedHash, now);
      if (failure.code === 'ANSWER_LOST') return 'REFRESH_SUPERSEDED';
    }
    if (failure.revoke) await this.revoke(input.userId, input.id, 'replay');
    return failure.code;
  }

  /**
   * Whether an access token's session is still signed in. Asked by every request, so a live answer
   * is kept for half a minute (`live-sessions.ts`); whatever ends a session forgets it at once.
   *
   * LP-382: the first use of an access token from the newest pair (`pid`) clears `pendingPair`,
   * so from then on the token it replaced is a replay again: one write per rotation, never
   * awaited. A session whose pair is still unused is not kept, so that first use reaches here.
   */
  async isLive(userId: string, id: string, now = new Date(), pid?: string): Promise<boolean> {
    if (!Types.ObjectId.isValid(id) || !Types.ObjectId.isValid(userId)) return false;
    if (liveSessions.has(userId, id, now.getTime())) return true;
    const asked = liveSessions.generation();
    const found = await this.sessions
      .findOne({ _id: id, userId, revokedAt: null, expiresAt: { $gt: now } })
      .select('expiresAt pendingPair')
      .lean<{ expiresAt: Date; pendingPair?: string }>();
    if (!found) return false;
    if (found.pendingPair && pid === found.pendingPair) {
      void this.sessions.updateOne({ _id: id, userId, pendingPair: pid }, { $unset: { pendingPair: 1 } }).catch(() => undefined);
    }
    if (!found.pendingPair || pid === found.pendingPair) liveSessions.remember(userId, id, found.expiresAt.getTime(), now.getTime(), asked);
    return true;
  }

  /** LP-379: which of these sign-ins are over, 500 a read: the live connection asks for everyone at once. */
  async ended(ids: readonly string[], now = new Date()): Promise<Set<string>> {
    const over = new Set(ids);
    const valid = [...over].filter((id) => Types.ObjectId.isValid(id));
    for (let from = 0; from < valid.length; from += 500) {
      const rows = await this.sessions
        .find({ _id: { $in: valid.slice(from, from + 500) }, revokedAt: null, expiresAt: { $gt: now } })
        .select('_id')
        .lean<{ _id: Types.ObjectId }[]>();
      for (const row of rows) over.delete(String(row._id));
    }
    return over;
  }

  async list(userId: string, currentId: string, now = new Date()): Promise<AuthSessionInfo[]> {
    const rows = await this.sessions
      .find({ userId, revokedAt: null, expiresAt: { $gt: now } })
      .sort({ lastUsedAt: -1 })
      .select('device createdAt lastUsedAt')
      .lean<{ _id: Types.ObjectId; device: string; createdAt: Date; lastUsedAt: Date }[]>();
    return rows.map((row) => ({
      id: String(row._id),
      device: row.device,
      createdAt: row.createdAt.toISOString(),
      lastUsedAt: row.lastUsedAt.toISOString(),
      current: String(row._id) === currentId,
    }));
  }

  async revoke(userId: string, id: string, reason: SessionRevokeReason): Promise<void> {
    if (!Types.ObjectId.isValid(id)) return;
    await this.sessions.updateOne({ _id: id, userId, revokedAt: null }, { $set: { revokedAt: new Date(), revokedReason: reason } });
    liveSessions.forget(userId);
  }

  /** Ends one of your own sessions; another account's id is simply not found. */
  async revokeOwn(userId: string, id: string): Promise<void> {
    if (!Types.ObjectId.isValid(id)) throw new NotFoundException('That session was not found.');
    const result = await this.sessions.updateOne(
      { _id: id, userId, revokedAt: null },
      { $set: { revokedAt: new Date(), revokedReason: 'revoked' } },
    );
    liveSessions.forget(userId);
    if (result.matchedCount === 0) throw new NotFoundException('That session was not found.');
  }

  /** Ends every session of the account, except `keepId` when given. Returns how many ended. */
  async revokeAll(userId: string, reason: SessionRevokeReason, keepId?: string): Promise<number> {
    const filter: Record<string, unknown> = { userId, revokedAt: null };
    if (keepId && Types.ObjectId.isValid(keepId)) filter['_id'] = { $ne: new Types.ObjectId(keepId) };
    const result = await this.sessions.updateMany(filter, { $set: { revokedAt: new Date(), revokedReason: reason } });
    liveSessions.forget(userId);
    return result.modifiedCount;
  }
}
