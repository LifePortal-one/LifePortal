/**
 * Money in one place (spec 065): accounts, pots, the payday plan and the future.
 *
 * What is stored: an account's known figures, a pot, its moves, the plan's lines. Everything else
 * here is derived on read (principle III). See `docs/modules/money.md`.
 */
import type { Cents, Currency, Id, IsoDate, Timestamped } from './common';
import type { RepaidFit, SpendBank, SpendMove, SpendPayment } from './spending';

export const ACCOUNT_ROLES = ['spending', 'savings', 'investment'] as const;
export type AccountRole = (typeof ACCOUNT_ROLES)[number];

/** What the person said an account held, in one currency. The newest of each currency counts. */
export interface AccountFigure {
  currency: Currency;
  amountCents: Cents;
  /** The moment it was true, ISO with an offset. */
  at: string;
}

export interface MoneyAccount extends Timestamped {
  id: Id;
  userId: Id;
  name: string;
  /** Absent for cash at home and anything else without a bank. */
  bank?: SpendBank;
  role: AccountRole;
  /** The last four digits of the cards on it. */
  cards: string[];
  figures: AccountFigure[];
  /** What a savings account pays a year, as a decimal (0.05). */
  yearlyRate?: number;
}

/** One currency of one account, as it stands now. Derived. */
export interface AccountBalance {
  currency: Currency;
  cents: Cents;
  /** No text or person has stated it since something moved, or ever. */
  about: boolean;
  /** When the figure it is counted from was true. */
  asOf?: string;
  /** Where that figure came from. */
  from?: 'text' | 'person';
}

export interface AccountView extends MoneyAccount {
  balances: AccountBalance[];
  /** In the display currency, at today's rate. */
  totalCents: Cents;
}

/** A card a bank text named that is on no account yet. */
export interface UnknownCard {
  bank?: SpendBank;
  last4: string;
  /** Other cards the balances in the texts put on the same account (last four digits). */
  sameAs?: string[];
}

export interface SavingsPot extends Timestamped {
  id: Id;
  userId: Id;
  name: string;
  currency: Currency;
  /** Absent: no limit. */
  targetCents?: Cents;
  /** For a safety fund: the target is this many months of bills and daily life, worked out on read. */
  targetMonths?: number;
  /** The day it is needed by. */
  by?: IsoDate;
  /** The savings account it sits in; absent, the first one. */
  accountId?: Id;
  /** Its place in the list, which also picks its shade. */
  order: number;
}

/** Money put into a pot (or, negative, taken out). A pot's content is the sum of these. */
export interface PotMove extends Timestamped {
  id: Id;
  userId: Id;
  potId: Id;
  amountCents: Cents;
  currency: Currency;
  day: IsoDate;
  /** The bank movement it came with. */
  paymentId?: Id;
}

export interface PotView extends SavingsPot {
  /** In the display currency, as is every figure below. */
  savedCents: Cents;
  goalCents?: Cents;
  /** What the plan gives it each payday. */
  perPaydayCents: Cents;
  /** The month it is full if the plan is kept, `YYYY-MM`. Absent: not within the years looked at. */
  fullIn?: string;
  /** It has a day, and will not be full by it. */
  late?: boolean;
}

// ---------------------------------------------------------------- the payday plan

export const PLAN_GIVES = ['fixed', 'percent', 'byDate', 'agreed', 'rest'] as const;
/**
 * How much a line takes: a fixed amount; a percentage of what is left after bills and daily life;
 * enough to be full by the pot's date; the debt's agreed monthly payment (owned by its cash-flow
 * expense, principle IV); or whatever is left.
 */
export type PlanGive = (typeof PLAN_GIVES)[number];

export interface PlanLine {
  id: string;
  to: 'pot' | 'debt' | 'stocks';
  /** The pot or the loan. */
  targetId?: Id;
  give: PlanGive;
  /** `fixed`, in the plan's currency. */
  cents?: Cents;
  /** `percent`, 1 to 100. */
  pct?: number;
  /** Stop once the pot covers this many months of life, even if its target is higher. */
  upToMonths?: number;
}

