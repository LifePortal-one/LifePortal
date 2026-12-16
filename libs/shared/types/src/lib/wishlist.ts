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

/**
 * LP-468: a reservation with a date may be let go until this many days before it (date 30: on the
 * 28th at the latest). From then on its giver can only give it; the date itself is never moved.
 */
export const LET_GO_DAYS_BEFORE = 2;

/** LP-468: the most people in one group gift. */
export const MAX_GROUP_GIFT_MEMBERS = 30;

/** Someone named on a wish: the person who reserved it openly. */
export interface WishPerson {
  userId: string;
  displayName: string;
  username: string;
  avatarUrl?: string;
}

/** LP-468: someone in a group gift, as its members see them. */
export interface WishGroupMember extends WishPerson {
  /** Runs the group: approves who joins. */
  organiser?: true;
  /** What they said they will put in, in the wish's currency. Members only. */
  pledgeCents?: Cents;
}

/**
 * LP-468: a group gift as one viewer may see it. The wisher never learns that a group can be
 * joined; people outside it see its size (and, when it gives in its own name, who is in it).
 */
export interface WishGroupView {
  size: number;
  /** Anyone who can see the wish may join without asking. */
  open: boolean;
  member?: true;
  organiser?: true;
  /** The viewer asked to join and waits for the organiser. */
  requested?: true;
  /** A member invited the viewer: joining needs no approval. */
  invited?: true;
  /** The viewer may join or ask to join now. */
  canJoin?: true;
  /** Members; for a group giving in its own name, everyone who may see the wish. */
  members?: WishGroupMember[];
  /** The organiser only: who asked to join. */
  requests?: WishPerson[];
  /** Members only: what everyone said they will put in, added up. */
  pledgedCents?: Cents;
  /** Members only: the group's chat, once someone started it. */
  conversationId?: string;
}

/** A reservation as one viewer may see it. */
export interface WishReservationView {
  mode: ReservationMode;
  /** For a visible reservation; for a hidden one, the wisher sees it once it is `revealed`. */
  by?: WishPerson;
  /** The viewer made it, or is in its group. */
  mine?: true;
  /** The planned gift day: shown to whoever reserved (and the group's members), and to the wisher without who (LP-468). */
  giftBy?: string;
  /** The day it was marked given. */
  giftedAt?: string;
  /** LP-468: the viewer may still let it go (or leave its group): until two days before the date. */
  canLetGo?: true;
  /** LP-468, the wisher only: a hidden giver's name is shown because they gave it and its day is over. */
  revealed?: 'given';
  /** LP-468: given together. */
  group?: WishGroupView;
}

/** LP-468: the wisher only: someone reserved it with a date and let that day pass without giving it. */
export interface WishLapse {
  by: WishPerson[];
  giftBy: string;
}

/** LP-468: a wish's picture: the app's own copy, read through a link signed for this read. */
export interface WishImage {
  url: string;
  width: number;
  height: number;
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
  /** LP-468. */
  image?: WishImage;
  state: WishState;
  reservation?: WishReservationView;
  /** LP-468: first of the wisher's own order among the wishes still wished for. */
  mostWanted?: true;
  /** LP-468, the wisher only: reservations that let their day pass, newest first. */
  lapses?: WishLapse[];
  /** The wisher marked it received. */
  receivedAt?: string;
  createdAt: string;
  /** Owner only: the wish's own audience; absent means it follows the list's. */
  audience?: Audience;
  /** Owner only: who can see it now (its own audience, else the list's). */
  effectiveAudience?: Audience;
  /** The viewer may reserve it now. */
  canReserve?: true;
  /**
   * LP-468: the viewer let a dated reservation of this go, or let its day pass, so they can only
   * reserve it in their own name, without a date.
   */
  onlyVisible?: true;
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
  /** LP-468: the page's picture, as the shop serves it; sent back with the wish to be copied. */
  imageUrl?: string;
  /** LP-468: a small copy of that picture as a data URL, for the form (pages load no outside pictures). */
  imagePreview?: string;
}

export interface WishInput {
  title: string;
  url?: string;
  notes?: string;
  priceCents?: Cents;
  currency?: Currency;
  /** `null` on an update: follow the list's audience again. */
  audience?: Audience | null;
  /** LP-468: a shop's picture address (from `WishLinkPreview.imageUrl`) to copy as the wish's picture. */
  imageUrl?: string;
}
