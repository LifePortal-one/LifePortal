'use client';

import clsx from 'clsx';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { haptic } from '../lib/haptics';

export interface SwipeAction {
  label: string;
  /** One word under the button, e.g. "Edit". */
  short: string;
  icon: LucideIcon;
  onClick: () => void;
  /** The destructive action: red, last, and the one a full swipe runs. */
  danger?: boolean;
  /** The button's colour; a destructive one is always red. */
  tone?: 'accent' | 'neutral';
  disabled?: boolean;
}

const ACTION_WIDTH = 56;
/** How far the finger must travel sideways before the row, not the page, owns the gesture. */
const LOCK_PX = 8;
/** A swipe past this share of the row's width is a full swipe. */
const FULL_SHARE = 0.6;

/** Where a released row settles: closed, open on its actions, or all the way (the full swipe). */
export function settle(offset: number, actionsWidth: number, rowWidth: number, canFull: boolean): 'closed' | 'open' | 'full' {
  if (canFull && rowWidth > 0 && -offset >= rowWidth * FULL_SHARE) return 'full';
  return -offset >= actionsWidth / 2 ? 'open' : 'closed';
}

/** How much of button `fromRight` (0 is the rightmost) is uncovered when the row has moved `reveal` px. */
export function shown(reveal: number, fromRight: number): number {
  return Math.max(0, Math.min(1, (reveal - fromRight * ACTION_WIDTH) / ACTION_WIDTH));
}

/**
 * A row whose actions sit behind it: swipe left to reveal them, swipe most of the way to run the
 * destructive one. The actions are round buttons with a word underneath, in the manner of
 * Telegram's: each pops in as the row uncovers its place, right to left, and on a long swipe the
 * last one stretches into a pill while the others dim, showing what releasing will do. Touch only. Pointer devices keep visible buttons (the
 * caller renders them with `.pointer-fine-flex`), so nothing is reachable by swiping alone.
 *
 * The same rules as the app's other gestures: the non-passive `touchmove` listener is attached
 * when the row mounts (a browser that finds none at `touchstart` hands the gesture to the
 * compositor), the row is `data-no-tab-swipe` so the tabs never take a swipe that starts on it,
 * and a mostly vertical move is left alone for scrolling and pull-to-refresh.
 */
