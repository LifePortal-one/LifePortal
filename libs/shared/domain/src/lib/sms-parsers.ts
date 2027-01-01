/**
 * Bank SMS parsers (constitution principle V — pure, no clock, no I/O).
 *
 * Both banks are parsed **keyword-first**: a value is only read from a line whose keyword says
 * what that value is. The alternative — scanning a message for numbers and taking them in order,
 * or taking the last number on a line — reads a loyalty-points line as money. Both banks print
 * one, and the owner's real messages are the fixtures that prove it:
 *
 *   BOG  `სულ: 1,975.28 PLUS`            — PLUS points, not lari, not a balance.
 *   TBC  `Ertgul kulabashi gaqvs: 10.14GEL` — a loyalty pot, priced in GEL but not spendable.
 *
 * Reading either as an amount would inflate reported spending by a factor of a hundred; reading
 * one as a balance would record money that is not there.
 * So nothing here has a "find the number" fallback, and every parser returns `null` rather than a
 * half-filled object — the caller stores the raw text as `unparsed` and asks the owner. A payment
 * recorded wrong is worse than one obviously missing.
 */
import type { Cents, Currency, IsoDate, SpendKind } from '@life-portal/shared-types';
import { SUPPORTED_CURRENCIES } from '@life-portal/shared-types';
import { toCents } from './money';

export interface ParsedMessage {
  direction: 'out' | 'in';
  /** Absent for a purchase (LP-576). */
  kind?: SpendKind;
  /** The other side of an `exchange`. */
  exchangedCents?: Cents;
  exchangedCurrency?: Currency;
  /** Absent only when unreadable — and an unreadable amount makes the whole parse `null`. */
  amountCents?: Cents;
  currency?: Currency;
  merchant?: string;
  cardLast4?: string;
  /**
   * The moment the bank printed, when it printed one. TBC does; BOG prints a bare date.
   *
   * A BOG message therefore yields a date-only `YYYY-MM-DD` rather than a fabricated midnight:
   * the ingest layer applies `localDay` and must be able to tell a real time from an invented one.
   */
  statedAt?: IsoDate;
  /** TBC's `Nashti`. One account of several, so it is never the owner's balance. */
  reportedBalanceCents?: Cents;
  /**
   * The currency `Nashti` is printed in — the account's, kept apart from the payment's: a $10
   * charge on a lari card prints a USD amount over a GEL balance.
   */
  reportedBalanceCurrency?: Currency;
  /** TBC's `dagibrunda`. Accrues to the loyalty pot, not the account: recorded, then ignored. */
  cashbackCents?: Cents;
}

/**
 * A decimal with optional thousands separators. Anchored at both ends so a keyword line has to be
 * *entirely* an amount — `1,975.28 PLUS` fails, which is the point.
 */
