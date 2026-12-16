'use client';

import clsx from 'clsx';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { MealEntry, MealSlot } from '@life-portal/shared-types';
import { haptic } from '../lib/haptics';

/** How long a finger (or a mouse button) rests on a food before it lifts. */
const HOLD_MS = 450;
/** Moving further than this before it lifts is a scroll or a swipe, not a drag. */
const SLOP_PX = 8;
/** Near the top or bottom of the screen a held food scrolls the page, this fast at the very edge. */
const EDGE_PX = 96;
const MAX_SCROLL_PX = 14;

interface MealDragState {
  /** The food being carried, while one is. */
  draggingId: string | null;
  /** The meal under the finger, when it is not the food's own. */
  over: MealSlot | null;
  /** Spread on a food's row: holding it lifts the food. */
  press: (entry: MealEntry) => (event: ReactPointerEvent<HTMLElement>) => void;
}

const MealDragContext = createContext<MealDragState>({ draggingId: null, over: null, press: () => () => undefined });

export const useMealDrag = () => useContext(MealDragContext);

/**
 * LP-467: hold a logged food and drop it on another meal to move it there. The meals are marked
 * `data-meal-slot`; whichever one is under the finger when it lifts is where the food goes, saved
 * by `onMove` like any other edit of the entry.
 *
 * The rules every touch gesture here follows (CLAUDE.md, sortable-grid): the non-passive
 * `touchmove` listener is registered when the list mounts, in the capture phase so it runs before a
 * row's own swipe, and it does nothing unless a food is being carried. While one is, it cancels the
 * move, which holds the page still and tells the swipe rows and the tab swipe that the gesture is
 * taken. A touch's coordinates come from `touchmove` too: some browsers stop the pointer stream
 * for a gesture they have handed over.
 */
