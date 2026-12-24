import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { account, expect, signIn, snap, test } from '../support';

/** LP-513: "Include screenshot" adds the screen behind the report, scrolled as it is, without the sheet. */
test('a report takes a screenshot of the screen behind it', async ({ page }) => {
  // The test API has no storage, so the request is looked at instead of kept.
  let body: { text: string; screenshot?: string } | undefined;
  await page.route(/\/api\/feedback$/, async (route) => {
    body = route.request().postDataJSON();
    await route.fulfill({ status: 201, json: { id: 'x' } });
  });
  await signIn(page, await account('Shot'));
  await page.goto('/');
  await expect(page.locator('.home-widget').first()).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 120));
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('lp-report-bug', { detail: {} })));
  const sheet = page.getByRole('dialog', { name: 'Report a problem' });
  await sheet.getByRole('textbox').fill('The card is empty.');
  await snap(page, '32-report-light');
  await sheet.getByRole('button', { name: 'Include screenshot' }).click();
  await expect(sheet.getByAltText('Screenshot to send')).toBeVisible();
  await expect(sheet.getByRole('textbox')).toHaveValue('The card is empty.');

  // Taken off, then taken again, in the dark.
  await sheet.getByRole('button', { name: 'Remove the screenshot' }).click();
  await page.emulateMedia({ colorScheme: 'dark' });
  await sheet.getByRole('button', { name: 'Include screenshot' }).click();
  await expect(sheet.getByAltText('Screenshot to send')).toBeVisible();
  await snap(page, '32-report-with-screenshot-dark');
  await sheet.getByRole('button', { name: 'Send' }).click();
  await expect(sheet.getByText('Thank you.')).toBeVisible();

  const picture = body?.screenshot ?? '';
  expect(picture).toMatch(/^data:image\/jpeg;base64,/);
  const bytes = Buffer.from(picture.split(',')[1], 'base64');
  writeFileSync(join(__dirname, '..', 'screenshots', '32-the-screenshot-sent.jpg'), bytes);
  // The size of the screen, and a real picture: one flat colour would be a few kilobytes.
  const size = await page.evaluate(async (src) => {
    const image = new Image();
    image.src = src;
    await image.decode();
    return [image.naturalWidth, image.naturalHeight];
  }, picture);
  expect(size[0] / size[1]).toBeCloseTo(390 / 844, 2);
  expect(bytes.length).toBeGreaterThan(25_000);
});

/** Stored photos come from another address, which a page may show but not draw without reading them again. */
test.describe('a photo from storage', () => {
  test.use({ bypassCSP: true });
  test('is in the screenshot, and one that cannot be read leaves only its place empty', async ({ page }) => {
    const red = await page.evaluate(() => {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = 40;
      const paint = canvas.getContext('2d')!;
      paint.fillStyle = 'rgb(220, 20, 20)';
      paint.fillRect(0, 0, 40, 40);
      return canvas.toDataURL('image/png').split(',')[1];
    });
    const file = { status: 200, contentType: 'image/png', body: Buffer.from(red, 'base64') };
    await page.route('https://photos.test/read.png', (route) => route.fulfill({ ...file, headers: { 'access-control-allow-origin': '*' } }));
    await page.route('https://photos.test/refused.png', (route) => (route.request().resourceType() === 'image' ? route.fulfill(file) : route.abort()));
    let picture = '';
    await page.route(/\/api\/feedback$/, async (route) => {
      picture = (route.request().postDataJSON() as { screenshot: string }).screenshot;
      await route.fulfill({ status: 201, json: { id: 'x' } });
    });
    await signIn(page, await account('Photo'));
    await page.goto('/');
    await expect(page.locator('.home-widget').first()).toBeVisible();
    await page.evaluate(() => {
      for (const [name, left] of [['read', 20], ['refused', 200]] as const) {
        const image = document.createElement('img');
        image.src = `https://photos.test/${name}.png`;
        image.style.cssText = `position:fixed;top:300px;left:${left}px;width:100px;height:100px;z-index:50`;
        document.body.append(image);
      }
    });
    await page.waitForTimeout(300);
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('lp-report-bug', { detail: {} })));
    const sheet = page.getByRole('dialog', { name: 'Report a problem' });
    await sheet.getByRole('textbox').fill('A photo is wrong.');
    await sheet.getByRole('button', { name: 'Include screenshot' }).click();
    await expect(sheet.getByAltText('Screenshot to send')).toBeVisible();
    await sheet.getByRole('button', { name: 'Send' }).click();
    await expect(sheet.getByText('Thank you.')).toBeVisible();
    const colours = await page.evaluate(async (src) => {
      const image = new Image();
      image.src = src;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.naturalWidth;
      canvas.height = image.naturalHeight;
      const paint = canvas.getContext('2d')!;
      paint.drawImage(image, 0, 0);
      const scale = image.naturalWidth / window.innerWidth;
      return [70, 250].map((x) => [...paint.getImageData(x * scale, 350 * scale, 1, 1).data.slice(0, 3)]);
    }, picture);
    expect(colours[0][0]).toBeGreaterThan(180);
    expect(colours[0][1]).toBeLessThan(70);
    // Not red: the photo the page may not read is left out, and the rest was still drawn.
    expect(colours[1][1]).toBeGreaterThan(150);
  });
});
