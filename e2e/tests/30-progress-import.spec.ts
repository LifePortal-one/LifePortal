import type { Page } from '@playwright/test';
import sharp from 'sharp';
import type { ProgressPhotosView } from '@life-portal/shared-types';
import { account, expect, signIn, snap, test } from '../support';

/**
 * LP-505: photos from before the app: dates read from the files, checked in one list, added without
 * replacing any. The test server keeps no files, so the photos' API is answered here.
 */
test.use({ serviceWorkers: 'block' });

async function shot(name: string, colour: string, taken?: string) {
  let picture = sharp({ create: { width: 900, height: 1200, channels: 3, background: colour } }).jpeg();
  if (taken) picture = picture.withExif({ IFD2: { DateTimeOriginal: `${taken.replace(/-/g, ':')} 08:15:00` } });
  return { name, mimeType: 'image/jpeg', buffer: await picture.toBuffer() };
}

async function answer(page: Page, view: Partial<ProgressPhotosView>, taken: (day: string) => boolean) {
  const sent: { day: string; angle?: string; keepExisting?: boolean; photo: string }[] = [];
  await page.route(/\/api\/training\/progress\?/, (route) => route.fulfill({ json: { consented: true, plus: false, angles: [], unassigned: 0, photos: [], ...view } }));
  await page.route(/\/api\/training\/progress\/photos\?/, (route) => {
    const body = route.request().postDataJSON();
    if (taken(body.day)) return route.fulfill({ status: 409, json: { statusCode: 409, code: 'SLOT_TAKEN', message: 'There is already a photo for that day.' } });
    sent.push(body);
    return route.fulfill({ json: { id: 'a'.repeat(24), day: body.day, width: 900, height: 1200, createdAt: '2026-12-01T00:00:00.000Z' } });
  });
  return sent;
}

test('older photos bring their dates, and none is replaced', async ({ page }) => {
  await signIn(page, await account('Ana'));
  const sent = await answer(page, { plus: true, angles: ['front', 'side'] }, (day) => day === '2022-05-01');
  await page.goto('/training/progress');
  await expect(page.getByRole('button', { name: 'Add older photos' })).toBeVisible();
  await page.getByLabel('Older photos', { exact: true }).setInputFiles([
    await shot('DSC_1.jpg', '#a08070', '2023-06-10'),
    await shot('DSC_2.jpg', '#907060', '2021-04-03'),
    await shot('DSC_3.jpg', '#806050', '2022-05-01'),
    await shot('IMG-20220901-WA0001.jpg', '#705040'),
    await shot('front.jpg', '#604030'),
    await shot('DSC_4.jpg', '#503020', '2021-04-03'),
    { name: 'broken.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('not a photo') },
  ]);
  const dialog = page.getByRole('dialog', { name: 'Add older photos' });
  const dates = dialog.getByLabel('Date taken');
  await expect(dates).toHaveCount(6);
  expect(await dates.evaluateAll((all) => all.map((each) => (each as HTMLInputElement).value))).toEqual(['', '2021-04-03', '2021-04-03', '2022-05-01', '2022-09-01', '2023-06-10']);
  await expect(dialog.getByText('One photo could not be opened here.')).toBeVisible();
  await expect(dialog.getByText('This date is a guess. Is it right?')).toHaveCount(1);
  await expect(dialog.getByRole('button', { name: 'Add 0 photos' })).toBeDisabled();

  await dialog.getByLabel('Angle of all photos').selectOption('front');
  await expect(dialog.getByText('Same day as another photo here, so it will not be added.')).toHaveCount(1);
  await snap(page, '30-progress-import');
  await page.emulateMedia({ colorScheme: 'dark' });
  await snap(page, '30-progress-import-dark');
  // Another angle that day is another slot.
  await dialog.getByRole('listitem', { name: 'Photo 3' }).getByLabel('Angle').selectOption('side');
  await dialog.getByRole('button', { name: 'Add 5 photos' }).click();

  await expect(dialog.getByText('4 photos added.')).toBeVisible();
  await expect(dialog.getByText('You already have a photo for this day, so it was left as it is.')).toBeVisible();
  expect(sent.map(({ day, angle, keepExisting }) => [day, angle, keepExisting])).toEqual([
    ['2021-04-03', 'front', true],
    ['2021-04-03', 'side', true],
    ['2022-09-01', 'front', true],
    ['2023-06-10', 'front', true],
  ]);
  // Re-drawn on the device: nothing of the file's own record (its place included) is sent.
  for (const { photo } of sent) expect(Buffer.from(photo, 'base64').includes('Exif')).toBe(false);

  await dates.first().fill('2020-01-15');
  await dialog.getByRole('listitem', { name: 'Photo 2' }).getByRole('button', { name: 'Leave this photo out' }).click();
  await dialog.getByRole('button', { name: 'Add 1 photo', exact: true }).click();
  await expect(dialog.getByText('5 photos added.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Done' }).click();
  await expect(dialog).toHaveCount(0);
});

test('without Plus, older photos need only a date', async ({ page }) => {
  await signIn(page, await account('Ana'));
  const sent = await answer(page, {}, () => false);
  await page.goto('/training/progress');
  await page.getByLabel('Older photos', { exact: true }).setInputFiles([await shot('a.jpg', '#a08070', '2023-06-10')]);
  const dialog = page.getByRole('dialog', { name: 'Add older photos' });
  await expect(dialog.getByLabel('Date taken')).toHaveValue('2023-06-10');
  await expect(dialog.getByLabel('Angle')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Add 1 photo' }).click();
  await expect(dialog.getByText('1 photo added.')).toBeVisible();
  expect(sent[0]).not.toHaveProperty('angle');
});
