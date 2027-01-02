/**
 * What was spent, and on what (spec 066).
 *
 * A payment records what happened. What it was for is the person's own answer for that payment, or
 * else the answer for its shop, or else the AI's guess for its shop; the last two are worked out on
 * every read (principle III), so one answer covers every past and future payment there.
 *
 * See `docs/modules/spending.md`.
 */
import type { Cents, Currency, Id, IsoDate, Timestamped } from './common';

/** How a payment reached the app. */
export const SPEND_SOURCES = ['sms', 'notification', 'manual'] as const;
export type SpendSource = (typeof SPEND_SOURCES)[number];

/** Banks whose message format is understood. A third bank is a new parser, not a new design. */
export const SPEND_BANKS = ['bog', 'tbc'] as const;
export type SpendBank = (typeof SPEND_BANKS)[number];

/**
 * `unparsed` rows carry their raw text and little else. They queue for the owner to complete and
 * count towards no figure until they do — a message is never discarded and never half-recorded.
 */
export const SPEND_STATUSES = ['recorded', 'unparsed'] as const;
export type SpendStatus = (typeof SPEND_STATUSES)[number];

/**
 * LP-576: what a movement is when it is no purchase. Absent on a purchase. `own` is a move between
 * the owner's accounts; `exchange` is one currency for another at the bank; `cash` is a withdrawal, or cash put in. None is
 * spending until the owner says what it was for (`isSpending`): rent is often a transfer.
 */
export const SPEND_KINDS = ['transfer', 'own', 'exchange', 'cash'] as const;
export type SpendKind = (typeof SPEND_KINDS)[number];

/**
 * LP-587: where a movement went, or came from, when it was no purchase. `own` is between the
 * owner's spending accounts; `salary` and `income` are money in; `repaid` (LP-624) is someone's share of what the owner paid. Answering is not spending:
 * a movement with a move stays out of every spending figure (spec 065, FR-006).
 */
export const SPEND_MOVES = ['savings', 'investment', 'debt', 'own', 'salary', 'income', 'repaid'] as const;
export type SpendMove = (typeof SPEND_MOVES)[number];

export interface SpendMoveAnswer {
  to: SpendMove;
  /** The savings or investment account, or the loan. */
  targetId?: Id;
  /** `plan`: it matched a move of the payday plan; `salary`: it matched the expected salary. */
  by: 'person' | 'plan' | 'salary';
  /** `savings`: the person said it is for no pot. */
  noPot?: true;
  /**
   * LP-602, `savings` and `investment`: it came back from there. Only for `own`, whose texts do not say
   * which way the money went; money in says it by its direction.
   */
  back?: true;
  /** LP-602: taken from savings because the money ran out before payday. Overspending, not saving up. */
  short?: true;
  /** LP-603, `own` and `income`: the person's own category. */
  label?: string;
  /** LP-624, `repaid`: the payments it pays back, and how much of it each gets, in its own currency. */
  for?: { paymentId: Id; cents: Cents }[];
}

/** Money in is recorded but is never spending and never reaches the ladder. */
export type SpendDirection = 'out' | 'in';

/** Whether a cash-flow line is a bill (`manual`) or an everyday budget from before LP-615 (`auto`). */
export const SPEND_SETTLEMENTS = ['auto', 'manual'] as const;
export type SpendSettlement = (typeof SPEND_SETTLEMENTS)[number];

/** One kind of spending, in the person's own words. */
export interface SpendCategory {
  id: Id;
  name: string;
  /** The group it sits in: another category, which is in none itself. So there are two levels, never more (LP-617). */
  groupId?: Id;
  /** The cash-flow bills, debts or savings lines it pays. Such a category is no daily life. */
  lineIds?: Id[];
  /** LP-618: the project it is usually for, when nothing closer says: the one car there is. */
  projectId?: Id;
}

/**
 * LP-618: what payments are for, across categories: an app, one of two cars, a trip, a person. A
 * payment is for one at most, so they add up; one for two is split.
 */
