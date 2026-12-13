import { randomUUID } from 'node:crypto';
import type { ExerciseListItem } from '@life-portal/shared-types';
import { account, call, expect, signIn, snap, test, today } from '../support';

/**
 * LP-115: the new post's two pickers. Food (diary, foods with "New food", recipes with "New
 * recipe", database) and Training (workouts, plans with "New plan", own exercises with "New
 * exercise"). Today's finished workout is one tap away.
 */
test('a finished workout is attached from the Training picker, and Food makes a recipe in place', async ({ page }) => {
  const ana = await account('Ana');
  const day = today();
  const bench = await call<ExerciseListItem>(ana, 'POST', '/training/exercises', { name: `Push day press ${randomUUID().slice(0, 4)}`, primaryMuscles: ['chest'], equipmentType: 'barbell', measure: 'weight_reps' });
  const session = await call<{ id: string }>(ana, 'POST', '/training/sessions', { requestId: randomUUID(), day });
  const added = await call<{ id: string }>(ana, 'POST', `/training/sessions/${session.id}/exercises`, { requestId: randomUUID(), exerciseId: bench.id });
  await call(ana, 'POST', `/training/sessions/${session.id}/exercises/${added.id}/sets`, { requestId: randomUUID(), reps: 8, weightGrams: 60_000 });
  await call(ana, 'POST', `/training/sessions/${session.id}/finish`, { endedAt: new Date().toISOString() });

  await signIn(page, ana);
  await page.goto('/new');
  // One button for Food and one for Training; nothing else makes things any more.
  await expect(page.getByRole('button', { name: 'Add from Food' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Create a food, recipe/ })).toHaveCount(0);
  await snap(page, '12-composer-toolbar');

  await page.getByRole('button', { name: 'Add from Training' }).click();
  const picker = page.getByRole('dialog', { name: 'Add from Training' });
  await expect(picker.getByRole('button', { name: new RegExp(bench.name) })).toBeVisible();
  await snap(page, '12-training-picker');
  await page.emulateMedia({ colorScheme: 'dark' });
  await snap(page, '12-training-picker-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  // Plans and Exercises each make something new from their own tab.
  await picker.getByRole('button', { name: 'Exercises', exact: true }).click();
  await expect(picker.getByRole('button', { name: 'New exercise' })).toBeVisible();
  await expect(picker.getByRole('button', { name: new RegExp(bench.name) })).toBeVisible();
  await snap(page, '12-training-picker-exercises');
  await picker.getByRole('button', { name: 'Workouts', exact: true }).click();
  await picker.getByRole('button', { name: new RegExp(bench.name) }).click();
  await expect(page.getByRole('dialog', { name: 'Add from Training' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Replace the training' })).toBeVisible();

  await page.getByRole('button', { name: 'Add from Food' }).click();
  const food = page.getByRole('dialog', { name: 'Add from Food' });
  await food.getByRole('button', { name: 'Recipes', exact: true }).click();
  await snap(page, '12-food-picker-recipes');
  await food.getByRole('button', { name: 'New recipe' }).click();
  await expect(page.getByRole('dialog').last()).toBeVisible();
});

test('the Share button follows the connection while a post is being written (LP-411)', async ({ page }) => {
  const ana = await account('Ana');
  await signIn(page, ana);
  await page.goto('/new');
  await page.getByPlaceholder(/title/i).first().fill('Written on the train');
  const share = page.getByRole('button', { name: 'Share', exact: true });
  const later = page.getByRole('button', { name: 'Post later', exact: true });
  await expect(share).toBeEnabled();

  // Nothing is typed or tapped from here on: the connection alone changes the button.
  await page.context().setOffline(true);
  await expect(later).toBeVisible();
  await expect(page.getByText(/^No connection/)).toBeVisible();
  await snap(page, '12-composer-offline');

  await page.context().setOffline(false);
  await expect(share).toBeVisible();
  await expect(later).toHaveCount(0);
});
