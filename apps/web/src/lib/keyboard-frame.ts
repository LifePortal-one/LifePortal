'use client';

import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { onNativeKeyboard, visibleArea } from './native-keyboard';

/**
 * LP-491: how much more than its height a box may hold and still not scroll. A one-line composer
 * holds 2 px more (41 against 39: its padding), which once made it count as scrolling its own text
 * and quietly turned off the swipe that closes the keyboard.
 */
const SCROLL_SLACK = 4;

/** Whether a drag that starts on `target` has something inside the chat to scroll. */
function scrollsInside(target: EventTarget | null): boolean {
  for (let el = target instanceof Element ? target : null; el && el !== document.body; el = el.parentElement) {
    const { overflowY } = getComputedStyle(el);
    if ((overflowY === 'auto' || overflowY === 'scroll') && el.scrollHeight > el.clientHeight + SCROLL_SLACK) return true;
  }
  return false;
}

/** How far a finger moves down on the composer before the keyboard goes away, in CSS px. */
export const SWIPE_TO_CLOSE = 40;

/** LP-491: a text field has the focus, so a keyboard is (or is about to be) up. */
function typing(): HTMLElement | null {
  const el = document.activeElement as HTMLElement | null;
  return el && (el.tagName === 'TEXTAREA' || el.tagName === 'INPUT' || el.isContentEditable) ? el : null;
}

/** A touch that starts this close to a side is the system's back swipe, in CSS px. */
const EDGE = 28;
/** How far a finger moves before its direction is decided, in CSS px. */
const DECIDE = 6;

/** The tallest the window has been: iOS shrinks innerHeight while the keyboard is up. */
let tallest = 0;

/**
 * LP-110: a chat is laid out like the post composer: always a fixed box exactly the size of what
 * is visible, header at the top, messages scrolling inside, composer at the bottom. The keyboard
 * only makes the box shorter, so the header never moves and the composer rides the keyboard.
 * (Before, the chat scrolled with the page and was pinned only while the keyboard was up; every
 * switch between the two jumped, and iOS's stale numbers left gaps. See docs/DECISIONS.md.)
 *
 * The box is as tall as the visible area and moved to it with a transform, updated only on iOS's
 * own viewport events, exactly like the post composer (LP-111). `keyboard` says whether the
 * keyboard is up, from the height alone, against the tallest the window has been (iOS shrinks
 * innerHeight with the keyboard).
 *
 * A drag that starts where nothing scrolls (the composer, the header) is cancelled so it cannot
 * pan the page under the box, once it is clearly vertical: never a sideways one or one from the
 * screen's edge, which are the system's back swipe (LP-250: cancelling their first moves made
 * going back by swiping fail in chats); with a text field focused, one that goes down far enough
 * closes the keyboard (LP-104, LP-491: on the message list too, which still scrolls; never inside a
 * long message in the composer, which scrolls its own text). The listener is
 * non-passive and registered at mount, because a browser that finds no cancellable listener when
 * the touch starts hands the gesture to the compositor.
 */
export function useKeyboardFrame(): { style: CSSProperties; keyboard: boolean; top: number; height: number | null } {
  const [frame, setFrame] = useState<{ top: number; height: number | null; keyboard: boolean }>({ top: 0, height: null, keyboard: false });
  const keyboardUp = useRef(false);
  keyboardUp.current = frame.keyboard;
  useEffect(() => {
    let startY: number | null = null;
    /** Where the finger went down, and whether this touch is the system's (an edge or sideways). */
    let origin: { x: number; y: number } | null = null;
    let leaveAlone = false;
    const start = (event: TouchEvent) => {
      const touch = event.touches[0];
      origin = touch ? { x: touch.clientX, y: touch.clientY } : null;
      // LP-250: a touch from the screen's edge is iOS's back swipe (and Android's back gesture);
      // cancelling any of its moves makes the web view drop it.
      leaveAlone = !!touch && (touch.clientX < EDGE || touch.clientX > window.innerWidth - EDGE);
      // LP-491: whenever a field has the focus, not only when the frame has seen the keyboard (a
      // height guess that missed on phones, and the swipe was lost). Not inside the field itself
      // while its own text scrolls.
      const field = typing();
      const inField = !!field && event.target instanceof Node && field.contains(event.target) && field.scrollHeight > field.clientHeight + SCROLL_SLACK;
      startY = (keyboardUp.current || field) && !inField ? (touch?.clientY ?? null) : null;
    };
    const close = (y: number | undefined) => {
      if (startY !== null && y !== undefined && y - startY > SWIPE_TO_CLOSE) {
        startY = null;
        typing()?.blur();
      }
    };
    const hold = (event: TouchEvent) => {
      if (leaveAlone) return;
      // LP-491: the message list scrolls as ever, and a drag down on it closes the keyboard too,
      // as in other chat apps.
      if (scrollsInside(event.target)) return close(event.touches[0]?.clientY);
      const point = event.touches[0];
      if (origin && point) {
        const dx = Math.abs(point.clientX - origin.x);
        const dy = Math.abs(point.clientY - origin.y);
        // Not yet clear which way: leave it, a back swipe's first moves must not be cancelled.
        if (dx < DECIDE && dy < DECIDE) return;
        // Sideways is never a page pan: the system's back swipe may want it.
        if (dx >= dy) {
          leaveAlone = true;
          return;
        }
      }
      if (event.cancelable) event.preventDefault();
      close(event.touches[0]?.clientY);
    };
    document.addEventListener('touchstart', start, { passive: true });
    document.addEventListener('touchmove', hold, { passive: false });
    return () => {
      document.removeEventListener('touchstart', start);
      document.removeEventListener('touchmove', hold);
    };
  }, []);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    // LP-111: exactly what the post composer does (it never jumped): follow iOS's own viewport
    // events, no re-measuring during the keyboard's animation, placed by a transform. Whether the
    // keyboard is up is read from the height alone, so the composer's bottom padding changes in
    // the same frame as the box (tied to focus, it changed first and jumped 34 pt on closing).
    const update = () => {
      tallest = Math.max(tallest, window.innerHeight, document.documentElement.clientHeight);
      // In the apps the keyboard's own height too: the web view's visible area may not shrink.
      const area = visibleArea(viewport, window.innerHeight);
      const keyboard = tallest - area.height > 120;
      const next = { top: area.top, height: area.height, keyboard };
      setFrame((now) => (now.top === next.top && now.height === next.height && now.keyboard === next.keyboard ? now : next));
    };
    update();
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    const stopNative = onNativeKeyboard(update);
    return () => {
      viewport.removeEventListener('resize', update);
      viewport.removeEventListener('scroll', update);
      stopNative();
    };
  }, []);
  return {
    style: { position: 'fixed', left: 0, right: 0, top: 0, height: frame.height ?? '100dvh', transform: frame.top ? `translateY(${frame.top}px)` : undefined, zIndex: 45 },
    keyboard: frame.keyboard,
    top: frame.top,
    height: frame.height,
  };
}
