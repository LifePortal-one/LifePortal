/**
 * LP-450: what the store's answers mean to the person, kept apart from the SDK so they can be
 * tested. RevenueCat's error codes are strings ("7", "13"), as in `PURCHASES_ERROR_CODE`.
 */

type Store = string | null | undefined;

function storeAccount(platform: Store): string {
  return platform === 'android' ? 'Google account' : 'Apple ID';
}

/**
 * The store's purchase belongs to another RevenueCat user, which is another LifePortal account:
 * RevenueCat refuses to move it when the dashboard's Restore behavior keeps purchases with their
 * original user (`RECEIPT_ALREADY_IN_USE_ERROR` "7", `RECEIPT_IN_USE_BY_OTHER_SUBSCRIBER_ERROR` "13").
 */
const IN_USE = new Set(['7', '13']);

/** An SDK error turned into something the person can act on; anything else is passed on. */
export function storeError(error: unknown, platform: Store): unknown {
  const code = (error as { code?: unknown } | null)?.code;
  if (code !== undefined && IN_USE.has(String(code)))
    return new Error(
      `The purchases on this ${storeAccount(platform)} belong to another LifePortal account. Sign in to that account to use them.`,
    );
  return error;
}

/** What a restore found, from RevenueCat's `customerInfo`. */
export interface RestoredInfo {
  entitlements?: { active?: Record<string, unknown> };
  activeSubscriptions?: string[];
}

/** The message for a restore that found no subscription, or undefined when it found one. */
export function nothingRestored(
  info: RestoredInfo | undefined,
  platform: Store,
): string | undefined {
  const found =
    Object.keys(info?.entitlements?.active ?? {}).length > 0 ||
    (info?.activeSubscriptions?.length ?? 0) > 0;
  return found
    ? undefined
    : `No Plus subscription was found on this ${storeAccount(platform)}.`;
}
