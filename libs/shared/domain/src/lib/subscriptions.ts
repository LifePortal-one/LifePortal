/**
 * LP-618: payments that come back, found from the payments alone: the same shop, about as far apart
 * each time. An estimate, which the person can correct for a shop. Pure: today is an argument.
 */
import type { FxContext, Repeats, SpendPayment, Subscription } from '@life-portal/shared-types';
import { addDays, diffDays } from './dates';
import { toDisplayCents } from './fx';
import { aboutTheSame, spentCents, type ShopRule } from './spend-categories';

/** How far apart they come, in days. */
const GAPS: Record<Repeats, { least: number; most: number; days: number; aMonth: number }> = {
  week: { least: 6, most: 8, days: 7, aMonth: 52 / 12 },
  month: { least: 26, most: 35, days: 30, aMonth: 1 },
  year: { least: 350, most: 380, days: 365, aMonth: 1 / 12 },
};
const EVERY = ['week', 'month', 'year'] as const;
/** One in so many may come early or be missed. */
const ODD = 4;
/** Late by this much of its period, it has stopped. */
const OVERDUE = 1.5;
/** A month of it is the mean of the last so many. */
const USUAL = 3;

const gapsOf = (payments: readonly SpendPayment[]) => payments.slice(1).map((payment, index) => diffDays(payments[index].day, payment.day));

/** How often these come, oldest first; undefined when they do not. */
function rhythm(payments: readonly SpendPayment[], sameSum: boolean): Repeats | undefined {
  const gaps = gapsOf(payments);
  return EVERY.find((every) => {
    // A weekly shop of any size is a habit. Different sums need more of them to be a bill.
    if (!sameSum && every === 'week') return false;
    if (payments.length < (every === 'year' ? 2 : sameSum ? 3 : 4)) return false;
    const fits = gaps.filter((gap) => gap >= GAPS[every].least && gap <= GAPS[every].most).length;
    return gaps.length - fits <= Math.floor(gaps.length / ODD);
  });
}

/** Payments of about one amount each, where a price may move a little every time. */
function bySum(payments: readonly SpendPayment[]): SpendPayment[][] {
  const groups: SpendPayment[][] = [];
  for (const payment of payments) {
    const mine = groups.find((group) => aboutTheSame(group[group.length - 1].amountCents, payment.amountCents));
    if (mine) mine.push(payment);
    else groups.push([payment]);
  }
  return groups;
}

const middle = (numbers: number[]) => [...numbers].sort((a, b) => a - b)[Math.floor(numbers.length / 2)];

/** `payments` are spending with their shop, category and project. `into` gives a day's rates. */
export function findSubscriptions(payments: readonly SpendPayment[], rules: ReadonlyMap<string, ShopRule>, today: string, into: (day: string) => FxContext): Subscription[] {
  const shops = new Map<string, SpendPayment[]>();
  for (const payment of [...payments].sort((a, b) => a.day.localeCompare(b.day) || a.at.localeCompare(b.at))) {
    if (payment.kind || !payment.shop || !spentCents(payment)) continue;
    const key = `${payment.shop} ${payment.currency}`;
    shops.set(key, [...(shops.get(key) ?? []), payment]);
  }
  const found: Subscription[] = [];
  const add = (group: SpendPayment[], every: Repeats, by: Subscription['by']) => {
    const last = group[group.length - 1];
    const { days, aMonth } = GAPS[every];
    const recent = group.slice(-USUAL);
    const monthly = new Map<string, number>();
    for (const payment of recent) {
      for (const part of payment.sorted?.parts ?? [{ cents: spentCents(payment), projectId: payment.project?.id }]) {
        const id = part.projectId ?? '';
        monthly.set(id, (monthly.get(id) ?? 0) + (toDisplayCents(part.cents, payment.currency, into(payment.day)).cents * aMonth) / recent.length);
      }
    }
    found.push({
      shop: last.shop as string, name: (last.merchant ?? '').trim(), every, by, cents: last.amountCents, currency: last.currency, first: group[0].day, last: last.day, next: addDays(last.day, days),
      ...(diffDays(last.day, today) > days * OVERDUE ? { stopped: true as const } : {}),
      monthly: [...monthly].map(([projectId, cents]) => ({ projectId, cents: Math.round(cents) })),
      ...(last.sorted ? { categoryId: last.sorted.parts[0].categoryId } : {}), paymentIds: group.map((payment) => payment.id),
    });
  };
  for (const mine of shops.values()) {
    const said = rules.get(mine[0].shop as string)?.repeats;
    if (said === false) continue;
    const groups = bySum(mine);
    const every = rhythm(mine, groups.length === 1);
    if (every) add(mine, every, said ? 'person' : 'pattern');
    else {
      const regular = groups.flatMap((group) => {
        const each = rhythm(group, true);
        return each ? [{ group, each }] : [];
      });
      if (regular.length) for (const { group, each } of regular) add(group, each, said ? 'person' : 'pattern');
      else if (said) {
        const gap = mine.length > 1 ? middle(gapsOf(mine)) : GAPS.month.days;
        add(mine, EVERY.reduce((best, one) => (Math.abs(GAPS[one].days - gap) < Math.abs(GAPS[best].days - gap) ? one : best), 'month'), 'person');
      }
    }
  }
  const sum = (each: Subscription) => each.monthly.reduce((total, part) => total + part.cents, 0);
  return found.sort((a, b) => Number(!!a.stopped) - Number(!!b.stopped) || sum(b) - sum(a) || a.name.localeCompare(b.name));
}
