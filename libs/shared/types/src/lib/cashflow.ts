import type { Cents, Currency, Id, IsoDate, Timestamped } from './common';

/**
 * Income and bills: what comes in and goes out on known days. What is really in the accounts, and
 * what daily life costs, are the Money module's, worked out from the payments.
 */

export const CASHFLOW_CADENCES = ['daily', 'weekly', 'monthly', 'yearly'] as const;
export type Cadence = (typeof CASHFLOW_CADENCES)[number];

/** A recurring schedule. `interval` of 2 with cadence `weekly` means every other week. */
export interface Recurrence {
  cadence: Cadence;
  /** Repeat every N cadence units. Defaults to 1. */
  interval: number;
  /** 1-31, for `monthly`/`yearly`. Clamped to the last day of short months. */
  dayOfMonth?: number;
  /** 0 = Sunday .. 6 = Saturday, for `weekly`. */
  weekday?: number;
  /** 1-12, for `yearly`. */
  month?: number;
  startDate: IsoDate;
  /** Inclusive last day. Omitted means "indefinitely". */
  endDate?: IsoDate;
}

/**
 * One occurrence of an income that landed (or will land) on a different day than scheduled.
 *
 * The salary is often paid early — before a weekend or a holiday. An override *moves* that one
 * occurrence rather than adding a second income event, so the money is never counted twice and
 * the free-money window closes on the day the salary really arrives.
 */
export interface IncomeArrivalOverride {
  /** The day the schedule says this occurrence falls on. Identifies which occurrence moved. */
  scheduledDay: IsoDate;
  /** The day the money actually arrived, or is known to be arriving. */
  actualDay: IsoDate;
}

export interface IncomeSource extends Timestamped {
  id: Id;
  userId: Id;
  label: string;
  /** Net amount actually landing in the account. */
  amountCents: Cents;
  currency: Currency;
  recurrence: Recurrence;
  /** Occurrences that moved off their scheduled day. Rare; usually empty. */
  arrivalOverrides?: IncomeArrivalOverride[];
  active: boolean;
  note?: string;
}

export const EXPENSE_CATEGORIES = [
  'loan',
  'housing',
  'food',
  'transport',
  'utilities',
  'subscriptions',
  'health',
  'personal',
  'travel',
  'family',
  'savings',
  'other',
] as const;
export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export interface Expense extends Timestamped {
  id: Id;
  userId: Id;
  label: string;
  amountCents: Cents;
  currency: Currency;
  category: ExpenseCategory;
  /** `manual` is a bill. `auto` lines are everyday budgets from before LP-615, used only until there is a real average. */
  settlement?: 'auto' | 'manual';
  kind: 'recurring' | 'one_off';
  /** Present when `kind === 'recurring'`. */
  recurrence?: Recurrence;
  /** Present when `kind === 'one_off'`. */
  date?: IsoDate;
  active: boolean;
  /**
   * Set when this expense funds a loan repayment. The loan's `RepaymentPlan` points back
   * here via `linkedExpenseId`; this row is the single source of truth for the amount
   * (constitution principle IV), so editing it from either screen is safe.
   */
  linkedLoanId?: Id;
  /** Set when this expense was generated from a personal-life plan. */
  linkedPersonalPlanId?: Id;
  note?: string;
}
