/**
 * What each account holds (spec 065, FR-001). Pure.
 *
 * An account is replayed in order: what the person typed sets a currency, each movement changes the
 * currency it was made in, and a TBC text's `Nashti` is checked against the whole account, because
 * the bank prints everything on it turned into lari (LP-611). Nothing is stored.
 */
import type { AccountBalance, Currency, FxContext, MoneyAccount, SpendPayment, UnknownCard } from '@life-portal/shared-types';
import { canConvert, toDisplayCents } from './fx';
import { cameIn } from './money-moves';

/** Georgia has one clock and never changes it: what its banks print has no zone of its own. */
const BANK_ZONE = '+04:00';
const CLOCK = /T\d{2}:\d{2}/;
const ZONED = /(?:Z|[+-]\d{2}:?\d{2})$/;

/**
 * When a movement happened, in milliseconds. The bank's printed clock first; then the moment its text
 * arrived; then the day alone, read as its start, so a figure typed that day already includes it.
 */
export function movedAt(payment: Pick<SpendPayment, 'at' | 'day' | 'rawReceivedAt'>): number {
  if (CLOCK.test(payment.at)) return Date.parse(ZONED.test(payment.at) ? payment.at : `${payment.at}${BANK_ZONE}`);
  const day = payment.at.slice(0, 10) || payment.day;
  if (payment.rawReceivedAt) {
    // A text that came days late is no reason to move the payment to today.
    const end = Date.parse(`${day}T23:59:59${BANK_ZONE}`);
    return Math.min(Date.parse(payment.rawReceivedAt), end);
  }
  return Date.parse(`${day}T00:00:00${BANK_ZONE}`);
}

/**
 * The account a movement left or reached: what the person said, the card on the text, or, when the
 * text names no card, that bank's only spending account (in that currency when several fit).
 * `ask`: several fit and nothing says which.
 */
export function accountOf(
  payment: Pick<SpendPayment, 'accountId' | 'cardLast4' | 'bank' | 'currency' | 'kind'>,
  accounts: readonly MoneyAccount[],
  held: (account: MoneyAccount) => ReadonlySet<Currency> = (account) => new Set(account.figures.map((figure) => figure.currency)),
): { account?: MoneyAccount; ask?: true } {
  const said = payment.accountId && accounts.find((account) => account.id === payment.accountId);
  if (said) return { account: said };
  // A move between the owner's own cards names the other card, so it says nothing of this one.
  if (payment.cardLast4 && payment.kind !== 'own') {
    return { account: accounts.find((account) => account.cards.includes(payment.cardLast4 as string) && (!payment.bank || !account.bank || account.bank === payment.bank)) };
  }
  if (!payment.bank) return {};
  const here = accounts.filter((account) => account.bank === payment.bank && account.role === 'spending');
  if (here.length < 2) return { account: here[0] };
  const fits = here.filter((account) => held(account).has(payment.currency));
  return fits.length === 1 ? { account: fits[0] } : { ask: true };
}

/** The bank's own rate is worse than the National Bank's: how far apart the two sums may be. */
const BANK_SPREAD = 0.04;
/** How far the lari a foreign price really took may be from the official rate (LP-614). */
const PRICE_SPREAD = 0.1;
/** Where the bank's card rate usually is, for a payment whose text gives nothing to read it from. */
const CARD_RATE = 0.977;

interface Movement {
  at: number;
  day: string;
  currency: Currency;
  cents: number;
  /** Worked out rather than read: a foreign price, or a bank that never states a balance. */
  fuzzy?: boolean;
  /** A card payment: in a currency the account has too little of, it is taken from its main one. */
  card?: true;
  /** The text stated what the whole account is worth after it. */
  states?: { currency: Currency; cents: number };
}

