'use client';

/**
 * LP-70: whether the web app is running inside the native iPhone or Android app (the Capacitor
 * shell in `apps/mobile`). Read once, from the bridge the shell injects before the page's own
 * scripts; the shell also appends `LifePortalApp` to the user agent, which is how a server or a
 * screen test can tell. Everything the web only imitates (web push, the service worker, Google's
 * browser sign-in, Paddle's checkout) checks this and steps aside inside the app.
 */
export type NativePlatform = 'ios' | 'android';

interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  isPluginAvailable?: (name: string) => boolean;
  PluginHeaders?: { name: string; methods?: { name: string }[] }[];
}

export const NATIVE_USER_AGENT = 'LifePortalApp';

export function nativePlatform(): NativePlatform | null {
  if (typeof window === 'undefined') return null;
  const capacitor = (window as Window & { Capacitor?: CapacitorGlobal }).Capacitor;
  if (!capacitor?.isNativePlatform?.()) return null;
  const platform = capacitor.getPlatform?.();
  return platform === 'ios' || platform === 'android' ? platform : null;
}

export function isNativeApp(): boolean {
  return nativePlatform() !== null;
}

/**
 * Whether this app build carries the native plugin called `name` (its native name, which is not
 * always its JavaScript one: `SecureStorage`, `BiometricAuthNative`). An app installed before a
 * plugin was added still downloads the newest web app (LP-130), so every plugin added later must
 * be checked first. For some plugins (the @aparajita ones) a call to a missing plugin does not
 * fail: their JavaScript hands the call back to itself forever, the page runs out of memory and
 * iOS restarts it in a loop (2026-12-03).
 */
export function nativePluginAvailable(name: string): boolean {
  if (typeof window === 'undefined') return false;
  const capacitor = (window as Window & { Capacitor?: CapacitorGlobal }).Capacitor;
  return Boolean(capacitor?.isNativePlatform?.() && capacitor.isPluginAvailable?.(name));
}

/** Whether this app build's plugin has a method, for one added to a plugin later (LP-568). */
export function nativePluginMethod(name: string, method: string): boolean {
  if (!nativePluginAvailable(name)) return false;
  const capacitor = (window as Window & { Capacitor?: CapacitorGlobal }).Capacitor;
  return Boolean(capacitor?.PluginHeaders?.find((header) => header.name === name)?.methods?.some((each) => each.name === method));
}
