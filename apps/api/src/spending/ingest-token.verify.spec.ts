import * as bcryptjs from 'bcryptjs';
import { IngestTokenService } from './ingest-token.service';

/** LP-379: what a phone's token is checked against, and how older ones move to the quick hash. */
const ID = 'a'.repeat(24);
const SECRET = 'k'.repeat(43);
const OTHER = 'z'.repeat(43);
const TODAY = '2026-12-13';

function serving(fields: Record<string, unknown>) {
  const doc: Record<string, unknown> = { _id: ID, userId: 'user-1', expiresAt: '2027-01-01', ...fields };
  const service = new IngestTokenService({
    findById: async () => doc,
    updateOne: async (_filter: unknown, change: { $set: { secretHash: string } }) => {
      doc['secretHash'] = change.$set.secretHash;
    },
    create: async (made: Record<string, unknown>) => {
      Object.assign(doc, made);
      return { _id: ID, toJSON: () => doc };
    },
  } as never);
  return { doc, service };
}

describe('IngestTokenService.verify', () => {
  it('replaces the slow hash of an older token the first time it is proven', async () => {
    const { doc, service } = serving({ secretHash: await bcryptjs.hash(SECRET, 4) });
    expect(await service.verify(`lp_${ID}_${OTHER}`, TODAY)).toBeNull();
    expect(String(doc['secretHash']).startsWith('$2')).toBe(true);
    for (let time = 0; time < 2; time += 1) {
      expect(await service.verify(`lp_${ID}_${SECRET}`, TODAY)).toEqual({ userId: 'user-1', tokenId: ID });
      expect(doc['secretHash']).toMatch(/^sha256:[0-9a-f]{64}$/);
    }
  });

  it('refuses a wrong secret, the stored hash itself, an expired and a revoked token', async () => {
    const { doc, service } = serving({});
    const { token } = await service.create('user-1', 'iPhone', '2027-01-01');
    expect(await service.verify(token, TODAY)).toEqual({ userId: 'user-1', tokenId: ID });
    expect(await service.verify(`lp_${ID}_${OTHER}`, TODAY)).toBeNull();
    expect(await service.verify(`lp_${ID}_${String(doc['secretHash']).slice(7)}`, TODAY)).toBeNull();
    expect(await service.verify(token, '2027-01-02')).toBeNull();
    doc['revokedAt'] = TODAY;
    expect(await service.verify(token, TODAY)).toBeNull();
  });
});