export interface SpendProject {
  id: Id;
  name: string;
  /** LP-626: it holds other names, such as Friends. A payment may be for the group as a whole too. */
  group?: true;
  /** The group it is in. */
  groupId?: Id;
}

/**
 * The person's own answer for one payment. The first part may leave its amount out: it is then what
 * the others leave, so correcting the payment's amount never breaks the answer.
 */
export interface SpendDecision {
  kind: 'sorted';
  /** `projectId` is only for a part that is not for the payment's own project. */
  parts: { categoryId: Id; amountCents?: Cents; projectId?: Id }[];
  decidedAt: IsoDate;
}

/** What a payment was for, as worked out on read. `ai` is an estimate and says how sure it is. */
export interface SpendSorted {
  parts: { categoryId: Id; cents: Cents; projectId?: Id }[];
  by: 'person' | 'ai';
  /** `ai` only: the chance, 0 to 100, that the person would agree. */
  confidence?: number;
}

/** A payment. `sorted`, `notSpending`, `shop` and `likelyPair` are derived on read. */
export interface SpendPayment extends Timestamped {
  id: Id;
  userId: Id;
  amountCents: Cents;
  currency: Currency;
  /** Shown so a payment is recognisable. **Never interpreted** — see the module doc. */
  merchant?: string;
  cardLast4?: string;
  /** Full timestamp with offset, as the phone reported it. Orders the cascade. */
  at: IsoDate;
  /** `YYYY-MM-DD`. Written once at ingest from `localDay(at, dayStartHour)`, never recomputed. */
  day: IsoDate;
  direction: SpendDirection;
  kind?: SpendKind;
  /** `exchange` only: what `amountCents` was exchanged for. */
  exchangedCents?: Cents;
  exchangedCurrency?: Currency;
  /**
   * Derived on read, never stored: the transfer that looks like this one's other half. In another
   * currency, it was exchanged outside the bank; in the same, it went between the owner's two banks.
   */
  likelyPair?: { amountCents: Cents; currency: Currency };
  /** LP-587: what the movement was, when it was no purchase. */
  move?: SpendMoveAnswer;
  /** LP-587: the account it touched, when the text did not say and the owner did. */
  accountId?: Id;
  source: SpendSource;
  bank?: SpendBank;
  /** The original message, kept for every submission, recognised or not. */
  raw?: string;
  /** When the submission arrived. Drives duplicate detection. */
  rawReceivedAt?: IsoDate;
  /** LP-570: the same payment as the other source told it (a bank message and a notification). */
  twin?: { source: SpendSource; raw: string; receivedAt: IsoDate };
  status: SpendStatus;
  /**
   * The balance a message reported, of that card's account only (LP-587): the last known figure
   * `accountBalances()` counts from. Never the owner's whole balance.
   */
  reportedBalanceCents?: Cents;
  /**
   * The currency that balance is printed in — the *account's*, which a foreign-currency payment
   * does not share: a $10 charge on a lari card prints a USD amount over a GEL `Nashti`. Absent
   * on rows ingested before it was captured.
   */
  reportedBalanceCurrency?: Currency;
  /** Cashback, which accrues to a loyalty pot rather than the account. Recorded, then ignored. */
  cashbackCents?: Cents;
  /** Paid back, or refunded. Counts as neither spending nor consumption. */
  notReallySpentCents?: Cents;
  /** LP-624, derived: money in that pays some of it back, in this payment's currency. What is left is the person's own part. */
  repaid?: { id: Id; day: IsoDate; cents: Cents }[];
  decision?: SpendDecision;
  /** LP-618: the person's answer for this payment alone. */
  projectAnswer?: ProjectAnswer;
  /** Derived, as `sorted` is. Without an id, they said it is for none. */
  project?: { id?: Id; by: 'person' | 'ai' };
  /** Derived: this shop is told apart by amount, and this amount is a new one. */
  askProject?: true;
  sorted?: SpendSorted;
  /** The person said that what goes there is not spending. */
  notSpending?: true;
  /** What is answered once for all payments like it: a shop, a person, or one repeating amount. */
  shop?: string;
}

