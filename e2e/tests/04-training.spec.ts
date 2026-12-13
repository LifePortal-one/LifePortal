import { randomUUID } from 'node:crypto';
import { account, call, expect, signIn, snap, test, today } from '../support';

test('training opens, and a workout started today shows its exercises', async ({ page }) => {
  const ana = await account('Ana');
  await signIn(page, ana);
  await page.goto('/training');
  await expect(page.locator('main').first()).toBeVisible();
  await snap(page, '04-training');

  // A fresh database has no catalogue: the account makes its own exercises.
  const names = ['E2E bench press', 'E2E row'];
  const list: { id: string; name: string }[] = [];
  for (const name of names)
    list.push(await call<{ id: string; name: string }>(ana, 'POST', '/training/exercises', { name, primaryMuscles: ['chest'], equipmentType: 'barbell', measure: 'weight_reps' }));
  const session = await call<{ id: string }>(ana, 'POST', '/training/sessions', { requestId: randomUUID(), day: today() });
  for (const exercise of list) await call(ana, 'POST', `/training/sessions/${session.id}/exercises`, { requestId: randomUUID(), exerciseId: exercise.id });
  await page.reload();
  await expect(page.getByText(list[0].name).first()).toBeVisible();
  await snap(page, '04-workout');
});

test('while resting, the header follows the scroll and the timer never grows a gap', async ({ page }) => {
  const ana = await account('Ana');
  const session = await call<{ id: string }>(ana, 'POST', '/training/sessions', { requestId: randomUUID(), day: today() });
  let first = '';
  for (const name of ['E2E squat', 'E2E press', 'E2E row', 'E2E curl', 'E2E dip', 'E2E lunge']) {
    const exercise = await call<{ id: string }>(ana, 'POST', '/training/exercises', { name, primaryMuscles: ['quadriceps'], equipmentType: 'barbell', measure: 'weight_reps' });
    const added = await call<{ id: string }>(ana, 'POST', `/training/sessions/${session.id}/exercises`, { requestId: randomUUID(), exerciseId: exercise.id });
    first ||= added.id;
  }
  await call(ana, 'POST', `/training/sessions/${session.id}/exercises/${first}/sets`, { requestId: randomUUID(), reps: 5, weightGrams: 60_000 });
  await signIn(page, ana);
  await page.goto('/training');
  const timer = page.getByTestId('rest-timer').filter({ visible: true }).first();
  await expect(timer).toBeVisible();
  const header = page.locator('header.portal-header').first();
  const height = async () => (await timer.boundingBox())!.height;
  const shift = () => header.evaluate((node) => new DOMMatrix(getComputedStyle(node).transform).m42);

  // Scrolling from the top hides the header; the timer keeps its size (no gap above it).
  const before = await height();
  await page.mouse.wheel(0, 120);
  await page.waitForTimeout(400);
  expect(Math.abs((await height()) - before)).toBeLessThan(1);

  // Far down, the header is gone; a small scroll back shows a little and then hides again.
  await page.mouse.wheel(0, 600);
  await page.waitForTimeout(400);
  const full = (await header.boundingBox())!.height;
  expect(await shift()).toBeCloseTo(-full, 0);
  await page.mouse.wheel(0, -12);
  await page.waitForTimeout(400);
  expect(await shift()).toBeCloseTo(-full, 0);
  // A bigger one brings it all the way in.
  await page.mouse.wheel(0, -(full * 0.7));
  await page.waitForTimeout(500);
  expect(Math.abs(await shift())).toBeLessThan(1);
  // The timer sits right under it.
  expect(Math.abs((await timer.boundingBox())!.y - (await header.boundingBox())!.height)).toBeLessThan(2);
  await snap(page, '04-rest-timer-header');
});

test('History shows a run another app saved to Apple Health, apart from ours (LP-153)', async ({ page }) => {
  const ana = await account('Ana');
  const started = new Date(Date.now() - 3 * 3600_000);
  await call(ana, 'POST', '/training/external-workouts/sync', {
    provider: 'appleHealth',
    upserts: [
      {
        healthId: randomUUID(),
        activity: 'run',
        sourceName: 'Apple Watch',
        startedAt: started.toISOString(),
        endedAt: new Date(started.getTime() + 32 * 60_000).toISOString(),
        day: today(),
        durationSeconds: 32 * 60,
        energyKcal: 310,
        distanceMeters: 5200,
      },
    ],
    deletes: [],
  });
  await signIn(page, ana);
  await page.goto('/training');
  await page.getByRole('tab', { name: 'History' }).filter({ visible: true }).first().click();
  await expect(page.getByText('From Apple Watch').first()).toBeVisible();
  await expect(page.getByText('5.2 km').first()).toBeVisible();
  await snap(page, '04-history-other-apps');
});

test('a workout started on the screen is at its top at once, and counts in the week (LP-400)', async ({ page }) => {
  const ana = await account('Ana');
  await signIn(page, ana);
  await page.goto('/training');
  const hero = page.getByText('A fresh week. Time to get moving.');
  await expect(hero).toBeVisible();
  await page.getByRole('button', { name: 'Start empty' }).click();
  await expect(page.getByRole('button', { name: 'Start empty' })).toBeHidden();
  await expect(hero).toBeHidden({ timeout: 1_000 });
  // The hero on the other tabs counts it too, without a reload.
  await page.getByRole('tab', { name: 'Plans' }).click();
  await expect(page.getByText('Workout in progress. Keep going.')).toBeVisible();
});

test('with every set logged, the workout bar says so in full beside the rest countdown (LP-401)', async ({ page }) => {
  const ana = await account('Ana');
  const exercise = await call<{ id: string }>(ana, 'POST', '/training/exercises', { name: 'E2E press', primaryMuscles: ['chest'], equipmentType: 'barbell', measure: 'weight_reps' });
  const session = await call<{ id: string }>(ana, 'POST', '/training/sessions', { requestId: randomUUID(), day: today() });
  const added = await call<{ id: string }>(ana, 'POST', `/training/sessions/${session.id}/exercises`, { requestId: randomUUID(), exerciseId: exercise.id });
  await call(ana, 'POST', `/training/sessions/${session.id}/exercises/${added.id}/sets`, { requestId: randomUUID(), reps: 5, weightGrams: 60_000 });
  await signIn(page, ana);
  await page.goto('/');
  const bar = page.getByRole('button', { name: /^Workout in progress, / });
  await expect(bar.getByText('Ready to finish')).toBeVisible();
  // The rest is running: elapsed time and countdown, two clocks.
  await expect(bar.getByText(/^\s*\d+:\d\d$/)).toHaveCount(2);
  const line = bar.getByText('Every exercise done', { exact: true });
  await expect(line).toBeVisible();
  expect(await line.evaluate((node) => node.scrollWidth <= node.clientWidth)).toBe(true);
  await snap(page, '04-workout-bar-done');
});
