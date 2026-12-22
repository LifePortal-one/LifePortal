'use client';

import clsx from 'clsx';
import { Forward, Send, X } from 'lucide-react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { PostMedia } from '@life-portal/shared-types';
import { useKeyboardFrame } from '../lib/keyboard-frame';
import { setNativeStatusBarHidden } from '../lib/native-status-bar';

/** How far a photo is dragged down before letting go closes the viewer (CSS px). */
const CLOSE_PX = 110;
/** How far sideways before letting go shows the next or previous photo (CSS px). */
const TURN_PX = 50;
/** How far two fingers can zoom a photo in. */
const MAX_ZOOM = 4;
/** LP-497: the bars fade out and back as the photo grows and shrinks. */
const CHROME = 'transition-[opacity,visibility] duration-300 ease-out';
const CHROME_GONE = 'invisible opacity-0';
/** LP-497: how long the photo takes to grow out of the chat or shrink back into it. */
const ANIMATE_MS = 280;
const EASE = 'cubic-bezier(0.2, 0.8, 0.2, 1)';

/**
 * LP-495: a chat's photo on the whole screen, as in Instagram's chats: the theme's surface edge to
 * edge (not a card in a dialog), ✕ with who sent it and when at the top, Forward, the message's
 * other photos by swiping sideways, a swipe down to close, and a reply box at the bottom that
 * answers this message (quoted above the reply, LP-488). Portalled to `<body>` like every dialog;
 * its gestures are its own (`data-no-tab-swipe`, and the chat's swipes never see them). LP-496: a
 * tap shows the photo alone and back; pinching zooms it (up to 4×), alone, and one finger moves it.
 */
