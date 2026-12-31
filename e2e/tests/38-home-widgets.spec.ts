import { account, expect, signIn, snap, test } from '../support';

/** LP-571: Home's widgets line up with the cards below them, and a half-seen one runs off the screen itself. */
test('the widgets rest inside the margin and scroll to the edge of the screen', async ({ page }) => {
  await signIn(page, await account('Strip'));
  await page.goto('/');
  const strip = page.locator('.widget-carousel-viewport');
  const cards = strip.getByRole('listitem');
  await expect(cards.nth(1)).toBeAttached();
  const width = page.viewportSize()!.width;
  const box = async (index: number) => (await cards.nth(index).boundingBox())!;
  const last = (await cards.count()) - 1;

  expect(await strip.boundingBox()).toMatchObject({ x: 0, width });
  expect(await strip.evaluate((el) => getComputedStyle(el).borderRadius)).toBe('0px');
  const dots = page.getByLabel('Home widgets').getByRole('button', { name: /^Show / });
  await dots.first().click();
  // In line with the card under the strip.
  const margin = (await page.locator('main .card').filter({ hasText: 'Something wrong' }).first().boundingBox())!.x;
  await expect.poll(async () => (await box(0)).x).toBeCloseTo(margin, 0);
  // The next card is cut by the screen, not before it.
  const next = await box(1);
  expect(next.x).toBeLessThan(width);
  expect(next.x + next.width).toBeGreaterThan(width);
  await snap(page, '38-home-widgets-light');

  await dots.nth(last).click();
  await expect.poll(async () => { const card = await box(last); return Math.abs(card.x + card.width - (width - margin)); }).toBeLessThanOrEqual(1); // Scroll positions round.
  await page.emulateMedia({ colorScheme: 'dark' });
  await snap(page, '38-home-widgets-dark');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
});
