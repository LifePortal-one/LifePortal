import { account, call, expect, signIn, snap, test } from '../support';

/**
 * Owner, 2026-12-02: your wallpaper is behind every tab (Home, Messages, Search, your portal), as
 * one shared picture, so switching tabs never waits for it to be drawn again (it showed about
 * 0.1 s late after a switch). The picture must already be uncovered in the same frame the tab shows.
 */
test('one wallpaper sits behind every tab and is already showing when a tab opens', async ({ page }) => {
  const ana = await account('Ana');
  const beka = await account('Beka');
  await call(ana, 'GET', '/social/me');
  await call(beka, 'GET', '/social/me');
  await call(ana, 'PUT', `/social/connections/${beka.id}`, { action: 'request' });
  await call(beka, 'PUT', `/social/connections/${ana.id}`, { action: 'accept' });
  const { id: conversation } = await call<{ id: string }>(ana, 'POST', '/messages/conversations', { userId: beka.id });
  await call(beka, 'POST', `/messages/conversations/${conversation}/messages`, { text: 'Lunch tomorrow?' }).catch(() => undefined);
  await call(ana, 'PUT', '/social/me/wallpaper', { preset: 'dusk' });
  await signIn(page, ana);
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-wallpaper', 'band');
  // Marked, to prove the very same picture is kept (a new one would be decoded and drawn again).
  await page.locator('[data-wallpaper-layer] img').evaluate((img) => img.setAttribute('data-kept', 'yes'));

  const tab = (name: string) => page.getByRole('navigation', { name: 'Main navigation' }).getByRole('link', { name });
  for (const [name, path, shot] of [
    ['Messages', '/messages', '15-messages-wallpaper'],
    ['Search', '/search', '15-search-wallpaper'],
  ] as const) {
    await tab(name).click();
    await expect(page).toHaveURL(new RegExp(`${path}$`));
    await expect(page.locator('html')).toHaveAttribute('data-wallpaper', 'band');
    // The header's buttons get glass discs over a wallpaper; the wordmark never does.
    const wordmark = page.locator('.portal-header [data-wordmark]').filter({ visible: true }).first();
    expect(await wordmark.evaluate((el) => getComputedStyle(el).backgroundColor)).toMatch(/rgba\(0, 0, 0, 0\)|transparent/);
    await snap(page, shot);
    await page.emulateMedia({ colorScheme: 'dark' });
    await snap(page, `${shot}-dark`);
    await page.emulateMedia({ colorScheme: 'light' });
  }
  // LP-573: Search's field is on screen, on its own layer (iOS left it undrawn over the picture), and
  // starts where Messages' content does, at the page's side margin.
  const field = page.getByLabel('Search people, pages and posts');
  await expect(field).toBeVisible();
  expect(await field.evaluate((el) => getComputedStyle(el.parentElement as HTMLElement).transform)).not.toBe('none');
  const fieldBox = await field.boundingBox();
  await tab('Messages').click();
  const panelBox = await page.locator('.wallpaper-glass').filter({ visible: true }).first().boundingBox();
  expect(Math.round(fieldBox!.x)).toBe(Math.round(panelBox!.x));
  expect(Math.round(fieldBox!.width)).toBe(Math.round(panelBox!.width));
  await tab('Search').click();
  // A tab that slides in during a swipe brings only its content: no sheet of colour over the picture.
  const sheets = await page.locator('[data-tab-panel]').evaluateAll((panels) => panels.map((panel) => getComputedStyle(panel).backgroundColor));
  expect(sheets.every((colour) => colour === 'rgba(0, 0, 0, 0)' || colour === 'transparent')).toBe(true);
  // One picture for all of them, never covered while a tab with it is shown.
  await expect(page.locator('[data-wallpaper-layer]')).toHaveCount(1);
  const uncoveredWhenShown = await page.evaluate(async () => {
    const layer = document.querySelector('[data-wallpaper-layer]') as HTMLElement;
    const link = Array.from(document.querySelectorAll('nav[aria-label="Main navigation"] a')).find((a) => a.textContent?.includes('Home')) as HTMLElement;
    link.click();
    // The next frame after the tab switch: the picture must already be on.
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return layer.dataset.wallpaperLayer;
  });
  expect(uncoveredWhenShown).toBe('on');
  await expect(page.locator('[data-wallpaper-layer]')).toHaveCount(1);
  await expect(page.locator('[data-wallpaper-layer] img')).toHaveAttribute('data-kept', 'yes');
});

// LP-148: Android draws a backdrop blur over the fixed wallpaper wrongly while scrolling (torn
// fragments around the cards), so there the glass over a wallpaper is a dense surface instead.
test('on Android, the panels over a wallpaper have no backdrop blur', async ({ browser }) => {
  const ana = await account('Ana');
  await call(ana, 'GET', '/social/me');
  await call(ana, 'PUT', '/social/me/wallpaper', { preset: 'dusk' });
  await call(ana, 'POST', '/posts', { requestId: crypto.randomUUID(), title: '', caption: 'A post over the wallpaper.', audience: 'public' });
  const context = await browser.newContext({
    viewport: { width: 412, height: 915 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36',
  });
  const page = await context.newPage();
  await signIn(page, ana);
  await page.goto('http://localhost:4200/profile');
  await expect(page.locator('html')).toHaveAttribute('data-os', 'android');
  await expect(page.locator('html')).toHaveAttribute('data-wallpaper', 'on');
  const post = page.locator('.portal-post').filter({ visible: true }).first();
  await expect(post).toBeVisible();
  expect(await post.evaluate((node) => getComputedStyle(node).backdropFilter)).toBe('none');
  await snap(page, '15-android-portal');
  await context.close();
});