export function accountBalances(
  accounts: readonly MoneyAccount[],
  payments: readonly SpendPayment[],
  fxOn: (day: string, into: Currency) => FxContext,
): Map<string, AccountBalance[]> {
  const rows = payments.filter((payment) => payment.status === 'recorded');
  const held = new Map<string, Set<Currency>>(accounts.map((account) => [account.id, new Set(account.figures.map((figure) => figure.currency))]));
  for (const row of rows) {
    if (row.reportedBalanceCents === undefined || !row.reportedBalanceCurrency) continue;
    const { account } = accountOf(row, accounts);
    if (account) held.get(account.id)?.add(row.reportedBalanceCurrency);
  }
  const heldBy = (account: MoneyAccount) => held.get(account.id) as Set<Currency>;
  const mainOf = (account: MoneyAccount): Currency | undefined => [...heldBy(account)].sort((a, b) => Number(b === 'GEL') - Number(a === 'GEL'))[0];

  const moved = new Map<string, Movement[]>(accounts.map((account) => [account.id, []]));
  /** A move between own accounts nobody has explained: that bank's figures may be off by it. */
  const open: { bank: string; at: number }[] = [];
  for (const row of rows) {
    const at = movedAt(row);
    const target = (row.move?.to === 'savings' || row.move?.to === 'investment') && accounts.find((account) => account.id === row.move?.targetId);
    const sign = cameIn(row) ? 1 : -1;
    if (target) moved.get(target.id)?.push({ at, day: row.day, currency: row.currency, cents: -sign * row.amountCents });

    // Between own accounts, the text does not say from where: counted once the person has answered.
    if (row.kind === 'own' && (!row.move || row.move.to === 'own')) {
      if (row.bank) open.push({ bank: row.bank, at });
      continue;
    }
    const { account } = accountOf(row, accounts, heldBy);
    if (!account || account.id === (target && target.id)) continue;
    const movement: Movement = { at, day: row.day, currency: row.currency, cents: sign * row.amountCents, ...(row.kind ? {} : { card: true }) };
    if (account.bank === 'bog') movement.fuzzy = true;
    if (row.reportedBalanceCents !== undefined && row.reportedBalanceCurrency) movement.states = { currency: row.reportedBalanceCurrency, cents: row.reportedBalanceCents };
    moved.get(account.id)?.push(movement);
    if (row.kind === 'exchange' && row.exchangedCents && row.exchangedCurrency) moved.get(account.id)?.push({ at, day: row.day, currency: row.exchangedCurrency, cents: row.exchangedCents, fuzzy: movement.fuzzy });
  }

  return new Map(
    accounts.map((account) => {
      const unexplainedSince = (since: number) => account.role === 'spending' && open.some((each) => each.bank === account.bank && each.at > since);
      return [account.id, replay(account, moved.get(account.id) as Movement[], mainOf(account), fxOn, unexplainedSince)];
    }),
  );
}

/** What is known of one currency while the account is replayed. */
interface Running {
  cents: number;
  fuzzy: boolean;
  /** Who last stated or confirmed it, and when. */
  known?: { at: number; asOf: string; from: 'text' | 'person' };
}