export interface PaydayPlan {
  lines: PlanLine[];
  currency: Currency;
  /** Daily life a month, when the person set one; else their real average is used. */
  lifeCents?: Cents;
  /** Nobody has changed it: the app's starting plan, worked out from the debts and pots. */
  starting: boolean;
}

/** One line of the plan with this payday's money in it. */
export interface PlanPart {
  lineId: string;
  to: PlanLine['to'];
  targetId?: Id;
  name: string;
  why: string;
  cents: Cents;
}

/** Something to do in the bank's app. */
export interface PlanStep {
  /** `debt:<id>`, `savings:<account id>` or `stocks`. */
  id: string;
  to: 'debt' | 'savings' | 'stocks';
  targetId?: Id;
  name: string;
  detail?: string;
  cents: Cents;
  /** How much of it the bank's texts have shown so far. */
  doneCents: Cents;
  done: boolean;
}

export interface PaydayView {
  currency: Currency;
  /** The salary this period runs from, and the day the next is expected. */
  from: IsoDate;
  until?: IsoDate;
  /** True once a text, or the person, showed the salary arrive. */
  arrived: boolean;
  incomeCents: Cents;
  billsCents: Cents;
  lifeCents: Cents;
  lifePerDayCents: Cents;
  /** A month of daily life, and where the figure is from: set by the person, their real average, or the old budget lines until there is enough to average. */
  lifeMonthCents: Cents;
  lifeBasis: 'set' | 'real' | 'lines';
  /** Their real average, when there is enough to go by. */
  realLifeCents?: Cents;
  /** What bills and daily life need beyond the salary. */
  shortCents: Cents;
  parts: PlanPart[];
  /** Given to nothing: stays to spend. */
  leftCents: Cents;
  steps: PlanStep[];
  plan: PaydayPlan;
}

// ---------------------------------------------------------------- the future

export interface FutureWhatIf {
  /** Daily life a month, instead of the average. */
  lifeCents?: Cents;
  /** More to debts each month, before anything else is put away. */
  extraDebtCents?: Cents;
}

export interface FutureResult {
  currency: Currency;
  /** All that is owned minus debts, today first and then the end of each month. */
  points: Cents[];
  /** `YYYY-MM`; absent when it does not happen within the years looked at. */
  debtFree?: string;
  pots: { potId: Id; name: string; fullIn?: string }[];
  /** Interest paid on debts over the years looked at. */
  interestCents: Cents;
}

export interface FutureView {
  currency: Currency;
  now: FutureResult;
  /** With the what-if applied; the same as `now` without one. */
  then: FutureResult;
  lifeCents: Cents;
  incomeCents: Cents;
  billsCents: Cents;
  /** What it assumed, in words (principle VI). */
  basis: string;
}

// ---------------------------------------------------------------- the Money screen

/** A movement waiting for an answer, and the app's guess. */
export interface MoneyQuestion {
  payment: SpendPayment;
  guess?: { to: SpendMove; targetId?: Id; why: string };
  /** LP-624: money in that looks like a share of one payment made just before. */
  repays?: { paymentId: Id; name?: string; fits: RepaidFit; cents: Cents; currency: Currency; day: IsoDate };
  /** The bank's text named no card and several accounts fit. */
  askAccount?: true;
}

export interface MoneyOverview {
  today: IsoDate;
  currency: Currency;
  rateDate?: IsoDate;
  /** In spending accounts. */
  spendCents: Cents;
  about: boolean;
  /** Per currency, unconverted. */
  spendByCurrency: { currency: Currency; cents: Cents }[];
  /** Of it: bills before the next salary, what the plan still puts away, and the rest. */
  billsLeftCents: Cents;
  toPutAwayCents: Cents;
  freeCents: Cents;
  perDayCents: Cents;
  daysLeft: number;
  nextSalary?: IsoDate;
  savedCents: Cents;
  savedPerPaydayCents: Cents;
  investedCents: Cents;
  investedPerPaydayCents: Cents;
  owedCents: Cents;
  debtFree?: string;
  worthCents: Cents;
  worthInYearCents: Cents;
  /** For naming what a movement was. */
  debts: { id: Id; name: string }[];
  pots: { id: Id; name: string }[];
  accounts: AccountView[];
  unknownCards: UnknownCard[];
  questions: MoneyQuestion[];
  /** How many wait in all; `questions` holds the newest. */
  waiting: number;
  /** Bank messages the app could not read, which the person can complete. */
  unread: number;
  /** LP-602: taken from savings because money ran out, since `from`. Absent when nothing was. */
  overspent?: { cents: Cents; from: IsoDate };
  /** LP-603: labels the person has used before, the newest first, for moves and for money in. */
  categories: { own: string[]; in: string[] };
  /** Currencies with no rate today, added as they are. */
  unconverted: Currency[];
}

