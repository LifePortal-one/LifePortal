import { account, call, expect, signIn, snap, test, today, type Account } from '../support';

/** A day `days` before the app's today. */
function daysAgo(days: number): string {
  return new Date(Date.parse(today()) - days * 86_400_000).toISOString().slice(0, 10);
}

/** An account whose money was counted some days ago, with a payment the app placed by itself. */
async function withMoney(days = 3): Promise<Account> {
  const me = await account('Cash');
  await call(me, 'PUT', '/cashflow/balance', { amountCents: 1_200_000, currency: 'GEL', asOf: daysAgo(days) });
  await call(me, 'POST', '/cashflow/incomes', { label: 'Salary', amountCents: 300_000, currency: 'GEL', recurrence: { cadence: 'monthly', dayOfMonth: 25, startDate: daysAgo(3) } });
  await call(me, 'POST', '/cashflow/expenses', { label: 'Groceries', amountCents: 15_000, currency: 'GEL', kind: 'recurring', recurrence: { cadence: 'weekly', startDate: daysAgo(3) }, settlement: 'auto' });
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

test('LP-421: "today" on the cash flow chart is clear of the axis figures, soon or long after a balance update', async ({ browser }) => {
  for (const [name, days] of [['soon', 3], ['a-while', 14], ['later', 60]] as const) {
    const page = await browser.newPage();
    await signIn(page, await withMoney(days));
    for (const width of [360, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto('/cashflow');
      const label = page.locator('svg.recharts-surface text', { hasText: /^today$/ });
      await label.scrollIntoViewIfNeeded();
      for (const horizon of ['1M', '3M', '1Y']) {
        await page.getByRole('button', { name: horizon, exact: true }).click();
        await expect(label).toBeVisible();
        const gap = await label.evaluate((node) => {
          const axis = [...node.closest('svg')!.querySelectorAll('.recharts-yAxis-tick-labels text, .recharts-yAxis text')];
          return node.getBoundingClientRect().left - Math.max(...axis.map((figure) => figure.getBoundingClientRect().right));
        });
        expect(gap, 'no axis figures found').toBeLessThan(width);
        expect(gap, `${horizon}, ${days} days after, ${width} px`).toBeGreaterThan(0);
        if (horizon === '3M') await snap(page, `28-chart-today-${name}-${width}`);
      }
    }
    await page.close();
  }
});

test('LP-423: "est" on a payment says in plain words how the app placed it', async ({ page }) => {
  const me = await withMoney();
  // More than is left of the weekly allowance, so a part of it fits nowhere.
  await call(me, 'POST', '/spending/payments', { amountCents: 20_000, currency: 'GEL', merchant: 'Big market', day: today() });
  await signIn(page, me);
  await page.goto('/cashflow');
  await page.getByRole('button', { name: /^Big market/ }).filter({ visible: true }).first().click();
  const explanation = page.getByRole('dialog', { name: 'How this was worked out' });
  for (const [line, text] of [['Groceries', 'put this amount here'], ['Extra', 'none had room for this amount']] as const) {
    await page.getByRole('dialog').locator('li', { hasText: line }).locator('.estimate-mark').tap();
    await expect(explanation).toContainText(text);
    await snap(page, `28-payment-est-${line.toLowerCase()}`);
    await explanation.getByRole('button', { name: 'Close' }).tap();
    await expect(explanation).toHaveCount(0);
  }
});

test('LP-434: the money axis has even, round figures that differ from one another', async ({ browser }) => {
  const small = await account('Small cash');
  await call(small, 'PUT', '/cashflow/balance', { amountCents: 180_000, currency: 'GEL', asOf: daysAgo(3) });
  for (const [name, me] of [['small', small], ['large', await withMoney()]] as const) {
    const page = await browser.newPage();
    await signIn(page, me);
    await page.goto('/cashflow');
    const figures = page.locator('.recharts-yAxis-tick-labels text');
    await figures.first().scrollIntoViewIfNeeded();
    for (const horizon of ['1M', '3M', '1Y']) {
      await page.getByRole('button', { name: horizon, exact: true }).click();
      await page.waitForTimeout(300);
      const amounts = (await figures.allTextContents()).map((text) => Number(text.replace('k', '')) * (text.endsWith('k') ? 1000 : 1));
      expect(amounts.length, `${name}, ${horizon}`).toBeGreaterThan(2);
      const step = amounts[1] - amounts[0];
      expect(step, `${name}, ${horizon}`).toBeGreaterThan(0);
      amounts.slice(1).forEach((amount, index) => expect(amount - amounts[index], `${name}, ${horizon}: ${amounts.join(', ')}`).toBe(step));
    }
    await page.getByRole('button', { name: '3M', exact: true }).click();
    await page.waitForTimeout(300);
    if (name === 'small') expect(await figures.allTextContents()).toEqual(['0', '500', '1k', '1.5k', '2k']);
    await snap(page, `28-chart-axis-${name}`);
    await page.emulateMedia({ colorScheme: 'dark' });
    await snap(page, `28-chart-axis-${name}-dark`);
    await page.close();
  }
});
