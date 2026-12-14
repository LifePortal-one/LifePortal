import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { account, type Account, call, expect, signIn, snap, test, today } from '../support';

/** LP-364: what is on screen is fresh, and what is not on screen asks for nothing. */

/**
 * The API reads the page sent since the last call to `take()`, without their query; the parts a
 * `GET /shell` names (LP-403: Home's cards go with whatever else is wanted then) count as reads too.
 */
function reads(page: Page) {
  let paths: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (request.method() !== 'GET' || !url.pathname.startsWith('/api/')) return;
    paths.push(url.pathname.slice(4));
    for (const named of ['parts', 'with']) paths.push(...(url.searchParams.get(named)?.split(',').map((part) => part.split('?')[0]) ?? []));
  });
  return { take: () => paths.splice(0), clear: () => void (paths = []) };
}
const post = (who: Account, caption: string) =>
  call<{ id: string }>(who, 'POST', '/posts', { requestId: randomUUID(), title: '', caption, audience: 'public' });
const tab = (page: Page, href: string) => page.locator(`nav[aria-label="Main navigation"] a[href="${href}"]`).filter({ visible: true }).first();

test('a like stays on a post opened from Home', async ({ page }) => {
  const ana = await account('Ana');
  const mine = await post(ana, 'LP-364: like me');
  await signIn(page, ana);
  await page.goto('/');
  await page.getByRole('button', { name: 'Following' }).or(page.getByRole('tab', { name: 'Following' })).first().click();
  await expect(page.getByText('LP-364: like me').filter({ visible: true }).first()).toBeVisible();
  // Home has read this post's counts itself, so it is the first reader of them.
  const like = () => page.locator('button[aria-pressed]').filter({ hasText: /^\s*Like/, visible: true }).first();
  await like().click();
  await expect(like()).toHaveAttribute('aria-pressed', 'true');
  await page.locator(`a[href="/posts/${mine.id}"]`).filter({ visible: true }).first().click();
  await expect(page).toHaveURL(/\/posts\//);
  await expect(like()).toHaveAttribute('aria-pressed', 'true');
  const sent = page.waitForResponse((response) => response.request().method() === 'DELETE' && response.url().includes('/like'));
  await like().click();
  await sent;
  // It went back to "liked" once the server had answered.
  await page.waitForTimeout(1500);
  await expect(like()).toHaveAttribute('aria-pressed', 'false');
});

test('Home shows a meal logged a moment ago', async ({ page }) => {
  const ana = await account('Ana');
  await call(ana, 'POST', '/nutrition/foods', { name: 'E2E rice', unit: 'g', servingSize: 100, entryMode: 'per_100', energyKcal: 321, proteinMg: 7000, carbMg: 70000, fatMg: 1000 });
  await signIn(page, ana);
  await page.goto('/');
  const open = page.getByRole('link', { name: /Food/ }).filter({ visible: true }).first();
  await expect(open).toBeVisible();
  await page.waitForTimeout(1500);
  await open.click();
  await expect(page).toHaveURL(/\/nutrition/);
  const log = page.getByRole('button', { name: 'Log food' }).filter({ visible: true }).first();
  await log.click();
  const sheet = page.getByRole('dialog').first();
  await sheet.getByRole('combobox', { name: 'Search foods' }).fill('E2E rice');
  await page.getByRole('option', { name: /E2E rice/ }).first().click();
  const saved = page.waitForResponse((response) => response.request().method() === 'POST' && response.url().endsWith('/nutrition/entries'));
  await page.getByRole('button', { name: 'Record meal' }).filter({ visible: true }).first().click();
  await saved;
  await tab(page, '/').click();
  // Home's own panel: Food, still on screen for a moment, shows the same figure.
  await expect(page).toHaveURL(/:\d+\/$/);
  await expect(page.locator('[data-tab-panel]:not([inert])').getByText('321').filter({ visible: true }).first()).toBeVisible();
});

test.describe('where the person’s day is not the UTC day', () => {
  // At any hour one of these two has another day than UTC, with its day starting at 4 a.m.
  const behind = new Date().getUTCHours() < 14;
  test.use({ timezoneId: behind ? 'Etc/GMT+12' : 'Pacific/Kiritimati' });
  const theirDay = () => new Date(Date.now() + ((behind ? -12 : 14) - 4) * 3600_000).toISOString().slice(0, 10);

  test('LP-416: Home stays on the person’s own day, and "+" logs to it', async ({ page }) => {
    const ana = await account('Ana');
    await call(ana, 'POST', '/nutrition/foods', { name: 'E2E rice', unit: 'g', servingSize: 100, entryMode: 'per_100', energyKcal: 321, proteinMg: 7000, carbMg: 70000, fatMg: 1000 });
    const days: string[] = [];
    page.on('response', async (response) => {
      const url = response.url();
      if (!response.ok() || !/\/api\/(dashboard|shell)(\?|$)/.test(url)) return;
      const answer = (await response.json()) as { today: string; parts?: Record<string, { today: string }> };
      // The first cards come inside the answer the app opens with.
      const cards = answer.parts ? answer.parts['/dashboard'] : answer;
      if (cards) days.push(cards.today);
    });
    await signIn(page, ana);
    await page.goto('/');
    const home = page.locator('[data-tab-panel]:not([inert])');
    for (const total of ['321', '642']) {
      await home.getByRole('button', { name: 'Log food' }).filter({ visible: true }).first().click();
      await page.getByRole('dialog').first().getByRole('combobox', { name: 'Search foods' }).fill('E2E rice');
      await page.getByRole('option', { name: /E2E rice/ }).first().click();
      const saved = page.waitForResponse((response) => response.request().method() === 'POST' && response.url().endsWith('/nutrition/entries'));
      await page.getByRole('button', { name: 'Record meal' }).filter({ visible: true }).first().click();
      expect((await saved).request().postDataJSON()).toMatchObject({ day: theirDay() });
      // The second meal is logged from cards the first one refreshed.
      await expect(home.locator('.home-widget').getByText(total).first()).toBeVisible();
    }
    // Opened again, the first cards have both meals.
    await page.reload();
    await expect(home.locator('.home-widget').getByText('642').first()).toBeVisible();
    expect(days.length).toBeGreaterThan(1);
    expect(new Set(days)).toEqual(new Set([theirDay()]));
  });
});

test('a start on a screen that is not a tab leaves the tabs alone', async ({ page }) => {
  const ana = await account('Ana');
  await signIn(page, ana);
  const seen = reads(page);
  await page.goto('/nutrition');
  await expect(page.getByRole('button', { name: 'Log food' }).filter({ visible: true }).first()).toBeVisible();
  await page.waitForTimeout(3500);
  const asked = seen.take();
  for (const path of ['/messages/conversations', '/posts/explore', '/posts/for-you', '/social/connections', '/dashboard']) expect(asked).not.toContain(path);
  // A tab opened now reads what it waited for.
  await tab(page, '/').click();
  await expect.poll(() => seen.take().includes('/dashboard') || undefined).toBe(true);
});

test('Home keeps its place in the feed, and asks little, after half a minute away', async ({ page }) => {
  const ana = await account('Ana');
  // For You shows people who chose to be found, at most two posts of one person on a page.
  for (let at = 0; at < 10; at += 1) {
    const writer = await account(`Writer ${at}`);
    await call(writer, 'PUT', '/social/me', { username: `w-${randomUUID().slice(0, 8)}`, displayName: `Writer ${at}`, bio: '', discoverable: true });
    for (let each = 0; each < 3; each += 1) await post(writer, `LP-364 feed ${at * 3 + each}`);
  }
  await page.clock.install();
  await signIn(page, ana);
  await page.goto('/');
  await page.getByRole('button', { name: 'For You' }).or(page.getByRole('tab', { name: 'For You' })).first().click();
  const cards = page.locator('[data-tab-panel]:not([inert]) article').filter({ hasText: /LP-364 feed \d+/ });
  await expect(cards.first()).toBeVisible();
  const first = await cards.count();
  await expect
    .poll(async () => {
      await page.mouse.wheel(0, 1500);
      await page.waitForTimeout(150);
      return cards.count();
    })
    .toBeGreaterThan(first);
  await page.waitForTimeout(800);
  const loaded = await cards.count();
  const at = await page.evaluate(() => Math.round(window.scrollY));
  const captions = await cards.allInnerTexts();

  const seen = reads(page);
  await tab(page, '/profile').click();
  await expect(page).toHaveURL(/\/profile/);
  await page.clock.fastForward(40_000);
  await page.waitForTimeout(500);
  seen.clear();
  await tab(page, '/').click();
  await page.waitForTimeout(1500);
  const asked = seen.take();
  expect(asked).not.toContain('/posts/for-you');
  expect(asked.filter((path) => path.endsWith('/engagement')).length).toBeLessThanOrEqual(4);
  expect(await cards.count()).toBe(loaded);
  expect((await cards.allInnerTexts()).map((text) => text.match(/LP-364 feed \d+/)?.[0])).toEqual(captions.map((text) => text.match(/LP-364 feed \d+/)?.[0]));
  expect(Math.abs((await page.evaluate(() => window.scrollY)) - at)).toBeLessThan(30);

  // A quarter of an hour later it begins again from the top.
  await tab(page, '/profile').click();
  await expect(page).toHaveURL(/\/profile/);
  await page.clock.fastForward(16 * 60_000);
  seen.clear();
  await tab(page, '/').click();
  await expect.poll(() => seen.take().includes('/posts/for-you') || undefined).toBe(true);
  expect(await page.evaluate(() => window.scrollY)).toBeLessThan(30);
});

test('LP-386: a feed that could not load comes back by itself, or when asked', async ({ page }) => {
  const ana = await account('Ana');
  await signIn(page, ana);
  let down = true;
  await page.route(/\/api\/posts\/for-you(\?.*)?$/, (route) => (down ? route.abort() : route.continue()));
  await page.goto('/');
  const home = page.locator('[data-tab-panel]:not([inert])');
  const problem = home.getByRole('alert').filter({ hasText: 'Can’t reach' });
  await expect(problem).toBeVisible();
  await expect(problem.getByRole('button', { name: 'Try again' })).toBeVisible();
  down = false;
  await expect(problem).toHaveCount(0, { timeout: 20_000 });
  await expect(home.getByRole('tabpanel', { name: 'For You' })).toBeVisible();
});

test('LP-387: a failed read on return keeps the posts and the place', async ({ page }) => {
  const ana = await account('Ana');
  for (let at = 0; at < 12; at += 1) await post(ana, `LP-387 post ${at}`);
  await signIn(page, ana);
  await page.goto('/');
  await page.getByRole('tab', { name: 'Following' }).click();
  const home = page.locator('[data-tab-panel]:not([inert])');
  const cards = home.getByRole('tabpanel', { name: 'Following' }).locator('article').filter({ hasText: /LP-387 post \d+/ });
  await expect(cards.first()).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 1800));
  // Past SWR's five quiet seconds after a focus read.
  await page.waitForTimeout(6_000);
  const before = await cards.count();
  const place = () => cards.nth(5).evaluate((card) => Math.round(card.getBoundingClientRect().top));
  const at = await place();
  let down = true;
  await page.route(/\/api\/posts\?/, (route) => (down ? route.abort() : route.continue()));
  await page.evaluate(() => void window.dispatchEvent(new Event('focus')));
  const bar = home.getByRole('status').filter({ hasText: 'Showing what was last loaded' });
  await expect(bar).toHaveCount(1);
  expect(await cards.count()).toBe(before);
  expect(Math.abs((await place()) - at)).toBeLessThan(5);
  down = false;
  await expect(bar).toHaveCount(0, { timeout: 20_000 });
  expect(Math.abs((await place()) - at)).toBeLessThan(5);
});

