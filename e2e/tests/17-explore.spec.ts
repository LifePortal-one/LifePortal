import { randomUUID } from 'node:crypto';
import { account, call, expect, signIn, snap, test } from '../support';

/**
 * LP-38: the Search tab is a search bar over Explore, a grid of public posts drawn as tiles (a
 * food's numbers, a training plan's shape, text as a quote); typing turns it into plain rows of
 * people and pages, a page without "Add friend".
 */
test('Search shows Explore tiles, and people and pages as rows', async ({ page }) => {
  // Ana looks; Beka and Cara post publicly and can be found (Explore shows others' posts).
  const ana = await account('Ana Explorer');
  const beka = await account('Beka Explorer');
  const cara = await account('Cara Explorer');
  for (const [who, name] of [[beka, 'beka'], [cara, 'cara']] as const)
    await call(who, 'PUT', '/social/me', { username: `${name}-${randomUUID().slice(0, 6)}`, displayName: `${name[0].toUpperCase()}${name.slice(1)} Explorer`, bio: '', discoverable: true });

  // A food post, with the numbers the tile shows.
  const food = await call<{ id: string }>(cara, 'POST', '/nutrition/foods', {
    name: 'Overnight oats', servingSize: 300, entryMode: 'per_serving', energyKcal: 420, proteinMg: 24_000, carbMg: 55_000, fatMg: 11_000,
  });
  const source = { kind: 'food', foodId: food.id };
  const preview = await call<{ previewHash: string }>(cara, 'POST', '/posts/preview', { source });
  await call(cara, 'POST', '/posts', { requestId: randomUUID(), title: 'Overnight oats', caption: 'Ready when I wake up.', audience: 'public', source, previewHash: preview.previewHash });

  // A training plan post.
  const exercise = async (name: string) => (await call<{ id: string }>(beka, 'POST', '/training/exercises', { name, primaryMuscles: ['chest'], equipmentType: 'barbell', measure: 'weight_reps' })).id;
  const [bench, rowing, squat] = [await exercise('Bench press'), await exercise('Barbell row'), await exercise('Back squat')];
  const plan = await call<{ id: string }>(beka, 'POST', '/training/plans', {
    requestId: randomUUID(),
    name: 'Strong in 8 weeks',
    workouts: [
      { name: 'Upper', exercises: [{ exerciseId: bench, targets: [{ type: 'working', reps: 5 }] }, { exerciseId: rowing, targets: [{ type: 'working', reps: 8 }] }] },
      { name: 'Lower', exercises: [{ exerciseId: squat, targets: [{ type: 'working', reps: 5 }] }] },
    ],
  });
  const training = { kind: 'plan', planId: plan.id };
  const trainingPreview = await call<{ trainingHash: string }>(beka, 'POST', '/posts/preview', { training });
  await call(beka, 'POST', '/posts', { requestId: randomUUID(), title: '', caption: 'Three days a week.', audience: 'public', training, trainingHash: trainingPreview.trainingHash });

  // Text alone.
  await call(cara, 'POST', '/posts', { requestId: randomUUID(), title: '', caption: 'Week 3 of eating more protein: easier than I thought.', audience: 'public' });

  // A page, to find by name.
  const shop = await call<{ id: string; username: string }>(beka, 'POST', '/pages', { name: 'Explore Comics', username: `comics-${randomUUID().slice(0, 6)}`, bio: '' });

  await signIn(page, ana);
  await page.goto('/search');
  const grid = page.getByLabel('Explore');
  await expect(grid.getByText('Overnight oats').first()).toBeVisible();
  await expect(grid.getByText('420')).toBeVisible();
  await expect(grid.getByText('Training plan')).toBeVisible();
  await expect(grid.getByText('3', { exact: true })).toBeVisible();
  await expect(grid.getByText('Week 3 of eating more protein', { exact: false })).toBeVisible();
  await snap(page, '17-explore');
  await page.emulateMedia({ colorScheme: 'dark' });
  await snap(page, '17-explore-dark');
  await page.emulateMedia({ colorScheme: 'light' });

  // Filters: a type, then a kcal limit the 420 kcal oats do not meet.
  await page.getByRole('button', { name: 'Training', exact: true }).click();
  const posts = page.getByLabel('Posts');
  await expect(posts.getByText('Strong in 8 weeks')).toBeVisible();
  await expect(posts.getByText('Overnight oats')).toHaveCount(0);
  await page.getByRole('button', { name: 'Meals', exact: true }).click();
  await expect(posts.getByText('Overnight oats').first()).toBeVisible();
  await snap(page, '17-search-filter');
  await page.getByRole('button', { name: 'Under 400 kcal' }).click();
  await expect(posts.getByText('No public posts match these filters yet.')).toBeVisible();
  await page.getByRole('button', { name: 'Under 600 kcal' }).click();
  await expect(posts.getByText('Overnight oats').first()).toBeVisible();
  await page.getByRole('button', { name: /Under 600 kcal/ }).click();
  await page.getByRole('button', { name: /Meals/ }).click();

  // Words find posts by what they hold (an exercise in a plan) as well as people.
  await page.getByLabel('Search people, pages and posts').fill('squat');
  await expect(posts.getByText('Strong in 8 weeks')).toBeVisible();

  await page.getByLabel('Search people, pages and posts').fill('Explore Comics');
  const row = page.getByRole('link', { name: /Explore Comics/ });
  await expect(row).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add friend' })).toHaveCount(0);
  await snap(page, '17-search-rows');
  // LP-573: the field has its own clear button, and Explore comes back.
  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(page.getByLabel('Search people, pages and posts')).toHaveValue('');
  await expect(grid.getByText('Overnight oats').first()).toBeVisible();
  await page.getByLabel('Search people, pages and posts').fill('Explore Comics');
  await row.click();
  await expect(page).toHaveURL(new RegExp(`/people/${shop.id}`));
});
