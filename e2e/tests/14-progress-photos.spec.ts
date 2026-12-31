import { join } from 'node:path';
import { account, db, expect, signIn, snap, test } from '../support';

/**
 * Spec 055: progress photos. A separate consent first; Free has one slot; Plus chooses angles and
 * gets a slot for each. (The test server keeps no files, so no photo is stored here: the API side
 * is integration/progress-photos.integration.ts.)
 */
test('progress photos ask first, offer one slot, and one per chosen angle in Plus', async ({ page }) => {
  const ana = await account('Ana');
  await signIn(page, ana);
  await page.goto('/training/progress');
  await expect(page.getByRole('heading', { name: 'Progress photos' })).toBeVisible();
  // Free: one slot. The first tap asks whether body photos may be kept.
  await page.getByRole('button', { name: 'Add Progress photo' }).click();
  const consent = page.getByRole('dialog', { name: 'Keep progress photos?' });
  await expect(consent).toBeVisible();
  await snap(page, '14-progress-consent');
  await consent.getByRole('button', { name: 'Agree and continue' }).click();
  await expect(consent).toHaveCount(0);
  await expect(page.getByText(/With Plus, choose up to ten angles/)).toBeVisible();
  await snap(page, '14-progress-free');

  // Plus: choose angles; a slot for each.
  await (await db()).collection('entitlements').updateOne({ userId: ana.id }, { $set: { userId: ana.id, plus: { source: 'comp', active: true } } }, { upsert: true });
  await page.reload();
  // Front, side and back are there from the start; Angles adds more.
  for (const label of ['Front, relaxed', 'Side, relaxed', 'Back, relaxed']) await expect(page.getByRole('button', { name: `Add ${label}` })).toBeVisible();
  await page.getByRole('button', { name: 'Angles', exact: true }).click();
  const chooser = page.getByRole('dialog', { name: 'Your angles' });
  await expect(chooser.getByLabel(/Front, relaxed/)).toBeChecked();
  await chooser.getByLabel(/Front double biceps/).check();
  await chooser.getByRole('button', { name: 'Save' }).click();
  for (const label of ['Front, relaxed', 'Side, relaxed', 'Back, relaxed', 'Front double biceps']) {
    await expect(page.getByRole('button', { name: `Add ${label}` })).toBeVisible();
  }
  await snap(page, '14-progress-plus');
  // Plus: an angle's slot opens the camera with a guide (an outline, before the first photo).
  await page.getByRole('button', { name: 'Add Front double biceps' }).click();
  const camera = page.getByRole('dialog', { name: 'Camera: Front double biceps' });
  await expect(camera).toBeVisible();
  await expect(camera.getByRole('button', { name: 'Choose from your photos' })).toBeVisible();
  await snap(page, '14-progress-camera');
  await camera.getByRole('button', { name: 'Close the camera' }).click();
  await expect(camera).toHaveCount(0);
  await page.emulateMedia({ colorScheme: 'dark' });
  await snap(page, '14-progress-plus-dark');
  await page.emulateMedia({ colorScheme: 'light' });

  // Plus with no angles chosen: the one slot opens the guided camera too, never the phone's picker.
  await page.getByRole('button', { name: 'Angles', exact: true }).click();
  const angles = page.getByRole('dialog', { name: 'Your angles' });
  const ticked = angles.getByRole('checkbox', { checked: true });
  while ((await ticked.count()) > 0) await ticked.first().uncheck();
  await angles.getByRole('button', { name: 'Save' }).click();
  await page.getByRole('button', { name: 'Add Progress photo' }).click();
  const single = page.getByRole('dialog', { name: 'Camera: Progress photo' });
  await expect(single).toBeVisible();
  await single.getByRole('button', { name: 'Close the camera' }).click();
});

test('the camera shows the last photo as soon as it loads, even after it opened (LP-568)', async ({ page }) => {
  const ana = await account('Ana');
  const store = await db();
  await store.collection('entitlements').updateOne({ userId: ana.id }, { $set: { userId: ana.id, plus: { source: 'comp', active: true } } }, { upsert: true });
  // The test server keeps no files: a last photo whose link is refused until the camera is open.
  // On the API's address, not the site's: the service worker would answer for that one.
  const photo = '/stored/last.jpg';
  let works = false;
  let ahead = 0;
  await page.route((url) => url.pathname === photo, (route) => {
    const headers = { 'access-control-allow-origin': '*' };
    if (works) return route.fulfill({ path: join(__dirname, '../../apps/web/public/meal-tests/banana-oatmeal.jpg'), headers });
    ahead += 1;
    return route.fulfill({ status: 403, body: '', headers });
  });
  await page.route((url) => url.pathname === '/api/training/progress', async (route) => {
    const response = await route.fetch();
    const view = await response.json();
    const url = `${new URL(route.request().url()).origin}${photo}`;
    const photos = route.request().url().includes('angle=front') ? [{ id: 'last', day: '2026-12-01', angle: 'front', width: 900, height: 1200, photoUrl: url, createdAt: '2026-12-01T10:00:00.000Z' }] : [];
    await route.fulfill({ response, json: { ...view, consented: true, photos } });
  });
  await signIn(page, ana);
  await page.goto('/training/progress');
  await expect(page.getByRole('button', { name: 'Add Front, relaxed' })).toBeVisible();
  // Asked for before any camera is opened.
  await expect.poll(() => ahead).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Add Front, relaxed' }).click();
  const camera = page.getByRole('dialog', { name: 'Camera: Front, relaxed' });
  await expect(camera).toBeVisible();
  await expect(camera.getByText('Line yourself up with your last photo.')).toHaveCount(0);
  works = true;
  await expect(camera.getByText('Line yourself up with your last photo.')).toBeVisible({ timeout: 15_000 });
  await expect(camera.getByRole('slider', { name: 'How strongly the last photo shows' })).toBeVisible();
  await snap(page, '14-progress-camera-guide');
});