test('LP-388: the offline bar does not move the posts in a browser without scroll anchoring', async ({ page }) => {
  // As in Safari: no scroll anchoring, and the browser says so.
  await page.addInitScript(() => {
    const supports = CSS.supports.bind(CSS) as (...args: string[]) => boolean;
    CSS.supports = ((...args: string[]) => args[0] !== 'overflow-anchor' && supports(...args)) as typeof CSS.supports;
    document.addEventListener('DOMContentLoaded', () => document.documentElement.style.setProperty('overflow-anchor', 'none'));
  });
  const ana = await account('Ana');
  for (let at = 0; at < 12; at += 1) await post(ana, `LP-388 post ${at}`);
  await signIn(page, ana);
  await page.goto('/profile');
  const cards = page.locator('[data-tab-panel]:not([inert]) article').filter({ hasText: /LP-388 post \d+/ });
  await expect(cards.first()).toBeVisible();
  // Past SWR's five quiet seconds after a focus read, and with the copies kept on the device.
  await page.waitForTimeout(6_000);
  await page.evaluate(() => window.scrollTo(0, 1400));
  await page.waitForTimeout(500);
  const place = () => cards.nth(4).evaluate((card) => Math.round(card.getBoundingClientRect().top));
  const at = await place();
  // Only the posts fail; every other read waits, since any answer at all takes the bar away.
  let up = () => undefined as void;
  const connected = new Promise<void>((resolve) => (up = resolve));
  let down = true;
  await page.route(/\/api\//, async (route) => {
    if (down && /\/api\/posts\?/.test(route.request().url())) return route.abort();
    await connected;
    await route.continue().catch(() => undefined);
  });
  await page.evaluate(() => void window.dispatchEvent(new Event('focus')));
  const bar = page.getByRole('status').filter({ hasText: 'Offline · last updated' });
  await expect(bar).toHaveCount(1);
  expect(Math.abs((await place()) - at)).toBeLessThan(5);
  down = false;
  up();
  await page.evaluate(() => void window.dispatchEvent(new Event('focus')));
  await expect(bar).toHaveCount(0, { timeout: 40_000 });
  expect(Math.abs((await place()) - at)).toBeLessThan(5);
});

