/**
 * Spending waterfall contracts.
 *
 * The rule the whole module turns on: **a payment records what happened, never what it was
 * for.** What it was for is proposed by walking the ladder of budgeted expenses and is
 * recomputed on every read (principle III). The owner may leave that proposal, confirm it in
 * whole or in part, or replace it with what the payment really was.
 *
 * See `specs/002-spending-waterfall/` and `docs/modules/spending.md`.
 */
import type { Cadence } from './cashflow';
import type { Cents, Currency, Estimate, Id, IsoDate, Timestamped } from './common';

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
 * owner's spending accounts; `salary` and `income` are money in. Answering is not spending:
 * a movement with a move stays out of every spending figure (spec 065, FR-006).
 */
export const SPEND_MOVES = ['savings', 'investment', 'debt', 'own', 'salary', 'income'] as const;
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
}

/** Money in is recorded but is never spending and never reaches the ladder. */
export type SpendDirection = 'out' | 'in';

/**
 * Whether a budgeted line is paid by card or settled by hand.
 *
 * A `manual` line — a loan repayment, a utility direct debit — still counts towards its tier's
 * budget but is skipped by the cascade, so one expensive evening cannot be charged against the
 * loan.
 */
export const SPEND_SETTLEMENTS = ['auto', 'manual'] as const;
export type SpendSettlement = (typeof SPEND_SETTLEMENTS)[number];

/**
 * One part of a confirmation: an amount, the line it lands on, and the day or days whose
 * allowance it consumes.
 *
 * A span exists because one payment can cover several days — milk bought for four breakfasts is
 * spread evenly across them, and the parts always sum back to `amountCents`.
 */
export interface ConfirmedAllocation {
  expenseId: Id;
  amountCents: Cents;
  /** First day whose allowance this consumes. Defaults to the payment's own day. */
  forDay?: IsoDate;
  /** Last day of the span. Defaults to `forDay`. */
  throughDay?: IsoDate;
}

/**
 * The owner's answer to "what was this for". Absent for most payments, which is the normal state.
 *
 * `confirmed` may cover only part of the payment; the remainder rejoins the cascade. A confirmed
 * line is closed to *projections* for the period it names, but stays open to further
 * confirmations — a coffee and a dessert bought separately are one meal in two payments.
 */
export interface SpendDecision {
  kind: 'confirmed' | 'custom';
  /** `confirmed` only. */
  allocations?: ConfirmedAllocation[];
  /** `custom` only. Free text; consumes no planned allowance. */
  purpose?: string;
  decidedAt: IsoDate;
  /** Set once a custom purpose has been turned into a budgeted line. */
  promotedToExpenseId?: Id;
}

/** A payment, as stored. It never carries which budget line it fell on. */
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
  decision?: SpendDecision;
  /**
   * LP-605: what the AI thinks it was for, an estimate until the person approves it. Counts in no figure.
   * Ignored once there is a decision, and when it no longer fits the payment (`fittingSuggestion`).
   */
  suggestion?: SpendSuggestion;
}

export interface SpendSuggestion extends SpendSortAnswer {
  /** The chance, 0 to 100, that the person would accept it unchanged. */
  confidence: number;
}

/** Where one part of a payment landed. `extra` is spending past the last tier. */
export type SpendAllocationTarget = 'expense' | 'extra';

/**
 * One part of a decomposed payment.
 *
 * `projected` is what the UI reads to decide whether it is showing a guess or a fact
 * (principle VI). `forDay` is the day whose *allowance* this consumes, which is not always the
 * day the money left.
 */
export interface SpendAllocation {
  target: SpendAllocationTarget;
  expenseId?: Id;
  label: string;
  amountCents: Cents;
  forDay: IsoDate;
  projected: boolean;
}

/** One budgeted line, as it stands on a given date. */
export interface LadderRung {
  expenseId: Id;
  label: string;
  budgetCents: Cents;
  consumedCents: Cents;
  /** Never negative. A rung past its budget has nothing left, not a debt. */
  remainingCents: Cents;
  settlement: SpendSettlement;
  /**
   * True once anything has been confirmed against this rung for this period. A confirmed rung is
   * closed to the cascade, and its remainder is a saving rather than capacity.
   */
  confirmed: boolean;
}

/** One cadence's worth of rungs. `savingCents` is signed: negative means overspent. */
export interface LadderTier {
  cadence: Cadence;
  rungs: LadderRung[];
  budgetCents: Cents;
  consumedCents: Cents;
  savingCents: Cents;
}

