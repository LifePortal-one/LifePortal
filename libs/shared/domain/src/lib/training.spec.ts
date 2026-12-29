import {
  CATALOGUE_EQUIPMENT_SUFFIX,
  mergeExternalWorkouts,
  portalTrainingWeek,
  trainingStreak,
  trainingStreakWithImports,
  trainingWeekStreak,
  catalogueName,
  matchesExerciseSearch,
  legacyMachineCase,
  weekSummary,
  bestOneRepMax,
  bestSetOf,
  bodyWeightOn,
  effectiveLoadGrams,
  estimateOneRepMax,
  oneRepMaxFor,
  paceSecondsPerKm,
  personalRecords,
  sessionVolumeGrams,
  setVolumeGrams,
  type ProgressSet,
  catalogueEquipment,
  catalogueMeasure,
  catalogueMuscles,
  isStaleSession,
  isValidRpe,
  normaliseSearch,
  sessionDurationSeconds,
  setFieldsFor,
  validateSetValues, isPaused, pausedSeconds, workoutElapsedSeconds } from './training';

describe('setFieldsFor', () => {
  it('requires weight and reps for weighted exercises', () => {
    expect(setFieldsFor('weight_reps')).toEqual({
      allowed: ['reps', 'weightGrams'],
      required: ['reps', 'weightGrams'],
    });
  });

  it('allows added load on bodyweight reps but does not require it', () => {
    const rule = setFieldsFor('bodyweight_reps');
    expect(rule.allowed).toContain('weightGrams');
    expect(rule.required).toEqual(['reps']);
  });

  it('requires assistance on assisted reps and never a weight', () => {
    const rule = setFieldsFor('assisted_reps');
    expect(rule.required).toEqual(['reps', 'assistGrams']);
    expect(rule.allowed).not.toContain('weightGrams');
  });

  it('requires only time for duration, with optional load', () => {
    expect(setFieldsFor('duration')).toEqual({
      allowed: ['durationSeconds', 'weightGrams'],
      required: ['durationSeconds'],
    });
  });

  it('requires distance and time for cardio', () => {
    expect(setFieldsFor('distance_duration').required).toEqual([
      'distanceMeters',
      'durationSeconds',
    ]);
  });
});

describe('validateSetValues', () => {
  it('accepts a complete weighted set', () => {
    expect(validateSetValues('weight_reps', { reps: 8, weightGrams: 80_000 })).toBeNull();
  });

  it('accepts an empty bar (0 g) but not 0 reps', () => {
    expect(validateSetValues('weight_reps', { reps: 5, weightGrams: 0 })).toBeNull();
    expect(validateSetValues('weight_reps', { reps: 0, weightGrams: 20_000 })).toBe(
      'Reps must be between 1 and 1000.',
    );
  });

  it('reports a missing required field', () => {
    expect(validateSetValues('weight_reps', { reps: 8 })).toBe('Weight is required.');
    expect(validateSetValues('distance_duration', { distanceMeters: 2000 })).toBe(
      'Time is required.',
    );
  });

  it('rejects a field the measure does not use', () => {
    expect(validateSetValues('distance_duration', {
      distanceMeters: 2000,
      durationSeconds: 600,
      reps: 3,
    })).toBe('Reps does not apply to this exercise.');
    expect(validateSetValues('assisted_reps', { reps: 8, assistGrams: 20_000, weightGrams: 1 }))
      .toBe('Weight does not apply to this exercise.');
  });

  it('treats null as not given', () => {
    expect(
      validateSetValues('bodyweight_reps', { reps: 10, weightGrams: null as unknown as number }),
    ).toBeNull();
  });

  it('rejects fractions, negatives and implausible values', () => {
    expect(validateSetValues('weight_reps', { reps: 8, weightGrams: 80_000.5 })).toBe(
      'Weight must be a whole number.',
    );
    expect(validateSetValues('weight_reps', { reps: 8, weightGrams: -1 })).toBe(
      'Weight must be between 0 and 1000000.',
    );
    expect(validateSetValues('weight_reps', { reps: 1, weightGrams: 1_000_001 })).toBe(
      'Weight must be between 0 and 1000000.',
    );
    expect(validateSetValues('duration', { durationSeconds: 86_401 })).toBe(
      'Time must be between 1 and 86400.',
    );
  });
});

