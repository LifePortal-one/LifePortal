import { CapacitorHttp } from '@capacitor/core';
import { readWishLink } from '@life-portal/shared-domain';
import type { WishLinkPreview } from '@life-portal/shared-types';
import { nativePluginAvailable } from './native';

/**
 * LP-479: reading a shop's page on the phone, for when our server cannot. Many shops sit behind
 * Cloudflare, which turns away a server in a data centre (ours is in Virginia) but lets the
 * person's own phone in, on their own network, the same as when they opened the page. Only the
 * native apps can do it: a page in a browser may not read another site.
 *
 * Nothing is sent anywhere: the page is read here with the same pure `readWishLink()` the server
 * uses, and its picture becomes a photo of one's own (re-drawn, so only pixels are uploaded).
 * Cloudflare's "Just a moment…" check is a 403 here as well; it is never worked around.
 */
const MAX_PAGE = 1_000_000;
const MAX_PICTURE = 6 * 1024 * 1024;

function available(url: string): boolean {
  return /^https?:\/\//i.test(url) && nativePluginAvailable('CapacitorHttp');
}

/** The page as `readWishLink()` reads it, or null when the phone cannot read it either. */
export async function readLinkOnDevice(url: string): Promise<WishLinkPreview | null> {
  if (!available(url)) return null;
  try {
    const response = await CapacitorHttp.get({
      url,
      // The app's own browser engine, as it is: a shop answers it as it answered the person.
      headers: { accept: 'text/html,application/xhtml+xml', 'accept-language': 'en', 'user-agent': navigator.userAgent },
      responseType: 'text',
      connectTimeout: 8000,
      readTimeout: 8000,
    });
    if (response.status < 200 || response.status >= 300 || typeof response.data !== 'string') return null;
    return readWishLink(response.data.slice(0, MAX_PAGE), response.url || url);
  } catch {
    return null;
  }
}

/** A shop's picture fetched by the phone, as a Blob, or null. */
export async function pictureOnDevice(url: string): Promise<Blob | null> {
  if (!available(url)) return null;
  try {
    const response = await CapacitorHttp.get({
      url,
      headers: { accept: 'image/*', 'user-agent': navigator.userAgent },
      responseType: 'blob',
      connectTimeout: 8000,
      readTimeout: 10000,
    });
    const type = String(Object.entries(response.headers ?? {}).find(([name]) => name.toLowerCase() === 'content-type')?.[1] ?? '');
    if (response.status < 200 || response.status >= 300 || !/^image\//i.test(type) || typeof response.data !== 'string') return null;
    if (response.data.length > (MAX_PICTURE * 4) / 3) return null;
    const bytes = Uint8Array.from(atob(response.data), (char) => char.charCodeAt(0));
    return new Blob([bytes], { type: type.split(';')[0] });
  } catch {
    return null;
  }
}
