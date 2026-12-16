import type {
  Audience,
  Currency,
  FxContext,
  ReservationMode,
  WishLinkPreview,
  WishState,
  WishlistSummary,
} from '@life-portal/shared-types';
import { LET_GO_DAYS_BEFORE, MAX_RESERVATION_DAYS, SUPPORTED_CURRENCIES } from '@life-portal/shared-types';
import { addDays } from './dates';
import { sumInDisplay } from './fx';

/**
 * LP-457: the wishlist's rules. Nothing here reads a clock: `today` is always passed in, and a
 * reservation's lapse is derived from its date on every read, never written (principle III).
 */

/** LP-468: a group gift, kept on its reservation. `members[0]` joined first. */
export interface StoredGroup {
  open?: boolean;
  members: { userId: string; pledgeCents?: number }[];
  requests?: { userId: string }[];
  invites?: { userId: string }[];
  conversationId?: string;
}

/** What a wish stores about its reservation (at most one at a time). */
export interface StoredReservation {
  /** Who reserved it; for a group gift, its organiser. */
  userId: string;
  mode: ReservationMode;
  /** Required for `anonymous`, optional for `visible`. Never moved once set (LP-468). */
  giftBy?: string;
  giftedAt?: string;
  group?: StoredGroup;
}

/** LP-468: a dated reservation whose day passed without the gift: who held it, and until when. */
export interface StoredLapse {
  userIds: string[];
  giftBy: string;
}

export interface StoredWish {
  audience?: Audience;
  receivedAt?: string;
  reservation?: StoredReservation;
  /** LP-468: earlier reservations that lapsed; the current one is read from its date. */
  lapses?: StoredLapse[];
  /** LP-468: people who let a dated reservation of this wish go. */
  letGo?: string[];
}

/**
 * A reservation holds while it is marked given, or has no date, or its date is today or later:
 * it lapses after the *end* of its day, so a gift planned for the 24th still holds on the 24th.
 */
export function reservationHolds(reservation: StoredReservation | undefined, today: string): boolean {
  if (!reservation) return false;
  if (reservation.giftedAt) return true;
  return !reservation.giftBy || reservation.giftBy >= today;
}

export function wishState(wish: StoredWish, today: string): WishState {
  if (wish.receivedAt || wish.reservation?.giftedAt) return 'gifted';
  return reservationHolds(wish.reservation, today) ? 'reserved' : 'open';
}

/** A wish's own audience wins; without one it follows the list's. A missing list audience is private. */
export function effectiveWishAudience(own: Audience | undefined, list: Audience | undefined): Audience {
  return own ?? list ?? 'private';
}

/** Whether someone other than the owner may see a wish with this audience. */
export function audienceAllows(audience: Audience, friends: boolean): boolean {
  return audience === 'public' || (audience === 'friends' && friends);
}

/** LP-468: everyone a reservation belongs to: its giver, or every member of its group. */
export function reservationHolders(reservation: StoredReservation | undefined): string[] {
  if (!reservation) return [];
  return reservation.group?.members.length ? reservation.group.members.map((member) => member.userId) : [reservation.userId];
}

/** LP-468: the last day a reservation with this date may be let go (date 30: the 28th). */
export function letGoUntil(giftBy: string): string {
  return addDays(giftBy, -LET_GO_DAYS_BEFORE);
}

/**
 * LP-468: whether a reservation can still be let go (or its group left) today. Without a date,
 * always; with one, until two days before it. On the day before and the day itself it can only be
 * given, so a giver cannot quietly vanish at the last moment.
 */
export function canLetGo(reservation: StoredReservation | undefined, today: string): boolean {
  if (!reservation || reservation.giftedAt || !reservationHolds(reservation, today)) return false;
  return !reservation.giftBy || today <= letGoUntil(reservation.giftBy);
}

/**
 * LP-468: the dated reservations of a wish that let their day pass without the gift: the stored
 * ones, and the current one when its day is over. The wisher sees who; those people may then
 * reserve it only in their own name.
 */
export function lapsesOf(wish: StoredWish, today: string): StoredLapse[] {
  const current = wish.reservation;
  const now =
    current && !current.giftedAt && current.giftBy && current.giftBy < today
      ? [{ userIds: reservationHolders(current), giftBy: current.giftBy }]
      : [];
  return [...now, ...(wish.lapses ?? [])];
}

/**
 * LP-468: a hidden giver who gave the gift is shown to the wisher once the day they picked is over,
 * or once the wisher marks it received: marking it given early does not spoil the surprise.
 */
