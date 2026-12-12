import type { Audience, ModuleId } from './portal';
import type { Id, IsoDate, Timestamped } from './common';

export interface User extends Timestamped {
  id: Id;
  email: string;
  name: string;
  roles: string[];
  /** ISO time the email was confirmed (issue #27); absent until then. Never required to sign in. */
  emailVerifiedAt?: string;
}

export interface AuthTokens {
  accessToken: string;
  /**
   * Absent when the web app asked for its session in a cookie (`x-lp-session: cookie`, issue #29):
   * then it is in an `HttpOnly` cookie and no script can read it.
   */
  refreshToken?: string;
  /** Access-token lifetime in seconds. */
  expiresIn: number;
}

export interface AuthSession extends AuthTokens {
  user: User;
}

/**
 * LP-48: what sign-up answers when the server can send email. A 6-digit code goes to the address
 * and the account is made only when it is typed in (`POST /auth/register/confirm`). The answer is
 * the same whether or not the address already has an account (that one gets an email saying so
 * instead), so sign-up no longer tells anyone who is registered.
 */
export interface SignupPending {
  pending: 'code';
  email: string;
  /** How long the code works. */
  minutes: number;
}

export const SIGNUP_CODE_MINUTES = 30;

export type RegisterResult = AuthSession | SignupPending;

export interface JwtPayload {
  sub: Id;
  email: string;
  roles: string[];
  /** Distinguishes access from refresh tokens so a refresh token cannot call data routes. */
  typ: 'access' | 'refresh';
  /**
   * The sign-in session (`auth_sessions` row) this token belongs to. Every token issued since
   * issue #27 carries one; a token without it is from before sessions existed and is refused.
   */
  sid?: Id;
  /** Random per token, so two tokens never share a hash (issue #27). */
  jti?: string;
  /**
   * LP-382, access tokens only: `pairId()` of the refresh token issued with it. Its first use
   * proves the phone received that pair, which ends the session's `pendingPair`.
   */
  pid?: string;
  /**
   * LP-138: `outbox` on a token the phone got with its background-sync key: it may only send
   * queued Training, Food and Social writes (`OUTBOX_SCOPE_PATHS`), nothing else.
   */
  scope?: 'outbox';
  iat?: number;
  exp?: number;
}

/** `GET /auth/capabilities`: what works by email on this server (issue #27). */
export interface AuthCapabilities {
  passwordReset: boolean;
  emailVerification: boolean;
  /** Continue with Google is configured (issue #28). */
  google: boolean;
  /**
   * LP-139: Sign in with Apple. `native` works in the iPhone app; `web` (the website and the
   * Android app, through Apple's page) needs the Services ID too. Absent on older servers.
   */
  apple?: { native: boolean; web: boolean };
  /** Creating an account needs an invite code on this server. Absent on older servers: treat as no. */
  inviteRequired?: boolean;
}

/** A suspended account, as the developer's list shows it (spec 039). */
export interface SuspendedAccount {
  id: string;
  name: string;
  suspendedAt: string;
  reason?: string;
}

/** What `POST /auth/google/exchange` and the steps after it answer (issue #28). */
export type GoogleExchangeResult =
  | { kind: 'session'; session: AuthSession; returnTo: string }
  | { kind: 'linked'; returnTo: string }
  | { kind: 'needs_password'; email: string; ticket: string }
  /**
   * A new account from Google or Apple: the "Create your account" step (owner, 2026-12-08: the
   * health-information and 18-or-older ticks, and the invite code when `inviteRequired`).
   */
  | { kind: 'needs_invite'; email: string; ticket: string; inviteRequired?: boolean }
  | { kind: 'error'; code: GoogleErrorCode };

export type GoogleErrorCode =
  | 'cancelled'
  | 'expired'
  | 'email_unverified'
  | 'already_linked_elsewhere'
  | 'account_has_google'
  | 'failed';

/** `GET /auth/methods`: how this account can sign in (issue #28). */
export interface SignInMethods {
  password: boolean;
  google: { email: string; linkedAt: string } | null;
  /** Whether this server offers Google at all. */
  googleAvailable: boolean;
  /** LP-139: Sign in with Apple, when linked. Absent on older servers. */
  apple?: { email: string; linkedAt: string } | null;
}

/** One signed-in device, as `GET /auth/sessions` lists it. */
export interface AuthSessionInfo {
  id: Id;
  /** A short label from the browser, e.g. "Safari on iPhone". */
  device: string;
  createdAt: string;
  lastUsedAt: string;
  /** The session the request came from. */
  current: boolean;
}

/**
 * Refusal codes from `POST /auth/refresh`. `REFRESH_SUPERSEDED` is not a sign-out: another tab
 * refreshed with the same token a moment ago, so the caller should pick up the new one.
 */
export type RefreshRefusal = 'LEGACY_SESSION' | 'SESSION_ENDED' | 'REFRESH_REUSED' | 'REFRESH_SUPERSEDED';

export interface RegisterRequest {
  email: string;
  password: string;
  name: string;
  /** Required when `REGISTRATION_INVITE_CODE` is configured. */
  inviteCode?: string;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface RefreshRequest {
  refreshToken: string;
}

export interface UserSettings extends Timestamped {
  id: Id;
  userId: Id;
  /** Currency used for dashboard roll-ups; per-record currencies are converted into it. */
  displayCurrency: string;
  /** Day of month the salary lands. Defaults to 7. */
  salaryDayOfMonth: number;
  /** Applied to modelled stock sale proceeds. 0 = no tax modelling. */
  capitalGainsTaxRate: number;
  /** 0 = Sunday .. 6 = Saturday. The budgeting week's boundary. */
  weekStartsOn: number;
  /** Day of month a *financial* month begins. 1 gives calendar months. */
  monthStartsOn: number;
  /** Budgeted expense ids in the order the spending ladder fills them. */
  spendOrder: string[];
  /**
   * @deprecated Superseded by the `fx` module and no longer read.
   *
   * A single snapshot cannot keep history stable: every past figure would re-value itself
   * whenever the lari moved. `fx_rate_history` archives a rate per day instead. Kept only so
   * existing documents still validate. See `docs/modules/fx.md`.
   */
  fxRates: Record<string, number>;
  /** @deprecated See `fxRates`. */
  fxRatesUpdatedAt?: IsoDate;
  /**
   * The user's dashboard arrangement: card ids in the order they dragged them into. Empty
   * means "however the widgets rank themselves". Ids the arrangement does not mention sort
   * after the ones it does — see `arrangeWidgets` in `libs/shared/domain`.
   */
  widgetOrder: string[];
  /** Card id → the width chosen for it on Home. A card without an entry is `wide`. */
  widgetSizes?: Record<string, import('./dashboard').WidgetSize>;
  /** Spec 046: the portal's own arrangement (module ids). Absent: Home's order. */
  portalOrder?: string[];
  /** Spec 046: module id → its size on the portal. Absent: the module's default. */
  portalSizes?: Record<string, import('./dashboard').PortalWidgetSize>;
  selectedModules?: ModuleId[];
  moduleVisibility?: Partial<Record<ModuleId, Audience>>;
  completedSetupSteps?: import('./portal').SetupStep[];
  setupStep?: number;
  setupCompleted?: boolean;
  setupDismissed?: boolean;
}
