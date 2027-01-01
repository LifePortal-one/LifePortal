import { account, call, expect, signIn, snap, test } from '../support';

/** LP-578: older bank messages are checked first and saved once. */
test('older bank messages are pasted, checked, and added once', async ({ page }) => {
  const t = await account('Tester');
  await signIn(page, t);
  await page.goto('/money/payments');
  await page.getByRole('link', { name: 'Add older messages' }).click();
  const paste = 'გადახდა: GEL4.00\nCard:***1111\nCorner Cafe\n23.08.2026\n12.50GEL\n(*2222)\nMarket\nNashti: 10.00GEL\n24/08/26 12:10\nGadaricxva:\n50.00 GEL\nTBC CARD\n24/08/2026\nFee of GEL3.00 taken\n\nCode: 11111';
  await page.getByLabel('Bank messages').fill(paste);
  await page.getByRole('button', { name: 'Check them' }).click();
  await expect(page.getByText('3 new')).toBeVisible();
  await expect(page.getByText('Transfer out')).toBeVisible();
  await expect(page.getByText('Fee of GEL3.00 taken', { exact: true })).toBeVisible();
  await expect(page.getByText('11111')).toHaveCount(1);
  await snap(page, '40-import-check');
  expect(await call<unknown[]>(t, 'GET', '/spending/payments')).toHaveLength(0);
  await page.getByRole('button', { name: 'Add 3' }).click();
  await expect(page.getByText('3 added')).toBeVisible();
  expect(await call<unknown[]>(t, 'GET', '/spending/payments')).toHaveLength(3);
  await page.getByLabel('Bank messages').fill(paste);
  await page.getByRole('button', { name: 'Check them' }).click();
  await expect(page.getByText('Nothing new')).toBeVisible();
});

/** LP-577: the result page, with the server's answer made up here (no key in tests). */
test('a transfer waits to be explained before it counts', async ({ page }) => {
  const t = await account('Tester');
  const day = (await call<{ day: string }>(t, 'POST', '/spending/payments', { amountCents: 50_000, currency: 'GEL', kind: 'transfer' })).day;
  expect(day).toBeTruthy();
  await signIn(page, t);
  await page.goto('/money/payments');
  await page.getByRole('button', { name: /Transfer out/ }).first().click();
  await page.getByRole('button', { name: /^I spent it/ }).click();
  await expect(page.getByText('Pick what it was for')).toBeVisible();
  await snap(page, '40-transfer');
});
