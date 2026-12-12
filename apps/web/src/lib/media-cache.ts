'use client';

import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { nativePluginAvailable } from './native';

/**
 * LP-137: in the iPhone and Android apps, photos already seen (posts, messages, workout, progress
 * and food photos, avatars) are kept as files in the app's own storage, so a screen opened offline
 * shows them. Owner's decision of 2026-12-03: other people's photos too, inside the app only.
 *
 * Every photo's link is signed per read, so a photo is known by its address without the signature
 * (`mediaKey`), and its file never changes: another photo is another address. So a kept photo is
 * drawn from its file first (LP-380): the link changes every hour, and the phone used to download
 * what it already had. A photo is kept when it has loaded on screen. At most `MAX_KEPT` per account, the least recently shown going first;
 * all of it goes on sign-out or "Delete offline data" (`forgetMedia`). Videos are never kept.
 *
 * `lp.media.kept:<account>` holds, per photo, a hash of its address, the file and when it was
 * last shown; never the photo, and never the address itself.
 */
export const MAX_KEPT = 500;
const INDEX = 'lp.media.kept:';
const DIR = 'media';

type Index = Record<string, { file: string; at: number }>;

/** Only our own storage's signed photos. */
export function isSignedMedia(src: string): boolean {
  try {
    const url = new URL(src);
    return url.protocol === 'https:' && url.hostname.endsWith('.r2.cloudflarestorage.com') && url.searchParams.has('X-Amz-Signature');
  } catch {
    return false;
  }
}

/** The photo's identity: its address without the signature, which changes on every read. */
export function mediaKey(src: string): string {
  const url = new URL(src);
  return `${url.origin}${url.pathname}`;
}

async function hashOf(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)]
    .slice(0, 16)
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

/** Which kept photos go to stay within `max`: the least recently shown. Pure, for the test. */
export function overflow(index: Index, max = MAX_KEPT): string[] {
  const entries = Object.entries(index).sort((a, b) => a[1].at - b[1].at);
  return entries.slice(0, Math.max(0, entries.length - max)).map(([hash]) => hash);
}

/** LP-380: the list in memory, written at most every few seconds and on leaving, not per photo shown. */
const WRITE_EVERY_MS = 5000;
let held: { userId: string; index: Index } | null = null;
let writing: ReturnType<typeof setTimeout> | undefined;

function readIndex(userId: string): Index {
  if (held?.userId === userId) return held.index;
  writeNow();
  let index: Index = {};
  try {
    index = (JSON.parse(localStorage.getItem(INDEX + userId) ?? '{}') as Index) ?? {};
  } catch {
    /* starts again */
  }
  held = { userId, index };
  return index;
}

function writeNow() {
  if (!writing || !held) return;
  clearTimeout(writing);
  writing = undefined;
  try {
    localStorage.setItem(INDEX + held.userId, JSON.stringify(held.index));
  } catch {
    /* full: the photos stay, unlisted, until forgotten */
  }
}

function indexChanged() {
  writing ??= setTimeout(writeNow, WRITE_EVERY_MS);
}

let account: string | null = null;
let observer: MutationObserver | null = null;
const saving = new Set<string>();
let queue: Promise<void> = Promise.resolve();

async function keep(userId: string, src: string) {
  const hash = await hashOf(mediaKey(src));
  const index = readIndex(userId);
  if (index[hash]) {
    index[hash].at = Date.now();
    indexChanged();
    return;
  }
  if (saving.has(hash)) return;
  saving.add(hash);
  // One at a time: the screen's own loading comes first.
  queue = queue.then(async () => {
    try {
      const response = await CapacitorHttp.get({ url: src, responseType: 'blob' });
      if (response.status !== 200 || typeof response.data !== 'string' || account !== userId) return;
      const { Filesystem, Directory } = await import('@capacitor/filesystem');
      const written = await Filesystem.writeFile({ path: `${DIR}/${userId}/${hash}`, data: response.data, directory: Directory.Data, recursive: true });
      const now = readIndex(userId);
      now[hash] = { file: written.uri, at: Date.now() };
      const gone = overflow(now);
      for (const old of gone) {
        await Filesystem.deleteFile({ path: now[old].file }).catch(() => undefined);
        delete now[old];
      }
      indexChanged();
    } catch {
      /* no connection or no room: shown from the network as before */
    } finally {
      saving.delete(hash);
    }
  });
}

