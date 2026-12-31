/**
 * LP-578: many bank messages pasted at once. Pure: splits the paste into messages and says which
 * of them are already recorded. Each message is dated by what the bank printed in it.
 */
import type { Currency, SpendBank, SpendDirection, SpendSource } from '@life-portal/shared-types';
import { wallClockDay } from './dates';
import { parseBogMessage, parseTbcMessage, type ParsedMessage } from './sms-parsers';

export interface PastedMessage {
  bank: SpendBank;
  raw: string;
  parsed: ParsedMessage;
  /** The day it belongs to, by the bank's own clock where it printed one. */
  day: string;
}

/** A BOG message opens with its keyword; a TBC one with a bare `12.00GEL` on its own line. */
const BOG_START = /^(გადახდა|ჩარიცხვა)\s*:/;
const TBC_START = /^[\d,.]+\s*[A-Za-z]{3}$/;
/** Both banks print the date last. */
const LAST_LINE = /^(\d{2}\.\d{2}\.\d{4}|\d{2}\/\d{2}\/\d{2}\s+\d{2}:\d{2})$/;

/**
 * Splits a paste into the payments it holds. What belongs to no readable message is given back as
 * `unread`, so the person can see it: nothing is guessed and nothing disappears in silence.
 */
export function splitBankMessages(text: string, dayStartHour = 4): { messages: PastedMessage[]; unread: string[] } {
  const messages: PastedMessage[] = [];
  const unread: string[] = [];
  let open: { bank: SpendBank; lines: string[] } | null = null;
  let loose: string[] = [];

  const dropLoose = () => {
    if (loose.length) unread.push(loose.join('\n'));
    loose = [];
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
  };

  for (const each of text.split(/\r?\n/)) {
    const line = each.trim();
    if (!line) {
      if (!open) dropLoose();
      continue;
    }
    const bank: SpendBank | null = BOG_START.test(line) ? 'bog' : TBC_START.test(line) ? 'tbc' : null;
    if (bank) {
      close();
      dropLoose();
      open = { bank, lines: [line] };
    } else if (open) {
      open.lines.push(line);
      if (LAST_LINE.test(line)) close();
    } else loose.push(line);
  }
  close();
  dropLoose();
  return { messages, unread };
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
  source: SpendSource;
  raw?: string;
  twin?: { raw: string };
}

const sameText = (raw: string) => raw.split(/\r?\n/).map((line) => line.trim()).filter(Boolean).join('\n');

/**
 * Leaves out what is already recorded. Each recorded payment answers for one message only: a BOG
 * message carries no time, so two equal coffees on one day are the same text twice, and both count.
 * After the texts, a payment recorded without a bank message (by hand, or from Wallet) answers for
 * one of the same amount and day.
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
  const figure = (p: { amountCents?: number; currency?: Currency; direction: SpendDirection; day: string }) =>
    `${p.day}|${p.direction}|${p.currency}|${p.amountCents}`;
  for (const payment of known) {
    const told = [payment.raw, payment.twin?.raw].filter((raw): raw is string => !!raw && !!(parseBogMessage(raw) ?? parseTbcMessage(raw)));
    if (told.length) for (const raw of told) count(texts, sameText(raw));
    else count(figures, figure(payment));
  }
  const notByText = messages.filter((message) => !take(texts, sameText(message.raw)));
  const fresh = notByText.filter((message) => !take(figures, figure({ ...message.parsed, day: message.day })));
  return { fresh, already: messages.length - fresh.length };
}
