import { coachCredits, creditLotExpiry, type CreditLotFacts } from './coach-credits';

const UNIT = 10_000; // one credit = 1¢
const base = { today: '2026-12-10', creditMicros: UNIT, grantCredits: 500, reserveCredits: 100, months: [], lots: [] as CreditLotFacts[] };
const lot = (id: string, credits: number, boughtOn: string, extra: Partial<CreditLotFacts> = {}): CreditLotFacts => ({ id, credits, boughtOn, expiresOn: creditLotExpiry(boughtOn), ...extra });

describe('coachCredits (spec 058)', () => {
  it('starts the month full and spends real cost in credits', () => {
    expect(coachCredits(base)).toMatchObject({ monthGrant: 500, monthLeft: 500, boughtLeft: 0, left: 500, available: true, resetsOn: '2027-01-01', reserve: { credits: 100, used: 0, left: 100, available: true } });
    const used = coachCredits({ ...base, months: [{ month: '2026-12', grantCredits: 500, costMicros: 1_234_567 }] });
    expect(used).toMatchObject({ monthLeft: 377, left: 377, available: true });
  });

  it('uses bought credits after the month’s, then the assistant’s reserve; the reserve resets, lots do not', () => {
    const lots = [lot('a', 200, '2026-11-20')];
    const dec = coachCredits({ ...base, lots, months: [{ month: '2026-11', grantCredits: 500, costMicros: 5_500_000 }, { month: '2026-12', grantCredits: 500, costMicros: 6_000_000 }] });
    // November: 550 used, 50 of the lot. December: 600 used, 100 more of the lot.
    expect(dec).toMatchObject({ monthLeft: 0, boughtLeft: 50, left: 50, available: true, reserve: { used: 0 }, nextExpiry: { on: '2027-11-20', credits: 50 } });
    const out = coachCredits({ ...base, lots, months: [{ month: '2026-11', grantCredits: 500, costMicros: 5_500_000 }, { month: '2026-12', grantCredits: 500, costMicros: 7_300_000 }] });
    expect(out).toMatchObject({ left: 0, available: false, reserve: { used: 80, left: 20, available: true } });
    const wall = coachCredits({ ...base, lots, months: [{ month: '2026-11', grantCredits: 500, costMicros: 5_500_000 }, { month: '2026-12', grantCredits: 500, costMicros: 9_000_000 }] });
    expect(wall.reserve).toMatchObject({ used: 100, left: 0, available: false });
  });

  it('never charges a lot for answers from before it was bought', () => {
    // 500 granted, 560 used before the purchase (60 from the reserve), then 30 more.
    const bought = lot('b', 100, '2026-12-08', { startUsedMicros: 5_600_000 });
    const result = coachCredits({ ...base, lots: [bought], months: [{ month: '2026-12', grantCredits: 500, costMicros: 5_900_000 }] });
    expect(result).toMatchObject({ boughtLeft: 70, reserve: { used: 60 } });
  });

  it('drops expired and refunded lots', () => {
    const old = lot('old', 300, '2025-11-01');
    expect(coachCredits({ ...base, lots: [old] }).boughtLeft).toBe(0);
    const refunded = lot('r', 300, '2026-12-01', { refundedOn: '2026-12-05' });
    expect(coachCredits({ ...base, lots: [refunded] }).boughtLeft).toBe(0);
  });

  it('spends the credits that still count after another purchase was refunded (LP-515)', () => {
    // 420 used when the 350 were refunded (20 of them spent); the 300 pay for everything after.
    const lots = [lot('gone', 350, '2026-12-07', { startUsedMicros: 0, refundedOn: '2026-12-08', refundedUsedMicros: 4_200_000 }), lot('a', 150, '2026-12-08', { startUsedMicros: 4_200_000 }), lot('b', 150, '2026-12-09', { startUsedMicros: 4_200_000 })];
    const at = (credits: number) => coachCredits({ ...base, grantCredits: 400, reserveCredits: 300, lots, months: [{ month: '2026-12', grantCredits: 400, costMicros: credits * UNIT }] });
    expect(at(420)).toMatchObject({ monthLeft: 0, boughtLeft: 300, reserve: { used: 0 } });
    expect(at(600)).toMatchObject({ boughtLeft: 120, reserve: { used: 0 } });
    expect(at(730)).toMatchObject({ boughtLeft: 0, available: false, reserve: { used: 10 } });
  });

  it('refunded before the month’s credits ran out, a purchase covers nothing', () => {
    const lots = [lot('gone', 350, '2026-12-07', { refundedOn: '2026-12-08', refundedUsedMicros: 1_000_000 }), lot('a', 150, '2026-12-08')];
    expect(coachCredits({ ...base, lots, months: [{ month: '2026-12', grantCredits: 500, costMicros: 5_500_000 }] })).toMatchObject({ monthLeft: 0, boughtLeft: 100 });
  });

  it('counts a lot bought before this month in full from the 1st', () => {
    const result = coachCredits({ ...base, grantCredits: 0, lots: [lot('c', 100, '2026-10-15')], months: [{ month: '2026-12', grantCredits: 0, costMicros: 250_000 }] });
    expect(result).toMatchObject({ monthGrant: 0, monthLeft: 0, boughtLeft: 75 });
  });

  it('expires a year later', () => {
    expect(creditLotExpiry('2026-12-06')).toBe('2027-12-06');
    expect(creditLotExpiry('2028-02-29')).toBe('2029-03-01');
  });
});