test('LP-389: a read with no answer leaves your portal’s widgets alone; opened offline, it says they need a connection', async ({ page }) => {
  const ana = await account('Ana');
  const day = today();
  await call(ana, 'PUT', '/nutrition/profile', { sex: 'female', heightCm: 165, birthDate: '1992-01-01', goal: 'maintain', shareMeals: true, shareTargets: true, shareDiary: true });
  await call(ana, 'PUT', `/nutrition/weigh-ins?today=${day}`, { day, weightGrams: 62_000 });
  const oats = await call<{ id: string }>(ana, 'POST', '/nutrition/foods', { name: 'E2E oats', unit: 'g', servingSize: 100, entryMode: 'per_100', energyKcal: 380, proteinMg: 13000, fatMg: 7000, carbMg: 60000 });
  await call(ana, 'POST', '/nutrition/entries', { foodId: oats.id, amount: 150, slot: 'breakfast', day });
  await call(ana, 'PUT', '/portal', { moduleVisibility: { nutrition: 'friends' } });
  await post(ana, 'LP-389 post');
  await signIn(page, ana);
  await page.goto('/profile');
  const portal = page.locator('[data-tab-panel]:not([inert])');
  const food = portal.getByRole('button', { name: 'Open Food' }).filter({ visible: true }).first();
  const card = portal.locator('article').filter({ hasText: 'LP-389 post' });
  await expect(food).toBeVisible();
  await expect(card).toBeVisible();
  // Past SWR's quiet seconds after a focus read, and with the copies kept on the device.
  await page.waitForTimeout(6_000);
  const gap = async () => Math.round((await card.boundingBox())!.y - (await food.boundingBox())!.y);
  const before = await gap();
  let refused = 0;
  await page.route(/\/api\/(social\/me|posts)\?/, (route) => {
    refused += 1;
    return route.abort();
  });
  await page.evaluate(() => void window.dispatchEvent(new Event('focus')));
  await expect.poll(() => refused).toBeGreaterThan(1);
  await page.waitForTimeout(1_500);
  await expect(food).toBeVisible();
  expect(Math.abs((await gap()) - before)).toBeLessThan(5);
  // A new start with nothing in memory: the kept copy has no widgets, by rule.
  await page.reload();
  await expect(portal.getByText('Your widgets need a connection.')).toBeVisible();
  await page.unroute(/\/api\/(social\/me|posts)\?/);
  // SWR takes no focus in the first five seconds after a start.
  await page.waitForTimeout(6_000);
  await page.evaluate(() => void window.dispatchEvent(new Event('focus')));
  await expect(food).toBeVisible({ timeout: 40_000 });
  await expect(portal.getByText('Your widgets need a connection.')).toHaveCount(0);
});

