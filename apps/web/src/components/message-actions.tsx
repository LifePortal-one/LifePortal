'use client';

import clsx from 'clsx';
import { Copy, Forward, Plus, Reply, Undo2 } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { MORE_REACTIONS, QUICK_REACTIONS, type ChatMessage, type ChatPerson } from '@life-portal/shared-types';
import { haptic } from '../lib/haptics';
import { Modal } from './ui';

/** How long a finger rests on a message before its menu opens, and how far it may wander. */
const LONG_PRESS_MS = 420;
const PRESS_SLOP = 10;
/** LP-266: two taps closer than this are a double tap. */
const DOUBLE_TAP_MS = 280;

/**
 * LP-264: a long press (a right click with a mouse) on a message opens its menu, like
 * Instagram's. The click that ends a long press is swallowed, so a photo or a shared post under
 * the finger does not open as well. Returns the props for the message's wrapper.
 *
 * LP-266: with `onDouble`, two quick taps react instead. A tap on a photo or a shared post then
 * waits a moment before opening it (the first tap is held back and played again if no second
 * comes); a video's own controls are left alone.
 */
export function useLongPress(onLong: (rect: DOMRect) => void, onDouble?: () => void) {
  const timer = useRef<number | undefined>(undefined);
  const lastTap = useRef(0);
  const heldClick = useRef<number | undefined>(undefined);
  const start = useRef<{ x: number; y: number } | null>(null);
  const fired = useRef(false);
  const target = useRef<HTMLElement | null>(null);
  const cancel = () => {
    window.clearTimeout(timer.current);
    start.current = null;
  };
  useEffect(
    () => () => {
      cancel();
      window.clearTimeout(heldClick.current);
    },
    [],
  );
  return {
    onPointerDown: (event: React.PointerEvent<HTMLElement>) => {
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      fired.current = false;
      start.current = { x: event.clientX, y: event.clientY };
      target.current = event.currentTarget;
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => {
        if (!start.current || !target.current) return;
        fired.current = true;
        haptic('tap');
        // LP-266: iOS keeps the same press going and would select the text that now lies under
        // the finger (the menu's copy of the message): drop any selection it started.
        window.getSelection()?.removeAllRanges();
        // The message itself, not the full-width row it sits in.
        onLong((target.current.firstElementChild ?? target.current).getBoundingClientRect());
      }, LONG_PRESS_MS);
    },
    onPointerMove: (event: React.PointerEvent<HTMLElement>) => {
      if (start.current && Math.hypot(event.clientX - start.current.x, event.clientY - start.current.y) > PRESS_SLOP) cancel();
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    onClickCapture: (event: React.MouseEvent<HTMLElement>) => {
      if (fired.current) {
        fired.current = false;
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      // A replayed first tap (below) goes through as it is.
      if (!onDouble || !event.isTrusted) return;
      const element = event.target as HTMLElement;
      if (element.closest('video, [data-no-double-tap]')) return;
      const now = Date.now();
      if (now - lastTap.current < DOUBLE_TAP_MS) {
        lastTap.current = 0;
        window.clearTimeout(heldClick.current);
        event.preventDefault();
        event.stopPropagation();
        haptic('select');
        onDouble();
        return;
      }
      lastTap.current = now;
      // Something that opens on a tap waits to see whether a second tap is coming.
      const opens = element.closest('a, button');
      if (!opens) return;
      event.preventDefault();
      event.stopPropagation();
      heldClick.current = window.setTimeout(() => (opens as HTMLElement).click(), DOUBLE_TAP_MS);
    },
    onContextMenu: (event: React.MouseEvent<HTMLElement>) => {
      event.preventDefault();
      cancel();
      onLong((event.currentTarget.firstElementChild ?? event.currentTarget).getBoundingClientRect());
    },
  };
}

/**
 * LP-264: the long-pressed message's menu, over a blurred chat: the message stays where it was,
 * the reactions above it, the actions below (the time it was sent first). Portalled to `<body>`,
 * like every dialog, and closed by a tap outside, Escape or Android's back.
 */
export function MessageActions({
  message,
  rect,
  bubble,
  onClose,
  onReact,
  onForward,
  onUnsend,
  onReply,
}: {
  message: ChatMessage;
  rect: DOMRect;
  bubble: ReactNode;
  onClose: () => void;
  onReact?: (emoji: string | null) => void;
  onForward?: () => void;
  onUnsend?: () => void;
  /** LP-488: answer this message. */
  onReply?: () => void;
}) {
  const [more, setMore] = useState(false);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setShown(true));
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose();
    // LP-266: nothing is selected while the menu is open (iOS's Copy / Translate callout came up
    // over the menu's copy of the message); copying is the menu's own Copy.
    const noSelect = (event: Event) => event.preventDefault();
    window.getSelection()?.removeAllRanges();
    document.addEventListener('keydown', onKey);
    document.addEventListener('selectstart', noSelect);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('selectstart', noSelect);
    };
  }, [onClose]);
  const copyable = message.kind === 'text' || (message.kind === 'media' && !!message.text);
  const pick = (emoji: string) => {
    haptic('select');
    onReact?.(message.myReaction === emoji ? null : emoji);
    onClose();
  };
  // The menu below the message when there is room, else above; the reactions the other way.
  const viewport = typeof window === 'undefined' ? 800 : window.innerHeight;
  const below = viewport - rect.bottom > 300 || rect.top < 260;
  const side = message.mine ? { right: Math.max(12, window.innerWidth - rect.right) } : { left: Math.max(12, rect.left) };
  const time = new Date(message.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="Message options" className="no-text-select fixed inset-0 z-[80]" data-no-tab-swipe>
      <button
        type="button"
        aria-label="Close"
        className={clsx('absolute inset-0 bg-surface/40 backdrop-blur-xl transition-opacity duration-200', shown ? 'opacity-100' : 'opacity-0')}
        onClick={onClose}
      />
      {/* The message itself, where it was on screen: drawn across the chat's width, as in the list. */}
      <div className="pointer-events-none absolute inset-x-0 mx-auto max-w-2xl px-gutter" style={{ top: rect.top }}>
        {bubble}
      </div>
      {onReact && (
        <div
          className={clsx('absolute flex max-w-[calc(100vw-24px)] flex-wrap items-center gap-1 rounded-[28px] bg-surface-raised p-1.5 shadow-xl transition duration-200', shown ? 'scale-100 opacity-100' : 'scale-90 opacity-0')}
          style={{ ...side, ...(below ? { top: Math.max(12, rect.top - 64) } : { top: rect.bottom + 8 }) }}
        >
          {(more ? [...QUICK_REACTIONS, ...MORE_REACTIONS] : QUICK_REACTIONS).map((emoji) => (
            <button
              key={emoji}
              type="button"
              aria-label={`React ${emoji}`}
              aria-pressed={message.myReaction === emoji}
              onClick={() => pick(emoji)}
              className={clsx('flex h-11 w-11 items-center justify-center rounded-full text-[26px] transition active:scale-90', message.myReaction === emoji && 'bg-accent-solid/20')}
            >
              {emoji}
            </button>
          ))}
          {!more && (
            <button type="button" aria-label="More reactions" onClick={() => setMore(true)} className="flex h-11 w-11 items-center justify-center rounded-full text-ink-muted">
              <Plus size={24} />
            </button>
          )}
        </div>
      )}
      <div
        className={clsx('absolute w-60 overflow-hidden rounded-3xl bg-surface-raised/95 shadow-xl backdrop-blur transition duration-200', shown ? 'scale-100 opacity-100' : 'scale-95 opacity-0')}
        style={{ ...side, ...(below ? { top: rect.bottom + 10 } : { bottom: Math.max(12, viewport - rect.top + (onReact ? 72 : 10)) }) }}
      >
        <p className="px-5 pb-1 pt-3 text-xs text-ink-faint">{time}</p>
        {onReply && (
          <MenuRow
            icon={<Reply size={20} />}
            label="Reply"
            onClick={() => {
              onClose();
              onReply();
            }}
          />
        )}
        {copyable && (
          <MenuRow
            icon={<Copy size={20} />}
            label="Copy"
            onClick={() => {
              void navigator.clipboard?.writeText(message.text ?? '').catch(() => undefined);
              onClose();
            }}
          />
        )}
        {onForward && (
          <MenuRow
            icon={<Forward size={20} />}
            label="Forward"
            onClick={() => {
              onClose();
              onForward();
            }}
          />
        )}
        {onUnsend && (
          <MenuRow
            icon={<Undo2 size={20} />}
            label="Unsend"
            danger
            onClick={() => {
              onClose();
              onUnsend();
            }}
          />
        )}
      </div>
    </div>,
    document.body,
  );
}

