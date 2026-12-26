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

  // LP-532: the ranks, all eight, and Legend's glow turning on the one large emblem.
  const position = { milestone: 22, tier: 'Legend', division: 'II', score: 2300, nextScore: 2400, progress: 400, basis: { setId: 's', sessionId: 'w', day: today(), reps: 5, loadGrams: 160_000, oneRepMaxGrams: 184_000, bodyWeightGrams: 80_000, bodyWeightDay: today() } };
  await page.route(/\/api\/training\/exercises\/[0-9a-f]{24}\/rank/, (route) =>
    route.fulfill({ json: { exerciseId: ids[8], status: 'ranked', benchmark: { version: 'v1', draft: false, method: 'e1rm', standards: 'men', referenceBodyWeightGrams: 80_000, tierStarts: [0, 550, 850, 1100, 1400, 1650, 1900, 2150], basis: 'v1' }, current: position, highest: { ...position, version: 'v1' }, windowDays: 90, excluded: { implausible: 0, noBodyWeight: 0, machine: 0 } } }),
  );
  await page.getByRole('button', { name: /E2E 08/ }).first().click();
  await page.getByRole('tab', { name: 'Rank' }).or(page.getByRole('button', { name: 'Rank', exact: true })).first().click();
  await snap(page, '35-rank-dark');
  await page.getByRole('button', { name: /All ranks/ }).click();
  await expect(page.getByTestId('legend-glow')).toBeVisible();
  await page.waitForTimeout(700);
  // LP-533: in the list of all ranks, each emblem is larger than the one below it.
  const widths = await Promise.all(TIERS.map(async (tier) => (await page.locator(`[data-rung="${tier}"] [data-tier]`).boundingBox())!.width));
  for (const [i, width] of widths.entries()) if (i) expect(width).toBeGreaterThan(widths[i - 1]);
  await snap(page, '35-ranks-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await snap(page, '35-ranks-light');
  await page.locator('[data-rung="Challenger"]').scrollIntoViewIfNeeded();
  await page.locator('[data-rung="Initiate"]').scrollIntoViewIfNeeded();
  await snap(page, '35-ranks-light-low');
});
