import { activityTargets, stepsActiveKcal } from './activity';
import { nutritionTargets } from './nutrition';
import { migratedSetupSteps } from './portal';
import type {
  HealthSample,
  NutritionProfile,
  NutritionTargets,
} from '@life-portal/shared-types';
const profile = {
  dayStartHour: 4,
  timeZone: 'Asia/Tbilisi',
  everydayMovement: 'mixed',
  exerciseSessionsPerWeek: 3,
  exerciseMinutes: 60,
  exerciseType: 'strength',
  sex: 'male',
  birthDate: '1990-01-01',
  heightCm: 180,
  activityLevel: 'light',
  goal: 'maintain',
} as NutritionProfile;
const targets = {
  available: true,
  missingInputs: [],
  energyKcal: { value: 2800, recorded: true },
  expenditure: {
    restingKcal: 1800,
    digestionKcal: 280,
    everydayKcal: 600,
    exerciseKcal: 200,
  },
} as NutritionTargets;
const now = '2026-10-31T12:00:00Z';
const sample = (
  value: number,
  extra: Partial<HealthSample> = {},
): HealthSample => ({
  id: 'one',
  source: 'watch',
  type: 'activeEnergy',
  start: '2026-10-31T07:00:00Z',
  end: '2026-10-31T08:00:00Z',
  value,
  ...extra,
});
const calculate = (samples: HealthSample[], day = '2026-10-31', p = profile) =>
  activityTargets(targets, p, day, samples, now, now).activity!;
