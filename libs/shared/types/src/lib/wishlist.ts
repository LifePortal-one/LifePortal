import type { Audience } from './portal';
import type { Cents, Currency } from './common';

/**
 * LP-457: the wishlist. A wish is something the person would love to receive; friends (or, for a
 * public wish, anyone signed in) may reserve it, openly or anonymously, so two people do not buy
 * the same gift. See docs/modules/wishlist.md.
 */

/** Where a wish stands for whoever looks at it, derived on read from the wish and its reservation. */
export const WISH_STATES = ['open', 'reserved', 'gifted'] as const;
export type WishState = (typeof WISH_STATES)[number];

/**
 * `visible`: everyone who can see the wish, the wisher included, sees who reserved it.
 * `anonymous`: nobody sees who; it needs a date and lapses after that day unless marked gifted.
 */
export const RESERVATION_MODES = ['visible', 'anonymous'] as const;
export type ReservationMode = (typeof RESERVATION_MODES)[number];

/** The furthest ahead an anonymous reservation's date may be, in days. */
export const MAX_RESERVATION_DAYS = 400;

/** Someone named on a wish: the person who reserved it openly. */
export interface WishPerson {
  userId: string;
  displayName: string;
  username: string;
  avatarUrl?: string;
}

/** A reservation as one viewer may see it. */
export interface WishReservationView {
  mode: ReservationMode;
  /** Only for a visible reservation. */
  by?: WishPerson;
  /** The viewer made it. */
  mine?: true;
  /** The planned gift day: only shown to the person who reserved. */
  giftBy?: string;
  /** The day it was marked given. */
  giftedAt?: string;
}

/** A wish as the viewer sees it. The owner gets the `audience` fields too. */
export interface WishView {
  id: string;
  ownerId: string;
  title: string;
  url?: string;
  notes?: string;
  priceCents?: Cents;
  currency: Currency;
  state: WishState;
  reservation?: WishReservationView;
  /** The wisher marked it received. */
  receivedAt?: string;
  createdAt: string;
  /** Owner only: the wish's own audience; absent means it follows the list's. */
  audience?: Audience;
  /** Owner only: who can see it now (its own audience, else the list's). */
  effectiveAudience?: Audience;
  /** The viewer may reserve it now. */
  canReserve?: true;
}

export interface WishlistSummary {
  openCount: number;
  reservedCount: number;
  giftedCount: number;
  /** Sum of the open wishes' prices in the display currency, when any has one. */
  openValueCents?: Cents;
  currency: Currency;
}

/** `GET /wishlist`: your own list. */
export interface OwnWishlist {
  /** Who sees the list (and every wish without its own audience). */
  audience: Audience;
  wishes: WishView[];
  summary: WishlistSummary;
}

/** `GET /wishlist/people/:userId`: someone's list as you may see it. */
export interface PersonWishlist {
  owner: WishPerson;
  wishes: WishView[];
}

/** `GET /wishlist/reserved`: what you reserved for other people. */
export interface ReservedByMe {
  wishes: (WishView & { owner: WishPerson })[];
}

/** `POST /wishlist/link`: what could be read from a shop's page, to prefill a wish. */
export interface WishLinkPreview {
  url: string;
  title?: string;
  siteName?: string;
  priceCents?: Cents;
  currency?: Currency;
}

export interface WishInput {
  title: string;
  url?: string;
  notes?: string;
  priceCents?: Cents;
  currency?: Currency;
  /** `null` on an update: follow the list's audience again. */
  audience?: Audience | null;
}
