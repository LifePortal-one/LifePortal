'use client';

import { Bike, Dumbbell, Flame, Footprints, Mountain, Music, Sailboat, Sparkles, Trophy, Waves, Wind, Zap, type LucideIcon } from 'lucide-react';
import type { ExternalWorkout, ExternalWorkoutActivity } from '@life-portal/shared-types';
import { weekdayOf } from '@life-portal/shared-domain';
import { formatDuration } from '../../lib/training';
import { WEEKDAYS } from './history-row';

/** LP-153: how Training names and draws the kinds of workout other apps record. */
export const ACTIVITY: Record<ExternalWorkoutActivity, { label: string; icon: LucideIcon }> = {
  run: { label: 'Run', icon: Footprints },
  walk: { label: 'Walk', icon: Footprints },
  hike: { label: 'Hike', icon: Mountain },
  ride: { label: 'Ride', icon: Bike },
  swim: { label: 'Swim', icon: Waves },
  strength: { label: 'Strength', icon: Dumbbell },
  hiit: { label: 'HIIT', icon: Zap },
  yoga: { label: 'Yoga', icon: Wind },
  row: { label: 'Rowing', icon: Sailboat },
  elliptical: { label: 'Cardio', icon: Flame },
  dance: { label: 'Dance', icon: Music },
  sport: { label: 'Sport', icon: Trophy },
  other: { label: 'Workout', icon: Sparkles },
};

const distance = (metres: number) => (metres >= 1000 ? `${(metres / 1000).toFixed(metres >= 10_000 ? 0 : 1)} km` : `${metres} m`);

/**
 * A workout another app saved to Apple Health, as History lists it beside ours: read only, its
 * own look (dashed, the app's name), never sets or records.
 */
export function ExternalWorkoutRow({ workout }: { workout: ExternalWorkout }) {
  const { label, icon: Icon } = ACTIVITY[workout.activity] ?? ACTIVITY.other;
  const details = [
    workout.distanceMeters ? distance(workout.distanceMeters) : null,
    formatDuration(workout.durationSeconds),
    workout.energyKcal ? `${workout.energyKcal.toLocaleString()} kcal` : null,
  ].filter(Boolean);
  return (
    <div className="flex w-full items-center gap-3 rounded-2xl border border-dashed border-border p-3">
      <span className="flex h-12 w-12 shrink-0 flex-col items-center justify-center rounded-xl bg-surface-raised text-ink-muted">
        <Icon className="h-5 w-5" aria-hidden />
        <span className="text-[10px] font-semibold leading-tight tabular-nums">
          {WEEKDAYS[weekdayOf(workout.day)]} {Number(workout.day.slice(8, 10))}
        </span>
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold">{label}</span>
        <span className="block truncate text-xs text-ink-faint">From {workout.sourceName}</span>
      </span>
      <span className="shrink-0 text-right text-xs tabular-nums text-ink-muted">{details.join(' · ')}</span>
    </div>
  );
}
