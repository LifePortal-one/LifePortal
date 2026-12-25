import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { account, call, expect, signIn, snap, test } from '../support';

// This browser cannot play the real clips' format, and none are in the repository. DEMO_CLIPS names a
// folder of <figure>-<mode>.webm to see real ones in the screenshots.
const clip = (name: string) => readFileSync(process.env['DEMO_CLIPS'] ? `${process.env['DEMO_CLIPS']}/${name}.webm` : join(__dirname, '../fixtures/short.webm'));
const demo = Object.fromEntries(['male', 'female'].map((figure) => [figure, Object.fromEntries(['light', 'dark'].map((mode) => [mode, `https://clips.test/demo-clip/${figure}-${mode}`]))]));

async function signedInWithSquat(page: Page) {
  const who = await account('Demo');
  await call(who, 'POST', '/training/exercises', { name: 'Demo squat', primaryMuscles: ['quadriceps'], equipmentType: 'barbell', measure: 'weight_reps' });
  await signIn(page, who);
}

/** Opens the exercise with clips added to the API's answer: only catalogue rows have real ones. */
async function openAbout(page: Page, figure?: 'male' | 'female') {
  await page.route(/\/api\/training\/exercises\/[0-9a-f]{24}(\?|$)/, async (route) => {
    const response = await route.fetch();
    return route.fulfill({ response, json: { ...(await response.json()), demo: { ...demo, ...(figure ? { figure } : {}) } } });
  });
  await page.goto('/training');
  await page.getByRole('tab', { name: 'Exercises' }).or(page.getByRole('button', { name: 'Exercises' })).first().click();
  await page.getByPlaceholder('Search exercises').first().fill('demo squat');
  await page.getByRole('button', { name: /Demo squat/ }).first().click();
}

/** LP-259: how an exercise is done, in its About tab, by a man or a woman. */
test('an exercise shows how it is done, by the figure chosen, in light and dark', async ({ page }) => {
  await page.route('**/demo-clip/*', (route) => route.fulfill({ contentType: 'video/webm', body: clip(route.request().url().split('/').pop()!) }));
  await signedInWithSquat(page);
  await openAbout(page);
  const video = page.locator('video');
  await expect(video).toHaveAttribute('src', /male-light/);
  await expect.poll(() => video.evaluate((each: HTMLVideoElement) => each.paused)).toBe(false);
  await snap(page, '33-exercise-demo-light');

  await page.getByRole('button', { name: 'Woman' }).click();
  await expect(video).toHaveAttribute('src', /female-light/);
  await page.emulateMedia({ colorScheme: 'dark' });
  await expect(video).toHaveAttribute('src', /female-dark/);
  await expect.poll(() => video.evaluate((each: HTMLVideoElement) => each.paused)).toBe(false);
  await snap(page, '33-exercise-demo-dark');
  await page.getByRole('button', { name: 'Pause' }).click();
  await expect.poll(() => video.evaluate((each: HTMLVideoElement) => each.paused)).toBe(true);

  // The choice stays on this device; with reduced motion nothing moves until Play.
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.reload();
  await openAbout(page);
  await expect(video).toHaveAttribute('src', /female-/);
  await expect(page.getByRole('button', { name: 'Play' })).toBeVisible();
  expect(await video.evaluate((each: HTMLVideoElement) => each.paused)).toBe(true);
});

test('someone whose sex is in the Food profile sees that figure and no switch', async ({ page }) => {
  await page.route('**/demo-clip/*', (route) => route.fulfill({ contentType: 'video/webm', body: clip(route.request().url().split('/').pop()!) }));
  await signedInWithSquat(page);
  await openAbout(page, 'female');
  await expect(page.locator('video')).toHaveAttribute('src', /female-light/);
  await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
  await expect(page.getByRole('group', { name: 'Who shows it' })).toHaveCount(0);
  await snap(page, '33-exercise-demo-own-figure');
});

test('a clip that cannot load leaves the rest of the tab', async ({ page }) => {
  await page.route('**/demo-clip/*', (route) => route.abort());
  await signedInWithSquat(page);
  await openAbout(page);
  await expect(page.getByText('Main muscles')).toBeVisible();
  await expect(page.locator('video')).toHaveCount(0);
});
