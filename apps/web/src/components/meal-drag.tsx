'use client';

import clsx from 'clsx';
import { createContext, useCallback, useContext, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import type { MealEntry, MealSlot } from '@life-portal/shared-types';
import { haptic } from '../lib/haptics';

/** How long a finger (or a mouse button) rests on a food before it lifts. */
const HOLD_MS = 450;
/** Moving further than this before it lifts is a scroll or a swipe, not a drag. */
const SLOP_PX = 8;
/** Near the top or bottom of the screen a held food scrolls the page, this fast at the very edge. */
const EDGE_PX = 96;
const MAX_SCROLL_PX = 14;
/** How long the carried row takes to settle into its place when let go. */
const SETTLE_MS = 160;
/** How the carried copy looks while it is held (theme roles and Tailwind's own shadow). */
const LIFTED = ['shadow-2xl', 'ring-1', 'ring-accent-solid/40'];

/** Where the carried food would land: a meal, and its place among that meal's rows. */
export interface MealDropTarget {
  slot: MealSlot;
  /** Among the meal's rows without the carried food; past the end means last. */
  index: number;
}

interface MealDragState {
  /** The food being carried, while one is. */
  draggingId: string | null;
  /** Where it would land if let go now. */
  target: MealDropTarget | null;
  /** The carried row's height, for the placeholder that opens where it would land. */
  height: number;
  /** Spread on a food's row: holding it lifts the food. */
  press: (entry: MealEntry) => (event: ReactPointerEvent<HTMLElement>) => void;
}

const MealDragContext = createContext<MealDragState>({ draggingId: null, target: null, height: 0, press: () => () => undefined });

export const useMealDrag = () => useContext(MealDragContext);

/** Marks a meal's top-level row (a food or a recipe) as a place a carried food can land beside. */
export const MEAL_ROW_ATTR = 'data-meal-row';

/**
 * LP-467, LP-470: hold a logged food to pick it up, carry it, and let go where it should be: in
 * another meal or another place in its own. The row itself follows the finger (a copy of it, on
 * `<body>`); the row in the list folds away and a placeholder its size opens where it would land.
 * Meals are marked `data-meal-slot` (and `data-meal-collapsed` when folded: it lands last there);
 * their rows `data-meal-row`. `onDrop` saves it.
 *
 * The rules every touch gesture here follows (CLAUDE.md, sortable-grid): the non-passive
 * `touchmove` listener is registered when the list mounts, in the capture phase so it runs before a
 * row's own swipe, and it does nothing unless a food is being carried. While one is, it cancels the
 * move, which holds the page still and tells the swipe rows and the tab swipe that the gesture is
 * taken. The pressed row stays in the tree (folded, never unmounted): a touch whose node leaves the
 * document stops reaching the listener. Coordinates come from `touchmove` too: some browsers stop
 * the pointer stream for a gesture they have handed over.
 */
export function MealDragArea({ onDrop, children, className }: { onDrop: (entry: MealEntry, target: MealDropTarget) => void; children: ReactNode; className?: string }) {
  const area = useRef<HTMLDivElement>(null);
  const [carried, setCarried] = useState<{ entry: MealEntry; height: number } | null>(null);
  const [target, setTarget] = useState<MealDropTarget | null>(null);
  const targetRef = useRef<MealDropTarget | null>(null);
  /** The carried food, the pointer, and where on the row it was picked up. */
  const drag = useRef<{ entry: MealEntry; x: number; y: number; dx: number; dy: number; ghost: HTMLElement } | null>(null);
  const pending = useRef<{ timer: number; x: number; y: number; stop: () => void } | null>(null);
  const frame = useRef(0);
  const dropRef = useRef(onDrop);
  dropRef.current = onDrop;

  const follow = useCallback((x: number, y: number) => {
    const current = drag.current;
    if (!current) return;
    current.x = x;
    current.y = y;
    current.ghost.style.transform = `translate(${x - current.dx}px, ${y - current.dy}px) scale(1.03)`;
    const next = dropTargetAt(x, y, current.entry.id);
    const now = targetRef.current;
    // Over nothing (a gap between meals), the placeholder stays where it was.
    if (!next || (next.slot === now?.slot && next.index === now.index)) return;
    targetRef.current = next;
    setTarget(next);
    if (now) haptic('select');
  }, []);

  const finish = useCallback((drop: boolean) => {
    const current = drag.current;
    drag.current = null;
    cancelAnimationFrame(frame.current);
    if (!current) return;
    const landing = targetRef.current;
    const done = () => {
      current.ghost.remove();
      targetRef.current = null;
      setCarried(null);
      setTarget(null);
      if (drop && landing) dropRef.current(current.entry, landing);
    };
    // The row settles into the placeholder, then the list takes it.
    const hole = drop ? area.current?.querySelector<HTMLElement>('[data-meal-placeholder]') : null;
    if (!hole) return done();
    const box = hole.getBoundingClientRect();
    current.ghost.classList.remove(...LIFTED);
    current.ghost.style.transition = `transform ${SETTLE_MS}ms ease-out`;
    current.ghost.style.transform = `translate(${box.left}px, ${box.top}px) scale(1)`;
    window.setTimeout(done, SETTLE_MS);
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
    // LP-479: a selection iOS starts anyway (its own long press) is dropped while a food is carried.
    const onSelect = () => {
      if (drag.current || pending.current) window.getSelection()?.removeAllRanges();
    };
    document.addEventListener('selectionchange', onSelect);
    const onTouchEnd = () => drag.current && finish(true);
    el.addEventListener('touchmove', onTouchMove, { passive: false, capture: true });
    el.addEventListener('touchend', onTouchEnd);
    el.addEventListener('touchcancel', onTouchEnd);
    return () => {
      el.removeEventListener('touchmove', onTouchMove, { capture: true });
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchEnd);
      document.removeEventListener('selectionchange', onSelect);
      pending.current?.stop();
      cancelAnimationFrame(frame.current);
      drag.current?.ghost.remove();
    };
  }, [follow, finish]);

  const press = useCallback(
    (entry: MealEntry) => (event: ReactPointerEvent<HTMLElement>) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      // A press on one of the row's own buttons is that button's.
      if ((event.target as HTMLElement).closest('button, a, input')) return;
      pending.current?.stop();
      const row = event.currentTarget;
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
        if (!row.isConnected) return stop();
        haptic('select');
        window.getSelection()?.removeAllRanges();
        // The row as it looks, carried on <body>: a copy, so the pressed node stays where it is.
        const box = row.getBoundingClientRect();
        const ghost = row.cloneNode(true) as HTMLElement;
        ghost.setAttribute('aria-hidden', 'true');
        ghost.setAttribute('data-meal-ghost', '');
        Object.assign(ghost.style, {
          position: 'fixed',
          left: '0',
          top: '0',
          width: `${box.width}px`,
          height: `${box.height}px`,
          margin: '0',
          zIndex: '60',
          pointerEvents: 'none',
          transformOrigin: `${at.x - box.left}px ${at.y - box.top}px`,
        });
        ghost.classList.add(...LIFTED);
        document.body.appendChild(ghost);
        drag.current = { entry, x: at.x, y: at.y, dx: at.x - box.left, dy: at.y - box.top, ghost };
        setCarried({ entry, height: box.height });
        follow(at.x, at.y);
        frame.current = requestAnimationFrame(scroll);
      }, HOLD_MS);
      pending.current = { timer, x: start.x, y: start.y, stop };
    },
    [follow, finish, scroll],
  );

  return (
    <MealDragContext.Provider value={{ draggingId: carried?.entry.id ?? null, target, height: carried?.height ?? 0, press }}>
      {/* LP-479: iOS starts a text selection on a long press near any text, not only the row's. Fields stay
          selectable: Safari will not type into one under user-select: none. */}
      <div ref={area} className={clsx('select-none [-webkit-touch-callout:none] [&_input]:select-text [&_textarea]:select-text', className)}>
        {children}
      </div>
      {carried && (
        <p className="sr-only" role="status">
          {target ? `Moving ${carried.entry.facts.name}: release to put it here` : `Moving ${carried.entry.facts.name}`}
        </p>
      )}
    </MealDragContext.Provider>
  );
}

