'use client';

import { takeArrival } from '../components/visit-counter';
import { forgetHeldTrybeVid, trybeSignupFields } from './trybe';
import { mutate } from './mutate';
import { openShellAgain, readShell } from './shell-read';
import { forgetFreshness } from './fresh-for';
import { forgetGiven } from './given-answers';

import { useRouter } from 'next/navigation';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type { AuthSession, SignupPending, User } from '@life-portal/shared-types';
import { api, ApiError, NetworkError, tokens } from './api';
import { setBadge, unregisterThisDevice } from './push';
import { forgetShownChats } from './chat-memory';
import { storeSignOut } from './store-purchases';
import { endsSession } from './load-error';
import { openVault, reopenEmptyVault, vaultOpenedEmpty } from './token-vault';
import { forgetAppLock } from './app-lock';
import { forgetWallpaper } from './wallpaper-cache';
import { clearNativeOutbox } from './native-outbox';
import { clearNativePayments } from './native-payments';
import { forgetCoachTurn } from './coach-turn';
import { forgetKeptInMemory } from './hooks';
import { forgetGuides } from './progress-guide';
import { forgetPresence } from './presence';
import { claimHealthPhone, forgetHealthHere } from './native-health';
import { clearWidgets, refreshOldWidgets } from './native-widgets';
import { forgetUser, rememberedUser, rememberUser } from './offline/account';
import { deleteOfflineData, endOffline, outbox, startOffline } from './offline/runtime';
import { PendingLogout } from '../components/pending-logout';
import { forgetDraftsInMemory } from './training-drafts';
import { rememberActingPage } from './identity';

interface AuthState {
  user: User | null;
  /** True until the stored token has been checked, so pages do not flash the login screen. */
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  /** LP-48: answers the pending sign-up when the server emailed a code; signs in otherwise. */
  /** `to`: where to go once the account is made (default home; `/join` stays on its welcome). */
  register: (body: { email: string; password: string; name: string; inviteCode?: string; agreed?: boolean; adult?: boolean }, to?: string) => Promise<SignupPending | null>;
  confirmSignup: (email: string, code: string, to?: string) => Promise<void>;
  /** Signs in with a session obtained elsewhere (Continue with Google, issue #28), then goes to `to`. */
  adopt: (session: AuthSession, to?: string) => Promise<void>;
  /** Signs out. With unsent changes on this device it asks first (spec 027). */
  logout: () => Promise<void>;
  /** After the account was deleted (spec 038): forgets it on this device without asking the server anything. */
  forget: () => Promise<void>;
  /** Opened from the remembered account because the server could not be reached (spec 027). */
  offlineSession: boolean;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [offlineSession, setOfflineSession] = useState(false);
  const [askLogout, setAskLogout] = useState(false);
  const router = useRouter();

  // Spec 027: the signed-in account's offline store. A confirmed sign-in also resumes writes
  // that were paused when the session expired; they never replay under another account.
  useEffect(() => {
    if (!user) {
      void endOffline();
      return;
    }
    void startOffline(user.id).then(() => {
      if (!offlineSession) void outbox.resumeAuth();
    });
  }, [user, offlineSession]);

  // LP-132: the phone's background Health key belongs to one account; anyone else (or nobody)
  // signed in deletes it.
  useEffect(() => {
    // LP-314: not while the vault opened empty: on a locked phone that is no sign-out, and this
    // deleted the Health key every time iOS started the app in the background. A real sign-out
    // deletes it itself (`forget`, a refused session).
    if (!loading && (user || !vaultOpenedEmpty())) claimHealthPhone(user?.id ?? null);
    // LP-143: a sign-in (or another account) refreshes the widgets; one already read on this start does not.
    if (!loading && user) refreshOldWidgets();
  }, [user, loading]);

