import { lookup as dnsLookup, type LookupAddress } from 'node:dns';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import type { Readable } from 'node:stream';

/**
 * LP-457: reads a shop page a person pasted or shared, to prefill a wish. The address comes from
 * a person, so the server must not be turned into a way into its own network: only http(s) on
 * the usual ports, and every address the name resolves to is checked *at connect time* (the
 * lookup below is the one the socket uses, so a name cannot resolve one way when checked and
 * another when connected). Redirects are followed by hand, each checked the same way. At most
 * 1 MB is read, within 6 seconds. Nothing about the person is sent: no cookie, no referrer.
 */
const MAX_BYTES = 1_000_000;
const TIMEOUT_MS = 6_000;
const MAX_REDIRECTS = 3;

export class LinkRefused extends Error {}

/** Loopback, private, link-local, carrier-grade NAT, multicast and reserved ranges. */
export function isPrivateAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 4) {
    const [a, b] = address.split('.').map(Number);
    return (
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19))
    );
  }
  if (version === 6) {
    // Judged on the 16 bytes, never on the spelling: `new URL()` writes `[::ffff:127.0.0.1]` as
    // `[::ffff:7f00:1]`, and a prefix test on text misses that (the tester's SSRF, LP-457).
    const b = ipv6Bytes(address);
    if (!b) return true;
    const v4 = (at: number) => `${b[at]}.${b[at + 1]}.${b[at + 2]}.${b[at + 3]}`;
    const zero = (from: number, to: number) => b.slice(from, to).every((byte) => byte === 0);
    // ::/96 (unspecified, loopback, IPv4-compatible) and ::ffff:0:0/96 (IPv4-mapped) carry an IPv4 address.
    if (zero(0, 12)) return isPrivateAddress(v4(12));
    if (zero(0, 10) && b[10] === 0xff && b[11] === 0xff) return isPrivateAddress(v4(12));
    // 6to4 (2002::/16) carries one too.
    if (b[0] === 0x20 && b[1] === 0x02) return isPrivateAddress(v4(2));
    return (
      (b[0] & 0xfe) === 0xfc || // unique local fc00::/7
      (b[0] === 0xfe && b[1] >= 0x80) || // link-local fe80::/10 and the old site-local fec0::/10
      b[0] === 0xff || // multicast
      (b[0] === 0x00 && b[1] === 0x64 && b[2] === 0xff && b[3] === 0x9b) || // NAT64 64:ff9b::/96 and /48
      (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0x0d && b[3] === 0xb8) || // documentation 2001:db8::/32
      (b[0] === 0x20 && b[1] === 0x01 && b[2] === 0x00 && b[3] === 0x00) // Teredo 2001::/32
    );
  }
  return true;
}

/** The 16 bytes of an IPv6 address (any spelling, a trailing dotted IPv4 and a zone included), or null. */
function ipv6Bytes(address: string): number[] | null {
  let text = address.toLowerCase().replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(text)?.[1];
  if (dotted) {
    const parts = dotted.split('.').map(Number);
    if (parts.some((part) => part > 255)) return null;
    text = text.slice(0, -dotted.length) + `${((parts[0] << 8) | parts[1]).toString(16)}:${((parts[2] << 8) | parts[3]).toString(16)}`;
  }
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const groups = (half: string) => (half ? half.split(':') : []);
  const head = groups(halves[0]);
  const tail = halves.length === 2 ? groups(halves[1]) : [];
  const missing = 8 - head.length - tail.length;
  if (halves.length === 1 ? missing !== 0 : missing < 1) return null;
  const all = [...head, ...Array(halves.length === 2 ? missing : 0).fill('0'), ...tail];
  const bytes: number[] = [];
  for (const group of all) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) return null;
    const value = parseInt(group, 16);
    bytes.push(value >> 8, value & 0xff);
  }
  return bytes;
}

const safeLookup: LookupFunction = (hostname, options, callback) => {
  dnsLookup(hostname, { ...options, all: true }, (error, addresses) => {
    if (error) return callback(error, '', 4);
    const list = addresses as LookupAddress[];
    if (!list.length || list.some((entry) => isPrivateAddress(entry.address)))
      return callback(new LinkRefused('That address is not on the public internet.'), '', 4);
    if ((options as { all?: boolean }).all) return (callback as unknown as (e: null, a: LookupAddress[]) => void)(null, list);
    callback(null, list[0].address, list[0].family);
  });
};

export function checkedUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new LinkRefused('That is not a web address.');
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw new LinkRefused('Only web addresses can be read.');
  if (url.username || url.password) throw new LinkRefused('Only web addresses can be read.');
  if (url.port && url.port !== '80' && url.port !== '443') throw new LinkRefused('Only web addresses can be read.');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (isIP(host) && isPrivateAddress(host)) throw new LinkRefused('That address is not on the public internet.');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal') || host.endsWith('.local'))
    throw new LinkRefused('That address is not on the public internet.');
  return url;
}