describe('isValidRpe', () => {
  it('accepts 1–10 in half steps only', () => {
    expect(isValidRpe(1)).toBe(true);
    expect(isValidRpe(8.5)).toBe(true);
    expect(isValidRpe(10)).toBe(true);
    expect(isValidRpe(0.5)).toBe(false);
    expect(isValidRpe(10.5)).toBe(false);
    expect(isValidRpe(7.25)).toBe(false);
  });
});

describe('sessionDurationSeconds', () => {
  const startedAt = '2026-11-12T18:00:00.000Z';

  it('runs to the end when finished', () => {
    expect(
      sessionDurationSeconds({ startedAt, endedAt: '2026-11-12T19:05:30.000Z' }),
    ).toBe(3930);
  });

  it('runs to the last set while open, never to now', () => {
    expect(
      sessionDurationSeconds({ startedAt, lastSetAt: '2026-11-12T18:40:00.000Z' }),
    ).toBe(2400);
    expect(sessionDurationSeconds({ startedAt })).toBe(0);
  });
});

describe('isStaleSession', () => {
  const startedAt = '2026-11-12T08:00:00.000Z';
  const at = (iso: string) => Date.parse(iso);

  it('is stale after 12 hours without activity', () => {
    expect(isStaleSession({ status: 'open', startedAt }, at('2026-11-12T20:00:01.000Z'))).toBe(
      true,
    );
    expect(isStaleSession({ status: 'open', startedAt }, at('2026-11-12T20:00:00.000Z'))).toBe(
      false,
    );
  });

  it('counts from the last set, and never for a finished session', () => {
    expect(
      isStaleSession(
        { status: 'open', startedAt, lastSetAt: '2026-11-12T19:00:00.000Z' },
        at('2026-11-12T22:00:00.000Z'),
      ),
    ).toBe(false);
    expect(
      isStaleSession({ status: 'finished', startedAt }, at('2026-11-20T00:00:00.000Z')),
    ).toBe(false);
  });
});

describe('normaliseSearch', () => {
  it('folds case, accents and punctuation', () => {
    expect(normaliseSearch("Arnold's  Dumbbell-Press")).toBe('arnold s dumbbell press');
    expect(normaliseSearch('Crème Brûlée')).toBe('creme brulee');
  });

  it('keeps non-Latin letters', () => {
    expect(normaliseSearch('ჯდომა!')).toBe('ჯდომა');
  });
});

