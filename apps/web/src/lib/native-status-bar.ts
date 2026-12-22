'use client';

import { nativePlatform } from './native';

/**
 * LP-140: the native app's status bar follows the same colour `theme-color` gets (the theme's
 * surface, or a portal wallpaper's top colour): dark icons over a light colour, light icons over a
 * dark one, and on Android the bar's own background. A browser reads `theme-color` itself, so
 * this does nothing there. Never throws.
 */
export function applyNativeStatusBar(hexColour: string): void {
  const platform = nativePlatform();
  if (!platform) return;
  const light = isLight(hexColour);
  void import('@capacitor/status-bar')
    .then(async ({ StatusBar, Style }) => {
      // `Style.Light` is the light *background* style, i.e. dark text and icons.
      await StatusBar.setStyle({ style: light ? Style.Light : Style.Dark });
      if (platform === 'android') await StatusBar.setBackgroundColor({ color: hexColour }).catch(() => undefined);
    })
    .catch(() => undefined);
}

/** Whether `#rrggbb` is light enough to need dark text (relative luminance above the middle). */
export function isLight(hexColour: string): boolean {
  const match = /^#?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hexColour.trim());
  if (!match) return false;
  const [r, g, b] = match.slice(1).map((part) => {
    const c = parseInt(part, 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.179;
}

/**
 * LP-497: hides the native app's status bar (a photo shown alone) or shows it again. Nothing in a
 * browser. Never throws.
 */
export function setNativeStatusBarHidden(hidden: boolean): void {
  if (!nativePlatform()) return;
  void import('@capacitor/status-bar')
    .then(({ StatusBar, Animation }) => (hidden ? StatusBar.hide({ animation: Animation.Fade }) : StatusBar.show({ animation: Animation.Fade })))
    .catch(() => undefined);
}