function replay(account: MoneyAccount, movements: Movement[], main: Currency | undefined, fxOn: (day: string, into: Currency) => FxContext, unexplainedSince: (at: number) => boolean): AccountBalance[] {
  const figures = account.figures.map((figure) => ({ ...figure, at: Date.parse(figure.at), asOf: figure.at }));
  const last = new Map<Currency, number>();
  for (const [currency, at] of [...figures.map((each) => [each.currency, each.at] as const), ...movements.flatMap((each) => (each.states ? [[each.states.currency, each.at] as const] : []))]) last.set(currency, Math.max(at, last.get(currency) ?? -Infinity));
  // A currency nobody has stated starts empty when the account was first known.
  // Savings nobody gave a figure for hold at least what was sent there, the first move included.
  const start = account.role !== 'spending' && last.size === 0 ? -Infinity : Math.min(Date.parse(account.createdAt), ...last.values());

  const held = new Map<Currency, Running>();
  const of = (currency: Currency): Running => {
    const found = held.get(currency) ?? { cents: 0, fuzzy: false };
    held.set(currency, found);
    return found;
  };
  const worth = (cents: number, from: Currency, into: Currency, day: string) => {
    const fx = fxOn(day, into);
    return canConvert(from, fx) ? toDisplayCents(cents, from, fx).cents : undefined;
  };

  /** The bank's last card rate, as its own texts gave it away. */
  const rates = new Map<Currency, number>();

  /**
   * LP-612: TBC pays what lari do not cover from another currency and sends no text about it. It takes
   * the missing part at its card rate, rounded up to a cent. The payment's text says what is left in
   * all, and with no lari left that is the other currency alone, so the rate can be read from it.
   */
  const coverFromAnother = ({ day, states }: Movement, into: Currency) => {
    const own = of(into);
    const missing = -own.cents;
    // Dollars before euros, as the bank does; the first that has enough.
    const others = [...held].filter(([currency, each]) => currency !== into && each.cents > 0).sort(([a], [b]) => Number(b === 'USD') - Number(a === 'USD'));
    const reaches = ([currency, each]: [Currency, Running]) => (worth(each.cents, currency, into, day) ?? 0) * (1 - BANK_SPREAD) >= missing;
    const [from, other] = others.find(reaches) ?? others[0] ?? [];
    const official = from && worth(1_000_000, from, into, day);
    if (missing <= 0 || !from || !other || !official) return;
    const usual = official / 1_000_000;
    const read = states?.currency === into && others.length === 1 ? (states.cents + missing) / other.cents : undefined;
    const sure = read !== undefined && Math.abs(read / usual - 1) <= BANK_SPREAD;
    const rate = sure ? read : (rates.get(from) ?? usual * CARD_RATE);
    // A hair less than the quotient: the rate read from a rounded sum must not push a whole cent up.
    const taken = Math.ceil(missing / rate - 0.01);
    if (taken > other.cents) return;
    other.cents -= taken;
    other.fuzzy ||= own.fuzzy || !sure;
    own.cents = 0;
    own.fuzzy ||= !sure;
    if (sure) rates.set(from, rate);
  };

  const typed = (at: number) => {
    const together = figures.filter((each) => each.at === at);
    for (const figure of together) {
      const running = of(figure.currency);
      // Dollars first named after a text: that text's sum had them in it already.
      if (!running.known && running.cents === 0 && main && main !== figure.currency && held.get(main)?.known?.from === 'text' && !together.some((each) => each.currency === main)) {
        const inMain = worth(figure.amountCents, figure.currency, main, figure.asOf.slice(0, 10));
        const rest = inMain === undefined ? undefined : of(main).cents - inMain;
        if (inMain !== undefined && rest !== undefined && rest >= -inMain * BANK_SPREAD) Object.assign(of(main), { cents: Math.max(0, rest), fuzzy: true });
      }
      Object.assign(running, { cents: figure.amountCents, fuzzy: false, known: { at, asOf: figure.asOf, from: 'person' } });
    }
  };

  const stated = ({ at, day, states }: Movement) => {
    if (!states) return;
    const own = of(states.currency);
    const known = { at, asOf: new Date(at).toISOString(), from: 'text' as const };
    const others = [...held].filter(([currency, each]) => currency !== states.currency && each.cents !== 0);
    const worths = others.map(([currency, each]) => worth(each.cents, currency, states.currency, day));
    if (!others.length) return void Object.assign(own, { cents: states.cents, fuzzy: false, known });
    // Without a rate the sum cannot be taken apart.
    if (worths.some((each) => each === undefined)) return void (own.known ? undefined : Object.assign(own, { cents: states.cents, fuzzy: true, known }));
    const rest = (worths as number[]).reduce((left, each) => left - each, states.cents);
    const slack = (worths as number[]).reduce((sum, each) => sum + Math.abs(each), 0) * BANK_SPREAD;
    if (own.known && Math.abs(rest - own.cents) <= slack) {
      // The whole agrees with what was counted, so the parts are right, one below zero included.
      own.known = known;
      const [only] = others;
      if (others.length === 1 && !own.fuzzy && !only[1].fuzzy) rates.set(only[0], (states.cents - own.cents) / only[1].cents);
      for (const [, each] of others) each.known ??= known;
      return;
    }
    Object.assign(own, { cents: Math.abs(rest) <= slack ? 0 : rest, fuzzy: true, known });
  };

  /** What the last text said the whole account is worth, carried on by what moved in its currency since. */
  let sum: number | undefined;
  const steps = [...movements.map((movement) => ({ at: movement.at, movement })), ...[...new Set(figures.map((each) => each.at))].map((at) => ({ at, movement: undefined }))];
  for (const { at, movement } of steps.sort((a, b) => a.at - b.at || Number(!a.movement) - Number(!b.movement))) {
    if (!movement) {
      typed(at);
      sum = undefined;
      continue;
    }
    let { currency, cents } = movement;
    let fuzzy = !!movement.fuzzy;
    const has = held.get(currency);
    const covers = cents < 0 ? (has?.cents ?? 0) >= -cents : !!has?.known || (has?.cents ?? 0) > 0;
    if (movement.card && main && main !== currency && !covers) {
      const inMain = worth(cents, currency, main, movement.day);
      if (inMain === undefined) {
        stated(movement);
        continue;
      }
      // How far the whole fell between two texts is exactly what the bank took for it.
      const took = movement.states?.currency === main && sum !== undefined ? movement.states.cents - sum : undefined;
      const sure = took !== undefined && inMain !== 0 && Math.abs(took / inMain - 1) <= PRICE_SPREAD;
      [currency, cents, fuzzy] = sure ? [main, took, false] : [main, inMain, true];
    }
    if (at >= start || held.get(currency)?.known) {
      const running = of(currency);
      running.cents += cents;
      running.fuzzy ||= fuzzy;
      if (movement.card && cents < 0 && account.bank === 'tbc' && currency === main) coverFromAnother(movement, currency);
    }
    stated(movement);
    if (movement.states) sum = movement.states.currency === main ? movement.states.cents : undefined;
    else sum = movement.currency === main && sum !== undefined ? sum + movement.cents : undefined;
  }

  return [...held]
    .map(([currency, { cents, fuzzy, known }]): AccountBalance => ({
      currency,
      cents: known ? cents : Math.max(0, cents),
      about: !known || fuzzy || unexplainedSince(known.at),
      ...(known ? { asOf: known.asOf, from: known.from } : {}),
    }))
    // An empty currency nobody stated is noise.
    .filter((balance) => balance.cents !== 0 || balance.from)
    .sort((a, b) => Number(b.currency === 'GEL') - Number(a.currency === 'GEL') || a.currency.localeCompare(b.currency));
}