function MenuRow({ icon, label, onClick, danger }: { icon: ReactNode; label: string; onClick: () => void; danger?: boolean }) {
  return (
    <button type="button" onClick={onClick} className={clsx('flex w-full items-center gap-4 px-5 py-3.5 text-left text-[16px] active:bg-ink/5', danger ? 'text-danger' : 'text-ink')}>
      <span className="shrink-0">{icon}</span>
      {label}
    </button>
  );
}

/** LP-264: the reactions under a message; tapping them shows who, and takes your own back. */
export function ReactionBadge({
  message,
  people,
  onRemove,
}: {
  message: ChatMessage;
  people: (userId: string) => string;
  onRemove: () => void;
}) {
  const [open, setOpen] = useState(false);
  const reactions = message.reactions ?? [];
  if (!reactions.length) return null;
  const total = reactions.reduce((sum, reaction) => sum + reaction.userIds.length, 0);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={`Reactions: ${reactions.map((r) => `${r.emoji} ${r.userIds.length}`).join(', ')}`}
        className={clsx('relative z-[1] -mt-2 flex items-center gap-0.5 rounded-full border-2 border-surface bg-surface-raised px-1.5 py-0.5 text-[13px] leading-none shadow-sm', message.mine ? 'mr-2 self-end' : 'ml-2 self-start')}
      >
        {reactions.slice(0, 3).map((reaction) => (
          <span key={reaction.emoji}>{reaction.emoji}</span>
        ))}
        {total > 1 && <span className="pl-0.5 text-[11px] text-ink-muted">{total}</span>}
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title="Reactions">
        <ul className="divide-y divide-border">
          {reactions.flatMap((reaction) =>
            reaction.userIds.map((userId) => {
              const yours = message.myReaction === reaction.emoji && people(userId) === 'You';
              return (
                <li key={`${reaction.emoji}-${userId}`}>
                  <button
                    type="button"
                    disabled={!yours}
                    onClick={() => {
                      setOpen(false);
                      onRemove();
                    }}
                    className="flex w-full items-center gap-3 py-3 text-left"
                  >
                    <span className="flex-1">
                      <span className="block text-sm font-medium text-ink">{people(userId)}</span>
                      {yours && <span className="block text-xs text-ink-faint">Tap to remove</span>}
                    </span>
                    <span className="text-2xl">{reaction.emoji}</span>
                  </button>
                </li>
              );
            }),
          )}
        </ul>
      </Modal>
    </>
  );
}

