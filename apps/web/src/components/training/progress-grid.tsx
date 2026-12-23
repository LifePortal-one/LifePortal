'use client';

import { useEffect, useRef, useState } from 'react';
import { PROGRESS_ANGLE_INFO, type ProgressPhoto } from '@life-portal/shared-types';
import { formatDay } from '@life-portal/shared-domain';

const COLUMNS = 3;

/**
 * LP-507: the photos as the iPhone's library shows them: edge to edge, square, a hairline apart and
 * nothing written on them. The day of the photos at the top of the screen floats over them instead.
 */
export function ProgressGrid({ photos, onOpen }: { photos: ProgressPhoto[]; onOpen: (index: number) => void }) {
  const list = useRef<HTMLUListElement>(null);
  const label = useRef<HTMLParagraphElement>(null);
  const [top, setTop] = useState(0);

  useEffect(() => {
    let frame = 0;
    const read = () => {
      frame = 0;
      const box = list.current?.getBoundingClientRect();
      const line = label.current?.getBoundingClientRect();
      if (!box?.height || !line) return;
      // Every row is as tall as the others, so the row under the label is known without measuring it.
      const rows = Math.ceil(photos.length / COLUMNS);
      const row = Math.floor(((line.top + line.height / 2 - box.top) / box.height) * rows);
      setTop(Math.min(rows - 1, Math.max(0, row)));
    };
    const queue = () => {
      frame ||= requestAnimationFrame(read);
    };
    read();
    // Captured: whichever element scrolls.
    window.addEventListener('scroll', queue, { capture: true, passive: true });
    window.addEventListener('resize', queue);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', queue, { capture: true });
      window.removeEventListener('resize', queue);
    };
  }, [photos.length]);

  const start = Math.min(top * COLUMNS, photos.length - 1);
  const newest = photos[start].day;
  const oldest = photos[Math.min(start + COLUMNS, photos.length) - 1].day;
  return (
    <div className="-mx-[calc(var(--page-gutter,1rem)+1rem)] sm:mx-0">
      {/* Above the photos at first, so it covers no face; they slide under it as the page scrolls. */}
      <div className="pointer-events-none sticky top-[max(var(--header-offset,0px),var(--top-chrome,0px))] z-10 px-2 py-2">
        <p ref={label} aria-hidden className="w-fit rounded-full bg-surface/85 px-3 py-1 text-sm font-semibold text-ink" data-testid="grid-day">
          {newest === oldest ? formatDay(newest) : `${shortDay(oldest, newest)} – ${formatDay(newest)}`}
        </p>
      </div>
      <ul ref={list} className="grid grid-cols-3 gap-0.5 sm:overflow-hidden sm:rounded-xl" aria-label="Photos">
        {photos.map((photo, index) => (
          <li key={photo.id}>
            <button
              type="button"
              className="block aspect-square w-full bg-surface-raised"
              aria-label={`${photo.angle ? PROGRESS_ANGLE_INFO[photo.angle].label : 'Progress photo'}, ${formatDay(photo.day)}`}
              onClick={() => onOpen(index)}
            >
              {/* A little above the middle, so a tall photo keeps the head. */}
              {/* eslint-disable-next-line @next/next/no-img-element -- a signed, expiring link. */}
              {photo.thumbUrl && <img src={photo.thumbUrl} alt="" loading="lazy" className="h-full w-full object-cover object-[50%_25%]" />}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** `13 Dec`, or with its year when that is not the year of `beside`. */
function shortDay(day: string, beside: string): string {
  const full = formatDay(day);
  return day.slice(0, 4) === beside.slice(0, 4) ? full.replace(/ \d{4}$/, '') : full;
}