export interface SavingsOverview {
  currency: Currency;
  totalCents: Cents;
  /** In savings accounts beyond the pots. Negative: the pots claim more than is there. */
  looseCents: Cents;
  accounts: AccountView[];
  pots: PotView[];
  /** Moves to savings no pot has been given. */
  questions: SpendPayment[];
}

// ---------------------------------------------------------------- the coach

/** A change the coach proposes. Nothing happens without a tap. */
export type MoneyProposal =
  | { kind: 'pot'; name: string; currency: Currency; targetCents?: Cents; by?: IsoDate }
  | { kind: 'potMove'; fromPotId?: Id; toPotId?: Id; amountCents: Cents; currency: Currency }
  /** `currency` is what its fixed amounts are in. */
  | { kind: 'plan'; lines: PlanLine[]; currency?: Currency; /** Daily life a month; null to go by the real average. */ lifeCents?: Cents | null }
  /** LP-605: what payments were for. */
  | { kind: 'sort'; answers: { paymentId: Id; parts: { category: string; amountCents?: Cents }[]; /** Every payment at that shop. */ every?: true }[] };

export interface MoneyCard {
  id: string;
  title: string;
  /** What changes, a row each. */
  rows: { label: string; value: string; was?: string }[];
  proposal: MoneyProposal;
  doneAt?: string;
}

export interface MoneyMessage {
  id: Id;
  role: 'user' | 'assistant';
  text: string;
  cards?: MoneyCard[];
  createdAt: string;
}

export interface MoneyCoachView {
  /** The AI can answer here at all. */
  available: boolean;
  consented: boolean;
  thinking: boolean;
  messages: MoneyMessage[];
}

/** LP-605: the day's spending, to approve or change in the evening. */
export interface MoneyReview {
  /** The AI can answer here at all. */
  available: boolean;
  /** They let the AI sort their payments when they open this. */
  allowed: boolean;
  sorting: boolean;
  /** Why the last sorting gave nothing. */
  problem?: string;
  /** Today's spending, and what nobody has approved from the two days before, newest first. */
  rows: SpendPayment[];
}

/** One category's month, or a group's with what is inside it. */
export interface MoneySpendingRow {
  /** Absent: not sorted yet. */
  categoryId?: Id;
  cents: Cents;
  /** Payments, each once however it was split. */
  count: number;
  /** A usual month of it, over the other full months known. Absent with fewer than two. */
  usualCents?: Cents;
  /** A bill, a debt or savings: no daily life. */
  bill?: true;
  /** A group's parts. What was filed under the group itself has the group's own id. */
  inside?: MoneySpendingRow[];
}

/** LP-615: where a month's money went. */
export interface MoneySpending {
  currency: Currency;
  /** `YYYY-MM`, or `all`. */
  month: string;
  /** Months with payments, newest first. */
  months: string[];
  totalCents: Cents;
  /** Groups and the categories in none. */
  rows: MoneySpendingRow[];
  /** LP-618: by project, whichever one is looked at. Without an id: for none. */
  projects: { projectId?: Id; cents: Cents; count: number; usualCents?: Cents }[];
  /** What subscriptions took, in the project looked at. */
  repeatCents: Cents;
  /** The payments that are subscriptions. */
  repeatIds: Id[];
  /** Transfers out that nobody has explained: in no figure above. */
  unexplained: { cents: Cents; count: number };
}