export function ChatPhotoViewer({
  photos,
  start,
  origin,
  title,
  when,
  onClose,
  onForward,
  onReply,
  replyTo,
}: {
  photos: Pick<PostMedia, 'id' | 'url'>[];
  start: number;
  /** LP-497: where the tapped photo was in the chat: the photo grows out of it and shrinks back. */
  origin?: DOMRect;
  /** Who sent it ("You", "Beka"). */
  title: string;
  when: string;
  onClose: () => void;
  onForward?: () => void;
  /** Sends a reply to the message; absent where the person cannot write. */
  onReply?: (text: string) => void;
  /** Whom the reply box says it answers; with `onReply`. */
  replyTo?: string;
}) {
  const [index, setIndex] = useState(Math.min(Math.max(0, start), Math.max(0, photos.length - 1)));
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const [text, setText] = useState('');
  const from = useRef<{ x: number; y: number; axis: 'x' | 'y' | null } | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  // LP-496: a tap shows the photo alone (nothing around it) and back; two fingers zoom it, which
  // also shows it alone, and one finger then moves the zoomed photo.
  const [alone, setAlone] = useState(false);
  const [zoom, setZoom] = useState({ scale: 1, x: 0, y: 0 });
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const pinch = useRef<{ dist: number; scale: number } | null>(null);
  const pan = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);
  // A gesture that moved the photo is not a tap.
  const moved = useRef(false);
  // LP-497: the bars lie over the photo's area, which leaves room for them (padding) and takes it
  // back when the photo is shown alone, so the photo grows and shrinks instead of jumping.
  const topBar = useRef<HTMLDivElement>(null);
  const bottomBar = useRef<HTMLDivElement>(null);
  const [room, setRoom] = useState({ top: 0, bottom: 0 });
  useLayoutEffect(() => {
    const measure = () => setRoom({ top: topBar.current?.offsetHeight ?? 0, bottom: bottomBar.current?.offsetHeight ?? 0 });
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    for (const el of [topBar.current, bottomBar.current]) if (el && observer) observer.observe(el);
    return () => observer?.disconnect();
  }, []);
  // LP-497: opening grows the photo out of the one tapped in the chat, closing shrinks it back
  // into it, while the background and the bars fade (`translate`/`scale`, apart from the zoom's
  // `transform`). Without a known place it simply fades.
  const photo = useRef<HTMLImageElement>(null);
  const [phase, setPhase] = useState<'opening' | 'open' | 'closing'>(origin ? 'opening' : 'open');
  const toOrigin = (img: HTMLImageElement): boolean => {
    const box = img.getBoundingClientRect();
    if (!origin || !box.width || !box.height) return false;
    img.style.translate = `${origin.left + origin.width / 2 - (box.left + box.width / 2)}px ${origin.top + origin.height / 2 - (box.top + box.height / 2)}px`;
    img.style.scale = String(Math.max(origin.width / box.width, origin.height / box.height));
    return true;
  };
  const grown = useRef(false);
  const grow = () => {
    const img = photo.current;
    if (grown.current || phase !== 'opening' || !img) return;
    grown.current = true;
    img.style.transition = 'none';
    if (!toOrigin(img)) return setPhase('open');
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        img.style.transition = `translate ${ANIMATE_MS}ms ${EASE}, scale ${ANIMATE_MS}ms ${EASE}`;
        img.style.translate = '0px 0px';
        img.style.scale = '1';
        setPhase('open');
      }),
    );
  };
  const close = () => {
    const img = photo.current;
    if (phase === 'closing') return;
    setPhase('closing');
    if (img && origin && zoomRef.current.scale === 1) {
      img.style.transition = `translate ${ANIMATE_MS}ms ${EASE}, scale ${ANIMATE_MS}ms ${EASE}`;
      toOrigin(img);
    }
    window.setTimeout(onClose, ANIMATE_MS);
  };
  // A photo already loaded (the chat showed it) may not fire `load` again.
  useLayoutEffect(() => {
    if (photo.current?.complete && photo.current.naturalWidth) grow();
    // Once, at opening.
  }, []);
  // The phone's own status bar goes too while the photo is alone, and always comes back.
  useEffect(() => {
    setNativeStatusBarHidden(alone);
  }, [alone]);
  useEffect(() => () => setNativeStatusBarHidden(false), []);
  const many = photos.length > 1;
  // The box is the visible area, so the reply box rides the keyboard as the chat's composer does.
  const frame = useKeyboardFrame();
  const go = (step: number) => {
    setIndex((now) => Math.min(photos.length - 1, Math.max(0, now + step)));
    setZoom({ scale: 1, x: 0, y: 0 });
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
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
      if ((from.current?.axis || pinch.current || pan.current) && event.cancelable) event.preventDefault();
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
    close();
  };
  const fade = drag && from.current?.axis === 'y' ? Math.max(0.35, 1 - Math.abs(drag.y) / 400) : 1;

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label={`Photo from ${title}`} data-no-tab-swipe className={clsx('overflow-hidden text-ink transition-colors ease-out', phase === 'open' ? 'bg-surface' : 'bg-transparent')} style={{ ...frame.style, zIndex: 80, opacity: fade, transitionDuration: `${ANIMATE_MS}ms` }}>
      <div ref={topBar} className={clsx('absolute inset-x-0 top-0 z-10 flex items-center gap-2 px-3 pb-2 pt-[calc(var(--top-chrome)+0.5rem)]', CHROME, (alone || phase !== 'open') && CHROME_GONE)}>
        <button type="button" aria-label="Close" className="flex h-10 w-10 items-center justify-center rounded-full bg-surface-raised" onClick={close}>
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
        className="absolute inset-0 flex touch-none items-center justify-center overflow-hidden transition-[padding] duration-300 ease-out"
        style={{ paddingTop: alone ? 0 : room.top, paddingBottom: alone ? 0 : room.bottom }}
        // A new press starts a new gesture (also a mouse's, which has no touch events).
        onPointerDown={(event) => {
          if (event.isPrimary) moved.current = false;
        }}
        onTouchStart={(event) => {
          if (event.touches.length >= 2) {
            // Two fingers: zoom, with the photo alone on the screen.
            const [a, b] = [event.touches[0], event.touches[1]];
            pinch.current = { dist: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), scale: zoomRef.current.scale };
            from.current = null;
            pan.current = null;
            setDrag(null);
            setAlone(true);
            return;
          }
          const t = event.touches[0];
          if (!t) return;
          if (zoomRef.current.scale > 1) {
            pan.current = { x: t.clientX, y: t.clientY, ox: zoomRef.current.x, oy: zoomRef.current.y };
            return;
          }
          from.current = { x: t.clientX, y: t.clientY, axis: null };
        }}
        onTouchMove={(event) => {
          if (pinch.current && event.touches.length >= 2) {
            const [a, b] = [event.touches[0], event.touches[1]];
            const dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
            const scale = Math.min(MAX_ZOOM, Math.max(0.8, (pinch.current.scale * dist) / pinch.current.dist));
            moved.current = true;
            setZoom((now) => ({ ...now, scale }));
            return;
          }
          const t = event.touches[0];
          if (pan.current && t) {
            moved.current = true;
            setZoom((now) => ({ ...now, x: pan.current!.ox + t.clientX - pan.current!.x, y: pan.current!.oy + t.clientY - pan.current!.y }));
            return;
          }
          const start = from.current;
          if (!start || !t) return;
          const dx = t.clientX - start.x;
          const dy = t.clientY - start.y;
          if (!start.axis) {
            if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
            start.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
          }
          moved.current = true;
          setDrag(start.axis === 'x' ? { x: many ? dx : dx * 0.3, y: 0 } : { x: 0, y: Math.max(0, dy) });
        }}
        onTouchEnd={(event) => {
          if (pinch.current) {
            if (event.touches.length >= 2) return;
            pinch.current = null;
            // Back to its size, or less: whole again, in the middle.
            if (zoomRef.current.scale <= 1.05) setZoom({ scale: 1, x: 0, y: 0 });
            return;
          }
          if (pan.current) {
            pan.current = null;
            return;
          }
          const start = from.current;
          from.current = null;
          const swiped = drag;
          setDrag(null);
          if (!start?.axis || !swiped) return;
          if (start.axis === 'y' && swiped.y > CLOSE_PX) close();
          else if (start.axis === 'x' && Math.abs(swiped.x) > TURN_PX) go(swiped.x < 0 ? 1 : -1);
        }}
        onClick={() => {
          // A tap: the photo alone, or with everything around it again (and its whole size).
          if (moved.current) return;
          setAlone((now) => !now);
          if (zoomRef.current.scale > 1) setZoom({ scale: 1, x: 0, y: 0 });
        }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- a signed, expiring link. */}
        <img
          ref={photo}
          key={shown.id}
          src={shown.url}
          onLoad={grow}
          alt=""
          className={clsx('max-h-full max-w-full select-none object-contain', !drag && !pinch.current && !pan.current && 'transition-transform duration-200')}
          style={{
            transform: drag
              ? `translate(${drag.x}px, ${drag.y}px)`
              : zoom.scale !== 1 || zoom.x || zoom.y
                ? `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.scale})`
                : undefined,
          }}
          draggable={false}
        />
      </div>

      <div ref={bottomBar} className={clsx('absolute inset-x-0 bottom-0 z-10 bg-surface', CHROME, (alone || phase !== 'open') && CHROME_GONE)}>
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
      </div>
    </div>,
    document.body,
  );
}
