'use client';

import clsx from 'clsx';
import { ChevronRight } from 'lucide-react';
import type { SessionListItem } from '@life-portal/shared-types';
import { weekdayOf } from '@life-portal/shared-domain';
import { formatDuration } from '../../lib/training';

/** Decoration only: each weekday keeps one colour, so a week reads as a row of colours. */
// LP-273: a stronger fill and an edge of the same colour; at 10% the days were barely visible on
// dark mode's black (owner, 2026-12-08).
export const DAY_BLOCKS = [
  'bg-train-cardio-solid/25 text-train-cardio ring-1 ring-inset ring-train-cardio-solid/40',
  'bg-train-pull-solid/25 text-train-pull ring-1 ring-inset ring-train-pull-solid/40',
  'bg-train-push-solid/25 text-train-push ring-1 ring-inset ring-train-push-solid/40',
  'bg-train-legs-solid/25 text-train-legs ring-1 ring-inset ring-train-legs-solid/40',
  'bg-train-arms-solid/25 text-train-arms ring-1 ring-inset ring-train-arms-solid/40',
  'bg-train-core-solid/25 text-train-core ring-1 ring-inset ring-train-core-solid/40',
  'bg-train-pull-solid/25 text-train-pull ring-1 ring-inset ring-train-pull-solid/40',
] as const;
export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

/**
 * One workout as History lists it. Training passes `onOpen`; a portal (spec 046) shows the same
 * row read only, without an id to open.
 */
export function HistoryRow({
  session,
  onOpen,
  alongside = [],
}: {
  session: Omit<SessionListItem, 'id' | 'startedAt' | 'endedAt'>;
  onOpen?: () => void;
  /** LP-153: the same workout as another app recorded it (the Watch), shown on ours. */
  alongside?: { sourceName: string; energyKcal?: number }[];
}) {
  const weekday = weekdayOf(session.day);
  const body = (
    <>
      {session.photo?.thumbUrl ? (
        // LP-116: the workout's photo stands in for its day, which stays readable on top.
        <span className="relative h-12 w-12 shrink-0 overflow-hidden rounded-xl">
          {/* eslint-disable-next-line @next/next/no-img-element -- a signed, expiring link. */}
          <img src={session.photo.thumbUrl} alt="" className="h-full w-full object-cover" />
          <span className="absolute inset-x-0 bottom-0 bg-surface/75 text-center text-[10px] font-bold tabular-nums text-ink">
            {WEEKDAYS[weekday]} {Number(session.day.slice(8, 10))}
          </span>
        </span>
      ) : (
        <span className={clsx('flex h-12 w-12 shrink-0 flex-col items-center justify-center rounded-xl', DAY_BLOCKS[weekday])}>
          <span className="text-[10px] font-semibold uppercase leading-none">{WEEKDAYS[weekday]}</span>
          <span className="text-lg font-bold leading-tight tabular-nums">{Number(session.day.slice(8, 10))}</span>
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="truncate text-sm font-semibold">{session.plan ? session.plan.workoutName : 'Workout'}</span>
          {session.status === 'open' && (
            <span className="shrink-0 rounded-full bg-success-solid/15 px-2 py-0.5 text-[10px] font-semibold text-success">in progress</span>
          )}
        </span>
        {session.plan && <span className="block truncate text-xs text-ink-muted">{session.plan.planName}</span>}
        <span className="block truncate text-xs text-ink-faint">{session.exerciseNames.join(', ') || 'No exercises'}</span>
        {alongside.map((other, index) => (
          <span key={index} className="block truncate text-xs text-ink-muted">
            ⌚ {other.sourceName}
            {other.energyKcal ? ` · ${other.energyKcal.toLocaleString()} kcal` : ''}
          </span>
        ))}
      </span>
      <span className="shrink-0 text-right text-xs tabular-nums text-ink-muted">
        <span className="block font-semibold text-ink">{session.setCount} {session.setCount === 1 ? 'set' : 'sets'}</span>
        {formatDuration(session.durationSeconds)}
      </span>
    </>
  );
  if (!onOpen) return <div className="card flex w-full items-center gap-3 p-3">{body}</div>;
  return (
    <button type="button" className="card flex w-full items-center gap-3 p-3 text-left transition-colors hover:border-accent/40" onClick={onOpen}>
      {body}
      <ChevronRight className="h-4 w-4 shrink-0 text-ink-faint" />
    </button>
  );
}
