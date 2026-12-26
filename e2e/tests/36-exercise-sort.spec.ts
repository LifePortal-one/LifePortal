import { randomUUID } from 'node:crypto';
import { account, call, db, expect, signIn, snap, test, today } from '../support';

/** LP-537: the exercise list can start with the highest strength ranks, and remembers it. */
test('exercises sort by the highest rank', async ({ page }) => {
  const ana = await account('Ana');
  await call(ana, 'PUT', '/training/profile', { rankStandards: 'women' });
  await call(ana, 'PUT', '/nutrition/weigh-ins', { day: today(), weightGrams: 60_000 });
  const session = await call<{ id: string }>(ana, 'POST', '/training/sessions', { requestId: randomUUID(), day: today() });
  // The screen tests' database has no catalogue, and only its exercises have ranks: two rows of it.
  const store = await db();
  const lifts: [string, string, string, number][] = [
    ['fedb:Barbell_Bench_Press_-_Medium_Grip', 'Barbell Bench Press', 'chest', 30_000],
    ['fedb:Barbell_Squat', 'Barbell Squat', 'quadriceps', 110_000],
  ];
  for (const [seedKey, name, muscle, weightGrams] of lifts) {
    const values = { name, aliases: [], searchName: name.toLowerCase(), primaryMuscles: [muscle], secondaryMuscles: [], equipmentType: 'barbell', measure: 'weight_reps', archived: false };
    await store.collection('exercises').updateOne({ seedKey }, { $setOnInsert: values }, { upsert: true });
    const lift = { id: String((await store.collection('exercises').findOne({ seedKey }))!._id) };
    const row = await call<{ id: string }>(ana, 'POST', `/training/sessions/${session.id}/exercises`, { requestId: randomUUID(), exerciseId: lift.id });
    await call(ana, 'POST', `/training/sessions/${session.id}/exercises/${row.id}/sets`, { requestId: randomUUID(), reps: 5, weightGrams });
  }
  await call(ana, 'POST', `/training/sessions/${session.id}/finish`, {});

  await signIn(page, ana);
  await page.goto('/training');
  const open = () => page.getByRole('tab', { name: 'Exercises' }).or(page.getByRole('button', { name: 'Exercises' })).first().click();
  await open();
  const emblems = page.locator('li [data-tier]');
  await expect(emblems).toHaveCount(2);
  const sort = page.getByLabel('Sort by');
  await expect(sort).toHaveValue('recent');
  const first = page.locator('li:has([data-tier])').first();
  await expect(first).toContainText(/Bench/i);
  await sort.selectOption('rank');
  await expect(first).toContainText(/Squat/i);
  await snap(page, '36-sorted-light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await snap(page, '36-sorted-dark');

  await page.reload();
  await open();
  await expect(page.getByLabel('Sort by')).toHaveValue('rank');
  await expect(first).toContainText(/Squat/i);
});
