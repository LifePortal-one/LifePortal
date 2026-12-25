/**
 * Spec 058, phase 3: the coach's credits, derived on every read and never stored (FR-009a).
 *
 * A person has this month's credits (`grantCredits`, reset on the 1st) and the lots they bought
 * (each good for 12 months). Every coach answer has a recorded real cost; one credit is worth
 * `creditMicros` of it. The month's cost is charged to the month's credits first, then to the
 * lots live that month, oldest first; whatever is left over was answered by the assistant from
 * its own monthly reserve (the head coach cannot answer past the credits). A lot bought during a
 * month only covers cost recorded after it was bought (`startUsedMicros`), so assistant answers
 * from before the purchase never eat into it; a refunded lot covers nothing after its refund
 * (`refundedUsedMicros`), so the lots that still count pay for it. Pure: "today" is an argument.
 */

export interface CreditLotFacts {
  id: string;
  credits: number;
  /** YYYY-MM-DD. */
  boughtOn: string;
  /** YYYY-MM-DD, the first day it no longer counts (12 months after `boughtOn`). */
  expiresOn: string;
  /** The month's recorded chat cost when the lot was bought, in micros. */
  startUsedMicros?: number;
  /** YYYY-MM-DD: refunded; what is left of it is gone from that day. */
  refundedOn?: string;
  /**
   * The month's recorded chat cost when it was refunded: later answers never come out of it
   * (LP-515). Missing on a refund from before this was kept: it counts to the end of that month.
   */
  refundedUsedMicros?: number;
}

export interface CreditMonthFacts {
  /** YYYY-MM. */
  month: string;
  grantCredits: number;
  /** Every chat and summary call's recorded cost that month, in micros. */
  costMicros: number;
}

export interface CoachCredits {
  /** This month's credits, and how many of them are left. */
  monthGrant: number;
  monthLeft: number;
  /** Bought credits still usable today. */
  boughtLeft: number;
  /** monthLeft + boughtLeft. */
  left: number;
  /** Credits are left: the head coach may answer. */
  available: boolean;
  /** The soonest bought credits to expire, and how many. */
  nextExpiry?: { on: string; credits: number };
  /** The assistant's own allowance for when credits are gone. */
  reserve: { credits: number; used: number; left: number; available: boolean };
  /** YYYY-MM-DD: when the month's credits and the reserve come back. */
  resetsOn: string;
}

const monthStart = (month: string) => `${month}-01`;

function nextMonth(month: string): string {
  const [year, m] = month.split('-').map(Number);
  return new Date(Date.UTC(year, m, 1)).toISOString().slice(0, 7);
}

/** The day 12 months after a purchase (the 29th of February becomes the 1st of March). */
export function creditLotExpiry(boughtOn: string): string {
  const [year, month, day] = boughtOn.split('-').map(Number);
  return new Date(Date.UTC(year + 1, month - 1, day)).toISOString().slice(0, 10);
}

export function coachCredits(input: {
  today: string;
  creditMicros: number;
  /** This month's credits (the current tier's, or more if more was granted earlier this month). */
  grantCredits: number;
  reserveCredits: number;
  /** Recorded months; the current one may be missing (nothing used yet). */
  months: CreditMonthFacts[];
  lots: CreditLotFacts[];
}): CoachCredits {
  const unit = Math.max(1, Math.round(input.creditMicros));
  const current = input.today.slice(0, 7);
  const lots = [...input.lots].sort((a, b) => a.boughtOn.localeCompare(b.boughtOn) || (a.startUsedMicros ?? 0) - (b.startUsedMicros ?? 0) || a.id.localeCompare(b.id));
  const remaining = lots.map((lot) => Math.max(0, lot.credits) * unit);
  const byMonth = new Map(input.months.map((row) => [row.month, row]));
  byMonth.set(current, { month: current, grantCredits: input.grantCredits, costMicros: byMonth.get(current)?.costMicros ?? 0 });
  // Only months from the first purchase on can touch a lot; the current one is always worked out.
  const first = lots.length ? lots[0].boughtOn.slice(0, 7) : current;
  let reserveUsed = 0;
  let monthUsed = 0;
  let grant = Math.max(0, input.grantCredits) * unit;
  for (let month = first < current ? first : current; month <= current; month = nextMonth(month)) {
    const row = byMonth.get(month);
    const used = Math.max(0, row?.costMicros ?? 0);
    const monthGrant = Math.max(0, row?.grantCredits ?? 0) * unit;
    let covered = Math.min(used, monthGrant);
    let pointer = monthGrant;
    lots.forEach((lot, index) => {
      const live = lot.boughtOn.slice(0, 7) <= month && lot.expiresOn > monthStart(month) && !(lot.refundedOn && lot.refundedOn.slice(0, 7) < month);
      if (!live || remaining[index] <= 0) return;
      const from = Math.max(pointer, lot.boughtOn.slice(0, 7) === month ? (lot.startUsedMicros ?? 0) : 0);
      const until = lot.refundedOn?.slice(0, 7) === month ? Math.min(used, lot.refundedUsedMicros ?? used) : used;
      const take = Math.max(0, Math.min(remaining[index], until - from));
      remaining[index] -= take;
      covered += take;
      if (take > 0) pointer = from + take;
    });
    if (month === current) {
      grant = monthGrant;
      monthUsed = Math.min(used, monthGrant);
      reserveUsed = Math.max(0, used - covered);
    }
  }
  const usable = lots.map((lot, index) => (lot.expiresOn > input.today && !lot.refundedOn ? remaining[index] : 0));
  const boughtMicros = usable.reduce((sum, value) => sum + value, 0);
  const monthMicros = Math.max(0, grant - monthUsed);
  const reserveMicros = Math.max(0, input.reserveCredits) * unit;
  const soonest = lots
    .map((lot, index) => ({ on: lot.expiresOn, micros: usable[index] }))
    .filter((lot) => lot.micros > 0)
    .sort((a, b) => a.on.localeCompare(b.on))[0];
  // Shown rounded up: a part of a credit still answers.
  const credits = (micros: number) => Math.ceil(micros / unit);
  return {
    monthGrant: Math.round(grant / unit),
    monthLeft: credits(monthMicros),
    boughtLeft: credits(boughtMicros),
    left: credits(monthMicros + boughtMicros),
    available: monthMicros + boughtMicros > 0,
    ...(soonest ? { nextExpiry: { on: soonest.on, credits: credits(soonest.micros) } } : {}),
    reserve: {
      credits: Math.round(reserveMicros / unit),
      used: Math.min(Math.round(reserveMicros / unit), Math.round(reserveUsed / unit)),
      left: credits(Math.max(0, reserveMicros - reserveUsed)),
      available: reserveUsed < reserveMicros,
    },
    resetsOn: `${nextMonth(current)}-01`,
  };
}