export function SwipeRow({
  actions,
  children,
  className,
}: {
  actions: SwipeAction[];
  children: ReactNode;
  className?: string;
}) {
  const row = useRef<HTMLDivElement>(null);
  const [offset, setOffset] = useState(0);
  const [dragging, setDragging] = useState(false);
  const gesture = useRef<{ x: number; y: number; base: number; locked: boolean | null; full?: boolean } | null>(null);
  const live = useRef({ offset: 0, actions });
  live.current = { offset, actions };
  const actionsWidth = actions.length * ACTION_WIDTH;
  // Past the actions' own width the last one stretches with the finger, so no gap opens.
  const stretch = Math.max(0, -offset - actionsWidth);
  const open = offset < 0;
  const reveal = -offset;
  const canFull = actions.some((action) => action.danger && !action.disabled);
  const full = canFull && !!row.current && reveal >= row.current.offsetWidth * FULL_SHARE;
  const settleBack = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(settleBack.current), []);

  useEffect(() => {
    const el = row.current;
    if (!el) return;
    const width = () => el.offsetWidth;
    const start = (event: TouchEvent) => {
      const touch = event.touches[0];
      gesture.current = { x: touch.clientX, y: touch.clientY, base: live.current.offset, locked: null };
    };
    const move = (event: TouchEvent) => {
      const state = gesture.current;
      if (!state) return;
      // Something else took the gesture (a food being dragged to another meal, LP-467).
      if (event.defaultPrevented && !state.locked) return;
      const touch = event.touches[0];
      const dx = touch.clientX - state.x;
      const dy = touch.clientY - state.y;
      if (state.locked === null) {
        if (Math.abs(dx) < LOCK_PX && Math.abs(dy) < LOCK_PX) return;
        // Sideways, and to the left unless the row is already open: otherwise it is a scroll.
        state.locked = Math.abs(dx) > Math.abs(dy) && (dx < 0 || state.base < 0);
        if (state.locked) setDragging(true);
      }
      if (!state.locked) return;
      event.preventDefault();
      const next = Math.max(-width(), Math.min(0, state.base + dx));
      // LP-567: felt when letting go would now delete the row, and again when it no longer would.
      const actions = live.current.actions;
      const full = settle(next, actions.length * ACTION_WIDTH, width(), actions.some((action) => action.danger && !action.disabled)) === 'full';
      if (full !== Boolean(state.full)) haptic(full ? 'tap' : 'select');
      state.full = full;
      setOffset(next);
    };
    const end = () => {
      const state = gesture.current;
      gesture.current = null;
      if (!state?.locked) return;
      setDragging(false);
      const current = live.current;
      const dangerous = current.actions.find((action) => action.danger && !action.disabled);
      const next = settle(current.offset, current.actions.length * ACTION_WIDTH, width(), !!dangerous);
      if (next === 'full' && dangerous) {
        setOffset(-width());
        dangerous.onClick();
        // The row normally leaves the list. If the action failed and it is still here, bring it back.
        settleBack.current = setTimeout(() => setOffset(0), 900);
      } else {
        setOffset(next === 'open' ? -current.actions.length * ACTION_WIDTH : 0);
      }
    };
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', move, { passive: false });
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', end);
    return () => {
      el.removeEventListener('touchstart', start);
      el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', end);
      el.removeEventListener('touchcancel', end);
    };
  }, []);

  // An open row closes when anything else is touched.
  useEffect(() => {
    if (!open) return;
    const close = (event: TouchEvent) => {
      if (!row.current?.contains(event.target as Node)) setOffset(0);
    };
    document.addEventListener('touchstart', close, { passive: true });
    return () => document.removeEventListener('touchstart', close);
  }, [open]);

  return (
    <div ref={row} className={clsx('relative overflow-hidden', className)} data-no-tab-swipe>
      {/* Not painted while the row is closed: the row has rounded corners, and the actions
          behind it would show through them. */}
      <div className={clsx('absolute inset-y-0 right-0 flex', !open && 'invisible')} aria-hidden={!open}>
        {actions.map((action, index) => {
          const Icon = action.icon;
          const last = index === actions.length - 1;
          const amount = shown(reveal, actions.length - 1 - index);
          return (
            <button
              key={action.label}
              type="button"
              tabIndex={open ? 0 : -1}
              disabled={action.disabled}
              aria-label={action.label}
              title={action.label}
              onClick={() => {
                setOffset(0);
                action.onClick();
              }}
              style={{
                width: ACTION_WIDTH + (last ? stretch : 0),
                opacity: full && !last ? 0.35 : amount,
                transform: `scale(${0.4 + 0.6 * amount})`,
              }}
              className={clsx(
                'flex shrink-0 flex-col items-center justify-center gap-0.5 disabled:opacity-50',
                !dragging && 'transition-[transform,opacity] duration-200 ease-out motion-reduce:transition-none',
              )}
            >
              <span
                className={clsx(
                  'flex h-8 items-center justify-center rounded-full text-white shadow-sm',
                  action.danger ? 'bg-danger-solid' : action.tone === 'accent' ? 'bg-accent-solid' : 'bg-ink-faint',
                )}
                // The last button grows into a pill with the swipe; the others stay round.
                style={{ width: last ? 32 + stretch : 32 }}
              >
                <Icon size={16} aria-hidden />
              </span>
              <span className="text-[9px] font-medium leading-none text-ink-muted">{action.short}</span>
            </button>
          );
        })}
      </div>
      <div
        className={clsx('relative', !dragging && 'transition-transform duration-200 ease-out motion-reduce:transition-none')}
        style={{ transform: `translateX(${offset}px)` }}
      >
        {children}
      </div>
    </div>
  );
}
