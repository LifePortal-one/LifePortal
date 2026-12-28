import type { Measure, PlanInput, PlanTarget } from '@life-portal/shared-types';
import {
  describeTarget,
  openTargets,
  planProgress,
  workoutAfterSkip,
  prefillFor,
  planUses,
  planUseText,
  recentPlanIds,
  startingRowCount,
  startingSet,
  validatePlan,
  validatePlanTarget,
} from './training-plans';

const working = (extra: Partial<PlanTarget> = {}): PlanTarget => ({ type: 'working', ...extra });

describe('validatePlanTarget', () => {
  it.each<[Measure, Partial<PlanTarget>]>([
    ['weight_reps', { reps: 8 }],
    ['weight_reps', { reps: 6, repsMax: 8, weightGrams: 60_000 }],
    ['bodyweight_reps', { reps: 10, weightGrams: 10_000 }],
    ['assisted_reps', { reps: 8, assistGrams: 20_000 }],
    ['assisted_reps', { reps: 8 }],
    ['duration', { durationSeconds: 45 }],
    ['duration', { durationSeconds: 60, weightGrams: 20_000 }],
    ['distance_duration', { distanceMeters: 1000 }],
    ['distance_duration', { durationSeconds: 600 }],
    ['distance_duration', { distanceMeters: 1000, durationSeconds: 300 }],
  ])('accepts %s %j', (measure, target) => {
    expect(validatePlanTarget(measure, working(target))).toBeNull();
  });

  it.each<[Measure, Partial<PlanTarget>, string]>([
    ['weight_reps', {}, 'Reps are required.'],
    ['bodyweight_reps', { weightGrams: 5000 }, 'Reps are required.'],
    ['assisted_reps', {}, 'Reps are required.'],
    ['duration', {}, 'Time is required.'],
    ['distance_duration', {}, 'A distance or a time is required.'],
    ['weight_reps', { reps: 8, assistGrams: 1000 }, 'Assistance does not apply to this exercise.'],
    ['duration', { durationSeconds: 30, reps: 5 }, 'Reps does not apply to this exercise.'],
    ['assisted_reps', { reps: 8, weightGrams: 1000 }, 'Weight does not apply to this exercise.'],
    ['weight_reps', { reps: 0 }, 'Reps must be between 1 and 1000.'],
    ['weight_reps', { reps: 8.5 }, 'Reps must be a whole number.'],
  ])('refuses %s %j', (measure, target, message) => {
    expect(validatePlanTarget(measure, working(target))).toBe(message);
  });

  it('checks a rep range', () => {
    expect(validatePlanTarget('weight_reps', working({ reps: 8, repsMax: 8 }))).toMatch(/above its lower end/);
    expect(validatePlanTarget('weight_reps', working({ reps: 12, repsMax: 10 }))).toMatch(/above its lower end/);
    expect(validatePlanTarget('duration', working({ durationSeconds: 30, repsMax: 10 }))).toMatch(/lower end/);
    expect(validatePlanTarget('weight_reps', working({ reps: 8, repsMax: 9.5 }))).toMatch(/whole number/);
  });

  it('accepts warm-ups and refuses other set types', () => {
    expect(validatePlanTarget('weight_reps', { type: 'warmup', reps: 10 })).toBeNull();
    expect(validatePlanTarget('weight_reps', { type: 'drop' as never, reps: 10 })).toMatch(/warm-up or a working/);
  });
});

