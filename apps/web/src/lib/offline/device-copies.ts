import { mutate } from '../mutate';

/** LP-137: which reads on screen came from the phone (`reads.ts`), for the offline bar. */
/** Paths answered from the device on the last read, and when that copy was fetched. */
const fromDevice = new Map<string, number>();
const deviceListeners = new Set<() => void>();
export const isDeviceCopy = (path: string) => fromDevice.has(path);
/** The same, for a read whose address ends in something the caller does not know (the day). */
export const isDeviceCopyUnder = (prefix: string) => [...fromDevice.keys()].some((path) => path.startsWith(prefix));

export function setFromDevice(path: string, savedAt: number | undefined) {
  const had = fromDevice.get(path);
  if (savedAt === undefined) fromDevice.delete(path);
  else fromDevice.set(path, savedAt);
  if (had !== savedAt) for (const listener of deviceListeners) listener();
}

/** LP-137: the oldest copy on screen answered from the device, for "Offline · last updated". */
export function oldestDeviceCopy(): number | undefined {
  let oldest: number | undefined;
  for (const at of fromDevice.values()) oldest = oldest === undefined ? at : Math.min(oldest, at);
  return oldest;
}

export function onDeviceCopies(listener: () => void): () => void {
  deviceListeners.add(listener);
  return () => deviceListeners.delete(listener);
}

/** For Settings and sign-out: nothing is shown from the device any more. */
export function forgetDeviceCopies() {
  fromDevice.clear();
  for (const listener of deviceListeners) listener();
}


/**
 * LP-171: the server answered a request (any status), so the app is not offline. A copy from the
 * device is only shown after a request got no answer at all, and on iOS that also happens when a
 * request is cut off by the app going to the background, or by one dropped connection. Without
 * this, the bar said "Offline" until that same address happened to be read again, while
 * everything else loaded. Now any answer clears the bar and fetches those screens again.
 */
export function serverAnswered() {
  if (!fromDevice.size) return;
  const paths = new Set(fromDevice.keys());
  fromDevice.clear();
  for (const listener of deviceListeners) listener();
  // A read that keeps failing on its own is not retried on every answer: at most every 30 s.
  const now = Date.now();
  for (const path of paths) {
    if (now - (retried.get(path) ?? 0) < RETRY_EVERY_MS) paths.delete(path);
    else retried.set(path, now);
  }
  if (paths.size) void mutate((key) => typeof key === 'string' && paths.has(key)).catch(() => undefined);
}

const RETRY_EVERY_MS = 30_000;
const retried = new Map<string, number>();
