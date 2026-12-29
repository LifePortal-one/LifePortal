'use client';
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Heart } from 'lucide-react';
import { haptic } from '../lib/haptics';

/** Two taps closer than this are a double tap, as in chats (`message-actions.tsx`). */
const DOUBLE_TAP_MS = 280;
/** How long the heart is on screen (`.like-burst`, global.css). */
const BURST_MS = 900;

/** Marks what can be double tapped: a post's photos, videos and attachment cards. */
export const LIKE_AREA = { 'data-like-area': '' };
/**
 * Marks a control that fills what is tapped (a video's sound, a training card's link). Its single
 * tap waits to see whether a second is coming; any other button or link works at once, as ever.
 */
export const LIKE_WAITS = { 'data-like-waits': '' };

/**
 * LP-564: a double tap on a post's photo, video or attachment likes it, like Instagram. It only
 * ever likes: on a post already liked the heart shows and nothing changes. The handlers go on the
 * post's card, so nothing is wrapped and no layout moves; the heart is on `<body>`, because a
 * glass card would trap and clip it.
 */
export function useDoubleTapLike(
  /** False when the post cannot be liked now (its counts are not here yet): no heart then. */
  like: () => boolean,
  enabled = true,
): { handlers: { onClickCapture?: (event: MouseEvent<HTMLElement>) => void; onClick?: () => void }; heart: ReactNode } {
  const lastTap = useRef(0);
  const held = useRef<number | undefined>(undefined);
  const replaying = useRef(false);
  const [burst, setBurst] = useState<{ x: number; y: number; key: number } | null>(null);
  useEffect(() => () => window.clearTimeout(held.current), []);
  useEffect(() => {
    if (!burst) return;
    const timer = window.setTimeout(() => setBurst(null), BURST_MS);
    return () => window.clearTimeout(timer);
  }, [burst]);
  if (!enabled) return { handlers: {}, heart: null };

  const onClickCapture = (event: MouseEvent<HTMLElement>) => {
    if (replaying.current || event.metaKey || event.ctrlKey || event.shiftKey) return;
    const target = event.target as HTMLElement;
    // A dialog opened from the card is its child in React, never on the page.
    if (!event.currentTarget.contains(target) || !target.closest('[data-like-area]')) return;
    const control = target.closest<HTMLElement>('a, button, input, select, textarea, summary, label, [role="button"]');
    if (control && !control.hasAttribute('data-like-waits')) {
      lastTap.current = 0;
      return;
    }
    const now = Date.now();
    const second = now - lastTap.current < DOUBLE_TAP_MS;
    // Kept after a double tap too, so a third quick tap is another heart, not a page opening.
    lastTap.current = now;
    if (control) {
      event.preventDefault();
      event.stopPropagation();
    }
    window.clearTimeout(held.current);
    if (second) {
      // A mouse's double click selects the word under it.
      window.getSelection()?.removeAllRanges();
      if (!like()) return;
      haptic('select');
      setBurst({ x: event.clientX, y: event.clientY, key: now });
    } else if (control) {
      held.current = window.setTimeout(() => {
        replaying.current = true;
        control.click();
        replaying.current = false;
      }, DOUBLE_TAP_MS);
    }
  };
  return {
    // iOS sends clicks on a plain photo only when an element around it listens for them.
    handlers: { onClickCapture, onClick: () => undefined },
    heart:
      burst &&
      createPortal(
        <span key={burst.key} aria-hidden="true" data-like-burst className="pointer-events-none fixed z-50 -ml-12 -mt-12 h-24 w-24" style={{ left: burst.x, top: burst.y }}>
          <Heart size={96} strokeWidth={1} className="like-burst fill-current text-danger-solid" />
        </span>,
        document.body,
      ),
  };
}