export function revealedAsGiven(wish: StoredWish, today: string): boolean {
  const reservation = wish.reservation;
  if (reservation?.mode !== 'anonymous' || !reservation.giftedAt) return false;
  return !!wish.receivedAt || !reservation.giftBy || today > reservation.giftBy;
}

/**
 * LP-468: someone who let a dated reservation of this wish go, or let its day pass, may reserve it
 * again only in their own name and without a date: a date is never pushed back by letting go and
 * reserving again.
 */
export function onlyVisibleFor(wish: StoredWish, userId: string, today: string): boolean {
  return (wish.letGo ?? []).includes(userId) || lapsesOf(wish, today).some((lapse) => lapse.userIds.includes(userId));
}

/** LP-468: which reminder a giver gets today about a reservation with this date, if any. */
export function wishReminderFor(giftBy: string, today: string): 'letGo' | 'today' | 'lapsed' | null {
  if (today === letGoUntil(giftBy)) return 'letGo';
  if (today === giftBy) return 'today';
  if (today === addDays(giftBy, 1)) return 'lapsed';
  return null;
}

/** Why a reservation cannot be made as asked, or null. `onlyVisible`: see `onlyVisibleFor`. */
export function reservationProblem(mode: ReservationMode, giftBy: string | undefined, today: string, onlyVisible = false): string | null {
  if (onlyVisible && (mode === 'anonymous' || giftBy)) return 'You let a dated reservation of this go, so you can reserve it only in your name, without a date.';
  if (mode === 'anonymous' && !giftBy) return 'Choose the day you will give it.';
  if (giftBy && giftBy < today) return 'Choose today or a later day.';
  if (giftBy && giftBy > addDays(today, MAX_RESERVATION_DAYS)) return 'Choose a day within a year.';
  return null;
}

/**
 * The browser's day, unless it is more than a day from the server's. Reservations lapse by the
 * date, so a client must not be able to make one lapse (or hold) by claiming another date.
 */
export function trustedToday(client: string | undefined, server: string): string {
  if (!client) return server;
  return client >= addDays(server, -1) && client <= addDays(server, 1) ? client : server;
}

export function summariseWishes(
  wishes: (StoredWish & { priceCents?: number; currency: Currency })[],
  today: string,
  fx: FxContext,
): WishlistSummary {
  const states = wishes.map((wish) => wishState(wish, today));
  const open = wishes.filter((_, at) => states[at] === 'open');
  const priced = open.filter((wish) => wish.priceCents !== undefined);
  return {
    openCount: open.length,
    reservedCount: states.filter((state) => state === 'reserved').length,
    giftedCount: states.filter((state) => state === 'gifted').length,
    ...(priced.length
      ? { openValueCents: sumInDisplay(priced.map((wish) => ({ amountCents: wish.priceCents!, currency: wish.currency })), fx).cents }
      : {}),
    currency: fx.displayCurrency,
  };
}

// ---------------------------------------------------------------- reading a shop's page

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };

function decode(text: string): string {
  return text
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (whole, name: string) => {
      if (name[0] === '#') {
        const code = name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : whole;
      }
      return ENTITIES[name.toLowerCase()] ?? whole;
    })
    .replace(/\s+/g, ' ')
    .trim();
}

/** `content` of the first `<meta>` whose property or name is one of `keys`. */
function meta(html: string, keys: string[]): string | undefined {
  for (const tag of html.match(/<meta\b[^>]*>/gi) ?? []) {
    const name = /\b(?:property|name|itemprop)\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1]?.toLowerCase();
    if (!name || !keys.includes(name)) continue;
    const content = /\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(tag);
    const value = content && decode(content[1] ?? content[2] ?? '');
    if (value) return value;
  }
  return undefined;
}

/** A price as written on a page ("1,299.00", "1.299,00", "49") in cents, or undefined. */
export function parsePriceCents(text: string | number | undefined): number | undefined {
  if (text === undefined) return undefined;
  if (typeof text === 'number') return Number.isFinite(text) && text >= 0 ? Math.round(text * 100) : undefined;
  let clean = text.replace(/[^\d.,]/g, '');
  if (!/\d/.test(clean)) return undefined;
  const lastDot = clean.lastIndexOf('.');
  const lastComma = clean.lastIndexOf(',');
  const decimal = Math.max(lastDot, lastComma);
  // A separator followed by exactly one or two digits at the end is the decimal point.
  if (decimal >= 0 && /^\d{1,2}$/.test(clean.slice(decimal + 1))) {
    clean = `${clean.slice(0, decimal).replace(/[.,]/g, '')}.${clean.slice(decimal + 1)}`;
  } else clean = clean.replace(/[.,]/g, '');
  const value = Number(clean);
  return Number.isFinite(value) && value >= 0 && value < 1e9 ? Math.round(value * 100) : undefined;
}