/** The meal and place under the pointer, among that meal's rows other than the carried one. */
function dropTargetAt(x: number, y: number, carriedId: string): MealDropTarget | null {
  const meal = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-meal-slot]');
  if (!meal) return null;
  const slot = meal.dataset.mealSlot as MealSlot;
  if (meal.dataset.mealCollapsed != null) return { slot, index: Number.MAX_SAFE_INTEGER };
  // Rows of this meal only (a recipe's own foods are inside its row), without the folded one.
  const rows = [...meal.querySelectorAll<HTMLElement>(`[${MEAL_ROW_ATTR}]`)].filter(
    (row) => row.closest('[data-meal-slot]') === meal && row.getAttribute(MEAL_ROW_ATTR) !== carriedId,
  );
  const index = rows.filter((row) => {
    const box = row.getBoundingClientRect();
    return box.top + box.height / 2 < y;
  }).length;
  return { slot, index };
}

/** The gap a carried food would land in: the size of its row. */
export function MealDropPlaceholder({ height }: { height: number }) {
  return (
    <li
      data-meal-placeholder
      aria-hidden
      className="rounded-xl border-2 border-dashed border-accent-solid/60 bg-accent-solid/10"
      style={{ height }}
    />
  );
}

/** A meal's own look while a food from another meal is carried over it. */
export function dropTargetClass(active: boolean): string {
  return clsx(active && 'ring-2 ring-accent-solid ring-offset-2 ring-offset-surface');
}

/**
 * LP-470: a meal's foods in their new order once `moved` lands at `index` among `rows` (the meal's
 * rows without it; a recipe's row is all its foods). Pure, for the page and its test.
 */
export function orderAfterDrop<T>(rows: readonly (readonly T[])[], moved: T, index: number): T[] {
  const at = Math.max(0, Math.min(index, rows.length));
  return [...rows.slice(0, at).flat(), moved, ...rows.slice(at).flat()];
}