describe('validatePlan', () => {
  const measures: Record<string, Measure> = { bench: 'weight_reps', plank: 'duration' };
  const measureOf = (id: string) => measures[id];
  const exercise = (targets = 3) => ({
    exerciseId: 'bench',
    restSeconds: 90,
    targets: Array.from({ length: targets }, () => working({ reps: 8 })),
  });
  const plan = (workouts: number, exercises = 1, targets = 3): PlanInput => ({
    name: 'Plan',
    workouts: Array.from({ length: workouts }, (_, i) => ({
      name: `W${i}`,
      exercises: Array.from({ length: exercises }, () => exercise(targets)),
    })),
  });
  const paths = (input: PlanInput) => validatePlan(input, measureOf).map((p) => p.path);

  it('spec 056: alternatives are distinct, available, at most 3, and bring own sets for another measure', () => {
    const withAlternatives = (alternatives: NonNullable<PlanInput['workouts'][number]['exercises'][number]['alternatives']>, rotation?: string): PlanInput => ({
      name: 'Plan',
      workouts: [{ name: 'Push', exercises: [{ ...exercise(), alternatives, ...(rotation ? { rotation: rotation as 'rotate' } : {}) }] }],
    });
    measures['press'] = 'weight_reps';
    measures['incline'] = 'weight_reps';
    measures['fly'] = 'weight_reps';
    expect(paths(withAlternatives([{ exerciseId: 'press' }]))).toEqual([]);
    expect(paths(withAlternatives([{ exerciseId: 'press' }], 'pick'))).toEqual([]);
    expect(paths(withAlternatives([{ exerciseId: 'press' }], 'sometimes'))).toEqual(['workouts.0.exercises.0.rotation']);
    expect(paths(withAlternatives([{ exerciseId: 'bench' }]))).toEqual(['workouts.0.exercises.0.alternatives.0.exerciseId']);
    expect(paths(withAlternatives([{ exerciseId: 'press' }, { exerciseId: 'press' }]))).toEqual(['workouts.0.exercises.0.alternatives.1.exerciseId']);
    expect(paths(withAlternatives([{ exerciseId: 'gone' }]))).toEqual(['workouts.0.exercises.0.alternatives.0.exerciseId']);
    expect(paths(withAlternatives([{ exerciseId: 'press' }, { exerciseId: 'incline' }, { exerciseId: 'fly' }, { exerciseId: 'plank', targets: [working({ durationSeconds: 30 })] }]))).toEqual([
      'workouts.0.exercises.0.alternatives',
    ]);
    // A plank (time) cannot use the bench's reps: it needs its own, and they are checked as a plank's.
    expect(paths(withAlternatives([{ exerciseId: 'plank' }]))).toEqual(['workouts.0.exercises.0.alternatives.0.targets']);
    expect(paths(withAlternatives([{ exerciseId: 'plank', targets: [working({ reps: 8 })] }]))).toEqual(['workouts.0.exercises.0.alternatives.0.targets.0']);
    expect(paths(withAlternatives([{ exerciseId: 'plank', targets: [working({ durationSeconds: 45 })] }]))).toEqual([]);
  });

  it('allows an empty plan and empty workouts while building', () => {
    expect(paths(plan(0))).toEqual([]);
    expect(paths(plan(2, 0))).toEqual([]);
  });

  it('enforces the workout, exercise and target counts', () => {
    expect(paths(plan(14))).toEqual([]);
    expect(paths(plan(15))).toEqual(['workouts']);
    expect(paths(plan(1, 30))).toEqual([]);
    expect(paths(plan(1, 31))).toEqual(['workouts.0.exercises']);
    expect(paths(plan(1, 1, 20))).toEqual([]);
    expect(paths(plan(1, 1, 21))).toEqual(['workouts.0.exercises.0.targets']);
    expect(paths(plan(1, 1, 0))).toEqual(['workouts.0.exercises.0.targets']);
  });

  it('checks names, description, rest, note and exercise ids', () => {
    const input = plan(1);
    input.name = ' ';
    input.description = 'x'.repeat(1001);
    input.workouts[0].name = 'y'.repeat(81);
    input.workouts[0].exercises[0].restSeconds = 901;
    input.workouts[0].exercises[0].note = 'z'.repeat(201);
    input.workouts[0].exercises.push({ exerciseId: 'nope', targets: [working({ reps: 5 })] });
    expect(paths(input)).toEqual([
      'name',
      'description',
      'workouts.0.name',
      'workouts.0.exercises.0.restSeconds',
      'workouts.0.exercises.0.note',
      'workouts.0.exercises.1.exerciseId',
    ]);
    const fine = plan(1);
    fine.workouts[0].exercises[0].restSeconds = 900;
    fine.name = 'n'.repeat(80);
    expect(paths(fine)).toEqual([]);
  });

  it('checks each target against its own exercise', () => {
    const input = plan(1);
    input.workouts[0].exercises.push({ exerciseId: 'plank', targets: [working({ reps: 10 })] });
    expect(validatePlan(input, measureOf)).toEqual([
      { path: 'workouts.0.exercises.1.targets.0', message: 'Reps does not apply to this exercise.' },
    ]);
  });
});