function currencyOf(text: string | undefined): Currency | undefined {
  const code = text?.trim().toUpperCase();
  return (SUPPORTED_CURRENCIES as readonly string[]).includes(code ?? '') ? (code as Currency) : undefined;
}

/** The first `offers` of a schema.org Product in the page's JSON-LD blocks. */
function jsonLdProduct(html: string): { name?: string; price?: string | number; currency?: string; image?: string } | undefined {
  const blocks = html.match(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi) ?? [];
  for (const block of blocks) {
    const body = block.replace(/^<script\b[^>]*>/i, '').replace(/<\/script>$/i, '');
    let data: unknown;
    try {
      data = JSON.parse(body);
    } catch {
      continue;
    }
    const queue: unknown[] = [data];
    for (let seen = 0; queue.length && seen < 200; seen++) {
      const node = queue.shift();
      if (Array.isArray(node)) {
        queue.push(...node);
        continue;
      }
      if (!node || typeof node !== 'object') continue;
      const record = node as Record<string, unknown>;
      const type = record['@type'];
      const isProduct = type === 'Product' || (Array.isArray(type) && type.includes('Product'));
      if (isProduct) {
        const offers = Array.isArray(record['offers']) ? record['offers'][0] : record['offers'];
        const offer = (offers && typeof offers === 'object' ? offers : {}) as Record<string, unknown>;
        const price = offer['price'] ?? offer['lowPrice'];
        const picture = Array.isArray(record['image']) ? record['image'][0] : record['image'];
        const image = typeof picture === 'string' ? picture : picture && typeof picture === 'object' ? (picture as Record<string, unknown>)['url'] : undefined;
        return {
          ...(typeof image === 'string' ? { image } : {}),
          name: typeof record['name'] === 'string' ? decode(record['name']) : undefined,
          price: typeof price === 'string' || typeof price === 'number' ? price : undefined,
          currency: typeof offer['priceCurrency'] === 'string' ? offer['priceCurrency'] : undefined,
        };
      }
      if (record['@graph']) queue.push(record['@graph']);
    }
  }
  return undefined;
}

/**
 * What a shop's page says about itself: its title, the shop's name, the price and the address of
 * its picture, from Open Graph tags, a schema.org Product, or the `<title>`. A price is kept only
 * in a currency the app supports. Only text comes out of this; the picture is fetched (and copied)
 * by the server only when the wish is saved (LP-468).
 */
export function readWishLink(html: string, url: string): WishLinkPreview {
  const head = html.slice(0, 600_000);
  const product = jsonLdProduct(head);
  const titleTag = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(head)?.[1];
  const title = (meta(head, ['og:title', 'twitter:title']) ?? product?.name ?? (titleTag ? decode(titleTag) : undefined))?.slice(0, 160);
  const siteName = meta(head, ['og:site_name', 'application-name'])?.slice(0, 60);
  const currency = currencyOf(meta(head, ['product:price:currency', 'og:price:currency', 'pricecurrency']) ?? product?.currency);
  const priceCents = parsePriceCents(meta(head, ['product:price:amount', 'og:price:amount', 'price']) ?? product?.price);
  const imageUrl = pictureAddress(meta(head, ['og:image:secure_url', 'og:image', 'og:image:url', 'twitter:image', 'twitter:image:src']) ?? product?.image, url);
  return {
    url,
    ...(title ? { title } : {}),
    ...(imageUrl ? { imageUrl } : {}),
    ...(siteName ? { siteName } : {}),
    ...(currency && priceCents !== undefined ? { priceCents, currency } : {}),
  };
}

/** A picture address from a page, made absolute against the page; only http(s). */
function pictureAddress(src: string | undefined, page: string): string | undefined {
  if (!src) return undefined;
  try {
    const found = new URL(src.trim(), page);
    return (found.protocol === 'https:' || found.protocol === 'http:') && found.toString().length <= 2000 ? found.toString() : undefined;
  } catch {
    return undefined;
  }
}

/** The first http(s) address in shared text ("Look at this! https://…"), or undefined. */
export function firstLink(text: string | undefined | null): string | undefined {
  const found = /https?:\/\/[^\s<>"']+/i.exec(text ?? '')?.[0]?.replace(/[),.!?]+$/, '');
  if (!found) return undefined;
  try {
    const url = new URL(found);
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}