describe('Health replacement model', () => {
  it('builds hourly bars from merged sources and distinguishes imported zero from missing data', () => {
    const energy = sample(60);
    const result = calculate([
      energy,
      energy,
      sample(60, { source: 'phone', id: 'overlap' }),
      sample(120, { type: 'steps', id: 'steps' }),
      sample(0, {
        id: 'zero',
        start: '2026-10-31T08:00:00Z',
        end: '2026-10-31T09:00:00Z',
      }),
    ]);
    expect(result.timeline).toHaveLength(24);
    expect(result.timeline?.[0].hour).toBe(4);
    expect(result.timeline?.find((row) => row.hour === 11)).toMatchObject({
      activeKcal: 60,
      steps: 120,
      hasActiveEnergy: true,
      hasSteps: true,
    });
    expect(result.timeline?.find((row) => row.hour === 12)).toMatchObject({
      activeKcal: 0,
      hasActiveEnergy: true,
    });
    expect(result.timeline?.find((row) => row.hour === 10)).toMatchObject({
      hasActiveEnergy: false,
      hasSteps: false,
    });
  });
  it('places cross-boundary chart samples into the configured local food day', () => {
    const rows = [
      sample(100, {
        start: '2026-10-30T23:00:00Z',
        end: '2026-10-31T01:00:00Z',
      }),
    ];
    const today = calculate(rows);
    const yesterday = calculate(rows, '2026-10-30');
    expect(today.timeline?.find((row) => row.hour === 4)?.activeKcal).toBe(50);
    expect(today.timeline?.find((row) => row.hour === 3)?.hasActiveEnergy).toBe(
      false,
    );
    expect(yesterday.timeline?.find((row) => row.hour === 3)?.activeKcal).toBe(
      50,
    );
  });
  it('keeps no-data, zero, steps-only and low-energy targets stable', () => {
    for (const rows of [
      [],
      [sample(0)],
      [sample(5)],
      [sample(5000, { type: 'steps' })],
    ])
      expect(calculate(rows).currentTargetKcal).toBe(2800);
  });
  it('replaces only matching awake periods and adds no workout or step energy', () => {
    const result = calculate([
      sample(200),
      sample(900, { type: 'workout' }),
      sample(1000, { type: 'steps' }),
    ]);
    expect(result.expectedReplacedKcal).toBe(50);
    expect(result.adjustmentKcal).toBe(150);
    expect(result.currentTargetKcal).toBe(2950);
    expect(result.steps).toBe(1000);
    expect(result.workouts).toBe(1);
  });
  it('does not double count retries, overlapping devices or later replacement', () => {
    const a = sample(200);
    expect(
      calculate([a, a, sample(200, { source: 'phone', id: 'two' })])
        .recordedActiveKcal,
    ).toBe(200);
    expect(calculate([sample(300)]).adjustmentKcal).toBe(250);
  });
  it('keeps estimates in missing periods, does not spread activity through sleep, and respects 4am', () => {
    const beforeBoundary = sample(100, {
      start: '2026-10-30T23:00:00Z',
      end: '2026-10-31T01:00:00Z',
    });
    expect(calculate([beforeBoundary]).recordedActiveKcal).toBe(50);
    expect(calculate([beforeBoundary], '2026-10-30').recordedActiveKcal).toBe(
      50,
    );
    expect(calculate([beforeBoundary]).expectedReplacedKcal).toBe(0);
  });
  it('uses the supplied timezone across DST boundaries', () => {
    const s = sample(180, {
      start: '2026-11-01T05:00:00Z',
      end: '2026-11-01T08:00:00Z',
    });
    const result = activityTargets(
      targets,
      { ...profile, timeZone: 'America/New_York' },
      '2026-10-31',
      [s],
      '2026-11-01T10:00:00Z',
      now,
    );
    expect(result.activity?.recordedActiveKcal).toBe(180);
  });
  it('never decomposes legacy all-activity multipliers into replaceable energy', () => {
    const result = activityTargets(
      { ...targets, expenditure: undefined },
      profile,
      '2026-10-31',
      [sample(200)],
      now,
    );
    expect(result.activity?.adjustmentKcal).toBe(0);
    expect(result.activity?.status).toBe('missing');
  });
  it('separates digestion and net exercise, including strength rests', () => {
    const result = nutritionTargets({
      profile,
      today: '2026-10-31',
      weighIns: [{ day: '2026-10-31', weightGrams: 80000 } as never],
    });
    expect(result.expenditure?.exerciseKcal).toBe(86); // (3.5 - 1) * 80 * 1 * 3 / 7
    const e = result.expenditure!;
    expect(result.tdee?.value).toBe(
      e.restingKcal + e.everydayKcal + e.exerciseKcal + e.digestionKcal,
    );
  });
});
describe('onboarding migration', () => {
  it('preserves legacy steps, introduces new steps and keeps explicit partial completion', () => {
    expect(migratedSetupSteps({ setupCompleted: true })).toEqual([
      'modules',
      'privacy',
      'home',
      'ready',
    ]);
    expect(migratedSetupSteps({ setupStep: 2 })).toEqual([
      'modules',
      'privacy',
    ]);
    expect(
      migratedSetupSteps({
        setupCompleted: true,
        completedSetupSteps: ['home'],
      }),
    ).toEqual(['home']);
  });
});

it('marks Health receipts stale only at the six-hour reminder threshold', () => {
  const received = '2026-10-31T06:00:00Z';
  expect(
    activityTargets(
      targets,
      profile,
      '2026-10-31',
      [],
      '2026-10-31T11:59:59Z',
      received,
    ).activity?.status,
  ).toBe('partial');
  expect(
    activityTargets(
      targets,
      profile,
      '2026-10-31',
      [],
      '2026-10-31T12:00:00Z',
      received,
    ).activity?.status,
  ).toBe('stale');
});

it('keeps source priority through nested overlaps and after the preferred source ends', () => {
  const rows = [
    sample(200, {
      id: 'long',
      source: 'b',
      start: '2026-10-31T07:00:00Z',
      end: '2026-10-31T09:00:00Z',
    }),
    sample(200, {
      id: 'short',
      source: 'a',
      start: '2026-10-31T07:30:00Z',
      end: '2026-10-31T08:30:00Z',
    }),
  ];
  expect(calculate(rows).recordedActiveKcal).toBe(300);
});
it('merges thousands of adjacent samples from overlapping devices without adding both', () => {
  const start = Date.parse('2026-10-31T07:00:00Z');
  const rows = Array.from({ length: 2000 }, (_, i) =>
    sample(1, {
      id: String(i),
      source: 'a',
      start: new Date(start + i * 9000).toISOString(),
      end: new Date(start + (i + 1) * 9000).toISOString(),
    }),
  );
  expect(
    calculate([...rows, ...rows.map((s) => ({ ...s, source: 'b' }))])
      .recordedActiveKcal,
  ).toBe(2000);
});