describe('describeTarget', () => {
  it('describes each measure', () => {
    expect(describeTarget('weight_reps', working({ reps: 8, repsMax: 12 }))).toBe('8–12 reps');
    expect(describeTarget('weight_reps', working({ reps: 5, weightGrams: 60_000 }))).toBe('60 kg × 5');
    expect(describeTarget('bodyweight_reps', working({ reps: 8, weightGrams: 10_000 }))).toBe('+10 kg × 8');
    expect(describeTarget('bodyweight_reps', working({ reps: 8, assistGrams: 15_000 }))).toBe('−15 kg × 8');
    expect(describeTarget('bodyweight_reps', working({ reps: 8, weightGrams: 0 }))).toBe('8 reps');
    expect(describeTarget('assisted_reps', working({ reps: 6, repsMax: 8, assistGrams: 20_000 }))).toBe('−20 kg × 6–8');
    expect(describeTarget('duration', working({ durationSeconds: 45 }))).toBe('0:45');
    expect(describeTarget('distance_duration', working({ distanceMeters: 1000, durationSeconds: 300 }))).toBe('1 km in 5:00');
    expect(describeTarget('distance_duration', working({ distanceMeters: 400 }))).toBe('400 m');
    expect(describeTarget('weight_reps', { type: 'warmup', reps: 10 })).toBe('Warm-up 10 reps');
  });

  it('says one rep in the singular (LP-233)', () => {
    expect(describeTarget('weight_reps', working({ reps: 1 }))).toBe('1 rep');
    expect(describeTarget('assisted_reps', working({ reps: 1 }))).toBe('1 rep');
    expect(describeTarget('weight_reps', working({ reps: 1, repsMax: 3 }))).toBe('1–3 reps');
  });

  it('uses the display unit', () => {
    expect(describeTarget('weight_reps', working({ reps: 5, weightGrams: 102_058 }), 'lb')).toBe('225 lb × 5');
  });
});

describe('openTargets', () => {
  const planned = { targets: [working({ reps: 8 }), working({ reps: 8 }), working({ reps: 6 })] };

  it('uses targets up in order as sets are logged', () => {
    expect(openTargets(planned, 0)).toHaveLength(3);
    expect(openTargets(planned, 1)).toEqual([working({ reps: 8 }), working({ reps: 6 })]);
    expect(openTargets(planned, 3)).toEqual([]);
    expect(openTargets(planned, 5)).toEqual([]);
  });

  it('suggests nothing when skipped or not from a plan', () => {
    expect(openTargets(planned, 0, true)).toEqual([]);
    expect(openTargets(undefined, 0)).toEqual([]);
  });
});