describe('catalogue mapping', () => {
  it('names the equipment where the dataset name does not, keeping the old name as an alias (#14)', () => {
    expect(catalogueName({ id: 'Leg_Extensions', name: 'Leg Extensions' })).toEqual({ name: 'Leg Extensions (Machine)', aliases: ['Leg Extensions'] });
    // LP-270: a display name wins over the suffix, and the dataset name stays an alias.
    expect(catalogueName({ id: 'Butterfly', name: 'Butterfly' })).toEqual({ name: 'Machine Chest Fly', aliases: ['Butterfly', 'Butterfly (Machine)', 'Pec Deck', 'Machine Fly'] });
    expect(catalogueName({ id: 'Pallof_Press', name: 'Pallof Press ' })).toEqual({ name: 'Pallof Press (Cable)', aliases: ['Pallof Press'] });
    expect(catalogueName({ id: 'Barbell_Squat', name: 'Barbell Squat' })).toEqual({ name: 'Squat', aliases: ['Barbell Squat', 'Back Squat'] });
    expect(catalogueName({ id: 'Front_Squat', name: 'Front Squat' })).toEqual({ name: 'Front Squat', aliases: [] });
    for (const suffix of Object.values(CATALOGUE_EQUIPMENT_SUFFIX)) expect(['Machine', 'Cable']).toContain(suffix);
  });

  it('names the selectorised chest press so "chest press" finds it, keeping the dataset name (#23)', () => {
    expect(catalogueName({ id: 'Machine_Bench_Press', name: 'Machine Bench Press' })).toEqual({
      name: 'Chest Press',
      aliases: ['Machine Bench Press', 'Seated Chest Press (Machine)', 'Machine Chest Press', 'Chest Press Machine', 'Selectorized Chest Press'],
    });
    // The plate-loaded machine stays a separate row, under the name people know it by (LP-562).
    expect(catalogueName({ id: 'Leverage_Chest_Press', name: 'Leverage Chest Press' })).toEqual({
      name: 'Iso-Lateral Chest Press (Plate-Loaded)',
      aliases: ['Leverage Chest Press', 'Iso-Lateral Chest Press', 'Plate-Loaded Chest Press', 'Isolateral Chest Press', 'Iso-Lateral Bench Press', 'Hammer Strength Chest Press', 'Iso-Lateral Chest Press (Machine)'],
    });
    // Its incline, decline and shoulder siblings read the same way, keeping "Leverage" as an alias (LP-563).
    expect(catalogueName({ id: 'Leverage_Incline_Chest_Press', name: 'Leverage Incline Chest Press' })).toEqual({
      name: 'Iso-Lateral Incline Chest Press (Plate-Loaded)',
      aliases: ['Leverage Incline Chest Press', 'Iso-Lateral Incline Chest Press', 'Plate-Loaded Incline Chest Press', 'Hammer Strength Incline Press'],
    });
    for (const id of ['Leverage_Decline_Chest_Press', 'Leverage_Shoulder_Press']) {
      const dataset = id.replace(/_/g, ' ');
      const { name, aliases } = catalogueName({ id, name: dataset });
      expect(name).toBe(`${dataset.replace('Leverage', 'Iso-Lateral')} (Plate-Loaded)`);
      expect(aliases[0]).toBe(dataset);
    }
  });

  it('matches offline search words anywhere in the name or aliases (#23)', () => {
    const machine = 'seated chest press machine | machine bench press | machine chest press';
    for (const query of ['chest press', 'machine chest press', 'seated chest press', 'machine bench press', 'Chest  Press']) {
      expect(matchesExerciseSearch(machine, query)).toBe(true);
    }
    expect(matchesExerciseSearch(machine, 'incline chest press')).toBe(false);
    expect(matchesExerciseSearch('Seated Chest Press (Machine)', 'bench')).toBe(false);
    expect(matchesExerciseSearch('Anything', '')).toBe(true);
  });

  it('tells a machine exercise from a free-weight one logged on a machine (#14)', () => {
    expect(legacyMachineCase('machine')).toBe('same_exercise');
    expect(legacyMachineCase('cable')).toBe('same_exercise');
    expect(legacyMachineCase('smith_machine')).toBe('same_exercise');
    expect(legacyMachineCase('barbell')).toBe('free_weight_on_machine');
    expect(legacyMachineCase('bodyweight')).toBe('free_weight_on_machine');
  });

  it('maps cardio to distance and time', () => {
    expect(catalogueMeasure({ category: 'cardio', equipment: 'machine', force: null })).toBe(
      'distance_duration',
    );
  });

  it('maps stretches and static holds to time', () => {
    expect(catalogueMeasure({ category: 'stretching', equipment: null, force: 'static' })).toBe(
      'duration',
    );
    expect(catalogueMeasure({ category: 'strength', equipment: 'body only', force: 'static' }))
      .toBe('duration');
  });

  it('maps equipment-free movements to bodyweight reps', () => {
    expect(catalogueMeasure({ category: 'strength', equipment: 'body only', force: 'pull' }))
      .toBe('bodyweight_reps');
    expect(catalogueMeasure({ category: 'plyometrics', equipment: null, force: 'push' })).toBe(
      'bodyweight_reps',
    );
  });

  it('maps everything else to weight × reps', () => {
    expect(catalogueMeasure({ category: 'powerlifting', equipment: 'barbell', force: 'push' }))
      .toBe('weight_reps');
    expect(catalogueMeasure({ category: 'strength', equipment: 'other', force: 'pull' })).toBe(
      'weight_reps',
    );
  });

  it('maps equipment names, falling back to other', () => {
    expect(catalogueEquipment({ equipment: 'e-z curl bar' })).toBe('ez_bar');
    expect(catalogueEquipment({ equipment: 'kettlebells' })).toBe('kettlebell');
    expect(catalogueEquipment({ equipment: null })).toBe('other');
    expect(catalogueEquipment({ equipment: 'hovercraft' })).toBe('other');
  });

  it('maps muscle names and drops unknown ones', () => {
    expect(catalogueMuscles(['middle back', 'lats', 'lats', 'tail'])).toEqual([
      'middle_back',
      'lats',
    ]);
  });
});

// ------------------------------------------------------------------ progress (US3)

