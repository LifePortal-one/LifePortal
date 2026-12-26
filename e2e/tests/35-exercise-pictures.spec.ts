import { randomUUID } from 'node:crypto';
import { MUSCLES } from '../../libs/shared/types/src/lib/training';
import { account, call, expect, signIn, snap, test, today } from '../support';

const TIERS = ['Initiate', 'Explorer', 'Challenger', 'Achiever', 'Veteran', 'Elite', 'Master', 'Legend'];

/** LP-531: an exercise is marked by its muscle, on the person's own figure; the rank ends its row. */
test('exercises show the muscle they work, and a rank that grows', async ({ page }) => {
  const ana = await account('Ana');
  await call(ana, 'PATCH', '/nutrition/profile', { sex: 'female' }).catch(() => call(ana, 'PUT', '/nutrition/profile', { sex: 'female' }));
  const ids: string[] = [];
  for (const [index, muscle] of MUSCLES.entries()) {
    const made = await call<{ id: string }>(ana, 'POST', '/training/exercises', { name: `E2E ${String(index).padStart(2, '0')} ${muscle.replace('_', ' ')}`, primaryMuscles: [muscle], equipmentType: 'cable', measure: 'weight_reps' });
    ids.push(made.id);
  }
  await page.route(/\/api\/training\/ranks\?/, (route) =>
    route.fulfill({ json: TIERS.map((tier, index) => ({ exerciseId: ids[index + 1], status: index === 2 ? 'inactive' : 'ranked', tier, division: ['III', 'II', 'I'][index % 3] })) }),
  );
  const session = await call<{ id: string }>(ana, 'POST', '/training/sessions', { requestId: randomUUID(), day: today() });
  for (const id of [ids[9], ids[5]]) await call(ana, 'POST', `/training/sessions/${session.id}/exercises`, { requestId: randomUUID(), exerciseId: id });

  await signIn(page, ana);
  await page.goto('/training');
  const lats = page.locator('[data-exercise-tile="lats"]').first();
  await expect(lats).toBeVisible();
  await expect(lats.locator('span')).toHaveAttribute('style', /muscles-female/);
  await snap(page, '35-workout-light');

  await page.getByRole('tab', { name: 'Exercises' }).or(page.getByRole('button', { name: 'Exercises' })).first().click();
  await page.getByPlaceholder('Search exercises').first().fill('e2e');
  const legend = page.getByRole('img', { name: 'Legend II' });
  await expect(legend).toBeVisible();
  const [large, small] = await Promise.all([legend.boundingBox(), page.getByRole('img', { name: 'Initiate III' }).boundingBox()]);
  expect(large!.width).toBeGreaterThan(small!.width);
  await legend.scrollIntoViewIfNeeded();
  await page.mouse.wheel(0, 150);
  await snap(page, '35-exercises-light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await snap(page, '35-exercises-dark');
});
