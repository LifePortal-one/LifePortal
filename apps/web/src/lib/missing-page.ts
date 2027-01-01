/**
 * LP-594: a page the app's copy does not have. The server can name a page that came out after the
 * copy on the phone, and the bundle's file rule (`native-routes.ts`) answers any unknown address
 * with Home.
 */

/** Whether this copy has no page at the address: its data file is then answered with Home's HTML. */
export async function pageMissing(pathname: string, read: typeof fetch = fetch): Promise<boolean> {
  const path = pathname.replace(/\/+$/, '');
  if (!path) return false;
  try {
    const response = await read(`${path}.txt`);
    // Any other failure says nothing about the page, and a page that works must never be covered.
    return response.ok && /^\s*<(?:!doctype|html)/i.test((await response.text()).slice(0, 200));
  } catch {
    return false;
  }
}

const WANTED = 'lp.wantedPage';
const WANTED_MS = 2 * 60_000;
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** Keeps the address over the reload, which always starts at Home. */
export function keepWanted(address: string, store: Store, now: number): void {
  try {
    store.setItem(WANTED, JSON.stringify({ address, at: now }));
  } catch {
    // No storage: the app still updates, and opens at Home.
  }
}

/** The address kept before the reload, once. Only ever a path of this app. */
export function takeWanted(store: Store, now: number): string | null {
  try {
    const kept = JSON.parse(store.getItem(WANTED) ?? 'null') as { address?: unknown; at?: unknown } | null;
    store.removeItem(WANTED);
    if (!kept || typeof kept.address !== 'string' || typeof kept.at !== 'number' || now - kept.at > WANTED_MS) return null;
    return /^\/(?![/\\])/.test(kept.address) ? kept.address : null;
  } catch {
    return null;
  }
}