export interface SpendLadder {
  date: IsoDate;
  tiers: LadderTier[];
  /** Spending that exhausted every tier, plus every custom purpose, for the month. */
  extraCents: Cents;
  /** Currencies present that no rate was available for, so every figure here is approximate. */
  unconvertedCurrencies?: Currency[];
}

/**
 * What a period budgeted, really spent, and therefore saved.
 *
 * `savingCents` is signed. `extraCents` is spending outside the allowances entirely, and
 * `netCents` is what the period actually gained or lost once both are counted.
 */
export interface PeriodSaving {
  cadence: Cadence;
  from: IsoDate;
  to: IsoDate;
  budgetCents: Cents;
  spentCents: Cents;
  savingCents: Cents;
  extraCents: Cents;
  netCents: Cents;
}

/**
 * Savings across all time, split by which allowance they came from.
 *
 * `daily + weekly + monthly` equals `totalCents` exactly, and the total does not depend on how
 * the payments in the window were decided — confirming moves attribution, never arithmetic.
 */
export interface SavingsBreakdown {
  totalCents: Cents;
  daily: Cents;
  weekly: Cents;
  monthly: Cents;
  extraCents: Cents;
}

/**
 * One allocation slice as seen from the day whose allowance it consumed, carrying enough of its
 * source payment to say "¼ of the milk you paid for on the 29th".
 *
 * This is the answer to "what did I actually spend today", which is a different question from
 * "what did I pay today": a payment spread across four breakfasts spends on four days while
 * paying on one, and yesterday's shopping can be today's spending.
 */
export interface SpendDaySlice extends SpendAllocation {
  paymentId: Id;
  merchant?: string;
  /** The day the money left the account, which need not be `forDay`. */
  paidDay: IsoDate;
  /** How settled the slice is: absent = a projection, otherwise the owner's decision. */
  decided?: 'confirmed' | 'custom';
}

/** A single day read allowance-first. `spentCents` is in the display currency. */
export interface SpendDayView {
  date: IsoDate;
  spentCents: Cents;
  slices: SpendDaySlice[];
}

/** LP-575: something a bank said that is no payment: a declined card, a notice. Counts towards nothing. */
export interface BankText {
  id: Id;
  bank: SpendBank;
  raw: string;
  receivedAt: IsoDate;
  day: IsoDate;
}

/** A proposed budget, carrying the evidence behind it (principle VI). */
export interface BudgetProposal extends Estimate<Cents> {
  expenseId: Id;
  label: string;
  cadence: Cadence;
  currentCents: Cents;
  suggestedCents: Cents;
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

// ------------------------------------------------------------------ the AI sorting test (LP-577)

/** The models the test can compare; the first is the default. */
export const SPEND_SORT_MODELS = ['claude-opus-5-6', 'claude-sonnet-5-6', 'claude-haiku-5-5'] as const;
export type SpendSortModel = (typeof SPEND_SORT_MODELS)[number];

/** What a payment was for, as the AI or the owner says it. */
export interface SpendSortAnswer {
  kind: 'confirmed' | 'custom';
  allocations?: ConfirmedAllocation[];
  purpose?: string;
}

/** `close`: the right lines with another split or other days. `none`: no usable answer came back. */
export const SPEND_SORT_VERDICTS = ['right', 'close', 'wrong', 'none'] as const;
export type SpendSortVerdict = (typeof SPEND_SORT_VERDICTS)[number];

export interface SpendSortCase {
  paymentId: Id;
  day: IsoDate;
  merchant?: string;
  amountCents: Cents;
  currency: Currency;
  confidence?: number;
  verdict: SpendSortVerdict;
  /** In words, for the list. */
  said: string;
  was: string;
}

/** Of the payments the AI was at least this sure of: how many, and how many it got right. */
export interface SpendSortLevel {
  atLeast: number;
  payments: number;
  right: number;
  close: number;
}

export interface SpendSortReport {
  id: Id;
  model: SpendSortModel;
  status: 'running' | 'done' | 'stopped';
  total: number;
  done: number;
  costMicros: number;
  startedAt: IsoDate;
  /** Why it stopped, when it did not finish. */
  problem?: string;
  levels: SpendSortLevel[];
  /** The same payments answered without AI: the last answer given at the same shop. */
  sameShop: { answered: number; right: number };
  cases: SpendSortCase[];
}

export interface SpendSortView {
  /** Confirmed payments a test would use now. */
  payments: number;
  /** False when the server has no key for the models. */
  available: boolean;
  /** The newest test of each model, newest first. */
  tests: SpendSortReport[];
}