const DECIMAL = /^(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?$/;

function parseAmountCents(text: string): Cents | null {
  const trimmed = text.trim();
  if (!DECIMAL.test(trimmed)) return null;
  const value = Number(trimmed.replace(/,/g, ''));
  if (!Number.isFinite(value)) return null;
  return toCents(value);
}

function asCurrency(code: string): Currency | null {
  const upper = code.toUpperCase() as Currency;
  return SUPPORTED_CURRENCIES.includes(upper) ? upper : null;
}

function lines(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

/** `Georgian Coffee Group>Tbilisi GE` is one merchant plus its city; only the name is shown. */
function cleanMerchant(text: string): string | undefined {
  const name = text.split('>')[0].trim();
  return name.length > 0 ? name : undefined;
}

// --- BOG: Georgian, currency prefix, date only, no time ------------------------------------

/**
 * `გადახდა: GEL4.00` (paid), `ჩარიცხვა:` (money in), `გასავალი:` (sent from the account) or
 * `განაღდება:` (cash withdrawn). The keyword carries the direction and the kind (LP-576).
 */
const BOG_AMOUNT = /^(გადახდა|ჩარიცხვა|გასავალი|განაღდება|გადაირიცხა|გადარიცხვა)\s*:\s*([A-Za-z]{3})\s*([\d,.]+)$/;
/** LP-613: a part of something bought in instalments, taken from the account. The amount stands first. */
const BOG_INSTALMENT = /^ნაწილ-ნაწილ\s+გადახდა\s*:\s*([\d,.]+)\s*([A-Za-z]{3})$/;
/** What a repaid part is called: the bank names no shop. */
const INSTALMENT = 'Instalment';
/** `-დან` ("from") marks the card the money was taken from, `-ზე` ("to") where it went. */
const BOG_CARD = /^Card\s*:\s*\**(\d{4})(-დან|-ზე)?$/i;
/** The owner's own account, masked: `GE00***0000GEL`. Never a merchant. */
const BOG_ACCOUNT = /^GE\d{2}[A-Z]{0,2}\*+\d+[A-Z]{3}(?:-დან|-ზე)?$/i;
/** A card-to-card transfer, printed where a shop would be: `TBC_P2P>Tbilisi GE`. */
const BOG_P2P = /(?:^|[_\s])P2P(?:$|[_\s>])/i;
const BOG_EXCHANGE = /^კონვერტაცია\s*:?$/;
/** The account it left or reached may stand before the money: `GE00***0000GEL-დან GEL100.00`. */
const BOG_MONEY = /^(?:GE\d{2}[A-Z]{0,2}\*+\d+[A-Z]{3}(?:-დან|-ზე)?\s+)?([A-Za-z]{3})\s*([\d,.]+)$/;

/**
 * A merchant that is only a transfer's route (`TBC_P2P`), not someone who was paid or paid you: the
 * row is then named by its kind, "Transfer in" (LP-583). The raw text keeps the label.
 */
export const isTransferRoute = (merchant: string | undefined): boolean =>
  !!merchant && /^(?:[A-Z]+[_\s]){0,2}P2P(?:\s+TRANSFER)?$/i.test(merchant.trim());

export const opensBogMessage = (line: string) => BOG_AMOUNT.test(line) || BOG_EXCHANGE.test(line) || BOG_INSTALMENT.test(line);

/** `კონვერტაცია`, then what was given and what was got, each on its own line. */
function parseBogExchange(rows: string[]): ParsedMessage | null {
  const [given, got] = rows.slice(1, 3).map((line) => {
    const match = BOG_MONEY.exec(line);
    const cents = match && parseAmountCents(match[2]);
    const currency = match && asCurrency(match[1]);
    return cents && currency ? { cents, currency } : null;
  });
  if (!given || !got) return null;
  return { direction: 'out', kind: 'exchange', amountCents: given.cents, currency: given.currency, exchangedCents: got.cents, exchangedCurrency: got.currency, ...bogDate(rows) };
}

function bogDate(rows: string[]): { statedAt?: IsoDate } {
  const date = rows.map((line) => BOG_DATE.exec(line)).find(Boolean);
  return date ? { statedAt: `${date[3]}-${date[2]}-${date[1]}` } : {};
}
const BOG_DATE = /^(\d{2})\.(\d{2})\.(\d{4})$/;
/** `დაგერიცხა:` (points earned) and `სულ:` (points total) are PLUS points. Never money. */
const BOG_LOYALTY = /^(დაგერიცხა|სულ)\s*:/;

function isBogNoise(line: string): boolean {
  return (
    BOG_LOYALTY.test(line) ||
    BOG_DATE.test(line) ||
    BOG_CARD.test(line) ||
    BOG_ACCOUNT.test(line) ||
    BOG_AMOUNT.test(line)
  );
}

export function parseBogMessage(raw: string): ParsedMessage | null {
  if (typeof raw !== 'string') return null;
  const rows = lines(raw);
  if (rows.length > 0 && BOG_EXCHANGE.test(rows[0])) return parseBogExchange(rows);
  const part = BOG_INSTALMENT.exec(rows[0] ?? '');
  if (part) {
    const [cents, code] = [parseAmountCents(part[1]), asCurrency(part[2])];
    return cents && code ? { direction: 'out', amountCents: cents, currency: code, merchant: INSTALMENT, ...bogDate(rows) } : null;
  }

  const amountIndex = rows.findIndex((line) => BOG_AMOUNT.test(line));
  if (amountIndex < 0) return null;

  const [, keyword, code, figure] = BOG_AMOUNT.exec(
    rows[amountIndex],
  ) as RegExpExecArray;
  const amountCents = parseAmountCents(figure);
  const currency = asCurrency(code);
  // An amount we cannot denominate is not a recognised payment; guessing GEL would be a lie.
  if (amountCents === null || currency === null) return null;

  const parsed: ParsedMessage = {
    direction: keyword === 'ჩარიცხვა' ? 'in' : 'out',
    amountCents,
    currency,
  };

  const cardIndex = rows.findIndex((line) => BOG_CARD.test(line));
  const card = cardIndex >= 0 ? (BOG_CARD.exec(rows[cardIndex]) as RegExpExecArray) : null;
  // Sent *to* a card: another bank's, so it says nothing of the account the money left.
  const toCard = keyword !== 'ჩარიცხვა' && card?.[2] === '-ზე';
  if (card && !toCard) parsed.cardLast4 = card[1];

  // The merchant is the line after the card, or after the account a bill was paid from; a credit
  // has neither, and there the line after the amount is the counterparty. Either way it must not be
  // one of the known lines.
  let merchantIndex = (cardIndex >= 0 ? cardIndex : amountIndex) + 1;
  if (BOG_ACCOUNT.test(rows[merchantIndex] ?? '')) merchantIndex += 1;
  const merchantLine = rows[merchantIndex];
  if (merchantLine && !isBogNoise(merchantLine)) {
    parsed.merchant = cleanMerchant(merchantLine);
  }

  if (keyword === 'განაღდება') parsed.kind = 'cash';
  else if (keyword === 'გასავალი' || keyword === 'გადაირიცხა' || keyword === 'გადარიცხვა') parsed.kind = 'transfer';
  // Taken from another card into this account: only its owner can do that.
  else if (keyword === 'ჩარიცხვა' && card?.[2] === '-დან') parsed.kind = 'own';
  // Money back onto a card from a shop is a refund, and stays a payment's other half.
  else if (keyword === 'ჩარიცხვა' && (!card || BOG_P2P.test(merchantLine ?? ''))) parsed.kind = 'transfer';

  return { ...parsed, ...bogDate(rows) };
}

// --- TBC: transliterated Latin, currency suffix, with a time -------------------------------

/** `186.48GEL` on the first line, with no keyword at all — the shape itself is the anchor. */
const TBC_AMOUNT = /^([\d,.]+)\s*([A-Za-z]{3})$/;
const TBC_CARD = /^\(\*(\d{4})\)$/;
/** `Nashti:` is the account balance after the payment, in the *account's* currency. */
const TBC_BALANCE = /^Nashti\s*:\s*([\d,.]+)\s*([A-Za-z]{3})$/i;
/** `dagibrunda:` is cashback into the loyalty pot — verified never to move `Nashti`. */
const TBC_CASHBACK = /^dagibrunda\s*:\s*([\d,.]+)\s*[A-Za-z]{3}$/i;
/** `Ertgul kulabashi gaqvs:` is the loyalty balance. Matched only so it is never a merchant. */
const TBC_LOYALTY = /^Ertgul\s+kulabashi\s+gaqvs\s*:/i;
const TBC_DATE = /^(\d{2})\/(\d{2})\/(\d{2})\s+(\d{2}):(\d{2})$/;

/**
 * LP-576: TBC's texts for money that moves without a purchase. The keyword opens the text, with the
 * amount beside it or on the next line, and the date closes it, without a time.
 */
const TBC_MOVE = /^(Gadaricxva|Charicxva|Sakutar\s+angarishebze\s+gadaricxva|Konvertacia)\s*:\s*(.*)$/i;
const TBC_MOVE_DATE = /^(\d{2})\/(\d{2})\/(\d{4})$/;
const TBC_RATE = /^Kursi\s*:/i;
/** Which account it was, printed for money in and out alike: nobody's name. */
const TBC_ACCOUNT = /^TBC\s+CARD$/i;

/**
 * LP-613: TBC's other texts that open with a keyword. A bill or a phone top-up paid in the app, a
 * repaid instalment (`Nashti` there is what is still owed, never a balance), a payment taken back,
 * money onto a card from outside, and cash put in.
 */
const TBC_BILL = /^(?:gadaxda|Mobiluris\s+shevseba)$/i;
const TBC_INSTALMENT = /^Ganvadeba-s\s+daparva\s*:\s*(\d+)(?:,(\d{1,2}))?\s*([A-Za-z]{3})$/i;
const TBC_REVERSED = /^Ukugatareba\s*:$/i;
const TBC_ONTO_CARD = /^charitskhva\s*:\s*([\d,.]+\s*[A-Za-z]{3})$/i;
/** Card, sender and balance share one line there. */
const TBC_ONTO_CARD_FROM = /^\(\*(\d{4})\)\s*(.*?)\s*(Nashti\s*:.*)?$/i;
const TBC_CASH_IN = /^Nagdi\s+pulis\s+shetana\s*:$/i;
const TBC_ANY_DATE = /^(\d{2})\/(\d{2})\/(?:20)?(\d{2})(?:\s+(\d{2}:\d{2})(:\d{2})?)?$/;

export const opensTbcMove = (line: string) => [TBC_MOVE, TBC_BILL, TBC_INSTALMENT, TBC_REVERSED, TBC_ONTO_CARD, TBC_CASH_IN].some((opening) => opening.test(line));

function tbcMoney(line: string | undefined): { amountCents: Cents; currency: Currency } | null {
  const match = TBC_AMOUNT.exec(line ?? '');
  const amountCents = match && parseAmountCents(match[1]);
  const currency = match && asCurrency(match[2]);
  return amountCents && currency ? { amountCents, currency } : null;
}

/** `Nashti` as `reported…`, in the account's own currency. */
function tbcBalance(line: string | undefined): Pick<ParsedMessage, 'reportedBalanceCents' | 'reportedBalanceCurrency'> {
  const match = TBC_BALANCE.exec(line?.trim() ?? '');
  const cents = match && parseAmountCents(match[1]);
  const currency = match && asCurrency(match[2]);
  return cents != null && currency ? { reportedBalanceCents: cents, reportedBalanceCurrency: currency } : {};
}

function parseTbcOther(rows: string[]): ParsedMessage | null {
  const date = rows.map((line) => TBC_ANY_DATE.exec(line)).find(Boolean);
  const stated = date ? { statedAt: `20${date[3]}-${date[2]}-${date[1]}${date[4] ? `T${date[4]}${date[5] ?? ':00'}` : ''}` } : {};

  const part = TBC_INSTALMENT.exec(rows[0]);
  if (part) {
    const currency = asCurrency(part[3]);
    const amountCents = Number(part[1]) * 100 + Number((part[2] ?? '').padEnd(2, '0'));
    return currency && amountCents ? { direction: 'out', amountCents, currency, merchant: INSTALMENT, ...stated } : null;
  }
  const onto = TBC_ONTO_CARD.exec(rows[0]);
  if (onto) {
    const money = tbcMoney(onto[1]);
    const [, card, from, balance] = TBC_ONTO_CARD_FROM.exec(rows[1] ?? '') ?? [];
    return money && { direction: 'in', kind: 'transfer', ...money, ...(card ? { cardLast4: card } : {}), ...(from ? { merchant: cleanMerchant(from) } : {}), ...tbcBalance(balance), ...stated };
  }
  if (TBC_CASH_IN.test(rows[0])) {
    const money = tbcMoney(rows.map((line) => /^Tanxa\s*:\s*(.+)$/i.exec(line)?.[1]).find(Boolean));
    return money && { direction: 'in', kind: 'cash', ...money, ...stated };
  }
  const money = tbcMoney(rows[1]);
  if (!money) return null;
  const card = TBC_CARD.exec(rows[2] ?? '');
  const name = rows[card ? 3 : 2];
  return {
    // Taken back by the shop: money in from a shop, which is how a refund is kept.
    direction: TBC_REVERSED.test(rows[0]) ? 'in' : 'out',
    ...money,
    ...(card ? { cardLast4: card[1] } : {}),
    ...(name && !isTbcNoise(name) && !TBC_ANY_DATE.test(name) ? { merchant: cleanMerchant(name) } : {}),
    ...tbcBalance(rows.find((line) => TBC_BALANCE.test(line))),
    ...stated,
  };
}

function parseTbcMove(rows: string[]): ParsedMessage | null {
  const head = TBC_MOVE.exec(rows[0]);
  if (!head) return null;
  const body = [head[2].trim(), ...rows.slice(1)].filter(Boolean);
  const moneyOf = (line: string | undefined) => {
    const match = TBC_AMOUNT.exec(line ?? '');
    const cents = match && parseAmountCents(match[1]);
    const currency = match && asCurrency(match[2]);
    return cents && currency ? { cents, currency } : null;
  };
  const amount = moneyOf(body[0]);
  if (!amount) return null;

  const word = head[1].toLowerCase();
  const kind: SpendKind = word === 'konvertacia' ? 'exchange' : word.startsWith('sakutar') ? 'own' : 'transfer';
  const parsed: ParsedMessage = { direction: word === 'charicxva' ? 'in' : 'out', kind, amountCents: amount.cents, currency: amount.currency };
  let rest = body.slice(1);
  if (kind === 'exchange') {
    const other = moneyOf(rest[0]);
    if (!other) return null;
    parsed.exchangedCents = other.cents;
    parsed.exchangedCurrency = other.currency;
    rest = rest.slice(1);
  }
  const date = rest.map((line) => TBC_MOVE_DATE.exec(line)).find(Boolean);
  if (date) parsed.statedAt = `${date[3]}-${date[2]}-${date[1]}`;
  const name = rest.find((line) => !TBC_MOVE_DATE.test(line) && !TBC_RATE.test(line) && !TBC_ACCOUNT.test(line) && !TBC_AMOUNT.test(line) && !isTbcNoise(line) && !/^https?:/i.test(line));
  if (name) parsed.merchant = cleanMerchant(name);
  return parsed;
}

function isTbcNoise(line: string): boolean {
  return (
    TBC_BALANCE.test(line) ||
    TBC_CASHBACK.test(line) ||
    TBC_LOYALTY.test(line) ||
    TBC_DATE.test(line) ||
    TBC_CARD.test(line)
  );
}

export function parseTbcMessage(raw: string): ParsedMessage | null {
  if (typeof raw !== 'string') return null;
  const rows = lines(raw);
  if (rows.length === 0) return null;

  if (TBC_MOVE.test(rows[0])) return parseTbcMove(rows);
  if (opensTbcMove(rows[0])) return parseTbcOther(rows);

  // Only the *first* line may be the amount. Anywhere else, a bare `10.14GEL` is a loyalty figure.
  const head = TBC_AMOUNT.exec(rows[0]);
  if (!head) return null;

  const amountCents = parseAmountCents(head[1]);
  const currency = asCurrency(head[2]);
  if (amountCents === null || currency === null) return null;

  // TBC's payment format has no inbound variant: a credit is one of the texts above.
  const parsed: ParsedMessage = { direction: 'out', amountCents, currency };

  const cardIndex = rows.findIndex((line) => TBC_CARD.test(line));
  if (cardIndex >= 0) {
    parsed.cardLast4 = (TBC_CARD.exec(rows[cardIndex]) as RegExpExecArray)[1];
  }

  const merchantLine = rows[(cardIndex >= 0 ? cardIndex : 0) + 1];
  if (
    merchantLine &&
    !isTbcNoise(merchantLine) &&
    !TBC_AMOUNT.test(merchantLine)
  ) {
    parsed.merchant = cleanMerchant(merchantLine);
    // Sent to a card at another bank, printed as if that bank were a shop (LP-613).
    if (isTransferRoute(parsed.merchant)) parsed.kind = 'transfer';
  }

  const balanceLine = rows.find((line) => TBC_BALANCE.test(line));
  if (balanceLine) {
    const [, figure, code] = TBC_BALANCE.exec(balanceLine) as RegExpExecArray;
    const cents = parseAmountCents(figure);
    if (cents !== null) {
      parsed.reportedBalanceCents = cents;
      // The account's currency, which the payment's need not match — a foreign charge prints
      // its own currency on line one while `Nashti` stays in the account's.
      const balanceCurrency = asCurrency(code);
      if (balanceCurrency !== null) parsed.reportedBalanceCurrency = balanceCurrency;
    }
  }

  const cashbackLine = rows.find((line) => TBC_CASHBACK.test(line));
  if (cashbackLine) {
    const cents = parseAmountCents(
      (TBC_CASHBACK.exec(cashbackLine) as RegExpExecArray)[1],
    );
    if (cents !== null) parsed.cashbackCents = cents;
  }

  const dateLine = rows.find((line) => TBC_DATE.test(line));
  if (dateLine) {
    const [, day, month, year, hour, minute] = TBC_DATE.exec(
      dateLine,
    ) as RegExpExecArray;
    // Wall-clock as the bank printed it, with no offset appended: the message carries no zone, and
    // stamping `Z` on it would move a late-evening payment onto the wrong day.
    parsed.statedAt = `20${year}-${month}-${day}T${hour}:${minute}:00`;
  }

  return parsed;
}

/**
 * Parses a message from the named bank, or tries both when the sender is unknown.
 *
 * The two formats cannot both match: BOG needs a Georgian keyword line, TBC needs a bare
 * `amount+currency` first line. So trying both is a lookup, not a guess.
 */
export function parseBankMessage(
  raw: string,
  bank?: 'bog' | 'tbc',
): ParsedMessage | null {
  if (bank === 'bog') return parseBogMessage(raw);
  if (bank === 'tbc') return parseTbcMessage(raw);
  return parseBogMessage(raw) ?? parseTbcMessage(raw);
}