describe('how the calorie target is marked (LP-415)', () => {
  const calculated = { value: 2800, basis: 'Maintenance × 1', confidence: 'medium' } as const;
  const energy = (samples: HealthSample[], from: NutritionTargets = targets) =>
    activityTargets(from, profile, '2026-10-31', samples, now, samples.length ? now : undefined).energyKcal;

  it('leaves the figure as it was when activity adds nothing', () => {
    for (const rows of [[], [sample(5)]]) {
      expect(energy(rows)).toEqual({ value: 2800, recorded: true });
      expect(energy(rows, { ...targets, energyKcal: calculated })).toEqual(calculated);
    }
  });

  it('is an estimate once activity raises it, a typed goal included', () => {
    const raised = energy([sample(200)]);
    expect(raised).toMatchObject({ value: 2950, confidence: 'low' });
    expect(raised).not.toHaveProperty('recorded');
  });
});

describe('steps without a Watch', () => {
  const weighed = { ...targets, weightGrams: 96_000 } as NutritionTargets;
  const run = (samples: HealthSample[]) => activityTargets(weighed, profile, '2026-10-31', samples, now, now).activity!;
  const steps = (value: number, extra: Partial<HealthSample> = {}) => sample(value, { type: 'steps', id: `s${value}`, source: 'phone', ...extra });

  it('works out walking energy from height and weight, and needs both', () => {
    expect(stepsActiveKcal(10_000, 180, 96_000)).toBeCloseTo(358.6, 1);
    expect(stepsActiveKcal(10_000, undefined, 96_000)).toBeUndefined();
    expect(stepsActiveKcal(10_000, 180, undefined)).toBeUndefined();
  });

  it('estimates an hour with steps only, labels it, and counts the whole hour as covered', () => {
    // 07:00–08:00 UTC is 11:00 in Tbilisi, an awake hour: 50 kcal expected in it.
    const result = run([steps(5000)]);
    const hour = result.timeline!.find((row) => row.hour === 11)!;
    expect(hour.estimatedKcal).toBeCloseTo(179.3, 1);
    expect(result.estimatedFromStepsKcal).toBe(179);
    expect(result.recordedActiveKcal).toBe(179);
    expect(result.expectedReplacedKcal).toBe(50);
    expect(result.adjustmentKcal).toBe(129);
  });

  it('uses recorded energy, not steps, in an hour that has both', () => {
    const result = run([sample(200), steps(5000)]);
    expect(result.recordedActiveKcal).toBe(200);
    expect(result.estimatedFromStepsKcal).toBeUndefined();
    expect(result.timeline!.find((row) => row.hour === 11)!.estimatedKcal).toBeUndefined();
  });

  it('fills only the hours the Watch missed', () => {
    const result = run([sample(200), steps(5000, { start: '2026-10-31T09:00:00Z', end: '2026-10-31T10:00:00Z' })]);
    expect(result.recordedActiveKcal).toBe(379);
    expect(result.estimatedFromStepsKcal).toBe(179);
  });

  it('keeps the old rule without a weigh-in: steps alone change nothing', () => {
    expect(calculate([steps(5000)]).currentTargetKcal).toBe(2800);
  });
});

// LP-511: a profile saved with an empty time zone took the whole Home page down.
it.each(['', 'Not/AZone', undefined])('counts a time zone of %p as UTC instead of failing', (timeZone) => {
  const day = '2026-10-31';
  const inUtc = activityTargets(targets, { ...profile, timeZone: 'UTC' }, day, [sample(500)], now);
  expect(activityTargets(targets, { ...profile, timeZone }, day, [sample(500)], now)).toEqual(inUtc);
});