describe('estimateOneRepMax (Epley)', () => {
  it('is the load itself for a single rep', () => {
    expect(estimateOneRepMax(100_000, 1)).toBe(100_000);
  });
  it('applies load × (1 + reps / 30), rounded once to whole grams', () => {
    expect(estimateOneRepMax(100_000, 5)).toBe(116_667);
    expect(estimateOneRepMax(85_000, 6)).toBe(102_000);
  });
  it('allows 12 reps and refuses 13, zero reps or no load', () => {
    expect(estimateOneRepMax(60_000, 12)).toBe(84_000);
    expect(estimateOneRepMax(60_000, 13)).toBeUndefined();
    expect(estimateOneRepMax(60_000, 0)).toBeUndefined();
    expect(estimateOneRepMax(0, 5)).toBeUndefined();
  });
});

describe('bodyWeightOn', () => {
  const weighIns = [
    { day: '2026-11-01', weightGrams: 80_000 },
    { day: '2026-11-08', weightGrams: 79_000 },
  ];
  it('takes the latest weigh-in on or before the day', () => {
    expect(bodyWeightOn(weighIns, '2026-11-08')?.weightGrams).toBe(79_000);
    expect(bodyWeightOn(weighIns, '2026-11-07')?.weightGrams).toBe(80_000);
  });
  it('has nothing before the first weigh-in', () => {
    expect(bodyWeightOn(weighIns, '2026-10-31')).toBeUndefined();
  });
});

describe('effectiveLoadGrams', () => {
  const body = { day: '2026-11-01', weightGrams: 80_000 };
  it('uses the recorded weight for weight × reps', () => {
    expect(effectiveLoadGrams('weight_reps', { reps: 5, weightGrams: 100_000 }, body)).toEqual({ grams: 100_000 });
  });
  it('adds added load to body weight, and says which weigh-in', () => {
    expect(effectiveLoadGrams('bodyweight_reps', { reps: 8 }, body)).toEqual({ grams: 80_000, bodyWeightDay: '2026-11-01' });
    expect(effectiveLoadGrams('bodyweight_reps', { reps: 8, weightGrams: 10_000 }, body)?.grams).toBe(90_000);
  });
  it('subtracts assistance, never below zero', () => {
    expect(effectiveLoadGrams('assisted_reps', { reps: 8, assistGrams: 30_000 }, body)?.grams).toBe(50_000);
    expect(effectiveLoadGrams('assisted_reps', { reps: 8, assistGrams: 90_000 }, body)?.grams).toBe(0);
  });
  it('has no load without a weigh-in, or for timed and distance work', () => {
    expect(effectiveLoadGrams('bodyweight_reps', { reps: 8 })).toBeUndefined();
    expect(effectiveLoadGrams('assisted_reps', { reps: 8, assistGrams: 30_000 })).toBeUndefined();
    expect(effectiveLoadGrams('duration', { durationSeconds: 60, weightGrams: 20_000 }, body)).toBeUndefined();
    expect(effectiveLoadGrams('distance_duration', { distanceMeters: 1000, durationSeconds: 300 }, body)).toBeUndefined();
  });
});

describe('volume and pace', () => {
  it('is load × reps, and nothing without a load', () => {
    expect(setVolumeGrams({ grams: 80_000 }, 8)).toBe(640_000);
    expect(setVolumeGrams(undefined, 8)).toBeUndefined();
  });
  it('gives pace in whole seconds per kilometre', () => {
    expect(paceSecondsPerKm({ distanceMeters: 2000, durationSeconds: 500 })).toBe(250);
    expect(paceSecondsPerKm({ distanceMeters: 2000 })).toBeUndefined();
  });
});

let seq = 0;
const s = (sessionId: string, values: Partial<ProgressSet> = {}): ProgressSet => ({
  id: `set-${++seq}`,
  sessionId,
  day: `2026-11-${sessionId.padStart(2, '0')}`,
  type: 'working',
  ...values,
});

