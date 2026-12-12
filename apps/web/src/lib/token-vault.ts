'use client';

import { nativePlatform, nativePluginAvailable } from './native';

/**
 * LP-142: in the native app the session's tokens live in the iPhone's Keychain or Android's
 * Keystore (`@aparajita/capacitor-secure-storage`), never in the web view's storage, which is
 * plain files any backup or a rooted phone can read. The secure store is asynchronous and the
 * token reads in `api.ts` are not, so the tokens are loaded once, before the session is restored
 * (`openVault()`, awaited by `AuthProvider`), and kept in memory; every change is written back.
 *
 * Tokens a previous version left in web storage move into the vault on the first start and are
 * deleted from web storage. In a browser the vault is never opened and nothing changes.
 */
export const VAULT_KEYS = ['lp.accessToken', 'lp.refreshToken'] as const;

let memory: Map<string, string> | null = null;
let opening: Promise<void> | null = null;

type SecureStore = {
  getItem: (key: string) => Promise<string | null>;
  setItem: (key: string, value: string) => Promise<void>;
  removeItem: (key: string) => Promise<void>;
};

let store: SecureStore | null = null;
/** Writes in order, so a quick set-then-clear never lands the other way round. */
let writes: Promise<unknown> = Promise.resolve();

async function secureStore(): Promise<SecureStore> {
  if (store) return store;
  const { SecureStorage, KeychainAccess } = await import('@aparajita/capacitor-secure-storage');
  // LP-314: readable after the first unlock since the phone started, not only while it is
  // unlocked. iOS starts the app in the background (Health deliveries, the outbox's tasks), often
  // with the phone locked; with the plugin's default (`whenUnlocked`) the read came back empty and
  // the app opened signed out, and a refresh there could not save its new token. Never copied to
  // another phone (`ThisDeviceOnly`). Android ignores it.
  try {
    await SecureStorage.setDefaultKeychainAccess(KeychainAccess.afterFirstUnlockThisDeviceOnly);
  } catch {
    // The tokens are still stored, with the plugin's default.
  }
  // Never return the plugin itself from an async function: a Capacitor plugin answers every
  // property, `then` included, so the promise would "resolve" by calling a native `then` that
  // never answers, and the app would wait on it forever (it did, on boot). A plain object instead.
  store = {
    getItem: (key) => SecureStorage.getItem(key),
    setItem: (key, value) => SecureStorage.setItem(key, value),
    removeItem: (key) => SecureStorage.removeItem(key),
  };
  return store;
}

/**
 * LP-314: tokens saved before the access change keep `whenUnlocked` until written again, so the
 * first start that can read them writes them once more. Counted in web storage (a mark, no token).
 */
const ACCESS_MARK_KEY = 'lp.vault.access';
const ACCESS_MARK = 'afterFirstUnlock';

/** Whether the vault opened with no tokens: maybe signed out, maybe a phone still locked. */
let openedEmpty = false;

/** The longest the start waits for the secure store before carrying on with web storage. */
export const VAULT_OPEN_TIMEOUT_MS = 3000;

/** Whether token reads and writes go to the vault (the native app, once opened). */
export function vaultOpen(): boolean {
  return memory !== null;
}

export function vaultGet(key: string): string | null {
  return memory?.get(key) ?? null;
}

export function vaultSet(key: string, value: string): void {
  memory?.set(key, value);
  writes = writes
    .then(() => secureStore().then((s) => s.setItem(key, value)))
    .catch(() => undefined);
}

export function vaultRemove(key: string): void {
  memory?.delete(key);
  writes = writes
    .then(() => secureStore().then((s) => s.removeItem(key)))
    .catch(() => undefined);
}

/**
 * Loads the tokens from the secure store. Resolves at once in a browser. If the store cannot be
 * read (an old app build without the plugin), the tokens stay in web storage as before: losing
 * the session would be worse than keeping it where it was.
 */
export function openVault(): Promise<void> {
  // An app build without the plugin keeps the tokens in web storage (see nativePluginAvailable).
  if (!nativePlatform() || !nativePluginAvailable('SecureStorage')) return Promise.resolve();
  let gaveUp = false;
  opening ??= withTimeout(
    (async () => {
      try {
        const secure = await secureStore();
        const loaded = new Map<string, string>();
        for (const key of VAULT_KEYS) {
          let value = await secure.getItem(key);
          // Web storage holds tokens only while the vault was not in use (a first start, or a
          // start that gave up on it), so a copy there is the newer one.
          const legacy = window.localStorage.getItem(key);
          if (legacy) {
            await secure.setItem(key, legacy);
            value = legacy;
          }
          if (value) loaded.set(key, value);
        }
        // Too late: the app already started on web storage, which stays the copy in use.
        if (gaveUp) return;
        if (loaded.size && window.localStorage.getItem(ACCESS_MARK_KEY) !== ACCESS_MARK) {
          for (const [key, value] of loaded) await secure.setItem(key, value);
          window.localStorage.setItem(ACCESS_MARK_KEY, ACCESS_MARK);
        }
        openedEmpty = loaded.size === 0;
        memory = loaded;
        // Only once the vault holds them: nothing readable stays behind.
        for (const key of VAULT_KEYS) window.localStorage.removeItem(key);
      } catch {
        memory = null;
      }
    })(),
    VAULT_OPEN_TIMEOUT_MS,
    () => (gaveUp = true),
  );
  return opening;
}

/** LP-314: the vault opened with no tokens, so "nobody is signed in" may only mean a locked phone. */
export function vaultOpenedEmpty(): boolean {
  return openedEmpty;
}

/**
 * LP-314: when the vault opened empty, reads it again (the app comes to the foreground). True when
 * tokens are there now: the start read a locked phone, and the session was never over. The caller
 * restarts into it. Nothing in memory is replaced unless the vault is still empty there.
 */
export async function reopenEmptyVault(): Promise<boolean> {
  if (!openedEmpty || !memory || memory.size > 0) return false;
  try {
    const secure = await secureStore();
    const found = new Map<string, string>();
    for (const key of VAULT_KEYS) {
      const value = await secure.getItem(key);
      if (value) found.set(key, value);
    }
    if (!found.has('lp.refreshToken') || !memory || memory.size > 0) return false;
    openedEmpty = false;
    memory = found;
    return true;
  } catch {
    return false;
  }
}

/**
 * Whatever happens in the native store, the app starts: after `ms` the vault stays closed and the
 * tokens are read from web storage as before (nothing is deleted from it until the vault holds them).
 */
function withTimeout(work: Promise<void>, ms: number, onTimeout: () => void): Promise<void> {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      onTimeout();
      resolve();
    }, ms);
    void work.finally(() => {
      clearTimeout(timer);
      resolve();
    });
  });
}

/** For tests: forget the opened vault. */
export function resetVaultForTests(fake?: SecureStore): void {
  memory = null;
  opening = null;
  openedEmpty = false;
  store = fake ?? null;
  writes = Promise.resolve();
}

/**
 * Resolves once every write so far has reached the store. Tests use it, and so does the page's
 * own reload (LP-382): reloading before a refreshed token is saved would bring back the old one.
 */
export function vaultSettled(): Promise<unknown> {
  return writes;
}
