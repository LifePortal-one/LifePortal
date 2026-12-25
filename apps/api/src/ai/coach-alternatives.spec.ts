import type { PlanTarget } from '@life-portal/shared-types';
import { coachAlternatives, savedAlternatives, slotBefore, type SlotNow } from './coach-alternatives';

const reps = (weightGrams?: number): PlanTarget[] => [1, 2].map(() => ({ type: 'working', reps: 8, ...(weightGrams ? { weightGrams } : {}) }));
const known = new Map((['bench', 'machine', 'dumbbell', 'cable', 'dip'] as const).map((id) => [id as string, { id, name: id, measure: 'weight_reps' as const }]));
const plank = { id: 'plank', name: 'plank', measure: 'duration' as const };
const all = new Map<string, { id: string; name: string; measure: 'weight_reps' | 'duration' }>([...known, ['plank', plank]]);
const bench: SlotNow = {
  id: 'slot-1',
  exerciseId: 'bench',
  exercise: { name: 'bench', measure: 'weight_reps' },
  targets: reps(60_000),
  alternatives: [{ exerciseId: 'dumbbell', exercise: { name: 'dumbbell' } }, { exerciseId: 'machine', exercise: { name: 'machine' }, targets: reps(40_000), restSeconds: 60 }],
  rotation: 'pick',
};
const run = (entry: object, at: { same?: SlotNow; replaced?: SlotNow } = {}, id = 'bench', targets = reps()) => {
  const problems: string[] = [];
  return { ...coachAlternatives({ entry, main: { ...all.get(id)!, targets }, known: all, ...at, problems }), problems };
};

describe('the alternatives of a coach’s plan (LP-522)', () => {
  it('finds the exercise a place continues', () => {
    const before = ['a', 'b', 'a'].map((exerciseId, n) => ({ exerciseId, n }));
    expect(slotBefore(before, ['a', 'b', 'a'], 2)).toEqual({ same: before[2] });
    expect(slotBefore(before, ['a', 'c', 'a'], 1)).toEqual({ replaced: before[1] });
    // Only moved, or a new place: nothing was replaced.
    expect(slotBefore(before, ['b', 'a', 'a', 'c'], 0)).toEqual({ same: before[1] });
    expect(slotBefore(before, ['c', 'b', 'a'], 0)).toEqual({});
    expect(slotBefore(before, ['a', 'b', 'a', 'c'], 3)).toEqual({});
  });

  it('keeps them when left out, under a swapped exercise too', () => {
    expect(run({}, { same: bench })).toEqual({ alternatives: [{ exerciseId: 'dumbbell', name: 'dumbbell' }, { exerciseId: 'machine', name: 'machine', targets: reps(40_000), restSeconds: 60 }], rotation: 'pick', problems: [] });
    // The machine takes the bench's place: it leaves the list, and the dumbbells keep the sets they shared.
    expect(run({}, { replaced: bench }, 'machine')).toEqual({ alternatives: [{ exerciseId: 'dumbbell', name: 'dumbbell', targets: reps(60_000) }], rotation: 'pick', problems: [] });
    expect(run({ rotation: 'rotate' }, { same: bench }).rotation).toBe('rotate');
    expect(run({})).toEqual({ problems: [] });
  });

  it('takes the list as given: own sets, never another exercise’s weight, at most three', () => {
    const made = run({ alternatives: [{ ref: 'ex:cable', sets: 3, reps: 12 }, { ref: 'ex:dip' }, { ref: 'ex:plank' }, { ref: 'ex:dumbbell' }, { ref: 'ex:bench' }, { ref: 'ex:cable' }] }, {}, 'bench', reps(60_000));
    expect(made.rotation).toBe('rotate');
    expect(made.alternatives!.map((alt) => [alt.exerciseId, alt.targets?.length, alt.targets?.[0]])).toEqual([
      ['cable', 3, { type: 'working', reps: 12 }],
      ['dip', 2, { type: 'working', reps: 8 }],
      ['plank', 2, { type: 'working', durationSeconds: 30 }],
    ]);
    expect(made.problems).toEqual(['dumbbell: an exercise has at most 3 alternatives']);
    // One already there keeps its own sets and rest.
    expect(run({ alternatives: [{ ref: 'ex:machine' }] }, { same: bench }).alternatives).toEqual([{ exerciseId: 'machine', name: 'machine', targets: reps(40_000), restSeconds: 60 }]);
  });

  it('removes them on an empty list, never because of a wrong ref', () => {
    expect(run({ alternatives: [] }, { same: bench })).toEqual({ alternatives: [], problems: [] });
    expect(run({ alternatives: [] })).toEqual({ problems: [] });
    const wrong = run({ alternatives: [{ ref: 'dumbbells' }] }, { same: bench });
    expect(wrong.alternatives).toHaveLength(2);
    expect(wrong.problems).toEqual(['alternative dumbbells: use a ref from search_exercises']);
  });

  it('saves what the card shows; an older card leaves the plan’s', () => {
    const card = { exerciseId: 'bench', name: 'bench', targets: reps() };
    expect(savedAlternatives({ ...card, alternatives: [] }, bench)).toEqual({});
    expect(savedAlternatives({ ...card, alternatives: [{ exerciseId: 'dip', name: 'dip' }], rotation: 'rotate' }, bench)).toEqual({ alternatives: [{ exerciseId: 'dip' }], rotation: 'rotate' });
    expect(savedAlternatives(card, bench)).toMatchObject({ alternatives: [{ exerciseId: 'dumbbell' }, { exerciseId: 'machine' }], rotation: 'pick' });
  });
});