describe('prefillFor', () => {
  const target = working({ reps: 8, repsMax: 12 });

  it('takes the same-position set from last time', () => {
    const previous = [{ reps: 10, weightGrams: 60_000 }, { reps: 9, weightGrams: 62_500 }];
    expect(prefillFor('weight_reps', target, previous, 1)).toEqual({
      type: 'working',
      values: { reps: 9, weightGrams: 62_500 },
      source: 'last_time',
    });
  });

  it('repeats last time’s last set when it had fewer sets', () => {
    const previous = [{ reps: 10, weightGrams: 60_000 }];
    expect(prefillFor('weight_reps', target, previous, 3).values).toEqual({ reps: 10, weightGrams: 60_000 });
  });

  it('falls back to the target: low end of a range, weight left empty', () => {
    expect(prefillFor('weight_reps', target, [], 0)).toEqual({ type: 'working', values: { reps: 8 }, source: 'plan' });
    expect(prefillFor('weight_reps', target, undefined, 0).values).toEqual({ reps: 8 });
  });

  it('uses planned weight, time and the target’s set type', () => {
    expect(prefillFor('weight_reps', { type: 'warmup', reps: 10, weightGrams: 40_000 }, [], 0)).toEqual({
      type: 'warmup',
      values: { reps: 10, weightGrams: 40_000 },
      source: 'plan',
    });
    expect(prefillFor('duration', working({ durationSeconds: 45 }), [], 0).values).toEqual({ durationSeconds: 45 });
  });

  it('keeps only fields the measure allows', () => {
    const previous = [{ reps: 10, weightGrams: 5000, assistGrams: 9000 }];
    expect(prefillFor('assisted_reps', working({ reps: 8 }), previous, 0).values).toEqual({ reps: 10, assistGrams: 9000 });
  });
});

describe('workoutAfterSkip (LP-556)', () => {
  it('goes to the next workout and wraps, and has none to go to in a plan of one', () => {
    expect(workoutAfterSkip(['a', 'b', 'c'], 'a')).toBe('b');
    expect(workoutAfterSkip(['a', 'b', 'c'], 'c')).toBe('a');
    expect(workoutAfterSkip(['a'], 'a')).toBeUndefined();
    expect(workoutAfterSkip(['a', 'b'], 'gone')).toBeUndefined();
  });
});

describe('planProgress', () => {
  const ids = ['a', 'b', 'c'];
  const session = (planWorkoutId: string, day: string, startedAt = 0, planId = 'p') => ({ planId, planWorkoutId, day, startedAt });

  it('suggests the first workout when none was done', () => {
    expect(planProgress(ids, [])).toEqual({ lastDoneDay: {}, nextWorkoutId: 'a' });
    expect(planProgress([], [])).toEqual({ lastDoneDay: {} });
  });

  it('suggests the one after the most recent, by day then start time, and wraps', () => {
    expect(planProgress(ids, [session('a', '2026-11-01'), session('b', '2026-11-03')])).toEqual({
      lastDoneDay: { a: '2026-11-01', b: '2026-11-03' },
      nextWorkoutId: 'c',
    });
    expect(planProgress(ids, [session('b', '2026-11-03', 2), session('c', '2026-11-03', 1)]).nextWorkoutId).toBe('c');
    expect(planProgress(ids, [session('c', '2026-11-05')]).nextWorkoutId).toBe('a');
  });

  it('keeps the latest day for a workout done twice', () => {
    expect(planProgress(ids, [session('a', '2026-11-01'), session('a', '2026-11-08')]).lastDoneDay).toEqual({ a: '2026-11-08' });
  });

  it('keeps a chosen next workout until the plan is trained again (LP-521)', () => {
    const done = [session('a', '2026-11-01', 100)];
    expect(planProgress(ids, done, { workoutId: 'a', at: 200 }).nextWorkoutId).toBe('a');
    expect(planProgress(ids, [], { workoutId: 'c', at: 200 }).nextWorkoutId).toBe('c');
    // Trained since: the order carries on from what was done, whichever workout it was.
    expect(planProgress(ids, [...done, session('c', '2026-11-02', 300)], { workoutId: 'c', at: 200 }).nextWorkoutId).toBe('a');
    // Taken out of the plan: it no longer counts.
    expect(planProgress(ids, done, { workoutId: 'gone', at: 200 }).nextWorkoutId).toBe('b');
  });

  it('passes over sessions for workouts no longer in the plan', () => {
    expect(planProgress(ids, [session('gone', '2026-11-09')])).toEqual({ lastDoneDay: {}, nextWorkoutId: 'a' });
    expect(planProgress(ids, [session('a', '2026-11-01'), session('gone', '2026-11-09')]).nextWorkoutId).toBe('b');
  });
});