export function MealDragArea({ onMove, children, className }: { onMove: (entry: MealEntry, slot: MealSlot) => void; children: ReactNode; className?: string }) {
  const area = useRef<HTMLDivElement>(null);
  const [carried, setCarried] = useState<{ entry: MealEntry; x: number; y: number } | null>(null);
  const [over, setOver] = useState<MealSlot | null>(null);
  const drag = useRef<{ entry: MealEntry; x: number; y: number } | null>(null);
  const pending = useRef<{ timer: number; x: number; y: number; stop: () => void } | null>(null);
  const frame = useRef(0);
  const moveRef = useRef(onMove);
  moveRef.current = onMove;

  const slotAt = (x: number, y: number): MealSlot | null => {
    const el = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-meal-slot]');
    return (el?.dataset.mealSlot as MealSlot | undefined) ?? null;
  };

  const follow = useCallback((x: number, y: number) => {
    const current = drag.current;
    if (!current) return;
    current.x = x;
    current.y = y;
    setCarried({ ...current });
    const slot = slotAt(x, y);
    setOver(slot && slot !== current.entry.slot ? slot : null);
  }, []);

  const finish = useCallback((drop: boolean) => {
    const current = drag.current;
    drag.current = null;
    cancelAnimationFrame(frame.current);
    setCarried(null);
    setOver(null);
    if (!current || !drop) return;
    const slot = slotAt(current.x, current.y);
    if (slot && slot !== current.entry.slot) {
      haptic('success');
      moveRef.current(current.entry, slot);
    }
  }, []);

  // Near an edge the page scrolls under the held food, so a meal off screen can be reached.
  const scroll = useCallback(() => {
    const current = drag.current;
    if (!current) return;
    const top = current.y - EDGE_PX;
    const bottom = current.y - (window.innerHeight - EDGE_PX);
    const step = top < 0 ? Math.max(-MAX_SCROLL_PX, top / 6) : bottom > 0 ? Math.min(MAX_SCROLL_PX, bottom / 6) : 0;
    if (step) {
      window.scrollBy(0, step);
      follow(current.x, current.y);
    }
    frame.current = requestAnimationFrame(scroll);
  }, [follow]);

  useEffect(() => {
    const el = area.current;
    if (!el) return;
    const onTouchMove = (event: TouchEvent) => {
      if (!drag.current) return;
      event.preventDefault();
      const touch = event.touches[0];
      if (touch) follow(touch.clientX, touch.clientY);
    };
    const onTouchEnd = () => drag.current && finish(true);
    el.addEventListener('touchmove', onTouchMove, { passive: false, capture: true });
    el.addEventListener('touchend', onTouchEnd);
    el.addEventListener('touchcancel', onTouchEnd);
    return () => {
      el.removeEventListener('touchmove', onTouchMove, { capture: true });
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchEnd);
      pending.current?.stop();
      cancelAnimationFrame(frame.current);
    };
  }, [follow, finish]);

  const press = useCallback(
    (entry: MealEntry) => (event: ReactPointerEvent<HTMLElement>) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      // A press on one of the row's own buttons is that button's.
      if ((event.target as HTMLElement).closest('button, a, input')) return;
      pending.current?.stop();
      const start = { x: event.clientX, y: event.clientY };
      const onMovePress = (move: PointerEvent) => {
        if (drag.current) return follow(move.clientX, move.clientY);
        const latest = pending.current;
        if (!latest) return;
        latest.x = move.clientX;
        latest.y = move.clientY;
        if (Math.hypot(move.clientX - start.x, move.clientY - start.y) > SLOP_PX) stop();
      };
      const onUp = () => {
        stop();
        if (drag.current) finish(true);
      };
      // A touch the browser took for a scroll before the food lifted; once lifted, the touch
      // events carry on (the drag ends on `touchend`).
      const onCancel = () => {
        if (!drag.current) stop();
      };
      const stop = () => {
        if (pending.current) window.clearTimeout(pending.current.timer);
        pending.current = null;
        window.removeEventListener('pointermove', onMovePress);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onCancel);
      };
      window.addEventListener('pointermove', onMovePress);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onCancel);
      const timer = window.setTimeout(() => {
        const at = pending.current ?? start;
        // Keep listening for the mouse's moves and release; the hold itself is over.
        if (pending.current) window.clearTimeout(pending.current.timer);
        pending.current = { timer: 0, x: at.x, y: at.y, stop };
        haptic('select');
        drag.current = { entry, x: at.x, y: at.y };
        follow(at.x, at.y);
        frame.current = requestAnimationFrame(scroll);
      }, HOLD_MS);
      pending.current = { timer, x: start.x, y: start.y, stop };
    },
    [follow, finish, scroll],
  );

  return (
    <MealDragContext.Provider value={{ draggingId: carried?.entry.id ?? null, over, press }}>
      <div ref={area} className={className}>
        {children}
      </div>
      {carried &&
        createPortal(
          <div
            className="pointer-events-none fixed left-0 top-0 z-[60] flex max-w-[16rem] items-center gap-2 rounded-xl border border-border bg-surface-raised px-3 py-2 text-sm font-semibold shadow-2xl"
            style={{ transform: `translate(${carried.x - 40}px, ${carried.y - 64}px) rotate(-2deg)` }}
            aria-hidden
          >
            <span className="truncate">{carried.entry.facts.name}</span>
            <span className="shrink-0 tabular text-xs font-normal text-ink-muted">{carried.entry.totals.energyKcal.toLocaleString()} kcal</span>
          </div>,
          document.body,
        )}
      {carried && (
        <p className="sr-only" role="status">
          {over ? `Release to move ${carried.entry.facts.name} here` : `Moving ${carried.entry.facts.name}`}
        </p>
      )}
    </MealDragContext.Provider>
  );
}

/** A meal's own look while a food is carried over it. */
export function dropTargetClass(active: boolean): string {
  return clsx(active && 'ring-2 ring-accent-solid ring-offset-2 ring-offset-surface');
}
