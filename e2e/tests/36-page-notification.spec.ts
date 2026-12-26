import { randomUUID } from 'node:crypto';
import { account, call, expect, signIn, test } from '../support';

/** LP-535: a page's notification opens its chat as the page, from the app in use as yourself. */
test('a page’s notification link switches to the page and opens the chat', async ({ page }) => {
  const ana = await account('Ana');
  const beka = await account('Beka');
  await call(beka, 'GET', '/social/me');
  const made = await call<{ id: string }>(ana, 'POST', '/pages', { name: 'E2E Diner', username: `e2e-diner-${randomUUID().slice(0, 6)}`, bio: '' });
  const { id: chat } = await call<{ id: string }>(beka, 'POST', '/messages/conversations', { userId: made.id });
  await call(beka, 'POST', `/messages/conversations/${chat}/messages`, { requestId: randomUUID(), text: 'Are you open today?' });
  // Null while the app starts again: a switch reloads it.
  const acting = () => page.evaluate(() => localStorage.getItem('lp.acting.v1') ?? 'me').catch(() => null);
  /** A tap with the app open: the service worker tells the app where to go. */
  const tap = (url: string) =>
    page.evaluate((to) => void navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'navigate', url: to } })), url);

  await signIn(page, ana);
  await page.goto('/');
  await expect(page.locator('main').first()).toBeVisible();
  await tap(`/messages/${chat}?as=${made.id}`);
  await expect(page.getByText('Are you open today?').first()).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`/messages/${chat}$`));
  expect(await acting()).toBe(made.id);

  // Her own notification goes back to being her, also onto the screen already open.
  await page.goto('/activity');
  await expect(page.locator('main').first()).toBeVisible();
  await tap('/activity?as=me');
  await expect.poll(acting).toBe('me');
  await expect(page).toHaveURL(/\/activity$/);

  // A notification that starts the app does the same.
  await page.goto(`/messages/${chat}?as=${made.id}`);
  await expect(page.getByText('Are you open today?').first()).toBeVisible();
  expect(await acting()).toBe(made.id);
});
