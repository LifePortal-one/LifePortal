'use client';

import { useEffect, useRef, useState } from 'react';
import { formatDuration } from '../../lib/training';
import { restLeft, useRestControls } from '../../lib/training-workout';
import { haptic } from '../../lib/haptics';

/**
 * Counts down from the last logged set. Client-only: nothing about it is stored. It reads the
 * clock here, for display; no figure the API keeps depends on it.
 *
 * It sticks under the app header while you scroll the workout (issue #4). It is one element that
 * is `position: sticky`, never a second copy, so the countdown keeps its state and no duplicate
 * can appear. It sticks at whichever is lower: where the header ends (`--header-offset`, which
 * follows the header as it slides) or below the status bar (`--top-chrome`). Its own size never
 * changes (a padding that grew when the header hid opened a gap above it, owner 2026-11-29); once
 * it is stuck, a solid band above it covers the status bar so nothing scrolls under the clock.
 * Keep it a direct child of the workout's list, not inside a card: a sticky element only sticks
 * within its parent.
 *
 * Spec 025: −15 s / +15 s change this rest only, and Skip ends it (it used to say Hide). Both
 * are shared with the pinned workout bar through `useRestControls`. Mid-way through a superset
 * round there is no rest (`seconds` is 0) and it says which exercise to go to instead.
 */
export function RestTimer({ since, seconds, next }: { since?: string; seconds: number; next?: string }) {
  const [now, setNow] = useState(() => Date.now());
  const controls = useRestControls(since);
  useEffect(() => {
    if (!since) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [since]);

  const stuck = useStuck();
  const band = (children: React.ReactNode) => (
    <div
      ref={stuck.ref}
      data-testid="rest-timer"
      data-stuck={stuck.value || undefined}
      className="sticky top-[max(var(--header-offset,0px),var(--top-chrome,0px))] z-30 -mx-gutter bg-surface px-gutter pb-2 pt-2 [html[data-header-settling]_&]:transition-[top] [html[data-header-settling]_&]:duration-200 before:pointer-events-none before:absolute before:inset-x-0 before:bottom-full before:hidden before:h-[var(--top-chrome,0px)] before:bg-surface before:content-[''] data-[stuck]:before:block"
    >
      {children}
    </div>
  );

  // LP-140: the phone taps once when a rest it was counting on screen runs out.
  const leftNow = seconds > 0 ? restLeft(since, seconds, controls, now) : undefined;
  const wasCounting = useRef(false);
  useEffect(() => {
    if (leftNow !== undefined && leftNow > 0) wasCounting.current = true;
    else if (leftNow !== undefined && wasCounting.current) {
      wasCounting.current = false;
      if (document.visibilityState === 'visible') haptic('success');
    } else wasCounting.current = false;
  }, [leftNow]);

  const fresh = since !== undefined && now - Date.parse(since) < 60_000;
  if (seconds <= 0) {
    if (!since || !next || !fresh || controls.skipped) return null;
    return band(
      <div role="status" className="rounded-xl border border-train-pull/30 bg-train-pull/10 px-3 py-2 text-sm">
        <span className="font-semibold text-train-pull">Superset: straight on to {next}</span>
      </div>,
    );
  }

  const left = restLeft(since, seconds, controls, now);
  if (left === undefined) return null;
  const total = seconds + controls.addSeconds;
  const step = 'rounded-lg px-2 py-1 text-xs font-semibold tabular-nums text-ink-muted transition-colors hover:bg-surface hover:text-ink';
  return band(
    <div
      role="timer"
      aria-label="Rest timer"
      className={
        left > 0
          ? 'rounded-xl border border-train-pull/30 bg-train-pull/10 px-3 py-2 text-sm'
          : 'rounded-xl border border-success-solid/30 bg-success-solid/10 px-3 py-2 text-sm'
      }
    >
      <div className="flex items-center justify-between gap-2">
        <span className={left <= 0 ? 'min-w-0 truncate font-semibold text-success' : 'min-w-0 truncate font-semibold text-train-pull'}>
          {left > 0 ? `Rest ${formatDuration(left)}` : 'Rest over'}
          {next && <span className="font-normal text-ink-muted"> · next {next}</span>}
        </span>
        <div className="-mr-1 flex shrink-0 items-center">
          {left > 0 && (
            <>
              <button type="button" className={step} onClick={() => controls.adjust(-15)} aria-label="15 seconds less rest">
                −15s
              </button>
              <button type="button" className={step} onClick={() => controls.adjust(15)} aria-label="15 seconds more rest">
                +15s
              </button>
            </>
          )}
          <button type="button" className={step} onClick={controls.skip}>
            {left > 0 ? 'Skip' : 'Dismiss'}
          </button>
        </div>
      </div>
      {left > 0 && (
        <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-train-pull/15">
          <div
            className="h-full rounded-full bg-train-pull-solid transition-[width] duration-1000 ease-linear motion-reduce:transition-none"
            style={{ width: `${Math.max(0, Math.min(100, (left / total) * 100))}%` }}
          />
        </div>
      )}
    </div>,
  );
}

/** Whether the timer is resting at its sticky place (so the band above it should cover the status bar). */
function useStuck() {
  const ref = useRef<HTMLDivElement>(null);
  const [value, setValue] = useState(false);
  useEffect(() => {
    let frame = 0;
    const check = () => {
      frame = 0;
      const node = ref.current;
      if (!node) return;
      const styles = getComputedStyle(node);
      const top = parseFloat(styles.top) || 0;
      setValue(node.getBoundingClientRect().top <= top + 0.5 && window.scrollY > 0);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(check);
    };
    check();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);
  return { ref, value };
}