describe('personalRecords', () => {
  it('marks nothing in the first workout, then marks sets that beat every earlier one', () => {
    const sets = [
      s('1', { reps: 8, weightGrams: 80_000 }),
      s('1', { reps: 8, weightGrams: 85_000 }),
      s('2', { reps: 8, weightGrams: 85_000 }),
      s('2', { reps: 5, weightGrams: 90_000 }),
    ];
    const { marks, best } = personalRecords('weight_reps', sets);
    expect(marks.get(sets[0].id)).toBeUndefined();
    expect(marks.get(sets[1].id)).toBeUndefined();
    expect(marks.get(sets[2].id)).toBeUndefined(); // equals, does not beat
    // 90 × 5: heaviest; Epley 105 000 vs 85 × 8 = 107 667, so not a 1RM record.
    expect(marks.get(sets[3].id)).toEqual(['heaviest']);
    expect(best.find((r) => r.kind === 'heaviest')).toMatchObject({ value: 90_000, setId: sets[3].id, day: '2026-11-02' });
    expect(best.find((r) => r.kind === 'best_1rm')).toMatchObject({ value: 107_667, setId: sets[1].id });
  });

  it('finds the same reps records in a long history as comparing each set with every one before it (LP-441)', () => {
    let seed = 7;
    const next = (below: number) => (seed = (seed * 48_271) % 2_147_483_647) % below;
    const sets = Array.from({ length: 600 }, (_, index) =>
      s(String(1 + Math.floor(index / 12)), {
        ...(next(10) ? { reps: 1 + next(15) } : {}),
        ...(next(12) ? { weightGrams: 40_000 + next(12) * 2_500 } : {}),
        ...(next(9) ? {} : { type: 'warmup' as const }),
      }),
    );
    const expected = sets.filter((set, index) => {
      if (set.type === 'warmup' || set.weightGrams === undefined || !set.reps) return false;
      const before = sets.slice(0, index).filter((other) => other.type !== 'warmup');
      const rivals = before.filter((other) => other.weightGrams !== undefined && other.weightGrams >= set.weightGrams!);
      return before.some((other) => other.sessionId !== set.sessionId) && rivals.length > 0 && rivals.every((other) => (other.reps ?? 0) < set.reps!);
    });
    const { marks } = personalRecords('weight_reps', sets);
    expect(expected.length).toBeGreaterThan(3);
    expect(sets.filter((set) => marks.get(set.id)?.includes('most_reps')).map((set) => set.id)).toEqual(expected.map((set) => set.id));
  });

  it('counts reps only against sets at the same load or heavier', () => {
    const sets = [
      s('1', { reps: 12, weightGrams: 60_000 }),
      s('1', { reps: 8, weightGrams: 80_000 }),
      s('2', { reps: 10, weightGrams: 80_000 }),
      s('2', { reps: 11, weightGrams: 60_000 }),
    ];
    const { marks, best } = personalRecords('weight_reps', sets);
    expect(marks.get(sets[2].id)).toContain('most_reps');
    expect(marks.get(sets[3].id)).toBeUndefined();
    expect(best.find((r) => r.kind === 'most_reps')).toMatchObject({ value: 12, loadGrams: 60_000 });
  });

  it('ignores warm-ups', () => {
    const sets = [
      s('1', { reps: 5, weightGrams: 100_000 }),
      s('2', { type: 'warmup', reps: 5, weightGrams: 120_000 }),
    ];
    const { marks, best } = personalRecords('weight_reps', sets);
    expect(marks.size).toBe(0);
    expect(best.find((r) => r.kind === 'heaviest')?.value).toBe(100_000);
  });

  it('falls back to the true best when the record set is gone', () => {
    const sets = [
      s('1', { reps: 5, weightGrams: 100_000 }),
      s('2', { reps: 5, weightGrams: 110_000 }),
      s('3', { reps: 5, weightGrams: 105_000 }),
    ];
    const without = personalRecords('weight_reps', sets.filter((set) => set !== sets[1]));
    expect(without.best.find((r) => r.kind === 'heaviest')).toMatchObject({ value: 105_000, setId: sets[2].id });
    expect(without.marks.get(sets[2].id)).toContain('heaviest');
  });

  it('needs a weigh-in for bodyweight loads, and labels them with it', () => {
    const body = { day: '2026-11-01', weightGrams: 80_000 };
    const sets = [s('1', { reps: 10 }), s('2', { reps: 12 }), s('3', { reps: 8, weightGrams: 10_000, body })];
    const { marks, best } = personalRecords('bodyweight_reps', sets);
    expect(marks.get(sets[1].id)).toEqual(['most_reps']);
    expect(best.find((r) => r.kind === 'heaviest')).toMatchObject({ value: 90_000, bodyWeightDay: '2026-11-01' });
    expect(best.find((r) => r.kind === 'most_reps')?.value).toBe(12);
  });

  it('finds the longest distance and the fastest pace', () => {
    const sets = [
      s('1', { distanceMeters: 5000, durationSeconds: 1500 }),
      s('2', { distanceMeters: 3000, durationSeconds: 840 }),
    ];
    const { marks, best } = personalRecords('distance_duration', sets);
    expect(marks.get(sets[1].id)).toEqual(['fastest_pace']);
    expect(best.find((r) => r.kind === 'longest_distance')?.value).toBe(5000);
    expect(best.find((r) => r.kind === 'fastest_pace')?.value).toBe(280);
  });
});

