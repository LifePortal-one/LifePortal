'use client';

import type { BillingInterval, BillingStatus } from '@life-portal/shared-types';
import { api } from './api';
import { nativePlatform, nativePluginAvailable } from './native';
import { nothingRestored, storeError } from './store-messages';

/**
 * LP-71: Plus bought inside the iPhone and Android apps, where the stores allow only their own
 * payments. RevenueCat's SDK talks to StoreKit and Google Play Billing; the person is known to
 * RevenueCat only by their account id. The app never turns Plus on: after a purchase or a restore
 * it asks the server to read RevenueCat again (`POST /billing/store/sync`), as the webhook does.
 */
type Purchases = typeof import('@revenuecat/purchases-capacitor').Purchases;
type Package = import('@revenuecat/purchases-capacitor').PurchasesPackage;

export interface StorePlan {
  interval: BillingInterval;
  /** "€79.99 a year", in the store's own currency and wording of the price. */
  label: string;
  /** The store's free trial on this plan, in days, when this person can still have it. */
  trialDays?: number;
  package: Package;
}

/** The public SDK key for this app's store, or undefined outside the apps or before it is set up. */
export function storeKey(
  billing: BillingStatus | undefined,
): string | undefined {
  const platform = nativePlatform();
  if (!billing?.store || !nativePluginAvailable('Purchases')) return undefined;
  return platform === 'ios'
    ? billing.store.apple
    : platform === 'android'
      ? billing.store.google
      : undefined;
}

/**
 * Held in an object, never resolved bare: a Capacitor plugin is a proxy that answers every
 * property, `then` included, so a promise resolved with it waits forever for a native "then"
 * that never answers (it hung the plans and sign-out).
 */
let sdk: Promise<{ rc: Purchases }> | undefined;
let signedIn: string | undefined;

/**
 * The SDK's calls can stay unanswered (seen while App Store Connect still had the products as
 * "Missing Metadata"): a screen waiting on one would spin forever. Every call here gives up after
 * a while and the screen carries on as if nothing were for sale.
 */
function within<T>(work: Promise<T>, ms = 15_000): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(
      () =>
        reject(
          new Error('The App Store did not answer. Try again in a moment.'),
        ),
      ms,
    );
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/** RevenueCat, started once and signed in as this account (before any read or purchase). */
async function purchases(
  key: string,
  userId: string,
): Promise<{ rc: Purchases }> {
  sdk ??= import('@revenuecat/purchases-capacitor').then(
    async ({ Purchases }) => {
      await within(Purchases.configure({ apiKey: key, appUserID: userId }));
      signedIn = userId;
      return { rc: Purchases };
    },
  );
  // A start that failed or timed out is tried again next time, not remembered.
  const ready = await sdk.catch((error: unknown) => {
    sdk = undefined;
    throw error;
  });
  if (signedIn !== userId) {
    await within(ready.rc.logIn({ appUserID: userId }));
    signedIn = userId;
  }
  return ready;
}

/** ISO 8601 period ("P1W", "P7D", "P1M") as days, roughly; only free trials are measured. */
function days(period: string | null | undefined): number | undefined {
  const match = /^P(\d+)([DWMY])$/.exec(period ?? '');
  if (!match) return undefined;
  return (
    Number(match[1]) *
    { D: 1, W: 7, M: 30, Y: 365 }[match[2] as 'D' | 'W' | 'M' | 'Y']
  );
}

/** The current offering's monthly and yearly plans, with the free trial where this person may have it. */
export async function storePlans(
  key: string,
  userId: string,
): Promise<StorePlan[]> {
  const { rc } = await purchases(key, userId);
  const offering = (await within(rc.getOfferings())).current;
  const chosen = [
    ...(offering?.annual
      ? [{ interval: 'year' as const, package: offering.annual }]
      : []),
    ...(offering?.monthly
      ? [{ interval: 'month' as const, package: offering.monthly }]
      : []),
  ];
  if (!chosen.length) return [];
  // Apple decides who may have an introductory offer (one per Apple ID and subscription group);
  // Google offers the free phase in `defaultOption` only to people who may have it.
  const eligibility =
    nativePlatform() === 'ios'
      ? await within(
          rc.checkTrialOrIntroductoryPriceEligibility({
            productIdentifiers: chosen.map(
              (plan) => plan.package.product.identifier,
            ),
          }),
          8_000,
        ).catch(() => ({}) as Record<string, { status: number }>)
      : undefined;
  return chosen.map(({ interval, package: pkg }) => {
    const product = pkg.product;
    const trial =
      nativePlatform() === 'ios'
        ? // Only a clear "not eligible" (1) hides the trial. Unknown (0, or no answer: TestFlight
          // sometimes never answers) shows it: Apple's own sheet states the real terms before
          // anyone confirms, and applies the offer only to people who may have it.
          product.introPrice?.price === 0 &&
          (eligibility as Record<string, { status: number }>)[
            product.identifier
          ]?.status !== 1
          ? days(product.introPrice.period)
          : undefined
        : days(product.defaultOption?.freePhase?.billingPeriod?.iso8601);
    return {
      interval,
      label: `${product.priceString} a ${interval}`,
      ...(trial ? { trialDays: trial } : {}),
      package: pkg,
    };
  });
}

