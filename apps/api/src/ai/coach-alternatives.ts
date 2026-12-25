import { PLAN_LIMITS, type AiTrainingPlanCard, type ExerciseListItem, type PlanTarget } from '@life-portal/shared-types';
import { proposedTargets } from './coach-targets';

/**
 * LP-522: a plan exercise's alternatives (spec 056) as the coach writes them. Pure: what the model
 * sent, the plan as it is, and what the card then shows. The card always says the outcome, so Save
 * does what the person saw.
 */
type CardExercise = AiTrainingPlanCard['plan']['workouts'][number]['exercises'][number];
type Alternative = NonNullable<CardExercise['alternatives']>[number];
type Known = Pick<ExerciseListItem, 'id' | 'name' | 'measure'>;

/** The part of a saved plan exercise this reads. */
export interface SlotNow {
  id: string;
  exerciseId: string;
  exercise: { name: string; measure: ExerciseListItem['measure'] };
  targets: PlanTarget[];
  superset?: string;
  alternatives?: { exerciseId: string; exercise: { name: string }; targets?: PlanTarget[]; restSeconds?: number }[];
  rotation?: 'rotate' | 'pick';
}

/**
 * The exercise of the workout as it is that this one continues: the same exercise or, when that
 * place now holds another, the one it took the place of (gone from the workout, while the new one was
 * not in it).
 */
export function slotBefore<T extends { exerciseId: string }>(before: readonly T[], after: readonly string[], at: number): { same?: T; replaced?: T } {
  const id = after[at];
  // The nth time an exercise appears continues its nth place.
  const nth = after.slice(0, at).filter((each) => each === id).length;
  const same = before.filter((each) => each.exerciseId === id)[nth];
  if (same) return { same };
  const there = before[at];
  return there && !after.includes(there.exerciseId) && !before.some((each) => each.exerciseId === id) ? { replaced: there } : {};
}

const withoutWeight = (targets: readonly PlanTarget[]): PlanTarget[] =>
  targets.map((target) => {
    const copy = { ...target };
    delete copy.weightGrams;
    delete copy.assistGrams;
    return copy;
  });

/** The alternatives the plan has now, as the card keeps them; none for a slot without. */
export function keptAlternatives(slot: SlotNow | undefined): Pick<CardExercise, 'alternatives' | 'rotation'> {
  if (!slot?.alternatives?.length) return {};
  return {
    alternatives: slot.alternatives.map((alt) => ({
      exerciseId: alt.exerciseId,
      name: alt.exercise.name,
      ...(alt.targets?.length ? { targets: alt.targets } : {}),
      ...(alt.restSeconds != null ? { restSeconds: alt.restSeconds } : {}),
    })),
    rotation: slot.rotation ?? 'rotate',
  };
}

export function coachAlternatives(input: {
  /** The model's fields for this exercise: `alternatives` and `rotation`. */
  entry: { alternatives?: unknown; rotation?: unknown };
  main: Known & { targets: PlanTarget[] };
  known: ReadonlyMap<string, Known>;
  same?: SlotNow;
  replaced?: SlotNow;
  problems: string[];
}): Pick<CardExercise, 'alternatives' | 'rotation'> {
  const { entry, main, known, same, replaced, problems } = input;
  const slot = same ?? replaced;
  const rotation = entry.rotation === 'rotate' || entry.rotation === 'pick' ? entry.rotation : (slot?.rotation ?? 'rotate');
  const kept = keptAlternatives(slot).alternatives ?? [];

  if (!Array.isArray(entry.alternatives)) {
    // Left out: they stay. Under another exercise, those that shared the old one's sets keep them,
    // for the new one's (its weight, its measure) are not theirs.
    const stay = same ? kept : kept.filter((alt) => alt.exerciseId !== main.id).map((alt) => ({ ...alt, targets: alt.targets ?? replaced!.targets }));
    return stay.length ? { alternatives: stay, rotation } : {};
  }

  const alternatives: Alternative[] = [];
  const seen = new Set([main.id]);
  for (const raw of entry.alternatives as { ref?: unknown; sets?: unknown; reps?: unknown; repsMax?: unknown; seconds?: unknown; weightKg?: unknown; restSeconds?: unknown }[]) {
    const ref = String(raw?.ref ?? '');
    const exercise = ref.startsWith('ex:') ? known.get(ref.slice(3)) : undefined;
    if (!exercise) {
      problems.push(`alternative ${ref || '(empty)'}: use a ref from search_exercises`);
      continue;
    }
    if (seen.has(exercise.id)) continue;
    if (alternatives.length >= PLAN_LIMITS.alternatives) {
      problems.push(`${exercise.name}: an exercise has at most ${PLAN_LIMITS.alternatives} alternatives`);
      continue;
    }
    seen.add(exercise.id);
    const figure = (value: unknown) => (Number.isFinite(Number(value)) ? Number(value) : 0);
    const said = { sets: figure(raw.sets), reps: figure(raw.reps), repsMax: figure(raw.repsMax), seconds: figure(raw.seconds), weightKg: figure(raw.weightKg) };
    const rest = Math.round(figure(raw.restSeconds));
    const now = kept.find((alt) => alt.exerciseId === exercise.id);
    const own = Object.values(said).some((value) => value > 0);
    let targets: PlanTarget[] | undefined;
    if (own) targets = proposedTargets({ ...said, sets: said.sets || main.targets.length }, exercise.measure);
    else if (now) targets = now.targets ?? (same ? undefined : replaced?.targets);
    else if (exercise.measure !== main.measure) targets = proposedTargets({ ...said, sets: main.targets.length }, exercise.measure);
    // The same sets and reps, but never the other exercise's weight.
    else if (main.targets.some((target) => target.weightGrams != null || target.assistGrams != null)) targets = withoutWeight(main.targets);
    const restSeconds = rest > 0 ? Math.min(PLAN_LIMITS.restMax, rest) : now?.restSeconds;
    alternatives.push({ exerciseId: exercise.id, name: exercise.name, ...(targets?.length ? { targets } : {}), ...(restSeconds != null ? { restSeconds } : {}) });
  }
  if (alternatives.length) return { alternatives, rotation };
  // Every one it named was unusable: what is there stays rather than being wiped by a mistake.
  if (entry.alternatives.length) return coachAlternatives({ ...input, entry: { rotation: entry.rotation }, problems: [] });
  return kept.length ? { alternatives: [] } : {};
}

/** What Save sends for them: the card's; a card from before LP-522 has none and leaves the plan's. */
export function savedAlternatives(exercise: CardExercise, slot?: SlotNow): Pick<CardExercise, 'rotation'> & { alternatives?: { exerciseId: string; targets?: PlanTarget[]; restSeconds?: number }[] } {
  const chosen = exercise.alternatives ? exercise : keptAlternatives(slot);
  if (!chosen.alternatives?.length) return {};
  return {
    alternatives: chosen.alternatives.map((alt) => ({
      exerciseId: alt.exerciseId,
      ...(alt.targets ? { targets: alt.targets } : {}),
      ...(alt.restSeconds != null ? { restSeconds: alt.restSeconds } : {}),
    })),
    rotation: chosen.rotation ?? 'rotate',
  };
}
