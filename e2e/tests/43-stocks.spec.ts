import { account, call, db, expect, signIn, snap, test, today } from '../support';

test('LP-608: shares in the chosen currency with the real amount under it, and a sale', async ({ page }) => {
  const me = await account('Shares');
  const day = (back: number) => new Date(Date.parse(today()) - back * 86_400_000).toISOString().slice(0, 10);
  await (await db()).collection('fx_rate_history').updateOne({ base: 'GEL' }, { $set: { points: [{ date: '2026-01-01', rates: { USD: 2.6, EUR: 3 } }] } }, { upsert: true });
  await call(me, 'PUT', '/settings', { displayCurrency: 'GEL' });
  const lot = (symbol: string, quantity: number, pricePerShareCents: number, back: number, source = 'purchase') => call(me, 'POST', '/stocks/lots', { symbol, quantity, pricePerShareCents, purchaseDate: day(back), source });
  await lot('QQA', 10, 10_000, 200);
  await lot('QQA', 12.5, 9_000, 120, 'espp');
  await lot('QQA', 4, 13_000, 60);
  await lot('QQA', 3, 11_000, 20);
  await lot('QQB', 5, 20_000, 90);
  await call(me, 'POST', '/stocks/history/QQA', { points: Array.from({ length: 90 }, (_, i) => ({ date: day(90 - i), closeCents: 10_000 + Math.round(900 * Math.sin(i / 9)) + i * 20 })) });
  await call(me, 'PUT', '/stocks/quote', { symbol: 'QQA', pricePerShareCents: 12_000, fiftyTwoWeekHighCents: 15_000 });
  await call(me, 'PUT', '/stocks/quote', { symbol: 'QQB', pricePerShareCents: 16_000 });
  await call(me, 'PUT', '/stocks/espp', { symbol: 'QQA', contributionPerPeriodCents: 200_000 });
  await signIn(page, me);
  await page.goto('/stocks');

  // 29.5 shares at $120 and 5 at $160: $4,340, which is 11,284 lari.
  await expect(page.getByText('₾11,284', { exact: true })).toBeVisible();
  await expect(page.getByText('$4,340', { exact: true })).toBeVisible();
  const first = page.getByRole('region', { name: 'QQA', exact: true });
  await expect(first.getByText('$3,540', { exact: true })).toBeVisible();
  await expect(first.getByRole('img', { name: /QQA price from/ })).toBeVisible();
  for (const scheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForTimeout(400);
    await snap(page, `43-stocks-${scheme}`);
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBe(0);

  await first.getByRole('button', { name: 'How the suggested target was worked out' }).click();
  await page.waitForTimeout(500);
  await snap(page, '43-target');
  await page.getByRole('button', { name: 'Close' }).click();

  await page.getByRole('button', { name: 'Shown in Lari. Change currency' }).click();
  await page.getByRole('button', { name: 'US dollar' }).click();
  await expect(page.getByText('₾11,284', { exact: true })).toHaveCount(0);

  await first.getByText('3 shares at $110').click();
  await page.getByRole('button', { name: 'Sell', exact: true }).click();
  await page.waitForTimeout(500);
  await snap(page, '43-sell');
  await page.getByRole('button', { name: 'Record the sale' }).click();
  await expect(page.getByText('Earned over what you paid')).toBeVisible();
  await expect(page.getByText('+$30', { exact: true })).toBeVisible();
  await expect(first.getByText('26.5 shares')).toBeVisible();
});
