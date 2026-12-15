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
    const lower = address.toLowerCase();
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower)?.[1];
    if (mapped) return isPrivateAddress(mapped);
    return (
      lower === '::' || lower === '::1' ||
      lower.startsWith('fc') || lower.startsWith('fd') ||
      lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb') ||
      lower.startsWith('ff') || lower.startsWith('64:ff9b') || lower.startsWith('2001:db8')
    );
  }
  return true;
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

function get(url: URL, signal: AbortSignal): Promise<IncomingMessage> {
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
          accept: 'text/html,application/xhtml+xml',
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