describe('session figures', () => {
  const sets = [
    s('9', { type: 'warmup', reps: 10, weightGrams: 60_000 }),
    s('9', { reps: 8, weightGrams: 80_000 }),
    s('9', { reps: 5, weightGrams: 90_000 }),
  ];
  it('picks the set with the best estimate', () => {
    expect(bestSetOf('weight_reps', sets)).toBe(sets[2].id);
  });
  it('sums working volume only', () => {
    expect(sessionVolumeGrams('weight_reps', sets)).toBe(640_000 + 450_000);
  });
  it('labels the session estimate with its formula and set', () => {
    expect(bestOneRepMax('weight_reps', sets)).toEqual({
      valueGrams: 105_000,
      basis: { formula: 'epley', fromSetId: sets[2].id, weightGrams: 90_000, reps: 5 },
    });
    expect(oneRepMaxFor('weight_reps', sets[0])).toBeUndefined();
  });
});

describe('weekSummary', () => {
  // 2026-11-12 is a Thursday; the week began on Monday 2026-11-09.
  const sessions = [
    { id: 'a', day: '2026-11-08', status: 'finished' as const, durationSeconds: 3000 },
    { id: 'b', day: '2026-11-09', status: 'finished' as const, durationSeconds: 3600 },
    { id: 'c', day: '2026-11-12', status: 'open' as const, durationSeconds: 600 },
  ];
  const record = { kind: 'heaviest' as const, value: 100_000, setId: 's', sessionId: 'b', day: '2026-11-09', exerciseName: 'Bench' };

  it('counts this Monday-based week only, and offers the open session', () => {
    const summary = weekSummary({ sessions, records: [], today: '2026-11-12' });
    expect(summary).toMatchObject({ workoutsThisWeek: 2, secondsThisWeek: 4200, openSessionId: 'c', daysSinceLast: 0 });
  });

  it('shows the newest record within 14 days instead of days since the last workout', () => {
    const older = { ...record, day: '2026-11-01', setId: 'old' };
    const summary = weekSummary({ sessions, records: [older, record], today: '2026-11-12' });
    expect(summary.latestRecord?.setId).toBe('s');
    expect(summary.daysSinceLast).toBeUndefined();
  });

  it('drops a record older than 14 days and counts days since the last workout', () => {
    const summary = weekSummary({
      sessions: sessions.slice(0, 2),
      records: [{ ...record, day: '2026-10-29' }],
      today: '2026-11-12',
    });
    expect(summary.latestRecord).toBeUndefined();
    expect(summary.daysSinceLast).toBe(3);
    expect(summary.workoutsThisWeek).toBe(1);
  });

  it('is empty for someone who never trained', () => {
    expect(weekSummary({ sessions: [], records: [], today: '2026-11-12' })).toEqual({ workoutsThisWeek: 0, secondsThisWeek: 0 });
  });

  it('starts the week on Monday even when today is Sunday', () => {
    const summary = weekSummary({ sessions, records: [], today: '2026-11-15' });
    expect(summary.workoutsThisWeek).toBe(2);
  });
});