/** LP-575: something a bank said that is no payment: a declined card, a notice. Counts towards nothing. */
export interface BankText {
  id: Id;
  bank: SpendBank;
  raw: string;
  receivedAt: IsoDate;
  day: IsoDate;
}

/** A token as the UI sees it. The secret exists in exactly one response, at creation. */
export interface IngestTokenSummary extends Timestamped {
  id: Id;
  label: string;
  expiresAt: IsoDate;
  lastUsedAt?: IsoDate;
  revokedAt?: IsoDate;
}

/** The one response that carries a plain token value, returned once and never again. */
export interface IngestTokenCreated extends IngestTokenSummary {
  token: string;
}

// ------------------------------------------------------------------ history import (LP-578)

/** What a paste of bank messages holds. `saved` is 0 until it is really saved. */
export interface BankImportResult {
  found: number;
  already: number;
  fresh: { day: IsoDate; merchant?: string; amountCents: Cents; currency: Currency; direction: SpendDirection; kind?: SpendKind }[];
  /** Text with money in it that is no message the app can read. Not stored. */
  unread: string[];
  /** Ads, codes, declined payments and notices: nothing to record in them, so only counted. */
  skipped: number;
  saved: number;
}

// ------------------------------------------------------------------ sorting (LP-615)

/** The models the coach can be asked to use; the first is the default. */
export const SPEND_SORT_MODELS = ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5'] as const;
export type SpendSortModel = (typeof SPEND_SORT_MODELS)[number];

/** What the person said of every payment at one shop. */
export interface ShopAnswer {
  categoryId?: Id;
  /** It differs from payment to payment, so each is asked about. */
  differs?: true;
  notSpending?: true;
  /** Only payments up to this day: for transfers that name nobody and are alike only in their amount. */
  through?: IsoDate;
}

/** A project, or `none`: it is for no project. Said in full, since the database drops an empty answer. */
export interface ProjectAnswer {
  projectId?: Id;
  none?: true;
}

/** LP-618: what payments at one shop are for. `sums` tell two projects it bills apart. */
export interface ShopProject {
  all?: ProjectAnswer;
  sums?: ({ currency: Currency; cents: Cents } & ProjectAnswer)[];
}

/** What the AI thinks of it. Without a category it found nothing, and is not asked again on its own. */
export interface ShopGuess {
  categoryId?: Id;
  confidence: number;
  /** The second most likely. */
  otherId?: Id;
  projectId?: Id;
}

/** All the payments one answer covers. */
export interface SortGroup {
  key: string;
  name: string;
  /** `shop` is a card payment; the others are asked about here but never sent to the AI. */
  kind: 'shop' | 'person' | 'amount' | 'cash';
  count: number;
  /** All of it, in the view's currency. */
  cents: Cents;
  first: IsoDate;
  last: IsoDate;
  guess?: ShopGuess;
  answer?: ShopAnswer;
  project?: ShopProject;
}

export interface SortingCategory extends SpendCategory {
  count: number;
  cents: Cents;
}

/** Categories the AI thinks are one, or belong in one group. Done only when the person says so. */
export interface CategoryJoin {
  name: string;
  of: Id[];
  /** They stay apart, inside the group of that name. */
  group?: true;
}

/** How one payment was split before, to offer again. The first part took what the others left. */
export interface ShopSplit {
  /** The shop's key, when it has one. */
  shop?: string;
  parts: { categoryId: Id; projectId?: Id }[];
}

/** A category that is really one and a project together, such as "Infra - Shop". Taken apart only when they say so. */
export interface CategoryApart {
  categoryId: Id;
  /** What it is called then. */
  name: string;
  project: string;
}

export interface SortingProject extends SpendProject {
  count: number;
  cents: Cents;
}

export const REPEATS = ['week', 'month', 'year'] as const;
export type Repeats = (typeof REPEATS)[number];

