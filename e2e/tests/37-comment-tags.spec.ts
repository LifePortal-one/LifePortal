import { account, call, expect, signIn, snap, test } from '../support';

/** LP-541: `@` in a comment offers friends; LP-540: a like on its way is quiet. */
test('a friend is tagged in a comment, and a like says Liking… while it is sent', async ({ page }) => {
  const ana = await account('Ana');
  const beka = await account('Beka');
  await call(ana, 'GET', '/social/me');
  await call(beka, 'GET', '/social/me');
  await call(ana, 'PUT', `/social/connections/${beka.id}`, { action: 'request' });
  await call(beka, 'PUT', `/social/connections/${ana.id}`, { action: 'accept' });
  const post = await call<{ id: string }>(beka, 'POST', '/posts', { requestId: crypto.randomUUID(), title: 'Late night snack', caption: 'One bar', audience: 'public' });

  await signIn(page, ana);
  await page.goto(`/posts/${post.id}`);
  let release = () => undefined as void;
  const held = new Promise<void>((resolve) => (release = resolve));
  await page.route(`**/api/posts/${post.id}/like`, async (route) => {
    await held;
    await route.continue();
  });
  await page.getByRole('button', { name: 'Like', exact: true }).click();
  await expect(page.getByText('Liking…')).toBeVisible();
  // The header's pill is for what has waited a while, not for every like.
  await expect(page.getByRole('button', { name: /Sync status/ })).toBeHidden();
  await snap(page, '37-liking');
  release();
  await expect(page.getByText('Liking…')).toBeHidden();
  await expect(page.getByText('1 like')).toBeVisible();

  await page.getByRole('button', { name: 'Comment', exact: true }).click();
  const box = page.getByLabel('Write a comment');
  await box.click();
  await box.pressSequentially('Look @bek');
  const offer = page.getByRole('listbox', { name: 'People to tag' });
  await expect(offer.getByText('Beka')).toBeVisible();
  await snap(page, '37-tag-offer');
  await page.emulateMedia({ colorScheme: 'dark' });
  await snap(page, '37-tag-offer-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await offer.getByRole('button').first().click();
  // LP-544: the name, never the username.
  await expect(box).toHaveValue('Look @Beka ');
  await box.pressSequentially('nice');
  await snap(page, '37-tag-name');
  await page.emulateMedia({ colorScheme: 'dark' });
  await snap(page, '37-tag-name-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.getByRole('button', { name: 'Post comment' }).click();
  const tag = page.getByRole('link', { name: '@Beka' });
  await expect(tag).toHaveAttribute('href', `/people/${beka.id}`);
  // LP-555: a tag is semibold, not underlined.
  await expect(tag).toHaveCSS('text-decoration-line', 'none');
  // The bubble shows on a black page too (the Crisp theme).
  await page.emulateMedia({ colorScheme: 'dark' });
  const crisp = { surface: '0 0 0', 'surface-raised': '18 18 20', border: '46 46 50', ink: '250 250 250', 'ink-muted': '168 168 174', accent: '88 172 255' };
  const paint = (values: Record<string, string>) =>
    page.evaluate((all) => Object.entries(all).forEach(([role, value]) => (value ? document.documentElement.style.setProperty(`--${role}`, value) : document.documentElement.style.removeProperty(`--${role}`))), values);
  await paint(crisp);
  await snap(page, '37-tagged-dark');
  await paint(Object.fromEntries(Object.keys(crisp).map((role) => [role, ''])));
  await page.emulateMedia({ colorScheme: 'light' });
  await snap(page, '37-tagged');

  // With a last name, a backspace takes it and leaves the first; the tag still works.
  await call(beka, 'PUT', '/social/me', { username: `beka-${crypto.randomUUID().slice(0, 8)}`, displayName: 'Beka Gelashvili', bio: '', discoverable: true });
  await page.reload();
  await page.getByRole('button', { name: 'Comment', exact: true }).click();
  await box.click();
  await box.pressSequentially('@gel');
  await offer.getByRole('button').first().click();
  await expect(box).toHaveValue('@Beka Gelashvili ');
  await box.press('Backspace');
  await box.press('Backspace');
  await expect(box).toHaveValue('@Beka');
  await expect(offer).toBeHidden();
  await box.pressSequentially(' hi');
  await page.getByRole('button', { name: 'Post comment' }).click();
  await expect(page.locator('p', { hasText: '@Beka hi' }).getByRole('link', { name: '@Beka', exact: true })).toBeVisible();
});
