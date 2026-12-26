'use client';

import clsx from 'clsx';
import type { ReactNode, Ref } from 'react';

/**
 * The same words behind a text box, unseen, so the tint sits exactly under each tag (LP-544). It
 * must have the box's own text classes; the box itself is `relative` and `!bg-transparent`.
 */
export function TagTint({ text, tags, className, lineHeight, ref }: { text: string; tags: readonly { start: number; length: number }[]; className?: string; lineHeight?: string; ref: Ref<HTMLDivElement> }) {
  const pieces: ReactNode[] = [];
  let upTo = 0;
  for (const { start, length } of tags) {
    pieces.push(
      text.slice(upTo, start),
      <mark key={start} className="rounded bg-accent/25 text-transparent">
        {text.slice(start, start + length)}
      </mark>,
    );
    upTo = start + length;
  }
  pieces.push(text.slice(upTo));
  return (
    <div ref={ref} aria-hidden style={{ lineHeight }} className={clsx('field pointer-events-none absolute inset-0 overflow-hidden whitespace-pre-wrap break-words !text-transparent', className)}>
      {pieces}
    </div>
  );
}

/** The username an account starts with, which says nothing to a reader. */
const NO_USERNAME = /^user-[0-9a-f]{24}$/;
/** `@name` beside a person offered, for those who chose one. */
export const usernameHint = (username: string) => (NO_USERNAME.test(username) ? undefined : `@${username}`);

export interface TagChoice {
  id: string;
  name: string;
  hint?: string;
  avatar: ReactNode;
}

/** Who can be tagged, over the box while `@` is being typed. */
export function TagOffer({ label, choices, marked, onPick }: { label: string; choices: readonly TagChoice[]; marked: number; onPick: (id: string) => void }) {
  if (!choices.length) return null;
  return (
    <ul role="listbox" aria-label={label} className="absolute inset-x-0 bottom-full z-20 mb-1 max-h-56 overflow-y-auto overscroll-contain rounded-xl border border-border bg-surface-raised py-1 shadow-lg">
      {choices.map((who, at) => (
        <li key={who.id} role="option" aria-selected={at === marked}>
          <button
            type="button"
            tabIndex={-1}
            // The box keeps the focus, so the phone's keyboard stays up.
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onPick(who.id)}
            className={clsx('flex min-h-11 w-full items-center gap-2 px-3 text-left text-sm', at === marked && 'bg-special-solid/10')}
          >
            {who.avatar}
            {/* The name is what is chosen and becomes the tag, so the hint gives way first (LP-549).
                Beside a hint the name never shrinks (a shrink factor still took a fraction of a
                pixel, enough for "…" at 360 px) and stops at three quarters of the row. */}
            <span className={clsx('truncate', who.hint ? 'max-w-[75%] shrink-0' : 'min-w-0')}>{who.name}</span>
            {who.hint && <span className="min-w-0 flex-1 basis-0 truncate text-right text-xs text-ink-muted">{who.hint}</span>}
          </button>
        </li>
      ))}
    </ul>
  );
}