/** LP-618: payments that come back. Worked out on read. */
export interface Subscription {
  /** The shop's key. */
  shop: string;
  name: string;
  every: Repeats;
  /** `person`: they said it is one. */
  by: 'person' | 'pattern';
  /** The last payment, as it was paid. */
  cents: Cents;
  currency: Currency;
  first: IsoDate;
  last: IsoDate;
  /** About when the next one comes. */
  next: IsoDate;
  /** One is long overdue, so it has stopped. */
  stopped?: true;
  /** About what it takes a month, in the view's currency, by project (`''`: none). */
  monthly: { projectId: Id | ''; cents: Cents }[];
  categoryId?: Id;
  paymentIds: Id[];
}

export interface SubscriptionsView {
  currency: Currency;
  rows: Subscription[];
}

export interface SortingView {
  /** The AI can answer here at all. */
  available: boolean;
  /** They let the AI sort their payments. */
  allowed: boolean;
  working: boolean;
  /** Why the last sorting stopped. */
  problem?: string;
  /** Shops the AI has looked at, of all. */
  looked: number;
  shops: number;
  currency: Currency;
  categories: SortingCategory[];
  joins: CategoryJoin[];
  apart: CategoryApart[];
  projects: SortingProject[];
  /** LP-622: what is for the person themself: for none of the names. */
  me: { count: number; cents: Cents };
  /** Payments whose project is asked about, newest first. */
  unplaced: SpendPayment[];
  /** Splits used before, newest first. */
  splits: ShopSplit[];
  /** To ask, the most money first. */
  questions: SortGroup[];
  /** LP-624: transfers and cash too old to be remembered: not asked about, but still here. */
  older: SortGroup[];
  /** The AI is sure, and the person has not said. */
  sure: SortGroup[];
  /** Answered by the person, newest payment first. */
  answered: SortGroup[];
}

export interface SortAnswerInput extends Omit<ShopAnswer, 'through'> {
  key: string;
  /** A category that does not exist yet. */
  newCategory?: string;
  /** The group a new category goes in. */
  groupId?: Id;
  /** Takes their answer back; the AI's guess stands again. */
  clear?: true;
}

/** LP-624: how much of a payment a repayment is about. */
export const REPAID_FITS = ['all', 'half', 'third', 'quarter'] as const;
export type RepaidFit = (typeof REPAID_FITS)[number];

/** A payment that money in may pay back, or money in that may pay a payment back. */
export interface RepaidOption {
  payment: SpendPayment;
  fits?: RepaidFit;
}

export const RECEIPT_UNITS = ['pcs', 'kg', 'l'] as const;
export type ReceiptUnit = (typeof RECEIPT_UNITS)[number];

/** LP-623: one line of a receipt, as read by the AI or corrected by the person. */
export interface ReceiptItem {
  /** What it is, in plain words. */
  name: string;
  /** As the receipt prints it. */
  printed?: string;
  /** What was paid for the line, its own discount taken off. */
  cents: Cents;
  count?: number;
  unit?: ReceiptUnit;
  categoryId?: Id;
  /** Who or what it was for, when not for the same as the whole payment. */
  projectId?: Id;
  /** The AI could not read it well. */
  unsure?: true;
}

export interface SpendReceipt {
  paymentId: Id;
  /** Signed links: a long receipt is a few photos, top to bottom. */
  photos: { url: string; width: number; height: number }[];
  currency: Currency;
  items: ReceiptItem[];
  /** Added to or taken off the whole receipt: a service charge, or a discount below zero. */
  otherCents: number;
  /** When the AI last read it. Absent: only kept. */
  readAt?: string;
}

export interface ReceiptView {
  receipt?: SpendReceipt;
  /** Photos can be kept on this server. */
  canKeep: boolean;
  /** The AI that reads them is there. */
  canRead: boolean;
  /** The person lets receipts be sent to it. */
  allowed: boolean;
}

/** One product bought, from any receipt. */
export interface BoughtProduct {
  paymentId: Id;
  day: IsoDate;
  shop?: string;
  name: string;
  printed?: string;
  cents: Cents;
  currency: Currency;
  count?: number;
  unit?: ReceiptUnit;
}

export interface BoughtProducts {
  rows: BoughtProduct[];
  /** All that fit, of which `rows` are the newest. */
  found: number;
  receipts: number;
}
