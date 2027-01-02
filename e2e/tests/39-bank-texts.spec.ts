import { account, call, expect, signIn, snap, test } from '../support';

/** LP-575: a bank's text that is no payment is kept apart; a code is never kept. */
test('bank texts that are no payment are listed, count for nothing, and hold no code', async ({ page }) => {
  const t = await account('Tester');
  const { token } = await call<{ token: string }>(t, 'POST', '/spending/tokens', { label: 'Phone', expiresAt: '2099-01-01' });
  const say = (raw: string) => call<{ status: string }>(null, 'POST', '/spending/ingest', { source: 'notification', raw }, { 'X-Ingest-Token': token });

  expect((await say('TBC SMS\nTransaction declined\n12.00GEL')).status).toBe('kept');
  expect((await say('4444\nYour statement is ready')).status).toBe('kept');
  expect((await say('4444\nYour statement is ready')).status).toBe('kept');
  expect((await say('TBC SMS\nKodi internet bankshi shesasvlelad aris 123456')).status).toBe('ignored');
  expect((await say('Someone\nSee you at eight')).status).toBe('ignored');
  expect((await say('TBC Bank\nCorner Shop\n7,00 ₾')).status).toBe('recorded');

  expect((await call<unknown[]>(t, 'GET', '/spending/texts')).length).toBe(2);
  expect((await call<unknown[]>(t, 'GET', '/spending/payments')).length).toBe(1);

  await signIn(page, t);
  await page.goto('/money/payments');
  await page.getByRole('button', { name: 'Other bank texts' }).click();
  await expect(page.getByText('Transaction declined')).toBeVisible();
  await page.waitForTimeout(600);
  await snap(page, '39-bank-texts');
  await page.getByRole('button', { name: 'Delete' }).first().click();
  await expect(page.getByText('Your statement is ready')).toHaveCount(0);
  await expect(page.getByText('Transaction declined')).toBeVisible();
});
