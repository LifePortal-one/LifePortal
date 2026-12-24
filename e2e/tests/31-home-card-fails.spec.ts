import { account, expect, signIn, snap, test } from '../support';

/** LP-512: one card that cannot load says so in its place; the rest of Home is as usual. */
test('one card fails and Home still shows the others, in light and dark', async ({ page }) => {
  let broken = true;
  const breakFood = (home: { cards: { key: string }[]; summaries: Record<string, unknown> }) => {
    if (!broken) return home;
    return {
      ...home,
      cards: home.cards.map((card) => (card.key === 'nutrition' ? { ...card, stats: [], alert: undefined, quickAction: undefined, subtitle: 'Could not load', failed: true } : card)),
      summaries: { ...home.summaries, nutrition: undefined },
    };
  };
  await page.route(/\/api\/(dashboard|shell)(\?|$)/, async (route) => {
    const response = await route.fetch();
    if (!response.ok()) return route.fulfill({ response });
    const answer = await response.json();
    if (answer.parts?.['/dashboard']) answer.parts['/dashboard'] = breakFood(answer.parts['/dashboard']);
    return route.fulfill({ response, json: answer.cards ? breakFood(answer) : answer });
  });
  await signIn(page, await account('Card'));
  await page.goto('/');
  const failed = page.getByText('Food could not load.');
  await expect(failed).toBeVisible();
  await expect(page.locator('.home-widget').filter({ hasText: 'Training' }).first()).toBeAttached();
  await expect(page.getByText('having trouble right now')).toHaveCount(0);
  await snap(page, '31-home-card-fails-light');
  await page.emulateMedia({ colorScheme: 'dark' });
  await snap(page, '31-home-card-fails-dark');

  broken = false;
  await page.locator('.home-widget').filter({ has: failed }).getByRole('button', { name: 'Try again' }).click();
  await expect(failed).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Log food' }).first()).toBeVisible();
});
