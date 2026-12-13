import { AsyncLocalStorage } from 'node:async_hooks';
import type { NextFunction, Request, Response } from 'express';

/**
 * LP-325: one read, once per request. A screen's call builds several widgets and cards at once,
 * and each asked again for the same account's access, food profile or training streak (a
 * `GET /social/me` ran the access check six times and the food profile four). `perRequest()`
 * shares the first answer with the rest of the same request.
 *
 * Only a GET (or HEAD) shares anything: a write may change what it read and read it again, and
 * must see the change. Outside a request (schedules, tests) every call runs. A failed read is not
 * kept, so the next caller tries again. Callers get the same object: keep what is shared plain and
 * hand out a copy where a caller could change it.
 */
interface Memo {
  /** A GET or HEAD: `perRequest()` may share. */
  reads: boolean;
  startedAt: number;
  /** How long `perRequestAlways()` shares; `SHARED_FOR_MS` when not said. */
  sharedForMs?: number;
  kept: Map<string, Promise<unknown>>;
}

const store = new AsyncLocalStorage<Memo>();

/** Work a request leaves running behind it keeps its store; past this age nothing is shared. */
const SHARED_FOR_MS = 10_000;

export function requestMemo() {
  return (req: Request, _res: Response, next: NextFunction) =>
    store.run({ reads: req.method === 'GET' || req.method === 'HEAD', startedAt: Date.now(), kept: new Map() }, next);
}

/** Runs `read` once per GET request for `key`; every other caller in that request gets its answer. */
export function perRequest<T>(key: string, read: () => Promise<T>): Promise<T> {
  const memo = store.getStore();
  return memo?.reads ? shared(memo, key, read) : read();
}

/**
 * LP-372: as `perRequest()`, in writes too. Only for an answer a request does not change for
 * itself, or that calls `forgetRequest()` when it does: what an account may use (`AccessService`).
 */
export function perRequestAlways<T>(key: string, read: () => Promise<T>): Promise<T> {
  const memo = store.getStore();
  return memo && stillShared(memo) ? shared(memo, key, read) : read();
}

const stillShared = (memo: Memo) => Date.now() - memo.startedAt < (memo.sharedForMs ?? SHARED_FOR_MS);

/**
 * LP-380: one answer of the coach, which only reads (its cards are saved by a later tap) though it
 * runs inside a POST, for up to a few minutes: everything it reads is read once. Nothing that
 * changes what `perRequest()` keeps may run inside.
 */
export function readingOnce<T>(body: () => T): T {
  return store.run({ reads: true, startedAt: Date.now(), sharedForMs: 5 * 60_000, kept: new Map() }, body);
}

/** The answer this request already has, or is waiting for, under `key`; undefined when nobody asked. */
export function alreadyAsked<T>(key: string): Promise<T> | undefined {
  const memo = store.getStore();
  return memo?.reads && stillShared(memo) ? (memo.kept.get(key) as Promise<T> | undefined) : undefined;
}

/** Puts an answer read in bulk where `perRequest()` will look for it, unless it is there already. */
export function keepForRequest<T>(key: string, value: T): void {
  const memo = store.getStore();
  if (memo && stillShared(memo) && !memo.kept.has(key)) memo.kept.set(key, Promise.resolve(value));
}

/** Drops an answer this request already has, after changing what it was read from. */
export function forgetRequest(key: string): void {
  store.getStore()?.kept.delete(key);
}

/** After changing an account's group, switches, suspension or disabling within a request. */
export function forgetAccess(userId: string): void {
  forgetRequest(`access:${userId}`);
}

function shared<T>(memo: Memo, key: string, read: () => Promise<T>): Promise<T> {
  const kept = memo.kept.get(key) as Promise<T> | undefined;
  if (kept) return kept;
  const pending = read();
  memo.kept.set(key, pending);
  pending.catch(() => memo.kept.delete(key));
  return pending;
}

/** For tests: runs `body` as if inside one GET request (or one write, with `reads: false`). */
export function withRequestMemo<T>(body: () => T, reads = true): T {
  return store.run({ reads, startedAt: Date.now(), kept: new Map() }, body);
}

/** As `perRequest()`, with a copy for each caller: for rows a caller may change. */
export async function perRequestCopy<T>(key: string, read: () => Promise<T>): Promise<T> {
  return copyOf(await perRequest(key, read));
}

/**
 * A copy of a shared answer that a caller may change: plain objects, arrays, Maps, Sets and Dates
 * are copied; anything else (an ObjectId, a Buffer) is kept as it is, since `structuredClone`
 * would turn an ObjectId into a plain object and change how it is sent.
 */
export function copyOf<T>(value: T): T {
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map(copyOf) as T;
  if (value instanceof Date) return new Date(value.getTime()) as T;
  if (value instanceof Map) return new Map([...value].map(([k, v]) => [k, copyOf(v)])) as T;
  if (value instanceof Set) return new Set([...value].map(copyOf)) as T;
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, copyOf(v)])) as T;
}