test('LP-390: a server error leaves your portal on screen, and View as keeps its way back', async ({ page }) => {
  const ana = await account('Ana');
  await post(ana, 'LP-390 post');
  await signIn(page, ana);
  await page.goto('/profile');
  const portal = page.locator('[data-tab-panel]:not([inert])');
  const name = portal.getByRole('heading', { name: 'Ana', level: 1 });
  await expect(name).toBeVisible();
  // Past SWR's five quiet seconds after a focus read.
  await page.waitForTimeout(6_000);
  const me = /\/api\/social\/me\?preview=normal&today/;
  let busy = true;
  await page.route(me, (route) => (busy ? route.fulfill({ status: 503, contentType: 'application/json', body: '{"message":"Busy"}' }) : route.continue()));
  await page.evaluate(() => void window.dispatchEvent(new Event('focus')));
  const bar = portal.getByRole('status').filter({ hasText: 'Showing what was last loaded' });
  await expect(bar).toHaveCount(1);
  await expect(name).toBeVisible();
  await expect(portal.locator('article').filter({ hasText: 'LP-390 post' })).toBeVisible();
  await snap(page, '27-portal-server-error');
  // Comes back without being touched.
  busy = false;
  await expect(bar).toHaveCount(0, { timeout: 20_000 });
  await expect(name).toBeVisible();

  await page.route(/\/api\//, (route) => route.abort());
  await portal.getByRole('button', { name: 'View my profile as' }).click();
  await page.getByRole('menuitemradio', { name: /friend/i }).or(page.getByRole('menuitem', { name: /friend/i })).first().click();
  await expect(portal.getByRole('alert').filter({ hasText: 'Can’t reach' })).toBeVisible();
  await expect(portal.getByText('It may be private')).toHaveCount(0);
  await snap(page, '27-portal-view-as-unreachable');
  await portal.getByRole('button', { name: 'Done' }).click();
  await expect(name).toBeVisible();
});

test('LP-392: opened without a connection, your portal and Home keep your wallpaper', async ({ page }) => {
  const ana = await account('Ana');
  await call(ana, 'PUT', '/social/me/wallpaper', { preset: 'dusk' });
  await signIn(page, ana);
  await page.goto('/profile');
  const portal = page.locator('[data-tab-panel]:not([inert])');
  const name = portal.getByRole('heading', { name: 'Ana', level: 1 });
  const picture = page.locator('[data-wallpaper-layer="on"] img[src*="dusk"]');
  await expect(name).toBeVisible();
  await expect(picture).toHaveCount(1);
  await page.waitForTimeout(2_000);
  await page.route(/\/api\//, (route) => route.abort());
  await page.reload();
  await expect(name).toBeVisible();
  // The first frame always had it; it went once the read had failed.
  await page.waitForTimeout(3_000);
  await expect(picture).toHaveCount(1);
  await snap(page, '27-portal-offline-wallpaper');
  // Home was never read on this device, so it has no cards to show: the picture is there all the same.
  await page.goto('/');
  await expect(page.getByRole('alert').filter({ hasText: 'Can’t reach' }).first()).toBeVisible();
  await page.waitForTimeout(3_000);
  await expect(picture).toHaveCount(1);
  await snap(page, '27-home-offline-wallpaper');
  // With Home seen before, its kept cards are over the picture.
  await page.unroute(/\/api\//);
  await page.goto('/');
  await expect(page.locator('[data-tab-panel]:not([inert])').getByRole('link', { name: /Food/ }).first()).toBeVisible();
  await page.waitForTimeout(2_000);
  await page.route(/\/api\//, (route) => route.abort());
  await page.reload();
  await page.waitForTimeout(3_000);
  await expect(picture).toHaveCount(1);
});

test('LP-396: the sync pill stays on one line and clear of the title, beside a back arrow and on a tab', async ({ page }) => {
  const ana = await account('Ana');
  const mine = await post(ana, 'LP-396 post');
  await signIn(page, ana);
  await page.goto(`/posts/${mine.id}`);
  const like = page.locator('button[aria-pressed]').filter({ hasText: /^\s*Like/, visible: true }).first();
  await expect(like).toBeVisible();
  // Its counts are read: without them the button waits, and offline it would wait for ever.
  await expect(like).toBeEnabled();
  await page.route(/\/api\//, (route) => route.abort());
  await page.context().setOffline(true);
  await like.click();
  const pill = page.getByRole('button', { name: 'Sync status: Offline · 1 waiting' });
  await expect(pill).toBeVisible();
  const fits = async () => {
    const left = (await pill.boundingBox())!;
    const title = (await page.locator('[data-wordmark]').first().boundingBox())!;
    expect(left.height).toBeLessThan(30);
    expect(title.x - (left.x + left.width)).toBeGreaterThanOrEqual(4);
  };
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 844 });
    await fits();
  }
  await snap(page, '27-sync-pill-back');
  await tab(page, '/').click();
  await expect(page).toHaveURL(/\/$/);
  await expect(pill).toHaveText('Offline · 1 waiting');
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 844 });
    await fits();
  }
});

