import { account, call, expect, signIn, snap, test, today, type Account } from '../support';

/** A day `days` before the app's today. */
function daysAgo(days: number): string {
  return new Date(Date.parse(today()) - days * 86_400_000).toISOString().slice(0, 10);
}

/** An account whose money was counted three days ago, with a payment the app placed by itself. */
async function withMoney(): Promise<Account> {
  const me = await account('Cash');
  await call(me, 'PUT', '/cashflow/balance', { amountCents: 1_200_000, currency: 'GEL', asOf: daysAgo(3) });
  await call(me, 'POST', '/cashflow/incomes', { label: 'Salary', amountCents: 300_000, currency: 'GEL', recurrence: { cadence: 'monthly', dayOfMonth: 25, startDate: daysAgo(3) } });
  await call(me, 'POST', '/cashflow/expenses', { label: 'Groceries', amountCents: 15_000, currency: 'GEL', kind: 'recurring', recurrence: { cadence: 'weekly', startDate: daysAgo(3) }, settlement: 'manual' });
  await call(me, 'POST', '/spending/payments', { amountCents: 2_500, currency: 'GEL', merchant: 'Corner shop', day: today() });
  return me;
}

test('"est" in a payment has a frame around the word and room for a finger', async ({ page }) => {
  await signIn(page, await withMoney());
  await page.goto('/cashflow');
  await page.getByRole('button', { name: /^Corner shop/ }).filter({ visible: true }).first().click();
  const mark = page.getByRole('dialog').locator('button.estimate-mark');
  await expect(mark).toBeVisible();
  await page.waitForTimeout(500); // the dialog grows into place
  // LP-420: dialogs share Home's card class, whose plain mark has no height of its own.
  const size = await mark.evaluate((node) => {
    const box = node.getBoundingClientRect();
    const reacts = (y: number) => document.elementFromPoint(box.left + box.width / 2, y) === node;
    let top = box.top;
    let bottom = box.bottom;
    while (reacts(top - 1)) top -= 1;
    while (reacts(bottom + 1)) bottom += 1;
    return { word: box.height, tap: bottom - top };
  });
  expect(size.word, 'the box around the word').toBeGreaterThanOrEqual(12);
  expect(size.tap, 'the tap area').toBeGreaterThanOrEqual(34);
  await page.keyboard.press('Tab');
  await mark.focus();
  await snap(page, '28-payment-est-focus');
  await mark.tap();
  await expect(page.getByRole('dialog', { name: 'How this was worked out' })).toBeVisible();
});