describe('recentPlanIds', () => {
  const session = (planId: string, day: string, startedAt = 0) => ({ planId, planWorkoutId: 'w', day, startedAt });

  it('lists plans used in the last 28 days, newest first, once each, at most three', () => {
    const sessions = [
      session('old', '2026-10-15'),
      session('edge', '2026-10-16'),
      session('p1', '2026-11-10'),
      session('p2', '2026-11-11'),
      session('p1', '2026-11-12'),
    ];
    expect(recentPlanIds(sessions, '2026-11-12')).toEqual(['p1', 'p2', 'edge']);
    expect(recentPlanIds(sessions, '2026-11-12', 28, 2)).toEqual(['p1', 'p2']);
    expect(recentPlanIds([], '2026-11-12')).toEqual([]);
  });
});

describe('validatePlan: supersets (spec 025)', () => {
  const plan = (superset?: string): PlanInput => ({
    name: 'P',
    workouts: [{ name: 'A', exercises: [{ exerciseId: 'e', ...(superset !== undefined ? { superset } : {}), targets: [working({ reps: 8 })] }] }],
  });
  it('accepts a short url-safe key and no key', () => {
    expect(validatePlan(plan('ab_1-2'), () => 'weight_reps')).toEqual([]);
    expect(validatePlan(plan(), () => 'weight_reps')).toEqual([]);
  });
  it('refuses any other key, naming the field', () => {
    expect(validatePlan(plan('a b'), () => 'weight_reps').map((p) => p.path)).toEqual(['workouts.0.exercises.0.superset']);
  });
});

describe('validatePlanTarget: body weight with a signed load (#5)', () => {
  it('takes added weight or assistance on a body-weight exercise, not both', () => {
    expect(validatePlanTarget('bodyweight_reps', working({ reps: 5, weightGrams: 20_000 }))).toBeNull();
    expect(validatePlanTarget('bodyweight_reps', working({ reps: 5, assistGrams: 20_000 }))).toBeNull();
    expect(validatePlanTarget('bodyweight_reps', working({ reps: 5, weightGrams: 20_000, assistGrams: 10_000 }))).toBe(
      'Use added weight or assistance, not both.',
    );
  });
});

