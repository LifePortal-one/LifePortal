import type {
  Audience,
  Currency,
  FxContext,
  ReservationMode,
  WishLinkPreview,
  WishState,
  WishlistSummary,
} from '@life-portal/shared-types';
import { MAX_RESERVATION_DAYS, SUPPORTED_CURRENCIES } from '@life-portal/shared-types';
import { addDays } from './dates';
import { sumInDisplay } from './fx';

/**
 * LP-457: the wishlist's rules. Nothing here reads a clock: `today` is always passed in, and a
 * reservation's lapse is derived from its date on every read, never written (principle III).
 */

/** What a wish stores about its reservation (at most one at a time). */
export interface StoredReservation {
  userId: string;
  mode: ReservationMode;
  /** Required for `anonymous`, optional for `visible`. */
  giftBy?: string;
  giftedAt?: string;
}

export interface StoredWish {
  audience?: Audience;
  receivedAt?: string;
  reservation?: StoredReservation;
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

/** Why a reservation cannot be made as asked, or null. */
export function reservationProblem(mode: ReservationMode, giftBy: string | undefined, today: string): string | null {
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
function jsonLdProduct(html: string): { name?: string; price?: string | number; currency?: string } | undefined {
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
        return {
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
 * What a shop's page says about itself: its title, the shop's name and the price, from Open
 * Graph tags, a schema.org Product, or the `<title>`. A price is kept only in a currency the app
 * supports. Only text comes out of this: never a picture or a script.
 */
export function readWishLink(html: string, url: string): WishLinkPreview {
  const head = html.slice(0, 600_000);
  const product = jsonLdProduct(head);
  const titleTag = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(head)?.[1];
  const title = (meta(head, ['og:title', 'twitter:title']) ?? product?.name ?? (titleTag ? decode(titleTag) : undefined))?.slice(0, 160);
  const siteName = meta(head, ['og:site_name', 'application-name'])?.slice(0, 60);
  const currency = currencyOf(meta(head, ['product:price:currency', 'og:price:currency', 'pricecurrency']) ?? product?.currency);
  const priceCents = parsePriceCents(meta(head, ['product:price:amount', 'og:price:amount', 'price']) ?? product?.price);
  return {
    url,
    ...(title ? { title } : {}),
    ...(siteName ? { siteName } : {}),
    ...(currency && priceCents !== undefined ? { priceCents, currency } : {}),
  };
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
