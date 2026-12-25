import type { ExerciseListItem, PlanTarget } from '@life-portal/shared-types';

/** The targets of one proposed exercise, the way the plan editor stores them. Pure. */
export function proposedTargets(input: { sets: number; reps: number; repsMax: number; seconds: number; weightKg: number }, measure: ExerciseListItem['measure']): PlanTarget[] {
  const sets = Math.min(10, Math.max(1, Math.round(input.sets) || 3));
  const reps = Math.max(0, Math.round(input.reps) || 0);
  const repsMax = Math.round(input.repsMax) > reps ? Math.round(input.repsMax) : 0;
  const seconds = Math.max(0, Math.round(input.seconds) || 0);
  const weightGrams = input.weightKg > 0 ? Math.round(input.weightKg * 1000) : 0;
  const one: PlanTarget = { type: 'working' };
  if (measure === 'duration' || measure === 'distance_duration') one.durationSeconds = seconds || 30;
  else {
    one.reps = reps || 8;
    if (repsMax) one.repsMax = repsMax;
    if (measure === 'weight_reps' && weightGrams) one.weightGrams = weightGrams;
  }
  return Array.from({ length: sets }, () => ({ ...one }));
}