test('LP-412: opened without a connection, Home says "offline" once above its cards and posts', async ({ page }) => {
  const ana = await account('Ana');
  await post(ana, 'LP-412 post');
  await signIn(page, ana);
  await page.goto('/');
  const home = page.locator('[data-tab-panel]:not([inert])');
  await page.getByRole('tab', { name: 'Following' }).click();
  const card = home.locator('article').filter({ hasText: 'LP-412 post', visible: true });
  await expect(card).toBeVisible();
  // With the copies kept on the device.
  await page.waitForTimeout(3_000);
  // A new start on another screen: Home has nothing in memory when it is opened.
  await page.goto('/new');
  await page.getByPlaceholder(/title/i).first().fill('Written on the train');
  await page.context().setOffline(true);
  await page.getByRole('button', { name: 'Post later', exact: true }).click();
  await expect(page).toHaveURL(/\/$/);
  const bar = page.getByRole('status').filter({ hasText: 'Offline · last updated' });
  const again = home.getByText('Showing what was last loaded').filter({ visible: true });
  await expect(bar).toHaveCount(1);
  await page.waitForTimeout(2_500);
  await snap(page, '27-home-offline-once');
  await expect(bar).toHaveCount(1);
  await expect(again).toHaveCount(0);
  // Back online, nothing is left saying so, without a tap.
  await page.context().setOffline(false);
  await expect(bar).toHaveCount(0, { timeout: 20_000 });
  await page.waitForTimeout(3_000);
  await snap(page, '27-home-online-again');
  await expect(again).toHaveCount(0, { timeout: 20_000 });
});