/**
 * Cards that draw on one account (a plastic card and the one in a phone, LP-601): a text's balance is
 * exactly the balance the text before it stated, for another card, and this payment. Last four digits
 * to the whole group, for the cards in one.
 */
export function cardsOnOneAccount(payments: readonly SpendPayment[]): Map<string, ReadonlySet<string>> {
  const groups = new Map<string, Set<string>>();
  const before = new Map<string, SpendPayment>();
  const stated = payments.filter((row) => row.status === 'recorded' && row.kind !== 'own' && row.bank && row.cardLast4 && row.reportedBalanceCents !== undefined && row.reportedBalanceCurrency === row.currency);
  for (const row of stated.sort((a, b) => movedAt(a) - movedAt(b))) {
    const key = `${row.bank} ${row.currency}`;
    const last = before.get(key);
    before.set(key, row);
    if (!last || last.cardLast4 === row.cardLast4) continue;
    if ((last.reportedBalanceCents as number) + (row.direction === 'in' ? 1 : -1) * row.amountCents !== row.reportedBalanceCents) continue;
    const [one, other] = [last.cardLast4 as string, row.cardLast4 as string];
    const group = new Set([one, other, ...(groups.get(one) ?? []), ...(groups.get(other) ?? [])]);
    for (const card of group) groups.set(card, group);
  }
  return groups;
}

/** Cards the texts of the last days named that are on no account, the newest first. */
export function unknownCards(accounts: readonly MoneyAccount[], payments: readonly SpendPayment[], since: string): UnknownCard[] {
  const known = new Set(accounts.flatMap((account) => account.cards));
  const together = cardsOnOneAccount(payments);
  const found = new Map<string, UnknownCard>();
  for (const row of [...payments].sort((a, b) => b.day.localeCompare(a.day))) {
    if (!row.cardLast4 || row.kind === 'own' || row.status !== 'recorded' || row.day < since || known.has(row.cardLast4) || found.has(row.cardLast4)) continue;
    const sameAs = [...(together.get(row.cardLast4) ?? [])].filter((card) => card !== row.cardLast4);
    found.set(row.cardLast4, { last4: row.cardLast4, ...(row.bank ? { bank: row.bank } : {}), ...(sameAs.length ? { sameAs } : {}) });
  }
  return [...found.values()];
}
