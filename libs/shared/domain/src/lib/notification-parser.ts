/**
 * LP-570: a payment read from an iPhone notification (Wallet, or a bank's own app).
 *
 * A bank message has a known format (`sms-parsers.ts`); a notification does not: its words depend on
 * the app, the bank and the phone's language. And unlike the message automation, which fires only
 * for payments, this one sees **everything** the chosen app says: sign-in codes, offers, declined
 * payments. So there are three answers:
 *
 * - `payment`: one amount, in a way only a payment prints it;
 * - `unsure`: money is mentioned but not clearly: kept, and queued for the person;
 * - `ignored`: a code, a declined payment, or no money at all: no payment. A bank's own is kept apart
 *   from payments (`bankTextToKeep`); a code never is.
 *
 * Wallet's own shape, seen on a phone with both Georgian banks: the card's bank, then the shop and
 * its city with a wide gap between them, then the amount alone (`32,47 ₾`).
 *
 * Pure: no clock, no I/O (principle V).
 */
import type { Cents, Currency, SpendBank } from '@life-portal/shared-types';
import { opensTbcMove, parseBogMessage, parseTbcMessage, type ParsedMessage } from './sms-parsers';

export type NotificationReading =
  /** `isMessage`: the words are a bank message's own, whichever way they were handed over. */
  | { kind: 'payment'; parsed: ParsedMessage; bank?: SpendBank; isMessage?: true }
  | { kind: 'unsure' }
  | { kind: 'ignored'; why: 'code' | 'declined' | 'ad' | 'noMoney' };

/** A one-time code beside its word: "code 123456", "123456 is your code", "კოდი: 1234". */
const CODE = /(?:\bcode|\botp|\bkodi|კოდი)[^\d\n]{0,12}\d{4,8}(?![\d.,])|(?<![\d.,])\d{4,8}\s*(?:is your|[-–—:]?\s*(?:კოდი|code\b|otp\b))/i;
/** How both banks close an offer: the way to stop them, or a link into their app's shop window. */
const AD = /#OFF\s*\d{4,6}|\bgo\.bog\.app\/|\bapp\.tbcbank\.ge\/Yild\//i;
/** In Georgian script and in Latin letters (LP-581): phones and banks write ყ as y, k, q or kh. */
const DECLINED = /\bdeclined\b|\bunsuccessful\b|\bpayment failed\b|insufficient funds|უარყოფ|ვერ შესრულდა|არ შესრულდა|არასაკმარისი|\buar(?:y|k|q|kh)of|\b(?:ver|ar) shesrulda\b|\barasakmaris/i;

/**
 * Words that go with a secret, however far from it, in Georgian, transliterated Georgian and
 * English. Broader than `CODE` on purpose: it only decides what is *kept*, and losing a notice
 * costs less than storing a code (LP-575).
 */
const SECRET = /\bcode|\botp|\bpassword|\bpasscode|\bpin\b|kod[ia]|parol|კოდ|პაროლ|პინ/i;
/** A figure alone on its line, with no money beside it: a code sent without a word. */
const BARE_NUMBER = /^\d{4,8}$/m;
const mayHoldSecret = (text: string) => SECRET.test(text) || BARE_NUMBER.test(text);

/**
 * LP-613: words about money that is not moving now. Cashback for a payment already told of, a refund
 * that is still to come, and something bought in instalments (each part has its own text).
 */
const NOT_NOW = /\bgadaxdistvis\s+dagericxa\b|\bdainitsirebulia\b.*\bdabruneba\b|^ნაწილ-ნაწილ\s*$[\s\S]*^I\s+გადახდის\s+თარიღი/im;

const CURRENCIES: Record<string, Currency> = {
  '₾': 'GEL', GEL: 'GEL', 'ლარი': 'GEL',
  $: 'USD', US$: 'USD', USD: 'USD',
  '€': 'EUR', EUR: 'EUR',
  '£': 'GBP', '₺': 'TRY',
};
const CODES = '₾|£|₺|US\\$|(?<![A-Z])\\$|€|(?<![A-Za-z])(?:GEL|USD|EUR)(?![A-Za-z])|ლარი';
/** Groups of three may be split by a comma, a dot, an apostrophe or any space. */
const NUMBER = "(?<![\\d.,])(?:\\d{1,3}(?:[ \\u00a0\\u202f,.']\\d{3})+|\\d+)(?:[.,]\\d{1,2})?(?![\\d]|[.,]\\d)";
const AMOUNT = new RegExp(`(${CODES})[ \\u00a0\\u202f]*[-−]?[ \\u00a0\\u202f]*(${NUMBER})|(${NUMBER})[ \\u00a0\\u202f]*(${CODES})`, 'gi');
/** A price in some currency we do not keep (£5.00): worth a look, never a guess. */
const PRICE_LIKE = /(?<![\d.,])\d+[.,]\d{2}(?![\d.,])/;