describe('body weight with a signed external load (#5)', () => {
  const body = { day: '2026-11-01', weightGrams: 80_000 };

  it('accepts added weight, assistance, zero added load or neither, never both', () => {
    expect(validateSetValues('bodyweight_reps', { reps: 5, weightGrams: 20_000 })).toBeNull();
    expect(validateSetValues('bodyweight_reps', { reps: 5, assistGrams: 25_000 })).toBeNull();
    expect(validateSetValues('bodyweight_reps', { reps: 5, weightGrams: 0 })).toBeNull();
    expect(validateSetValues('bodyweight_reps', { reps: 5 })).toBeNull();
    expect(validateSetValues('bodyweight_reps', { reps: 5, weightGrams: 0, assistGrams: 10_000 })).toBeNull();
    expect(validateSetValues('bodyweight_reps', { reps: 5, weightGrams: 5_000, assistGrams: 10_000 })).toBe(
      'Use added weight or assistance, not both.',
    );
  });

  it('adds weight, subtracts assistance, and never goes below zero', () => {
    expect(effectiveLoadGrams('bodyweight_reps', { reps: 5, weightGrams: 20_000 }, body)?.grams).toBe(100_000);
    expect(effectiveLoadGrams('bodyweight_reps', { reps: 5, assistGrams: 25_000 }, body)?.grams).toBe(55_000);
    expect(effectiveLoadGrams('bodyweight_reps', { reps: 5, weightGrams: 0 }, body)?.grams).toBe(80_000);
    expect(effectiveLoadGrams('bodyweight_reps', { reps: 5 }, body)?.grams).toBe(80_000);
    expect(effectiveLoadGrams('bodyweight_reps', { reps: 5, assistGrams: 90_000 }, body)?.grams).toBe(0);
    expect(effectiveLoadGrams('bodyweight_reps', { reps: 5, weightGrams: 20_000 }, undefined)).toBeUndefined();
  });

  it('leaves weight × reps exactly as it was: the weight is the load, body weight is not added', () => {
    expect(effectiveLoadGrams('weight_reps', { reps: 5, weightGrams: 20_000 }, body)).toEqual({ grams: 20_000 });
  });

  it('measures the weighted pull-ups, dips and suspended rows as body weight, and only those "other" entries', () => {
    const other = { category: 'strength', equipment: 'other', force: 'pull' };
    for (const id of ['Weighted_Pull_Ups', 'Parallel_Bar_Dip', 'Ring_Dips', 'Muscle_Up', 'Suspended_Row', 'Dips_-_Chest_Version']) {
      expect([id, catalogueMeasure({ ...other, id })]).toEqual([id, 'bodyweight_reps']);
    }
    expect(catalogueMeasure({ ...other, id: 'Sled_Row' })).toBe('weight_reps');
    expect(catalogueMeasure({ ...other, id: 'Some_Other_Thing' })).toBe('weight_reps');
    expect(catalogueMeasure(other)).toBe('weight_reps');
  });
});

describe('portal training (spec 046)', () => {
  it('counts weeks in a row with a workout, not breaking on a fresh Monday', () => {
    // 2026-11-26 is a Thursday; its week starts Monday 2026-11-23.
    expect(trainingWeekStreak(['2026-11-24', '2026-11-17', '2026-11-10', '2026-10-27'], '2026-11-26')).toBe(3);
    // Nothing yet this week: counted from last week.
    expect(trainingWeekStreak(['2026-11-17', '2026-11-10'], '2026-11-26')).toBe(2);
    // A gap of a full week ends it; days after today do not count.
    expect(trainingWeekStreak(['2026-11-03', '2026-12-01'], '2026-11-26')).toBe(0);
    expect(trainingWeekStreak([], '2026-11-26')).toBe(0);
  });

  it('counts the days trained in a streak of weeks, each day once (LP-273)', () => {
    // Weeks of 23, 16 and 9 Nov all trained; two workouts on the 24th count as one day.
    expect(trainingStreak(['2026-11-24', '2026-11-24', '2026-11-25', '2026-11-17', '2026-11-10', '2026-11-12', '2026-11-14', '2026-10-27'], '2026-11-26')).toEqual({ weeks: 3, days: 6 });
    // Nothing yet this week: last week's run still counts, with its days.
    expect(trainingStreak(['2026-11-17', '2026-11-18', '2026-11-10'], '2026-11-26')).toEqual({ weeks: 2, days: 3 });
    // A week with nothing ends it, however many days came before.
    expect(trainingStreak(['2026-11-03', '2026-11-04', '2026-11-05'], '2026-11-26')).toEqual({ weeks: 0, days: 0 });
  });
  it('counts imported workouts in the streak and says how much of it they are (LP-291)', () => {
    // Today Thu 26 Nov. Own: the 24th and 17th. Imported: the 24th (same day), the 18th, and the weeks of 9 Nov and 2 Nov.
    const streak = trainingStreakWithImports(['2026-11-24', '2026-11-17'], ['2026-11-24', '2026-11-18', '2026-11-10', '2026-11-12', '2026-11-03'], '2026-11-26');
    expect(streak).toEqual({
      weeks: 4,
      days: 6,
      imported: { weeks: 2, days: 4 },
    });
    // Only imports this week: the whole streak is theirs.
    expect(trainingStreakWithImports([], ['2026-11-24', '2026-11-25'], '2026-11-26')).toEqual({
      weeks: 1,
      days: 2,
      imported: { weeks: 1, days: 2 },
    });
    // An import older than the streak is no part of it.
    expect(trainingStreakWithImports(['2026-11-24'], ['2026-11-03'], '2026-11-26').imported).toEqual({ weeks: 0, days: 0 });
  });
  it('adds up minutes per day from Monday to Sunday, the days to come marked (LP-362)', () => {
    const week = portalTrainingWeek('2026-11-26', [
      { day: '2026-11-26', durationSeconds: 1800 },
      { day: '2026-11-26', durationSeconds: 1200 },
      { day: '2026-11-23', durationSeconds: 3600 },
      { day: '2026-11-22', durationSeconds: 3600 },
    ]);
    expect(week.map((row) => row.minutes)).toEqual([60, 0, 0, 50, 0, 0, 0]);
    expect(week.map((row) => row.upcoming ?? false)).toEqual([false, false, false, false, true, true, true]);
    expect([week[0].day, week[6].day]).toEqual(['2026-11-23', '2026-11-29']);
  });
  it('holds nothing of last week on a Monday, and the whole week on a Sunday', () => {
    const sunday = [{ day: '2026-11-29', durationSeconds: 3600 }];
    expect(portalTrainingWeek('2026-11-30', sunday).map((row) => row.minutes)).toEqual([0, 0, 0, 0, 0, 0, 0]);
    const full = portalTrainingWeek('2026-11-29', sunday);
    expect(full[6]).toEqual({ day: '2026-11-29', minutes: 60 });
    expect(full.some((row) => row.upcoming)).toBe(false);
  });
});

