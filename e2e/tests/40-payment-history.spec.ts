import type { SpendSortView } from '@life-portal/shared-types';
import { account, call, expect, signIn, snap, test } from '../support';

/** LP-578: older bank messages are checked first and saved once. */
test('older bank messages are pasted, checked, and added once', async ({ page }) => {
  const t = await account('Tester');
  await signIn(page, t);
  await page.goto('/cashflow');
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
test('the AI test shows how often it was right at each level', async ({ page }) => {
  const t = await account('Tester');
  await signIn(page, t);
  const each = { day: '2026-08-23', currency: 'GEL' as const };
  const view: SpendSortView = {
    payments: 100,
    available: true,
    tests: [{
      id: 'a'.repeat(24), model: 'claude-opus-5-6', status: 'done', total: 100, done: 100, costMicros: 1_640_000, startedAt: '2026-12-31T10:00:00.000Z',
      levels: [[95, 40, 39], [90, 61, 58], [80, 74, 67], [70, 85, 74], [50, 94, 78], [0, 100, 80]].map(([atLeast, payments, right]) => ({ atLeast, payments, right, close: 2 })),
      sameShop: { answered: 88, right: 61 },
      cases: [
        { ...each, paymentId: '1', merchant: 'Corner Cafe', amountCents: 400, confidence: 96, verdict: 'right', said: 'Coffee ₾4.00', was: 'Coffee ₾4.00' },
        { ...each, paymentId: '2', merchant: 'A supermarket with quite a long name in the middle', amountCents: 6420, confidence: 72, verdict: 'close', said: 'Breakfast ₾20.00 + Home ₾44.20', was: 'Breakfast ₾34.20, 2026-08-24 to 2026-08-27 + Home ₾30.00' },
        { ...each, paymentId: '3', merchant: 'Market', amountCents: 1250, confidence: 55, verdict: 'wrong', said: 'Lunch ₾12.50', was: 'Something else: a gift' },
      ],
    }],
  };
  await page.route('**/spending/sort-tests*', (route) => route.fulfill({ json: view }));
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await page.goto('/spending/sorting');
    await expect(page.getByText('2 not right')).toBeVisible();
    await expect(page.getByRole('row', { name: /90% sure/ })).toContainText('95%');
    await snap(page, `40-ai-test-${colorScheme}`);
  }
  await page.getByRole('button', { name: 'Show all' }).click();
  await expect(page.getByText('Corner Cafe')).toBeVisible();
});

/** LP-576: a transfer is named, not counted, and can be explained. */
test('a transfer waits to be explained before it counts', async ({ page }) => {
  const t = await account('Tester');
  const day = (await call<{ day: string }>(t, 'POST', '/spending/payments', { amountCents: 50_000, currency: 'GEL', kind: 'transfer' })).day;
  expect(day).toBeTruthy();
  await signIn(page, t);
  await page.goto('/cashflow');
  await page.getByRole('button', { name: /Transfer out/ }).first().click();
  await expect(page.getByText('Not counted as spending until you say what it was for.')).toBeVisible();
  await snap(page, '40-transfer');
});
