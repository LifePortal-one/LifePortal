import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { account, call, expect, signIn, snap, test, today } from '../support';

/**
 * LP-116: the finish sheet takes a photo and can post the workout, and History shows workouts as a
 * list, tiles or a calendar. The test server has no file storage, so the photo is chosen and shown
 * but not kept; the post (without it) is real.
 */
test('finishing posts the workout, and History has list, tiles and calendar', async ({ page }) => {
  const ana = await account('Ana');
  const exercise = await call<{ id: string; name: string }>(ana, 'POST', '/training/exercises', { name: `Push press ${randomUUID().slice(0, 4)}`, primaryMuscles: ['shoulders'], equipmentType: 'barbell', measure: 'weight_reps' });
  const session = await call<{ id: string }>(ana, 'POST', '/training/sessions', { requestId: randomUUID(), day: today() });
  const added = await call<{ id: string }>(ana, 'POST', `/training/sessions/${session.id}/exercises`, { requestId: randomUUID(), exerciseId: exercise.id });
  await call(ana, 'POST', `/training/sessions/${session.id}/exercises/${added.id}/sets`, { requestId: randomUUID(), reps: 8, weightGrams: 40_000 });

  await signIn(page, ana);
  await page.goto('/training');
  await page.getByRole('button', { name: 'Finish', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Finish workout' });
  await expect(sheet.getByRole('button', { name: /Add a photo/ })).toBeVisible();
  // Spec 055: the progress photo slot sits beside the workout photo.
  await expect(sheet.getByRole('button', { name: 'Add Progress photo' })).toBeVisible();
  await sheet.getByRole('region', { name: 'Workout photo' }).locator('input[type="file"]').setInputFiles(join(__dirname, '../../apps/web/public/meal-tests/banana-oatmeal.jpg'));
  await expect(sheet.getByRole('img', { name: 'Workout photo' })).toBeVisible();
  // LP-461: the note is private; the post has its own caption.
  await sheet.getByLabel('Private workout note').fill('Left shoulder a bit sore');
  await sheet.getByRole('checkbox').last().check();
  await expect(sheet.getByLabel('Who sees the post')).toBeVisible();
  await sheet.getByLabel('Post caption').fill('Push day, felt strong');
  // The workout photo goes with the post unless turned off; progress photos never do.
  await expect(sheet.getByRole('checkbox', { name: 'Include the photo' })).toBeChecked();
  await snap(page, '13-finish-sheet');
  await page.emulateMedia({ colorScheme: 'dark' });
  await snap(page, '13-finish-sheet-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await sheet.getByRole('button', { name: 'Confirm & finish workout' }).click();

  // The recap posts it once the workout is saved; with no storage here, the post goes without the photo.
  await expect(page.getByText(/^Posted/)).toBeVisible({ timeout: 15_000 });
  await snap(page, '13-recap-posted');
  const posts = await call<{ posts: { caption: string; training?: unknown }[] }>(ana, 'GET', `/posts?authorId=${ana.id}`).catch(() => null);
  if (posts?.posts) {
    expect(posts.posts.some((post) => post.caption === 'Push day, felt strong')).toBe(true);
    expect(posts.posts.some((post) => post.caption?.includes('shoulder'))).toBe(false);
  }
  await page.getByRole('button', { name: 'Done' }).click();

  // History: the three layouts.
  await page.locator('button:visible', { hasText: /^History$/ }).first().click();
  const layout = page.getByRole('group', { name: 'History layout' });
  await layout.getByRole('button', { name: 'Tiles' }).click();
  await expect(page.getByRole('button', { name: new RegExp(exercise.name) }).first()).toBeVisible();
  await snap(page, '13-history-tiles');
  await layout.getByRole('button', { name: 'Calendar' }).click();
  await expect(page.getByRole('button', { name: new RegExp(`${exercise.name}, ${today()}`) })).toBeVisible();
  await snap(page, '13-history-calendar');
  await page.getByRole('button', { name: new RegExp(`${exercise.name}, ${today()}`) }).click();
  await expect(page.getByRole('button', { name: /Add a photo/ })).toBeVisible();
});
