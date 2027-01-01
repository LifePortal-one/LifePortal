import { account, call, expect, signIn, snap, test } from '../support';

/** LP-593: no tokens to make and no guide; an older one can still be turned off. */
test('payment capture offers no token, and turns an old one off', async ({ page }) => {
  const t = await account('Tester');
  await call(t, 'POST', '/spending/tokens', { label: 'Old shortcut', expiresAt: '2099-01-01' });
  await signIn(page, t);
  await page.goto('/spending/tokens');
  await expect(page.getByText('Old shortcut')).toBeVisible();
  await expect(page.getByText('New token')).toHaveCount(0);
  await snap(page, '41-capture');
  await page.getByRole('button', { name: 'Turn off' }).click();
  await expect(page.getByText('Old shortcut')).toHaveCount(0);
  expect((await call<{ revokedAt?: string }[]>(t, 'GET', '/spending/tokens')).every((each) => each.revokedAt)).toBe(true);
});