  // On mount, a stored token is verified against the server rather than trusted: it may have
  // been revoked by a logout elsewhere or a password change.
  useEffect(() => {
    let cancelled = false;

    async function restore() {
      // LP-142: the native app's tokens come from the Keychain / Keystore first.
      await openVault();
      if (!tokens.present) {
        if (!cancelled) setLoading(false);
        return;
      }
      // LP-147: open at once as the account this device last confirmed, while the server checks
      // the session in the background; a refusal still signs out (below). The remembered account
      // must be the one the tokens belong to, so another account's copy never opens.
      const remembered = rememberedUser();
      if (remembered && tokens.subject === remembered.id && !cancelled) {
        setUser(remembered);
        setLoading(false);
      }
      try {
        const me = (await (readShell('/auth/me') ?? api.get<User>('/auth/me'))) as User;
        rememberUser(me);
        if (!cancelled) {
          setUser(me);
          setOfflineSession(false);
        }
      } catch (error) {
        if (endsSession(error)) {
          // The server refused this session: it is over (and the screen opened from the
          // remembered account closes).
          tokens.clear();
          // LP-132: an account signed out this way is no longer this phone's Health account either.
          const gone = rememberedUser();
          if (gone) forgetHealthHere(gone.id);
          clearWidgets();
          if (!cancelled) setUser(null);
        } else {
          // No answer (offline), or the server is having trouble (a 5xx, issue #34): open as the
          // account this device last confirmed, if any.
          // The tokens stay; the next request that reaches the server checks them.
          const remembered = rememberedUser();
          if (remembered && !cancelled) {
            setUser(remembered);
            setOfflineSession(true);
          }
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void restore();
    return () => {
      cancelled = true;
    };
  }, []);

  // LP-314: an iPhone app started in the background with the phone locked could not read the
  // Keychain and came up signed out. Coming to the foreground signed out, it reads the vault
  // again; if the tokens are there, it restarts into the session instead of asking to sign in.
  useEffect(() => {
    if (loading || user) return;
    const check = () => {
      if (document.visibilityState !== 'visible') return;
      void reopenEmptyVault().then((found) => found && window.location.reload());
    };
    check();
    document.addEventListener('visibilitychange', check);
    return () => document.removeEventListener('visibilitychange', check);
  }, [loading, user]);

  const adopt = useCallback(
    async (session: AuthSession, to = '/') => {
      // LP-510: a session stored while the native vault is still opening would be wiped by it.
      await openVault();
      tokens.set(session);
      rememberUser(session.user);
      openShellAgain();
      forgetFreshness();
      forgetGiven();
      // Every read is emptied and its "just asked" mark dropped (LP-243): SWR keeps that mark per
      // address for two seconds, and only a revalidating clear removes it, so a sign-in within two
      // seconds of the last account's reads fetched nothing and the shell waited forever. The
      // session is already this account's, so whatever is on screen re-reads as it.
      await mutate(() => true, undefined, { revalidate: true });
      setOfflineSession(false);
      setUser(session.user);
      // Spec 059: where this visit came from, for a new account (the server ignores an older one).
      const arrival = takeArrival();
      if (arrival) void api.post('/auth/arrival', arrival).catch(() => undefined);
      router.push(to);
    },
    [router],
  );

  const login = useCallback(
    async (email: string, password: string) => adopt(await api.login(email, password)),
    [adopt],
  );

  const register = useCallback(
    async (body: { email: string; password: string; name: string; inviteCode?: string; agreed?: boolean; adult?: boolean }, to?: string) => {
      // LP-287 / LP-331: the creator's visitor ID and link click go with the sign-up, only with marketing consent.
      const result = await api.register({ ...body, ...trybeSignupFields() });
      if ('pending' in result) return result;
      forgetHeldTrybeVid();
      await adopt(result, to);
      return null;
    },
    [adopt],
  );

  const confirmSignup = useCallback(
    async (email: string, code: string, to?: string) => {
      const session = await api.confirmSignup(email, code, trybeSignupFields());
      forgetHeldTrybeVid();
      await adopt(session, to);
    },
    [adopt],
  );

  /** Everything this device holds of the account, unsent changes included, and back to sign-in. */
  const forget = useCallback(async () => {
    setAskLogout(false);
    tokens.clear();
    rememberActingPage(null);
    if (user) await deleteOfflineData(user.id);
    forgetDraftsInMemory();
    forgetUser();
    forgetAppLock();
    void forgetWallpaper();
    // LP-138: the phone stops sending this account's writes in the background.
    void clearNativeOutbox();
    // LP-570: and logs no more payments to it.
    void clearNativePayments();
    // LP-143: the widgets stop showing this account's numbers.
    clearWidgets();
    // The app icon's number was this account's unread count: it goes with the account.
    setBadge(0);
    forgetKeptInMemory();
    forgetGuides();
    forgetCoachTurn();
    forgetShownChats();
    openShellAgain();
    forgetFreshness();
    forgetGiven();
    forgetPresence();
    if (user) forgetHealthHere(user.id);
    setOfflineSession(false);
    setUser(null);
    await mutate(() => true, undefined, { revalidate: false });
    router.push('/login');
  }, [router, user]);

  /** Signs out for real. This account's offline data on this device goes with it. */
  const signOut = useCallback(async () => {
    setAskLogout(false);
    // This device stops receiving the account's notifications before the session ends, so
    // whoever signs in next on it does not get them (bounded at 2s, errors ignored).
    await unregisterThisDevice().catch(() => undefined);
    // LP-71: the store purchases on this phone stop being this account's. Bounded like the push
    // sign-out: a store SDK that never answers must not keep anyone signed in.
    await Promise.race([storeSignOut().catch(() => undefined), new Promise((resolve) => setTimeout(resolve, 2000))]);
    // A failed logout still clears locally — the user asked to be signed out, and the
    // refresh token expires on its own. That includes no connection at all (spec 027).
    await api.post('/auth/logout').catch((error: unknown) => {
      if (!(error instanceof ApiError) && !(error instanceof NetworkError)) throw error;
    });
    await forget();
  }, [forget]);

  // Spec 027: never silently discard writes that are still on this device.
  const logout = useCallback(async () => {
    if (outbox.count() > 0) {
      setAskLogout(true);
      return;
    }
    await signOut();
  }, [signOut]);

  const value = useMemo<AuthState>(
    () => ({ user, loading, login, register, confirmSignup, adopt, logout, forget, offlineSession }),
    [user, loading, login, register, confirmSignup, adopt, logout, forget, offlineSession],
  );

  return (
    <AuthContext.Provider value={value}>
      {children}
      {askLogout && <PendingLogout onCancel={() => setAskLogout(false)} onSignOut={() => void signOut()} />}
    </AuthContext.Provider>
  );
}

/** The signed-in person, or undefined outside the provider (a page or test without sign-in). */
export function useSignedInUser(): User | undefined {
  return useContext(AuthContext)?.user ?? undefined;
}

export function useAuth(): AuthState {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside <AuthProvider>');
  return context;
}