test('LP-443: opened without a connection on a new day, Home gives the date of its food figures, not "Today"', async ({ page }) => {
  const ana = await account('Ana');
  const rice = await call<{ id: string }>(ana, 'POST', '/nutrition/foods', { name: 'E2E rice', unit: 'g', servingSize: 100, entryMode: 'per_100', energyKcal: 130, proteinMg: 3000, fatMg: 5000, carbMg: 20_000 });
  const evening = today();
  const morning = new Date(Date.parse(evening) + 86_400_000).toISOString().slice(0, 10);
  await call(ana, 'POST', '/nutrition/entries', { day: evening, slot: 'lunch', foodId: rice.id, amount: 300 });
  const dated = new Date(`${evening}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  await page.clock.install({ time: new Date(`${evening}T22:00:00`) });
  await signIn(page, ana);
  await page.goto('/');
  const card = page.locator('[data-tab-panel]:not([inert]) .home-widget').filter({ hasText: 'Food' }).first();
  await expect(card.getByText('390').filter({ visible: true }).first()).toBeVisible();
  await expect(card.getByText('Today', { exact: true })).toBeVisible();
  await page.waitForTimeout(2_000);

  await page.context().setOffline(true);
  await page.clock.setSystemTime(new Date(`${morning}T09:00:00`));
  await page.evaluate(() => void document.dispatchEvent(new Event('visibilitychange')));
  await expect(card.getByText(dated, { exact: true })).toBeVisible();
  await expect(card.getByText('Today', { exact: true })).toHaveCount(0);
  await snap(page, '27-home-food-yesterday');
  await page.emulateMedia({ colorScheme: 'dark' });
  await snap(page, '27-home-food-yesterday-dark');
  await page.emulateMedia({ colorScheme: 'light' });

  // Back online it is the new day's card again.
  await page.context().setOffline(false);
  await expect(card.getByText('Today', { exact: true })).toBeVisible({ timeout: 20_000 });
  await expect(card.getByText('390')).toHaveCount(0);

  // At half width, where "Today" is left out for room, another day is still said.
  await call(ana, 'PUT', '/dashboard/size', { id: 'nutrition', size: 'half' });
  await page.clock.setSystemTime(new Date(`${evening}T22:00:00`));
  await page.reload();
  await expect(card.getByText('390').filter({ visible: true }).first()).toBeVisible();
  await page.waitForTimeout(2_000);
  await page.context().setOffline(true);
  await page.clock.setSystemTime(new Date(`${morning}T09:00:00`));
  await page.evaluate(() => void document.dispatchEvent(new Event('visibilitychange')));
  await expect(card.getByText(dated, { exact: true })).toBeVisible();
  await snap(page, '27-home-food-yesterday-half');
  for (const width of [390, 375, 360]) {
    await page.setViewportSize({ width, height: 844 });
    const title = card.locator('.widget-title');
    await expect.poll(() => title.evaluate((node) => node.scrollWidth <= node.clientWidth), { message: `"Food" is whole at ${width} px` }).toBe(true);
  }
});
