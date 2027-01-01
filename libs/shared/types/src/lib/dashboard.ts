import type { BoardSummary } from './boards';
import type { MoneyOverview } from './money';
import type { Cents, IsoDate } from './common';
import type { ItemsSummary } from './items';
import type { LoansSummary } from './loans';
import type { NutritionSummary } from './nutrition';
import type { PersonalSummary } from './personal';
import type { StocksSummary } from './stocks';
import type { TrainingSummary } from './training';
import type { WishlistSummary } from './wishlist';

/**
 * The dashboard is a registry of cards. Adding a widget means adding a `WidgetKey` and a
 * summary — never editing another widget (constitution principle I).
 */
export const WIDGET_KEYS = [
  'loans',
  'cashflow',
  'spending',
  'items',
  'stocks',
  'board',
  'personal',
  'nutrition',
  'projects',
  'training',
  'wishlist',
] as const;
export type WidgetKey = (typeof WIDGET_KEYS)[number];

/**
 * How much of Home's strip a card takes: half, three quarters or all of its width. The person
 * picks it per card; what is left over shows the next card (a quarter of it beside a `wide`
 * one, a whole second card beside a `half` one).
 */
export const WIDGET_SIZES = ['half', 'wide', 'full'] as const;
export type WidgetSize = (typeof WIDGET_SIZES)[number];
export const DEFAULT_WIDGET_SIZE: WidgetSize = 'wide';

/**
 * Spec 046: a widget's size on a portal, `<width>x<height>` in squares of a grid four squares
 * wide (`4x2` is the full width, half as tall). A one-square-wide widget is always `1x1`: an
 * icon, like an app. The portal's own choice, never Home's.
 */
export type PortalWidgetSize = `${1 | 2 | 3 | 4}x${1 | 2 | 3 | 4}`;

/** Severity of the card's headline, used for the accent and the sort. */
export type WidgetTone = 'neutral' | 'good' | 'warn' | 'bad';

/** One number on a summary card. Cards show at most three (constitution principle I). */
export interface WidgetStat {
  label: string;
  /** Pre-formatted for display, e.g. `$10,500`, `12 days`, `3 / 8`. */
  value: string;
  /** Raw value for sorting and sparklines. */
  raw?: number;
  tone?: WidgetTone;
  /** Marks a value the system estimated rather than recorded. */
  estimated?: boolean;
}

/**
 * The one interactive control a summary card may carry (constitution principle I, amended
 * 1.1.0). The API names the *kind*, never a URL or a handler — the dashboard maps the kind to a
 * component, so the card stays declarative.
 */
export interface WidgetQuickAction {
  /**
   * `start-workout` starts one, `resume-workout` opens the one in progress, `add-wish` opens
   * "Add a wish" (LP-487).
   */
  kind: 'log-food' | 'start-workout' | 'resume-workout' | 'add-wish';
  label: string;
  /**
   * `start-workout` only: the plan workout to start (issue #7). Without it, an empty workout. The
   * ids are data the button sends to `POST /training/sessions`, not a URL or a handler.
   */
  plan?: { planId: string; planWorkoutId: string };
}

export interface WidgetCard {
  key: WidgetKey;
  /** Unique per card: `loans`, `board:epam`, … Used as the React key and the deep link. */
  id: string;
  title: string;
  subtitle?: string;
  href: string;
  icon: string;
  accent: string;
  tone: WidgetTone;
  stats: WidgetStat[];
  /** Optional progress bar, 0-1. */
  progress?: number;
  /** Short call-to-action line, e.g. "2 people need attention". */
  alert?: string;
  /** At most one. Present only where the widget earns it (see `WidgetQuickAction`). */
  quickAction?: WidgetQuickAction;
  /** LP-512: its numbers could not be worked out this time. It has no stats; the other cards do. */
  failed?: boolean;
  /** The width the person chose for this card on Home (`settings.widgetSizes`); `wide` if none. */
  size?: WidgetSize;
  /**
   * The rank the widget ships with. It decides where a card the user has never arranged
   * lands, and nothing else: `DashboardResponse.cards` already arrives in display order.
   */
  order: number;
}

export interface DashboardResponse {
  generatedAt: IsoDate;
  /** Reference "today" used for every projection in this payload. */
  today: IsoDate;
  /** Already sorted for display: the user's `widgetOrder` first, then unarranged cards. */
  cards: WidgetCard[];
  /** Headline net-worth-ish figure: accounts + items + stocks − debts. */
  netPositionCents?: Cents;
  displayCurrency: string;
  summaries: Partial<{
    loans: LoansSummary;
    /** Counted from the accounts (LP-615). */
    cashflow: Pick<MoneyOverview, 'currency' | 'spendCents' | 'about' | 'freeCents' | 'perDayCents' | 'daysLeft' | 'nextSalary' | 'investedCents' | 'savedCents' | 'owedCents' | 'worthCents'>;
    items: ItemsSummary;
    stocks: StocksSummary;
    boards: BoardSummary[];
    personal: PersonalSummary;
    nutrition: NutritionSummary;
    training: TrainingSummary;
    wishlist: WishlistSummary;
  }>;
  /** Cross-widget nudges, e.g. "salary lands in 4 days" or "quotes are 6 days stale". */
  attention: { tone: WidgetTone; message: string; href?: string }[];
}