/** The kept file for this photo, as an address the web view can draw. */
async function keptSrc(userId: string, src: string): Promise<string | undefined> {
  const entry = readIndex(userId)[await hashOf(mediaKey(src))];
  if (!entry) return undefined;
  entry.at = Date.now();
  indexChanged();
  return Capacitor.convertFileSrc(entry.file);
}

/** The kept file turned out to be gone or broken: from the network again, and kept again. */
async function forgetKept(userId: string, src: string): Promise<void> {
  const index = readIndex(userId);
  const hash = await hashOf(mediaKey(src));
  if (!index[hash]) return;
  delete index[hash];
  indexChanged();
}

/** What an image on screen was asked to show, and the kept file standing in for it. */
const shown = new WeakMap<HTMLImageElement, { src: string; kept?: string }>();

/** Every image once, and again whenever its address changes (`startMediaCache`). */
function watch(img: HTMLImageElement) {
  const src = img.getAttribute('src') ?? '';
  const before = shown.get(img);
  // Our own swap to the file, not a new photo.
  if (before?.kept && before.kept === src) return;
  if (!before) {
    img.addEventListener('load', () => {
      const now = img.getAttribute('src') ?? '';
      if (account && isSignedMedia(now)) void keep(account, now);
    });
  }
  shown.set(img, { src });
  const userId = account;
  if (!userId || !isSignedMedia(src)) return;
  if (img.complete && img.naturalWidth > 0) return void keep(userId, src);
  void keptSrc(userId, src).then((kept) => {
    // Still that photo, still that account, and not drawn from the network meanwhile.
    if (!kept || account !== userId || img.getAttribute('src') !== src || (img.complete && img.naturalWidth > 0)) return;
    shown.set(img, { src, kept });
    img.src = kept;
  });
}

/**
 * A kept file that does not draw: the photo comes from the network instead. Heard at the window,
 * before anybody else, so the soft "no photo" tile (`image-fallback.ts`) and a component's own
 * `onError` only ever hear about a photo that really is not there.
 */
function keptFailed(event: Event) {
  const img = event.target;
  const was = img instanceof HTMLImageElement ? shown.get(img) : undefined;
  if (!(img instanceof HTMLImageElement) || !was?.kept || img.getAttribute('src') !== was.kept) return;
  event.stopImmediatePropagation();
  shown.set(img, { src: was.src });
  const userId = account;
  void (userId ? forgetKept(userId, was.src) : Promise.resolve()).finally(() => {
    if (img.getAttribute('src') === was.kept) img.src = was.src;
  });
}

function scan(root: ParentNode) {
  if (root instanceof HTMLImageElement) watch(root);
  root.querySelectorAll?.('img').forEach((img) => watch(img));
}

/** Starts keeping and serving photos for this account. Returns the stop. Nothing outside the app. */
export function startMediaCache(userId: string): () => void {
  if (!nativePluginAvailable('Filesystem') || typeof MutationObserver === 'undefined') return () => undefined;
  account = userId;
  window.addEventListener('error', keptFailed, true);
  scan(document);
  observer = new MutationObserver((changes) => {
    for (const change of changes) {
      // A new link for the same element: that photo may be another, or the same one kept.
      if (change.type === 'attributes' && change.target instanceof HTMLImageElement) watch(change.target);
      change.addedNodes.forEach((node) => node instanceof Element && scan(node));
    }
  });
  observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] });
  const leaving = () => document.visibilityState === 'hidden' && writeNow();
  document.addEventListener('visibilitychange', leaving);
  return () => {
    document.removeEventListener('visibilitychange', leaving);
    window.removeEventListener('error', keptFailed, true);
    writeNow();
    observer?.disconnect();
    observer = null;
    if (account === userId) account = null;
  };
}

/** Sign-out and "Delete offline data": every kept photo of the account goes. */
export async function forgetMedia(userId: string): Promise<void> {
  if (held?.userId === userId) {
    clearTimeout(writing);
    writing = undefined;
    held = null;
  }
  try {
    localStorage.removeItem(INDEX + userId);
  } catch {
    /* nothing listed */
  }
  if (!nativePluginAvailable('Filesystem')) return;
  try {
    const { Filesystem, Directory } = await import('@capacitor/filesystem');
    await Filesystem.rmdir({ path: `${DIR}/${userId}`, directory: Directory.Data, recursive: true });
  } catch {
    /* already gone */
  }
}