const BALANCE = /\bbalance\b|\bavailable\b|\bnashti\b|ნაშთი|ბალანსი/i;
const MONEY_IN = /\brefund(?:ed)?\b|\breceived\b|\bcredited\b|\bsent you\b|ჩარიცხვა|ჩაგერიცხა|დაგიბრუნდა/i;
const PAID = /\bpaid\b|\bpayment\b|\bpurchase\b|\bspent\b|\bcharged\b|\bgadaxda\b|გადახდა|გადაიხადეთ/i;
const CARD = /(?:[•·*]{1,4}|\bending in|\bcard)[ \u00a0]*(\d{4})(?!\d)/i;
/** The card's bank, as Wallet titles its notification. */
const BANKS: [SpendBank, RegExp][] = [
  ['bog', /^(?:jsc\s+)?bank of georgia$|^საქართველოს ბანკი$/i],
  ['tbc', /^(?:jsc\s+)?tbc(?:\s+bank)?$|^თიბისი(?:\s+ბანკი)?$/i],
];
/** Who a bank's texts come from, as Messages titles their notification. iOS may space the number. */
const SENDERS: [SpendBank, RegExp][] = [
  ['bog', /^444 ?4$/],
  ['tbc', /^tbc ?sms$/i],
];
const bankOf = (row: string) => BANKS.find(([, name]) => name.test(row))?.[0];

/** `Corner Shop  Tbilisi`: the city follows a wider gap than any inside a name. */
const shopName = (row: string) => row.split(/>|\s{2,}|[\u2000-\u2003]/)[0].trim().slice(0, 200);

/** Lines that name the app or the card, not the shop. */
const NOT_A_SHOP = /^(?:wallet|apple pay|google pay|google wallet|payment|purchase|refund|გადახდა|ჩარიცხვა)$/i;

function toCentsExact(figure: string): Cents | null {
  // The last separator is the decimal one only when one or two digits follow it.
  const match = /^(.*?)(?:[.,](\d{1,2}))?$/.exec(figure);
  if (!match) return null;
  const whole = match[1].replace(/\D/g, '');
  const cents = Number(whole) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
  return Number.isSafeInteger(cents) && cents > 0 ? cents : null;
}

interface Found {
  line: number;
  text: string;
  cents: Cents;
  currency: Currency;
}

function amountsIn(rows: string[]): Found[] {
  const found: Found[] = [];
  rows.forEach((row, line) => {
    if (BALANCE.test(row)) return;
    for (const match of row.matchAll(AMOUNT)) {
      const currency = CURRENCIES[(match[1] ?? match[4]).toUpperCase()];
      const cents = toCentsExact(match[2] ?? match[3]);
      if (currency && cents !== null) found.push({ line, text: match[0], cents, currency });
    }
  });
  return found;
}

/** What is left of the amount's line once the amount, a card and signs are taken away. */
const around = (row: string, amount: string) => row.replace(amount, ' ').replace(CARD, ' ').replace(/[\s\u00a0\u202f.,:;•·*()+−–—-]+/g, ' ').trim();