function get(url: URL, signal: AbortSignal, accept = 'text/html,application/xhtml+xml'): Promise<IncomingMessage> {
  const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
  return new Promise((resolve, reject) => {
    const req = send(
      url,
      {
        method: 'GET',
        lookup: safeLookup,
        signal,
        headers: {
          // A plain browser-like request: some shops answer bots with an empty page.
          'user-agent': 'Mozilla/5.0 (compatible; LifePortalLinkPreview/1.0)',
          accept,
          'accept-encoding': 'gzip, deflate, br',
          'accept-language': 'en',
        },
      },
      resolve,
    );
    req.on('error', reject);
    req.end();
  });
}

function decoded(response: IncomingMessage): Readable {
  const encoding = String(response.headers['content-encoding'] ?? '').toLowerCase();
  if (encoding === 'gzip') return response.pipe(createGunzip());
  if (encoding === 'deflate') return response.pipe(createInflate());
  if (encoding === 'br') return response.pipe(createBrotliDecompress());
  return response;
}

/** LP-468: the largest picture taken from a shop's page. */
const MAX_IMAGE_BYTES = 6 * 1024 * 1024;

/**
 * LP-468: a shop's picture, with the same protections as a page (public addresses only, checked
 * again at every redirect, a time limit). Only an image answer is taken, at most 6 MB.
 */
export async function fetchImage(raw: string): Promise<Buffer> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    let url = checkedUrl(raw);
    for (let hop = 0; ; hop++) {
      const response = await get(url, controller.signal, 'image/avif,image/webp,image/png,image/jpeg,image/*');
      const status = response.statusCode ?? 0;
      if (status >= 300 && status < 400 && response.headers.location) {
        response.resume();
        if (hop >= MAX_REDIRECTS) throw new LinkRefused('That picture redirects too many times.');
        url = checkedUrl(new URL(response.headers.location, url).toString());
        continue;
      }
      const type = String(response.headers['content-type'] ?? '');
      const declared = Number(response.headers['content-length'] ?? 0);
      if (status < 200 || status >= 300 || !/^image\//i.test(type) || declared > MAX_IMAGE_BYTES) {
        response.resume();
        throw new LinkRefused('That picture could not be read.');
      }
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of decoded(response)) {
        size += (chunk as Buffer).length;
        if (size > MAX_IMAGE_BYTES) {
          response.destroy();
          throw new LinkRefused('That picture is too large.');
        }
        chunks.push(chunk as Buffer);
      }
      return Buffer.concat(chunks);
    }
  } catch (error) {
    if (error instanceof LinkRefused) throw error;
    if (controller.signal.aborted) throw new LinkRefused('That picture took too long to load.');
    const cause = (error as { cause?: unknown }).cause;
    if (cause instanceof LinkRefused) throw cause;
    throw new LinkRefused('That picture could not be read.');
  } finally {
    clearTimeout(timer);
  }
}

/** The page's HTML (at most 1 MB) and the address it finally came from. */
export async function fetchPage(raw: string): Promise<{ html: string; url: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    let url = checkedUrl(raw);
    for (let hop = 0; ; hop++) {
      const response = await get(url, controller.signal);
      const status = response.statusCode ?? 0;
      if (status >= 300 && status < 400 && response.headers.location) {
        response.resume();
        if (hop >= MAX_REDIRECTS) throw new LinkRefused('That page redirects too many times.');
        url = checkedUrl(new URL(response.headers.location, url).toString());
        continue;
      }
      if (status < 200 || status >= 300) {
        response.resume();
        throw new LinkRefused('That page could not be read.');
      }
      const type = String(response.headers['content-type'] ?? '');
      if (type && !/html|xml/i.test(type)) {
        response.resume();
        return { html: '', url: url.toString() };
      }
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of decoded(response)) {
        size += (chunk as Buffer).length;
        chunks.push(chunk as Buffer);
        if (size >= MAX_BYTES) break;
      }
      response.destroy();
      return { html: Buffer.concat(chunks).subarray(0, MAX_BYTES).toString('utf8'), url: url.toString() };
    }
  } catch (error) {
    if (error instanceof LinkRefused) throw error;
    if (controller.signal.aborted) throw new LinkRefused('That page took too long to answer.');
    const cause = (error as { cause?: unknown }).cause;
    if (cause instanceof LinkRefused) throw cause;
    throw new LinkRefused('That page could not be read.');
  } finally {
    clearTimeout(timer);
  }
}