/** Buys a plan in the store's own sheet. False when the person closed it; Plus follows the server. */
export async function storeBuy(
  key: string,
  userId: string,
  plan: StorePlan,
): Promise<boolean> {
  const { rc } = await purchases(key, userId);
  try {
    await rc.purchasePackage({ aPackage: plan.package });
  } catch (error) {
    if ((error as { userCancelled?: boolean | null }).userCancelled)
      return false;
    throw storeError(error, nativePlatform());
  }
  await api.post<BillingStatus>('/billing/store/sync');
  return true;
}

/** "Restore purchases": the store's subscription for this Apple ID or Google account, again. */
export async function storeRestore(key: string, userId: string): Promise<void> {
  const { rc } = await purchases(key, userId);
  const { customerInfo } = await within(rc.restorePurchases(), 30_000).catch(
    (error: unknown) => {
      throw storeError(error, nativePlatform());
    },
  );
  await api.post<BillingStatus>('/billing/store/sync');
  // LP-450: a restore that finds nothing is not an error to the SDK, but the person should hear it.
  const nothing = nothingRestored(customerInfo, nativePlatform());
  if (nothing) throw new Error(nothing);
}

/** Spec 058: a top-up as the store sells it, with the store's own price ("€4.99"). */
export interface StoreCreditProduct {
  productId: string;
  priceString: string;
  product: import('@revenuecat/purchases-capacitor').PurchasesStoreProduct;
}

/** The store's products for the top-up packs, where it sells them. */
export async function storeCreditProducts(
  key: string,
  userId: string,
  productIds: string[],
): Promise<StoreCreditProduct[]> {
  if (!productIds.length) return [];
  const { rc } = await purchases(key, userId);
  const { PRODUCT_CATEGORY } = await import('@revenuecat/purchases-capacitor');
  const { products } = await within(
    rc.getProducts({
      productIdentifiers: productIds,
      type: PRODUCT_CATEGORY.NON_SUBSCRIPTION,
    }),
  );
  return products.map((product) => ({
    productId: product.identifier,
    priceString: product.priceString,
    product,
  }));
}

/**
 * Buys a top-up in the store's own sheet. False when the person closed it. The credits come from
 * the server reading RevenueCat (`/billing/store/sync`), never from the app.
 */
export async function storeBuyCredits(
  key: string,
  userId: string,
  product: StoreCreditProduct,
): Promise<boolean> {
  const { rc } = await purchases(key, userId);
  try {
    await rc.purchaseStoreProduct({ product: product.product });
  } catch (error) {
    if ((error as { userCancelled?: boolean | null }).userCancelled)
      return false;
    throw storeError(error, nativePlatform());
  }
  await api.post<BillingStatus>('/billing/store/sync');
  return true;
}

const MANAGE: Record<'apple' | 'google', string> = {
  apple: 'https://apps.apple.com/account/subscriptions',
  google:
    'https://play.google.com/store/account/subscriptions?package=one.lifeportal.app',
};

/** The store's own page for the subscription: cancelling, the plan and receipts live there. */
export function storeManageUrl(store: 'apple' | 'google'): string {
  return MANAGE[store];
}

/** Sign-out: RevenueCat goes back to an anonymous user, so this phone's next purchase is not the last account's. */
export async function storeSignOut(): Promise<void> {
  if (!sdk || !signedIn) return;
  signedIn = undefined;
  const ready = await sdk.catch(() => undefined);
  await ready?.rc.logOut().catch(() => undefined);
}
