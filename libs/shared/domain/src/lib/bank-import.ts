/**
 * LP-578: many bank messages pasted at once. Pure: splits the paste into messages and says which
 * of them are already recorded. Each message is dated by what the bank printed in it.
 */
import type { Currency, SpendBank, SpendDirection, SpendKind, SpendSource } from '@life-portal/shared-types';
import { wallClockDay } from './dates';
import { readPaymentNotification } from './notification-parser';
import { opensBogMessage, opensTbcMove, parseBogMessage, parseTbcMessage, type ParsedMessage } from './sms-parsers';

export interface PastedMessage {
  bank: SpendBank;
  raw: string;
  parsed: ParsedMessage;
  /** The day it belongs to, by the bank's own clock where it printed one. */
  day: string;
}

/** A TBC payment opens with a bare `12.00GEL` on its own line; every other text with its keyword. */
const TBC_START = /^[\d,.]+\s*[A-Za-z]{3}$/;
/** Both banks print the date last. */
const LAST_LINE = /^(\d{2}\.\d{2}\.\d{4}|\d{2}\/\d{2}\/\d{2}\s+\d{2}:\d{2}|\d{2}\/\d{2}\/\d{4}(?:\s+\d{2}:\d{2}:\d{2})?)$/;
/** TBC puts a link under some payments, after the date. */
const LINK = /^https?:\/\/\S+$/i;

/**
 * Splits a paste into the payments it holds. What belongs to no readable message is given back as
 * `unread` when it mentions money, so the person can see it: nothing is guessed. Ads, codes,
 * declined payments and texts without money are only counted.
 */
export function splitBankMessages(text: string, dayStartHour = 4): { messages: PastedMessage[]; unread: string[]; skipped: number } {
  const messages: PastedMessage[] = [];
  const unread: string[] = [];
  let skipped = 0;
  /** From here on, unread text has had no readable message after it. */
  let since = 0;
  let open: { bank: SpendBank; lines: string[] } | null = null;
  let loose: string[] = [];
  /** The line before closed a message. */
  let justClosed = false;

  const dropLoose = () => {
    if (!loose.length) return;
    const text = loose.join('\n');
    loose = [];
    const reading = readPaymentNotification(text);
    if (reading.kind !== 'ignored') {
      unread.push(text);
      return;
    }
    skipped += 1;
    // An ad has blank lines in it and says so only at its end: what stood before it is the same ad,
    // unless it closed with a date, as a bank's own record does.
    if (reading.why === 'ad') {
      const before = unread.splice(since);
      unread.push(...before.filter((each) => each.split('\n').some((line) => LAST_LINE.test(line))));
    }
  };
  const close = () => {
    if (!open) return;
    const { bank, lines } = open;
    open = null;
    const raw = lines.join('\n');
    const parsed = bank === 'bog' ? parseBogMessage(raw) : parseTbcMessage(raw);
    const day = wallClockDay(parsed?.statedAt, dayStartHour);
    // Without a printed date there is no telling when it was, so it is not imported.
    if (parsed?.amountCents != null && day && isRealDay(parsed.statedAt as string)) messages.push({ bank, raw, parsed, day });
    else unread.push(raw);
    since = unread.length;
  };

  for (const each of text.split(/\r?\n/)) {
    const line = each.trim();
    if (!line) {
      if (!open) dropLoose();
      continue;
    }
    if (justClosed && LINK.test(line)) continue;
    justClosed = false;
    // A transfer's own amount stands alone on its line too, right under the keyword.
    const itsAmount: boolean = !!open && opensTbcMove(open.lines[0]) && open.lines.slice(1).every((row) => TBC_START.test(row)) && open.lines.length < 3;
    const bank: SpendBank | null = opensBogMessage(line) ? 'bog' : opensTbcMove(line) || (TBC_START.test(line) && !itsAmount) ? 'tbc' : null;
    if (bank) {
      close();
      dropLoose();
      open = { bank, lines: [line] };
    } else if (open) {
      open.lines.push(line);
      if (LAST_LINE.test(line)) {
        close();
        justClosed = true;
      }
    } else loose.push(line);
  }
  close();
  dropLoose();
  return { messages, unread, skipped };
}

function isRealDay(stated: string): boolean {
  const day = stated.slice(0, 10);
  const time = Date.parse(`${day}T00:00:00Z`);
  return !Number.isNaN(time) && new Date(time).toISOString().slice(0, 10) === day;
}

/** What is needed of a recorded payment to tell whether a pasted message is the same one. */
export interface KnownPayment {
  amountCents: number;
  currency: Currency;
  direction: SpendDirection;
  day: string;
  kind?: SpendKind;
  source: SpendSource;
  raw?: string;
  twin?: { raw: string };
}

const sameText = (raw: string) => raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).join('\n');

/**
 * Leaves out what is already recorded. Each recorded payment answers for one message only: a BOG
 * message carries no time, so two equal coffees on one day are the same text twice, and both count.
 * After the texts, a payment recorded without a bank message (by hand, or from Wallet) answers for
 * one of the same amount and day; one from Wallet is always a purchase, never a transfer.
 */
export function newBankMessages(messages: readonly PastedMessage[], known: readonly KnownPayment[]): { fresh: PastedMessage[]; already: number } {
  const count = (map: Map<string, number>, key: string) => map.set(key, (map.get(key) ?? 0) + 1);
  const take = (map: Map<string, number>, key: string) => {
    const left = map.get(key) ?? 0;
    if (left > 0) map.set(key, left - 1);
    return left > 0;
  };
  const texts = new Map<string, number>();
  const figures = new Map<string, number>();
  const wallet = new Map<string, number>();
  const figure = (p: { amountCents?: number; currency?: Currency; direction: SpendDirection; day: string }) =>
    `${p.day}|${p.direction}|${p.currency}|${p.amountCents}`;
  for (const payment of known) {
    const told = [payment.raw, payment.twin?.raw].filter((raw): raw is string => !!raw && !!(parseBogMessage(raw) ?? parseTbcMessage(raw)));
    if (told.length) for (const raw of told) count(texts, sameText(raw));
    else count(payment.source === 'notification' ? wallet : figures, figure(payment));
  }
  const notByText = messages.filter((message) => !take(texts, sameText(message.raw)));
  const fresh = notByText.filter((message) => {
    const key = figure({ ...message.parsed, day: message.day });
    return !((!message.parsed.kind && take(wallet, key)) || take(figures, key));
  });
  return { fresh, already: messages.length - fresh.length };
}