/** Who a reaction's user id is, for the list: you, the other person, or a group's member. */
export function reactionPeople(myId: string | undefined, other: ChatPerson | undefined, members: ChatPerson[] = []): (userId: string) => string {
  return (userId) => (userId === myId ? 'You' : members.find((m) => m.userId === userId)?.displayName ?? (other?.userId === userId ? other.displayName : 'Someone'));
}

/** How far the messages move left to show their times (px). */
export const REVEAL_PX = 64;

/**
 * LP-264: dragging the conversation left shows each message's time at the right edge, like
 * Instagram; letting go slides it back. Sideways moves past `PRESS_SLOP` that clearly beat the
 * vertical own the gesture; the listener is non-passive from the list's mount (`ready`: the chat
 * draws a placeholder first), as touch gestures here must be.
 */
/** LP-488: how far a message is swiped to the right to answer it (CSS px). */
export const REPLY_PX = 56;

export function useRevealTimes(list: RefObject<HTMLElement | null>, ready: boolean, onReply?: (messageId: string) => void) {
  const replyRef = useRef(onReply);
  replyRef.current = onReply;
  useEffect(() => {
    const el = list.current;
    if (!el) return;
    let start: { x: number; y: number } | null = null;
    let axis: 'x' | 'y' | 'reply' | null = null;
    let rest: number | undefined;
    // LP-488: a message swiped to the right is answered: it follows the finger, and past
    // `REPLY_PX` letting go starts a reply to it.
    let row: HTMLElement | null = null;
    let pulled = 0;
    const setRow = (px: number, animate: boolean) => {
      if (!row) return;
      row.style.setProperty('--reply', `${px}px`);
      row.style.setProperty('--reply-p', String(Math.min(1, px / REPLY_PX)));
      row.dataset.replying = animate ? 'settle' : 'drag';
    };
    const set = (px: number, animate: boolean) => {
      el.style.setProperty('--reveal', `${px}px`);
      el.dataset.revealing = animate ? 'settle' : 'drag';
    };
    const onStart = (event: TouchEvent) => {
      window.clearTimeout(rest);
      const touch = event.touches[0];
      start = touch && event.touches.length === 1 ? { x: touch.clientX, y: touch.clientY } : null;
      axis = null;
    };
    const onMove = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (!start || !touch) return;
      const dx = touch.clientX - start.x;
      const dy = touch.clientY - start.y;
      if (!axis) {
        if (Math.abs(dx) < PRESS_SLOP && Math.abs(dy) < PRESS_SLOP) return;
        const sideways = Math.abs(dx) > Math.abs(dy) * 1.2;
        row = dx > 0 && sideways && replyRef.current ? (event.target as HTMLElement).closest<HTMLElement>('[data-reply-id]') : null;
        axis = dx < 0 && sideways ? 'x' : row ? 'reply' : 'y';
        pulled = 0;
      }
      if (axis === 'reply') {
        if (event.cancelable) event.preventDefault();
        const pull = Math.max(0, dx - PRESS_SLOP);
        const shown = pull <= REPLY_PX ? pull : REPLY_PX + (pull - REPLY_PX) * 0.25;
        if (pulled < REPLY_PX && pull >= REPLY_PX) haptic('select');
        pulled = pull;
        setRow(shown, false);
        return;
      }
      if (axis !== 'x') return;
      if (event.cancelable) event.preventDefault();
      // Follows the finger up to the full width of a time, then resists.
      const pull = Math.max(0, -dx - PRESS_SLOP);
      set(pull <= REVEAL_PX ? pull : REVEAL_PX + (pull - REVEAL_PX) * 0.2, false);
    };
    const onEnd = () => {
      if (axis === 'reply' && row) {
        const done = row;
        if (pulled >= REPLY_PX && done.dataset.replyId) replyRef.current?.(done.dataset.replyId);
        setRow(0, true);
        window.setTimeout(() => {
          delete done.dataset.replying;
          done.style.removeProperty('--reply');
          done.style.removeProperty('--reply-p');
        }, 220);
        row = null;
      }
      if (axis === 'x') {
        set(0, true);
        // At rest nothing is transformed: a transformed row would trap a fixed layer inside it.
        window.clearTimeout(rest);
        rest = window.setTimeout(() => {
          delete el.dataset.revealing;
          el.style.removeProperty('--reveal');
        }, 260);
      }
      start = null;
      axis = null;
    };
    el.addEventListener('touchstart', onStart, { passive: true });
    el.addEventListener('touchmove', onMove, { passive: false });
    el.addEventListener('touchend', onEnd);
    el.addEventListener('touchcancel', onEnd);
    return () => {
      el.removeEventListener('touchstart', onStart);
      el.removeEventListener('touchmove', onMove);
      el.removeEventListener('touchend', onEnd);
      el.removeEventListener('touchcancel', onEnd);
    };
  }, [list, ready]);
}