export function readPaymentNotification(raw: string): NotificationReading {
  const text = typeof raw === 'string' ? raw : '';
  if (CODE.test(text)) return { kind: 'ignored', why: 'code' };
  if (DECLINED.test(text)) return { kind: 'ignored', why: 'declined' };
  if (NOT_NOW.test(text)) return { kind: 'ignored', why: 'noMoney' };

  const rows = text.split(/\r?\n/).map((row) => row.trim()).filter(Boolean);

  const bank = rows.map(bankOf).find(Boolean);
  const payment = (parsed: ParsedMessage) => ({ kind: 'payment' as const, parsed, ...(bank ? { bank } : {}) });

  // A bank message's own words: the exact parser then knows best, and says whose they are. BOG's
  // carry a keyword; TBC's do not, so they count only with a card or a balance beside the amount.
  for (const candidate of [rows.join('\n'), rows.slice(1).join('\n')]) {
    const bog = parseBogMessage(candidate);
    if (bog) return { kind: 'payment', parsed: bog, bank: 'bog', isMessage: true };
    const tbc = parseTbcMessage(candidate);
    if (tbc && (tbc.kind || opensTbcMove(candidate.split('\n')[0]) || tbc.cardLast4 || tbc.reportedBalanceCents !== undefined)) return { kind: 'payment', parsed: tbc, bank: 'tbc', isMessage: true };
  }

  if (AD.test(text)) return { kind: 'ignored', why: 'ad' };
  // A code further from its word than `CODE` looks: any figure of its length that is no amount.
  if (SECRET.test(text) && /(?<![\d.,*•·])\d{4,8}(?![\d.,])/.test(text.replace(AMOUNT, ' ').replace(CARD, ' '))) return { kind: 'ignored', why: 'code' };
  // An unclear text is stored word for word, so never one that may hold a code.
  const unsure: NotificationReading = SECRET.test(text) ? { kind: 'ignored', why: 'code' } : { kind: 'unsure' };
  const found = amountsIn(rows);
  if (found.length === 0) return PRICE_LIKE.test(text) ? unsure : { kind: 'ignored', why: 'noMoney' };
  const [first] = found;
  if (found.some((each) => each.cents !== first.cents || each.currency !== first.currency)) return unsure;

  const beside = around(rows[first.line], first.text);
  const at = /\b(?:at|to)\s+([^\s\d].*?)(?:\s+(?:with|using|on)\b.*)?[.!]?$/i.exec(rows[first.line].replace(CARD, ''));
  // Alone on its line is how Wallet prints it; in a sentence, only a word for paying makes it one.
  if (beside && !at && !PAID.test(text) && !MONEY_IN.test(text)) return unsure;

  const parsed: ParsedMessage = { direction: MONEY_IN.test(text) ? 'in' : 'out', amountCents: first.cents, currency: first.currency };
  const shop = rows.find((row, line) => line !== first.line && !NOT_A_SHOP.test(row) && !bankOf(row) && !BALANCE.test(row) && !CARD.test(row) && !found.some((each) => each.line === line));
  const merchant = at?.[1] ?? shop;
  if (merchant) parsed.merchant = shopName(merchant);
  const card = CARD.exec(text);
  if (card) parsed.cardLast4 = card[1];
  return payment(parsed);
}

/**
 * LP-575: whether a text that is no payment is worth keeping, and whose it is. Only a bank's own
 * (its name or its sender is the first line), and never one that may hold a code or a password.
 */
export function bankTextToKeep(raw: string): SpendBank | null {
  const text = raw.trim();
  if (mayHoldSecret(text.split(/\r?\n/).slice(1).join('\n'))) return null;
  return bankNamed(raw) ?? null;
}

/** The bank a text opens with, whatever else it holds. */
export function bankNamed(raw: string): SpendBank | undefined {
  const from = raw.trim().split(/\r?\n/)[0].trim();
  return bankOf(from) ?? SENDERS.find(([, name]) => name.test(from))?.[0];
}

/** How far apart one payment's bank message and its notification may arrive. */
export const SAME_PAYMENT_WINDOW_MS = 10 * 60_000;

/** What has to agree for a message and a notification to be one payment. */
export interface PaymentFace {
  amountCents: Cents;
  currency: string;
  direction: string;
  cardLast4?: string;
  bank?: string;
  receivedAt: string;
}

/**
 * The nearest of `candidates` that is the same payment as `one`, seen by the other source. The
 * caller passes only rows from the other source that have no partner yet, which is what keeps two
 * equal coffees two payments: each message takes one notification and no more.
 */
export function samePayment<T extends PaymentFace>(one: PaymentFace, candidates: readonly T[]): T | undefined {
  const at = Date.parse(one.receivedAt);
  const apart = (other: PaymentFace) => Math.abs(Date.parse(other.receivedAt) - at);
  return candidates
    .filter(
      (other) =>
        other.amountCents === one.amountCents &&
        other.currency === one.currency &&
        other.direction === one.direction &&
        (!other.cardLast4 || !one.cardLast4 || other.cardLast4 === one.cardLast4) &&
        (!other.bank || !one.bank || other.bank === one.bank) &&
        apart(other) <= SAME_PAYMENT_WINDOW_MS,
    )
    .sort((a, b) => apart(a) - apart(b))[0];
}
