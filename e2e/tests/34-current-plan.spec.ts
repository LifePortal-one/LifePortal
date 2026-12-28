import { randomUUID } from 'node:crypto';
import { account, call, expect, signIn, snap, test, today } from '../support';

/** LP-530: switching to a plan leaves only its next workout on the Workout tab. */
test('one plan is current: "Use this plan" replaces the one before it', async ({ page }) => {
  const ana = await account('Ana');
  const exercise = await call<{ id: string }>(ana, 'POST', '/training/exercises', { name: 'E2E row', primaryMuscles: ['lats'], equipmentType: 'barbell', measure: 'weight_reps' });
  const make = (name: string, days: string[]) =>
    call<{ id: string; workouts: { id: string }[] }>(ana, 'POST', '/training/plans', {
      requestId: randomUUID(),
      name,
      workouts: days.map((day) => ({ name: day, exercises: [{ exerciseId: exercise.id, targets: [{ type: 'working', reps: 8 }] }] })),
    });
  const old = await make('Push Pull Legs', ['Push', 'Pull']);
  const fresh = await make('Upper Focus', ['Upper A', 'Upper B']);
  const session = await call<{ id: string; exercises: { id: string }[] }>(ana, 'POST', '/training/sessions', { requestId: randomUUID(), day: today(), planId: old.id, planWorkoutId: old.workouts[0].id });
  await call(ana, 'POST', `/training/sessions/${session.id}/exercises/${session.exercises[0].id}/sets`, { requestId: randomUUID(), reps: 8, weightGrams: 40_000 });
  await call(ana, 'POST', `/training/sessions/${session.id}/finish`, {});

  await signIn(page, ana);
  await page.goto('/training');
  await expect(page.getByRole('button', { name: 'Start Pull from Push Pull Legs' })).toBeVisible();

  await page.goto(`/training?plan=${fresh.id}`);
  await page.getByRole('button', { name: 'Use this plan' }).click();
  await expect(page.getByText('Current plan')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Use this plan' })).toHaveCount(0);

  await page.goto('/training');
  await expect(page.getByRole('button', { name: 'Start Upper A from Upper Focus' })).toBeVisible();
  await expect(page.getByRole('button', { name: /from Push Pull Legs/ })).toHaveCount(0);
  await snap(page, '34-current-plan');

  // LP-556: skipped, the plan goes on to its next workout; Undo brings it back.
  await page.getByRole('button', { name: 'Skip Upper A' }).click();
  await expect(page.getByRole('button', { name: 'Start Upper B from Upper Focus' })).toBeVisible();
  await expect(page.getByText('Skipped Upper A.')).toBeVisible();
  await snap(page, '34-skipped');
  await page.emulateMedia({ colorScheme: 'dark' });
  await snap(page, '34-skipped-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByRole('button', { name: 'Start Upper A from Upper Focus' })).toBeVisible();
  await expect(page.getByText('Skipped Upper A.')).toHaveCount(0);

  await page.goto(`/training?plan=${old.id}`);
  await expect(page.getByRole('heading', { name: 'When you used it' })).toBeVisible();
  await expect(page.getByText(/· 1 day · 1 workout$/)).toBeVisible();
  await snap(page, '34-plan-used');
});
