'use client';

import { useState } from 'react';
import type {
  EverydayMovement,
  ExerciseType,
  FoodVisibility,
  NutritionGoal,
  NutritionProfile,
  Sex,
} from '@life-portal/shared-types';
import {
  EVERYDAY_MOVEMENT,
  EXERCISE_TYPES,
  FOOD_VISIBILITY,
  NUTRITION_GOALS,
  SEXES,
} from '@life-portal/shared-types';
import { GOAL_PLAN } from '@life-portal/shared-domain';
import { api } from '../lib/api';
import { useAction } from '../lib/hooks';
import { Field, Input, Panel, Select } from './ui';
import { todayLocal } from '../lib/local-day';

const WEEKDAYS = [
  { value: 1, label: 'Mon' },
  { value: 2, label: 'Tue' },
  { value: 3, label: 'Wed' },
  { value: 4, label: 'Thu' },
  { value: 5, label: 'Fri' },
  { value: 6, label: 'Sat' },
  { value: 0, label: 'Sun' },
];

const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone ?? '';

/**
 * The profile: intent, not measurement. Weight and body fat are recorded as weigh-ins next door,
 * because a measurement has a date and this form does not.
 */
export function NutritionSettings({
  profile,
  onSaved,
  targetPlans = [],
}: {
  profile: NutritionProfile;
  onSaved?: () => void;
  /** Spec 043: followed plans whose daily rules set the targets. Choosing an app goal stops them. */
  targetPlans?: { planId: string; name: string }[];
}) {
  const { run, pending, error } = useAction();

  const [sex, setSex] = useState<Sex | ''>(profile.sex ?? '');
  const [heightCm, setHeightCm] = useState(
    profile.heightCm ? String(profile.heightCm) : '',
  );
  const [birthDate, setBirthDate] = useState(profile.birthDate ?? '');
  const [everydayMovement, setMovement] = useState<EverydayMovement | ''>(
    profile.everydayMovement ?? '',
  );
  const [sessions, setSessions] = useState(
    String(profile.exerciseSessionsPerWeek ?? 0),
  );
  const [minutes, setMinutes] = useState(String(profile.exerciseMinutes ?? 30));
  const [exerciseType, setExerciseType] = useState<ExerciseType>(
    profile.exerciseType ?? 'mixed',
  );
  const [preferences, setPreferences] = useState(
    profile.nutritionPreferences ?? '',
  );
  const [timeZone, setTimeZone] = useState(
    profile.timeZone || deviceZone(),
  );
  const [goal, setGoal] = useState<NutritionGoal>(profile.goal);
  // Spec 043: kg as typed; stored as grams.
  const [targetWeight, setTargetWeight] = useState(profile.targetWeightGrams ? String(profile.targetWeightGrams / 1000) : '');
  const [basalRateKcal, setBasalRateKcal] = useState(
    profile.basalRateKcal ? String(profile.basalRateKcal) : '',
  );
  const [cheatDays, setCheatDays] = useState<number[]>(profile.cheatDays);
  const [dayStartHour, setDayStartHour] = useState(
    String(profile.dayStartHour),
  );
  const [overrides, setOverrides] = useState({
    energyOverrideKcal: profile.energyOverrideKcal
      ? String(profile.energyOverrideKcal)
      : '',
    proteinOverrideG: profile.proteinOverrideG
      ? String(profile.proteinOverrideG)
      : '',
    fatOverrideG: profile.fatOverrideG ? String(profile.fatOverrideG) : '',
    carbOverrideG: profile.carbOverrideG ? String(profile.carbOverrideG) : '',
  });
  const [defaultFoodVisibility, setDefaultFoodVisibility] =
    useState<FoodVisibility>(profile.defaultFoodVisibility);
  const [shareMeals, setShareMeals] = useState(profile.shareMeals);
  const [shareDiary, setShareDiary] = useState(profile.shareDiary ?? false);
  const [shareWeight, setShareWeight] = useState(profile.shareWeight);
  const [shareTargets, setShareTargets] = useState(profile.shareTargets);
  const [showVisibilityPrompt, setShowVisibilityPrompt] = useState(false);
  const [pendingVisibility, setPendingVisibility] =
    useState<FoodVisibility | null>(null);

  /*
   * There is deliberately **no effect re-seeding this form from `profile`**.
   *
   * There used to be, and it silently ate input: `profile.cheatDays` is a fresh array on every
   * fetch, so the effect fired on any refetch — including the one triggered by recording a
   * weigh-in — and reset the sex dropdown to the server's value, which was still "not set".
   * Saving then sent "not set" and the targets stayed blocked with no visible reason.
   *
   * Local state owns the form once it is mounted. When the *server's* profile really changes, the
   * page remounts this component (`key={profile.updatedAt}`), which re-seeds it from props.
   */

  /**
   * `null`, not `undefined`, for an emptied field: `JSON.stringify` drops `undefined`, so the API
   * would never hear that an override was removed. The service turns an explicit null into
   * `$unset`.
   */
  const int = (value: string): number | null => {
    if (value.trim() === '') return null;
    const parsed = Math.round(Number(value));
    return Number.isFinite(parsed) ? parsed : null;
  };

  const save = (updateExistingFoods = false) =>
    void run(async () => {
      // Spec 043: the app's goal and a plan's daily targets cannot both apply. Choosing a goal is
      // choosing the app's targets, so the plans that set them stop being followed, after asking.
      if (goal !== profile.goal && targetPlans.length) {
        const names = targetPlans.map((plan) => plan.name).join(', ');
        if (!window.confirm(`Your daily targets come from ${names}. Choosing the app's goal stops following ${targetPlans.length === 1 ? 'it' : 'them'}; ${targetPlans.length === 1 ? 'it stays' : 'they stay'} in your meal plans. Go ahead?`))
          return;
        for (const plan of targetPlans) await api.delete(`/nutrition/meal-plans/${plan.planId}/follow?today=${todayLocal()}`);
      }
      await api.put('/nutrition/profile', {
        sex: sex || null,
        heightCm: int(heightCm),
        birthDate: birthDate || null,
        ...(everydayMovement ? { everydayMovement } : {}),
        exerciseSessionsPerWeek: Number(sessions),
        exerciseMinutes: Number(minutes),
        exerciseType,
        nutritionPreferences: preferences,
        // Emptied, it goes back to this device's own (LP-511).
        timeZone: timeZone.trim() || deviceZone() || null,
        goal,
        targetWeightGrams: targetWeight.trim() && Number.isFinite(Number(targetWeight)) ? Math.round(Number(targetWeight) * 1000) : null,
        basalRateKcal: int(basalRateKcal),
        cheatDays,
        dayStartHour: int(dayStartHour) ?? 4,
        energyOverrideKcal: int(overrides.energyOverrideKcal),
        proteinOverrideG: int(overrides.proteinOverrideG),
        fatOverrideG: int(overrides.fatOverrideG),
        carbOverrideG: int(overrides.carbOverrideG),
        defaultFoodVisibility,
        shareMeals,
        shareDiary,
        shareWeight,
        shareTargets,
        updateExistingFoodsVisibility: updateExistingFoods,
      });
    }).then((ok) => {
      if (ok) {
        setShowVisibilityPrompt(false);
        setPendingVisibility(null);
        onSaved?.();
      }
    });

  const handleVisibilityChange = (newVisibility: FoodVisibility) => {
    if (newVisibility !== profile.defaultFoodVisibility) {
      setPendingVisibility(newVisibility);
      setShowVisibilityPrompt(true);
    }
    setDefaultFoodVisibility(newVisibility);
  };

  const confirmVisibilityChange = (updateExisting: boolean) => {
    setShowVisibilityPrompt(false);
    if (updateExisting) {
      save(true);
    }
  };

  const toggleCheatDay = (value: number) =>
    setCheatDays((current) =>
      current.includes(value)
        ? current.filter((day) => day !== value)
        : [...current, value].sort(),
    );

  return (
    <Panel
      title="Your numbers"
      description="What the targets are worked out from. Everything here is editable, and every figure it produces says where it came from."
      actions={
        <button
          type="button"
          className="btn-primary"
          onClick={() => save()}
          disabled={pending}
        >
          {pending ? 'Saving…' : 'Save'}
        </button>
      }
    >
      <div className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Sex" hint="the equations differ">
            <Select
              value={sex}
              onChange={(event) => setSex(event.target.value as Sex | '')}
            >
              <option value="">not set</option>
              {SEXES.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Height (cm)">
            <Input
              inputMode="numeric"
              value={heightCm}
              onChange={(event) => setHeightCm(event.target.value)}
              placeholder="180"
            />
          </Field>
          <Field label="Date of birth" hint="age drives the calorie equation">
            <Input
              type="date"
              value={birthDate}
              onChange={(event) => setBirthDate(event.target.value)}
            />
          </Field>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field
            label="Outside of exercise, how much do you move on a typical day?"
            hint="Think about work, getting around, chores, and caregiving."
          >
            <Select
              value={everydayMovement}
              onChange={(e) => setMovement(e.target.value as EverydayMovement)}
            >
              <option value="">Choose everyday movement</option>
              {EVERYDAY_MOVEMENT.map((option, i) => (
                <option key={option} value={option}>
                  {
                    [
                      'Mostly sitting',
                      'A mix of sitting and moving',
                      'Moving much of the day',
                      'Physically demanding days',
                      'Not sure / my days vary',
                    ][i]
                  }
                </option>
              ))}
            </Select>
            <p className="mt-2 text-xs text-ink-muted">
              Mostly sitting: desk work, short walks. A mix: regular walking,
              errands or chores. Moving much of the day: sustained walking;
              standing still uses less energy. Physically demanding: strenuous
              carrying, lifting or manual work, beyond light movement. Varying
              days use a cautious middle estimate.
            </p>
          </Field>
          <Field
            label="What are you after?"
            hint={`${GOAL_PLAN[goal].energyFactor === 1 ? 'maintenance' : `${Math.round((GOAL_PLAN[goal].energyFactor - 1) * 100)}% of maintenance`}`}
          >
            <Select
              value={goal}
              onChange={(event) => setGoal(event.target.value as NutritionGoal)}
            >
              {NUTRITION_GOALS.map((option) => (
                <option key={option} value={option}>
                  {GOAL_PLAN[option].label}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Target weight (kg)" hint="Optional. Plans can set amounts per kg of it.">
            <Input inputMode="decimal" value={targetWeight} placeholder="e.g. 75" onChange={(event) => setTargetWeight(event.target.value)} />
          </Field>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Exercise sessions per week">
            <Select
              value={sessions}
              onChange={(e) => setSessions(e.target.value)}
            >
              {[0, 0.5, 1, 2, 3, 4, 5, 6, 7, 10, 14, 21].map((n) => (
                <option key={n} value={n}>
                  {n === 0 ? 'None' : n === 0.5 ? 'Less than once a week' : n}
                </option>
              ))}
            </Select>
          </Field>
          {Number(sessions) > 0 && (
            <>
              <Field
                label="Typical duration (minutes)"
                hint="Strength sessions include normal rests; the estimate allows for them."
              >
                <Input
                  type="number"
                  min={1}
                  max={300}
                  list="exercise-durations"
                  value={minutes}
                  onChange={(e) => setMinutes(e.target.value)}
                />
                <datalist id="exercise-durations">
                  {[15, 30, 45, 60, 90, 120].map((n) => (
                    <option key={n} value={n} />
                  ))}
                </datalist>
              </Field>
              <Field label="Exercise type">
                <Select
                  value={exerciseType}
                  onChange={(e) =>
                    setExerciseType(e.target.value as ExerciseType)
                  }
                >
                  {EXERCISE_TYPES.map((t, i) => (
                    <option key={t} value={t}>
                      {
                        [
                          'Strength training',
                          'Walking/running',
                          'Cycling',
                          'Swimming',
                          'Sports/classes',
                          'Mixed/other',
                        ][i]
                      }
                    </option>
                  ))}
                </Select>
              </Field>
            </>
          )}
          <Field
            label="Nutrition preferences"
            hint="Optional: dietary needs, foods you avoid, or how you like to eat. Saved for reference; does not change the energy equation."
          >
            <Input
              maxLength={500}
              value={preferences}
              onChange={(e) => setPreferences(e.target.value)}
            />
          </Field>
          <Field
            label="Timezone"
            hint="Used for Health samples and your day boundary."
          >
            <Input
              value={timeZone}
              onChange={(e) => setTimeZone(e.target.value)}
            />
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field
            label="Measured basal rate (kcal)"
            hint="optional — if you have had it measured, it beats every equation"
          >
            <Input
              inputMode="numeric"
              value={basalRateKcal}
              onChange={(event) => setBasalRateKcal(event.target.value)}
              placeholder="worked out for you"
            />
          </Field>
          <Field
            label="A new day starts at"
            hint="a meal before this hour counts towards the day before"
          >
            <Select
              value={dayStartHour}
              onChange={(event) => setDayStartHour(event.target.value)}
            >
              {Array.from({ length: 13 }, (_, i) => i).map((hour) => (
                <option key={hour} value={hour}>
                  {String(hour).padStart(2, '0')}:00
                </option>
              ))}
            </Select>
          </Field>
        </div>

        <fieldset>
          <legend className="label">Cheat days</legend>
          <div className="flex flex-wrap gap-1.5">
            {WEEKDAYS.map((weekday) => (
              <button
                key={weekday.value}
                type="button"
                onClick={() => toggleCheatDay(weekday.value)}
                aria-pressed={cheatDays.includes(weekday.value)}
                className={
                  cheatDays.includes(weekday.value)
                    ? 'chip border-fresh-solid/50 bg-fresh-solid/15 text-fresh'
                    : 'chip border-border text-ink-muted hover:text-ink'
                }
              >
                {weekday.label}
              </button>
            ))}
          </div>
        </fieldset>

        <details className="rounded-lg border border-border px-3 py-2">
          <summary className="cursor-pointer text-xs uppercase tracking-wide text-ink-faint">
            Override the targets by hand
          </summary>
          <p className="mt-2 text-xs text-ink-faint">
            For when a coach — or you — disagrees with the model. An override is
            shown as recorded rather than estimated, and the modelled figure
            stays visible beside it.
          </p>
          {targetPlans.length > 0 && (
            <p className="mt-2 text-xs text-warning">
              {targetPlans.map((plan) => plan.name).join(', ')} {targetPlans.length === 1 ? 'sets' : 'set'} your daily targets now; a plan’s number takes the place of an override here.
            </p>
          )}
          <div className="mt-3 grid gap-3 sm:grid-cols-4">
            <Field label="Calories">
              <Input
                inputMode="numeric"
                value={overrides.energyOverrideKcal}
                onChange={(event) =>
                  setOverrides({
                    ...overrides,
                    energyOverrideKcal: event.target.value,
                  })
                }
              />
            </Field>
            <Field label="Protein (g)">
              <Input
                inputMode="numeric"
                value={overrides.proteinOverrideG}
                onChange={(event) =>
                  setOverrides({
                    ...overrides,
                    proteinOverrideG: event.target.value,
                  })
                }
              />
            </Field>
            <Field label="Carbs (g)">
              <Input
                inputMode="numeric"
                value={overrides.carbOverrideG}
                onChange={(event) =>
                  setOverrides({
                    ...overrides,
                    carbOverrideG: event.target.value,
                  })
                }
              />
            </Field>
            <Field label="Fat (g)">
              <Input
                inputMode="numeric"
                value={overrides.fatOverrideG}
                onChange={(event) =>
                  setOverrides({
                    ...overrides,
                    fatOverrideG: event.target.value,
                  })
                }
              />
            </Field>
          </div>
        </details>

        <details className="rounded-lg border border-border px-3 py-2">
          <summary className="cursor-pointer text-xs uppercase tracking-wide text-ink-faint">
            Sharing & Privacy
          </summary>
          <p className="mt-2 text-xs text-ink-faint">
            Control what other users can see. Public foods can be imported by
            others.
          </p>
          <div className="mt-3 space-y-3">
            <Field
              label="New foods are"
              hint="default visibility for foods you create"
            >
              <Select
                value={defaultFoodVisibility}
                onChange={(event) =>
                  handleVisibilityChange(event.target.value as FoodVisibility)
                }
              >
                {FOOD_VISIBILITY.map((option) => (
                  <option key={option} value={option}>
                    {option === 'private'
                      ? 'Private — only you can see'
                      : 'Public — others can import'}
                  </option>
                ))}
              </Select>
            </Field>
            <div className="space-y-2">
              <label className="flex items-center gap-2 text-sm text-ink-muted">
                <input
                  type="checkbox"
                  checked={shareMeals}
                  onChange={(event) => setShareMeals(event.target.checked)}
                  className="h-4 w-4 rounded border-border bg-surface"
                />
                Share my daily meal totals
              </label>
              <label className="flex items-center gap-2 text-sm text-ink-muted">
                <input
                  type="checkbox"
                  checked={shareDiary}
                  onChange={(event) => setShareDiary(event.target.checked)}
                  className="h-4 w-4 rounded border-border bg-surface"
                />
                Share foods and portions in my daily diary
              </label>
              <p className="text-xs text-ink-faint">
                Your Food audience in Privacy and sharing decides who can see
                this. Private notes stay private.
              </p>
              <label className="flex items-center gap-2 text-sm text-ink-muted">
                <input
                  type="checkbox"
                  checked={shareWeight}
                  onChange={(event) => setShareWeight(event.target.checked)}
                  className="h-4 w-4 rounded border-border bg-surface"
                />
                Share my weight and body metrics
              </label>
              <label className="flex items-center gap-2 text-sm text-ink-muted">
                <input
                  type="checkbox"
                  checked={shareTargets}
                  onChange={(event) => setShareTargets(event.target.checked)}
                  className="h-4 w-4 rounded border-border bg-surface"
                />
                Share my nutrition targets
              </label>
            </div>
          </div>
        </details>

        {error && (
          <p className="rounded-lg border border-danger-solid/40 bg-danger-solid/10 px-3 py-2 text-xs text-danger">
            {error}
          </p>
        )}
      </div>

      {showVisibilityPrompt && pendingVisibility && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-md rounded-xl border border-border bg-surface p-5">
            <h3 className="text-lg font-semibold">Update existing foods?</h3>
            <p className="mt-2 text-sm text-ink-muted">
              You changed the default visibility to{' '}
              <strong>{pendingVisibility}</strong>. Do you also want to update
              all your existing foods that were{' '}
              <strong>{profile.defaultFoodVisibility}</strong> to the new
              setting?
            </p>
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                className="btn-ghost"
                onClick={() => confirmVisibilityChange(false)}
              >
                No, just new foods
              </button>
              <button
                type="button"
                className="btn-primary"
                onClick={() => confirmVisibilityChange(true)}
              >
                Yes, update all
              </button>
            </div>
          </div>
        </div>
      )}
    </Panel>
  );
}