describe('mergeExternalWorkouts (LP-153)', () => {
  const ours = [{ id: 'push', startedAt: '2026-12-03T08:00:00Z', endedAt: '2026-12-03T09:00:00Z' }];
  it("attaches a Health workout that overlaps one of ours for more than half its time", () => {
    const watch = { startedAt: '2026-12-03T08:05:00Z', endedAt: '2026-12-03T09:02:00Z' };
    const { attached, standalone } = mergeExternalWorkouts(ours, [watch]);
    expect(attached.get('push')).toEqual([watch]);
    expect(standalone).toEqual([]);
  });
  it('keeps a workout of its own when it barely touches ours', () => {
    const run = { startedAt: '2026-12-03T08:50:00Z', endedAt: '2026-12-03T09:40:00Z' };
    const { attached, standalone } = mergeExternalWorkouts(ours, [run]);
    expect(attached.size).toBe(0);
    expect(standalone).toEqual([run]);
  });
  it('measures an open workout by its duration so far', () => {
    const open = [{ id: 'open', startedAt: '2026-12-03T10:00:00Z', durationSeconds: 1800 }];
    expect(mergeExternalWorkouts(open, [{ startedAt: '2026-12-03T10:05:00Z', endedAt: '2026-12-03T10:25:00Z' }]).attached.has('open')).toBe(true);
  });
});

describe('paused workouts', () => {
  const at = (minute: number) => new Date(Date.UTC(2026, 11, 3, 10, minute)).toISOString();
  const ms = (minute: number) => Date.parse(at(minute));

  it('leaves paused time out of the duration', () => {
    expect(sessionDurationSeconds({ startedAt: at(0), endedAt: at(60), pauses: [{ at: at(10), until: at(25) }] })).toBe(45 * 60);
    // Finished while paused: the pause runs to the end.
    expect(sessionDurationSeconds({ startedAt: at(0), endedAt: at(60), pauses: [{ at: at(50) }] })).toBe(50 * 60);
  });

  it('counts overlapping pauses once, and nothing outside the workout', () => {
    expect(pausedSeconds([{ at: at(10), until: at(20) }, { at: at(15), until: at(30) }], ms(0), ms(60))).toBe(20 * 60);
    expect(pausedSeconds([{ at: at(70), until: at(80) }], ms(0), ms(60))).toBe(0);
    expect(pausedSeconds([{ at: at(-5), until: at(5) }], ms(0), ms(60))).toBe(5 * 60);
  });

  it('runs the live clock to now, frozen while paused', () => {
    const session = { startedAt: at(0), pauses: [{ at: at(30) }] };
    expect(workoutElapsedSeconds(session, ms(30))).toBe(30 * 60);
    expect(workoutElapsedSeconds(session, ms(45))).toBe(30 * 60);
    expect(isPaused(session.pauses)).toBe(true);
    expect(isPaused([{ at: at(30), until: at(40) }])).toBe(false);
    expect(workoutElapsedSeconds({ startedAt: at(0), pauses: [{ at: at(30), until: at(40) }] }, ms(50))).toBe(40 * 60);
  });
});
