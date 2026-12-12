import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { passwordMatches } from '../common/password-hash';
import { Model } from 'mongoose';
import { isValidObjectId } from 'mongoose';
import type { IngestTokenCreated, IngestTokenSummary } from '@life-portal/shared-types';
import { IngestToken } from './spending.schemas';

/**
 * LP-379: SHA-256, as `auth_sessions` keeps its tokens. The secret is 32 random bytes, not a
 * password somebody chose: there is nothing to guess, so a slow hash only slowed every message.
 */
const SHA = 'sha256:';
const shaOf = (secret: string) => SHA + createHash('sha256').update(secret).digest('hex');
/** Both sides are one fixed length, and the comparison takes the same time wherever they differ. */
const same = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/**
 * Presented as `lp_<tokenId>_<secret>`.
 *
 * The row id travels with the secret on purpose: naming the row means exactly one read and one
 * comparison however many tokens exist.
 */
const TOKEN_PATTERN = /^lp_([0-9a-fA-F]{24})_([A-Za-z0-9_-]{20,})$/;

/**
 * The fields the token page shows, and nothing else (LP-241).
 *
 * Never the row itself: it carries `secretHash` and `userId`, and the hash of a credential has no
 * reason to reach a browser.
 */
export function toTokenSummary(row: { toJSON(): unknown }): IngestTokenSummary {
  const r = row.toJSON() as Record<string, unknown>;
  const summary: IngestTokenSummary = {
    id: String(r['id'] ?? r['_id']),
    label: r['label'] as string,
    expiresAt: r['expiresAt'] as string,
    createdAt: r['createdAt'] as string,
    updatedAt: r['updatedAt'] as string,
  };
  if (r['lastUsedAt']) summary.lastUsedAt = r['lastUsedAt'] as string;
  if (r['revokedAt']) summary.revokedAt = r['revokedAt'] as string;
  return summary;
}

@Injectable()
export class IngestTokenService {
  constructor(@InjectModel(IngestToken.name) private readonly tokens: Model<IngestToken>) {}

  async list(userId: string): Promise<IngestTokenSummary[]> {
    const rows = await this.tokens.find({ userId }).sort({ createdAt: -1 });
    return rows.map(toTokenSummary);
  }

  /**
   * Mints a token and returns its plain value **once**.
   *
   * Only the hash is stored, so this response is the single moment the secret exists anywhere
   * outside the owner's phone. Losing it means minting another, which is the intended trade.
   */
  async create(userId: string, label: string, expiresAt: string): Promise<IngestTokenCreated> {
    const secret = randomBytes(32).toString('base64url');
    const created = await this.tokens.create({
      userId,
      label,
      expiresAt,
      secretHash: shaOf(secret),
    });
    return { ...toTokenSummary(created), token: `lp_${String(created._id)}_${secret}` };
  }

  /** Revokes rather than deletes, so a withdrawn credential stays auditable. */
  async revoke(userId: string, id: string, today: string): Promise<IngestTokenSummary> {
    if (!isValidObjectId(id)) throw new NotFoundException(`Token ${id} not found`);
    const updated = await this.tokens.findOneAndUpdate(
      { _id: id, userId },
      { $set: { revokedAt: today } },
      { new: true },
    );
    if (!updated) throw new NotFoundException(`Token ${id} not found`);
    return toTokenSummary(updated);
  }

  /**
   * The owner a presented token belongs to, or `null`.
   *
   * This is the whole of the multi-user story for ingest: a message can only ever reach the
   * account whose token signed it, so nothing about the message itself has to identify anyone.
   *
   * `today` is passed in rather than read from the clock so expiry is testable (principle V).
   */
  async verify(
    presented: string,
    today: string,
  ): Promise<{ userId: string; tokenId: string } | null> {
    const match = TOKEN_PATTERN.exec(presented.trim());
    if (!match) return null;

    const [, tokenId, secret] = match;
    const row = await this.tokens.findById(tokenId);
    if (!row || row.revokedAt) return null;
    if (row.expiresAt < today) return null;
    if (row.secretHash.startsWith(SHA)) return same(shaOf(secret), row.secretHash) ? { userId: row.userId, tokenId } : null;

    // A token made before LP-379 is a bcrypt hash. The first message that proves it replaces it.
    if (!(await passwordMatches(secret, row.secretHash))) return null;
    await this.tokens.updateOne({ _id: row._id, secretHash: row.secretHash }, { $set: { secretHash: shaOf(secret) } });

    return { userId: row.userId, tokenId };
  }

  /**
   * Stamped after a submission is accepted, not on every attempt.
   *
   * It is what the setup screen reads to say "capture is working", so it must mean a message
   * actually landed rather than that something once presented a credential.
   */
  async markUsed(tokenId: string, at: string): Promise<void> {
    await this.tokens.updateOne({ _id: tokenId }, { $set: { lastUsedAt: at } });
  }
}
