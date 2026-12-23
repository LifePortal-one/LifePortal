import { diffDays } from './dates';

/**
 * LP-501: a timelapse paced by real days. The playhead is a number of days since the first photo,
 * so a photo nothing followed for a month stays for a month's worth of the film, and daily photos
 * go by quickly.
 */
export const TIMELAPSE_SPEEDS = [
  { daysPerSecond: 7, label: '1 week a second' },
  { daysPerSecond: 14, label: '2 weeks a second' },
  { daysPerSecond: 30, label: '1 month a second' },
  { daysPerSecond: 90, label: '3 months a second' },
] as const;

/** The slowest speed that shows it all in a quarter of a minute. */
export function timelapseSpeed(totalDays: number): number {
  return (TIMELAPSE_SPEEDS.find((speed) => totalDays / speed.daysPerSecond <= 15) ?? TIMELAPSE_SPEEDS[TIMELAPSE_SPEEDS.length - 1]).daysPerSecond;
}

/** Days since the first photo, for each. `days` is oldest first. */
export function timelapseOffsets(days: readonly string[]): number[] {
  return days.map((day) => diffDays(days[0], day));
}

/** Which photo is on screen at `position` days: the last one taken by then. */
export function timelapseFrame(offsets: readonly number[], position: number): number {
  let frame = 0;
  while (frame + 1 < offsets.length && offsets[frame + 1] <= position) frame++;
  return frame;
}

/**
 * Which photos to load when there are more than a phone can hold: the first, the last, and between
 * them ones at least so many days apart. The first photo after a long gap is always kept, so a change
 * shows on its own day. `days` is oldest first; answers indexes.
 */
export function timelapsePick(days: readonly string[], max: number): number[] {
  const offsets = timelapseOffsets(days);
  const last = days.length - 1;
  for (let gap = 0; ; gap++) {
    const kept: number[] = [];
    offsets.forEach((offset, index) => {
      const previous = kept[kept.length - 1];
      if (previous === undefined || index === last || offset - offsets[previous] >= gap) kept.push(index);
    });
    if (kept.length <= Math.max(2, max)) return kept;
  }
}
