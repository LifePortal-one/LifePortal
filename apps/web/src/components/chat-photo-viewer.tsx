'use client';

import clsx from 'clsx';
import { Forward, Send, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { PostMedia } from '@life-portal/shared-types';
import { useKeyboardFrame } from '../lib/keyboard-frame';

/** How far a photo is dragged down before letting go closes the viewer (CSS px). */
const CLOSE_PX = 110;
/** How far sideways before letting go shows the next or previous photo (CSS px). */
const TURN_PX = 50;

/**
 * LP-495: a chat's photo on the whole screen, as in Instagram's chats: the theme's surface edge to
 * edge (not a card in a dialog), ✕ with who sent it and when at the top, Forward, the message's
 * other photos by swiping sideways, a swipe down to close, and a reply box at the bottom that
 * answers this message (quoted above the reply, LP-488). Portalled to `<body>` like every dialog;
 * its gestures are its own (`data-no-tab-swipe`, and the chat's swipes never see them).
 */
export function ChatPhotoViewer({
  photos,
  start,
  title,
  when,
  onClose,
  onForward,
  onReply,
  replyTo,
}: {
  photos: PostMedia[];
  start: number;
  /** Who sent it ("You", "Beka"). */
  title: string;
  when: string;
  onClose: () => void;
  onForward?: () => void;
  /** Sends a reply to the message; absent where the person cannot write. */
  onReply?: (text: string) => void;
  /** Whom the reply box says it answers. */
  replyTo: string;
}) {
  const [index, setIndex] = useState(Math.min(Math.max(0, start), Math.max(0, photos.length - 1)));
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const [text, setText] = useState('');
  const from = useRef<{ x: number; y: number; axis: 'x' | 'y' | null } | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const many = photos.length > 1;
  // The box is the visible area, so the reply box rides the keyboard as the chat's composer does.
  const frame = useKeyboardFrame();
  const go = (step: number) => setIndex((now) => Math.min(photos.length - 1, Math.max(0, now + step)));

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
      else if (event.key === 'ArrowRight') go(1);
      else if (event.key === 'ArrowLeft') go(-1);
    };
    window.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      window.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
    };
  }, [onClose]);

  // Non-passive and at mount (CLAUDE.md): the page must not pan under a photo being dragged.
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const hold = (event: TouchEvent) => {
      if (from.current?.axis && event.cancelable) event.preventDefault();
    };
    el.addEventListener('touchmove', hold, { passive: false });
    return () => el.removeEventListener('touchmove', hold);
  }, []);

  if (typeof document === 'undefined' || !photos.length) return null;
  const shown = photos[index] ?? photos[0];
  const send = () => {
    const value = text.trim();
    if (!value || !onReply) return;
    onReply(value);
    setText('');
    onClose();
  };
  const fade = drag && from.current?.axis === 'y' ? Math.max(0.35, 1 - Math.abs(drag.y) / 400) : 1;

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={`Photo from ${title}`} data-no-tab-swipe className="flex flex-col bg-surface text-ink" style={{ ...frame.style, zIndex: 80, opacity: fade }}>
      <div className="flex shrink-0 items-center gap-2 px-3 pb-2 pt-[calc(var(--top-chrome)+0.5rem)]">
        <button type="button" aria-label="Close" className="flex h-10 w-10 items-center justify-center rounded-full bg-surface-raised" onClick={onClose}>
          <X size={20} />
        </button>
        <div className="min-w-0 flex-1 leading-tight">
          <p className="truncate text-sm font-semibold">{title}</p>
          <p className="truncate text-xs text-ink-muted">
            {when}
            {many ? ` · ${index + 1} of ${photos.length}` : ''}
          </p>
        </div>
        {onForward && (
          <button type="button" aria-label="Forward" className="flex h-10 w-10 items-center justify-center rounded-full bg-surface-raised" onClick={onForward}>
            <Forward size={19} />
          </button>
        )}
      </div>

      <div
        ref={stage}
        className="relative flex min-h-0 flex-1 touch-none items-center justify-center overflow-hidden"
        onTouchStart={(event) => {
          const t = event.touches[0];
          from.current = t ? { x: t.clientX, y: t.clientY, axis: null } : null;
        }}
        onTouchMove={(event) => {
          const start = from.current;
          const t = event.touches[0];
          if (!start || !t) return;
          const dx = t.clientX - start.x;
          const dy = t.clientY - start.y;
          if (!start.axis) {
            if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
            start.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
          }
          setDrag(start.axis === 'x' ? { x: many ? dx : dx * 0.3, y: 0 } : { x: 0, y: Math.max(0, dy) });
        }}
        onTouchEnd={() => {
          const start = from.current;
          from.current = null;
          const moved = drag;
          setDrag(null);
          if (!start?.axis || !moved) return;
          if (start.axis === 'y' && moved.y > CLOSE_PX) onClose();
          else if (start.axis === 'x' && Math.abs(moved.x) > TURN_PX) go(moved.x < 0 ? 1 : -1);
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- a signed, expiring link. */}
        <img
          key={shown.id}
          src={shown.url}
          alt=""
          className={clsx('max-h-full max-w-full select-none object-contain', !drag && 'transition-transform duration-200')}
          style={{ transform: drag ? `translate(${drag.x}px, ${drag.y}px)` : undefined }}
          draggable={false}
        />
      </div>

      {many && (
        <div className="flex shrink-0 justify-center gap-1.5 py-2" aria-hidden>
          {photos.map((photo, at) => (
            <span key={photo.id} className={clsx('h-1.5 w-1.5 rounded-full', at === index ? 'bg-ink' : 'bg-ink-faint/50')} />
          ))}
        </div>
      )}

      {onReply && (
        <form
          className={clsx('flex shrink-0 items-center gap-2 border-t border-border px-3 pt-2', frame.keyboard ? 'pb-2' : 'pb-[calc(env(safe-area-inset-bottom)+0.75rem)]')}
          onSubmit={(event) => {
            event.preventDefault();
            send();
          }}
        >
          <input
            className="field min-h-11 flex-1"
            placeholder={`Reply to ${replyTo}…`}
            aria-label={`Reply to ${replyTo}`}
            value={text}
            maxLength={2000}
            onChange={(event) => setText(event.target.value)}
          />
          <button type="submit" aria-label="Send reply" disabled={!text.trim()} className="btn-primary h-11 w-11 shrink-0 justify-center p-0 disabled:opacity-50">
            <Send size={18} />
          </button>
        </form>
      )}
    </div>,
    document.body,
  );
}