describe('starting a workout from last time (#32)', () => {
  // The issue's example: the plan says 3 × 12 at 80 kg, last time was 85 × 10, 85 × 9, 80 × 11.
  const plan = [0, 1, 2].map(() => working({ reps: 12, weightGrams: 80_000 }));
  const lastTime = [
    { type: 'working' as const, reps: 10, weightGrams: 85_000 },
    { type: 'working' as const, reps: 9, weightGrams: 85_000 },
    { type: 'working' as const, reps: 11, weightGrams: 80_000 },
  ];

  it('starts with last time’s sets, not the plan’s', () => {
    expect(startingRowCount(lastTime, plan)).toBe(3);
    expect([0, 1, 2].map((position) => startingSet('weight_reps', position, lastTime, plan[position])?.values)).toEqual([
      { reps: 10, weightGrams: 85_000 },
      { reps: 9, weightGrams: 85_000 },
      { reps: 11, weightGrams: 80_000 },
    ]);
    expect(startingSet('weight_reps', 0, lastTime, plan[0])?.source).toBe('last_time');
  });

  it('takes last time’s set count even when the plan has more or fewer', () => {
    expect(startingRowCount(lastTime.slice(0, 2), plan)).toBe(2);
    expect(startingRowCount([...lastTime, ...lastTime], plan)).toBe(6);
    // A row the plan has but last time did not starts empty; the table carries the row above.
    expect(startingSet('weight_reps', 2, lastTime.slice(0, 2), plan[2])).toBeUndefined();
  });

  it('carries the set type over from last time, warm-ups included', () => {
    const withWarmup = [{ type: 'warmup' as const, reps: 12, weightGrams: 40_000 }, ...lastTime];
    expect(startingSet('weight_reps', 0, withWarmup, working({ reps: 5 }))).toEqual({
      type: 'warmup',
      values: { reps: 12, weightGrams: 40_000 },
      source: 'last_time',
    });
  });

  it('uses the plan only when there is no history', () => {
    expect(startingRowCount(undefined, plan)).toBe(3);
    expect(startingRowCount([], plan)).toBe(3);
    expect(startingSet('weight_reps', 1, [], plan[1])).toEqual({ type: 'working', values: { reps: 12, weightGrams: 80_000 }, source: 'plan' });
  });

  it('starts one empty row with neither', () => {
    expect(startingRowCount(undefined, undefined)).toBe(1);
    expect(startingSet('weight_reps', 0, undefined, undefined)).toBeUndefined();
  });

  it('copies only what the exercise measures', () => {
    const plank = [{ type: 'working' as const, durationSeconds: 60, reps: 3, weightGrams: 10_000 }];
    expect(startingSet('duration', 0, plank, undefined)?.values).toEqual({ durationSeconds: 60, weightGrams: 10_000 });
    const pullUps = [{ type: 'working' as const, reps: 8, assistGrams: 20_000 }];
    expect(startingSet('bodyweight_reps', 0, pullUps, undefined)?.values).toEqual({ reps: 8, assistGrams: 20_000 });
    const run = [{ type: 'working' as const, distanceMeters: 5_000, durationSeconds: 1_500 }];
    expect(startingSet('distance_duration', 0, run, undefined)?.values).toEqual({ distanceMeters: 5_000, durationSeconds: 1_500 });
  });
});

describe('planUses (LP-530)', () => {
  const session = (planId: string, day: string) => ({ planId, planWorkoutId: 'w', day, startedAt: 0 });

  it('joins workouts into periods, newest first, and ends one after a long break', () => {
    const sessions = [session('p', '2026-11-20'), session('p', '2026-09-01'), session('p', '2026-09-29'), session('p', '2026-11-18')];
    expect(planUses('p', sessions)).toEqual([
      { from: '2026-11-18', to: '2026-11-20', workouts: 2 },
      { from: '2026-09-01', to: '2026-09-29', workouts: 2 },
    ]);
    expect(planUses('other', sessions)).toEqual([]);
  });

  it('ends a period when another plan was trained for more than two weeks, not for a one-off', () => {
    const switched = [session('p', '2026-11-01'), session('q', '2026-11-05'), session('p', '2026-11-16')];
    expect(planUses('p', switched)).toHaveLength(2);
    expect(planUses('p', [session('p', '2026-11-01'), session('q', '2026-11-05'), session('p', '2026-11-15')])).toHaveLength(1);
    expect(planUses('p', [session('p', '2026-11-01'), session('p', '2026-11-16')])).toHaveLength(1);
  });

  it('says how long, up to today only for the current plan still in use', () => {
    const use = { from: '2026-11-03', to: '2026-12-22', workouts: 21 };
    expect(planUseText(use, '2026-12-26')).toBe('3 Nov 2026 – 22 Dec 2026 · 7 weeks · 21 workouts');
    expect(planUseText(use, '2026-12-28', true)).toBe('Since 3 Nov 2026 · 8 weeks · 21 workouts');
    expect(planUseText(use, '2027-03-01', true)).toBe('3 Nov 2026 – 22 Dec 2026 · 7 weeks · 21 workouts');
    expect(planUseText({ from: '2026-11-03', to: '2026-11-03', workouts: 1 }, '2026-12-26')).toBe('3 Nov 2026 · 1 day · 1 workout');
  });
});
