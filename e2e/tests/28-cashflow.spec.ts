import { account, call, expect, signIn, snap, test, today } from '../support';

test('LP-615: bills and salary are kept, and everyday spending is not planned', async ({ page }) => {
  const me = await account('Bills');
  await call(me, 'PUT', '/settings', { displayCurrency: 'GEL' });
  // One from before, when everyday spending had budgets.
  await call(me, 'POST', '/cashflow/expenses', { label: 'Lunches', amountCents: 3_000, currency: 'GEL', category: 'food', kind: 'recurring', recurrence: { cadence: 'daily', interval: 1, startDate: today() } });
  await signIn(page, me);
  await page.goto('/cashflow');
  await page.getByRole('button', { name: '+ Add income' }).click();
  let dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name').fill('Salary');
  await dialog.locator('input[inputmode=decimal]').fill('3000');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('₾3,000 a month')).toBeVisible();

  await page.getByRole('button', { name: '+ Add a bill' }).click();
  dialog = page.getByRole('dialog');
  await dialog.getByLabel('What is it').fill('Rent');
  await dialog.locator('input[inputmode=decimal]').fill('900');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('button', { name: /^Rent/ })).toBeVisible();
  // Its own amount, not the day's: what is typed later changes the same bill.
  await page.getByRole('button', { name: /^Rent/ }).click();
  dialog = page.getByRole('dialog');
  await dialog.locator('input[inputmode=decimal]').fill('950');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('₾950 a month')).toBeVisible();
  const expenses = await call<{ label: string; amountCents: number; settlement?: string }[]>(me, 'GET', '/cashflow/expenses');
  expect(expenses.find((each) => each.label === 'Rent')).toMatchObject({ amountCents: 95_000, settlement: 'manual' });

  await expect(page.getByText('Old everyday budgets')).toBeVisible();
  for (const scheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBe(0);
    await snap(page, `28-bills-${scheme}`);
  }
  await page.getByRole('button', { name: /^Lunches/ }).click();
  await page.getByRole('button', { name: 'Remove Lunches' }).click();
  await expect(page.getByText('Old everyday budgets')).toHaveCount(0);

  await page.getByRole('button', { name: 'It came on another day' }).click();
  await expect(page.getByLabel('Which payday')).toBeVisible();
  await page.getByRole('button', { name: 'Move it' }).click();
  await expect(page.getByText(/moved to/)).toBeVisible();
});
