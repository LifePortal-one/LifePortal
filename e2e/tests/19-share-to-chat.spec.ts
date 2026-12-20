import { randomUUID } from 'node:crypto';
import { account, call, expect, signIn, snap, test, today } from '../support';

/**
 * Owner, 2026-12-07: Share on a plan opens the sheet, a friend there gets it straight in the chat
 * (no post page on the way), and the chat shows the plan itself, with Copy, not a card saying
 * "Post".
 */
test('a plan sent from the Share sheet arrives whole in the chat', async ({ page }) => {
  const ana = await account('Ana');
  const beka = await account('Beka');
  for (const who of [ana, beka]) await call(who, 'GET', '/social/me');
  await call(ana, 'PUT', `/social/connections/${beka.id}`, { action: 'request' });
  await call(beka, 'PUT', `/social/connections/${ana.id}`, { action: 'accept' });
  const bench = (await call<{ id: string }>(ana, 'POST', '/training/exercises', { name: 'Bench press', primaryMuscles: ['chest'], equipmentType: 'barbell', measure: 'weight_reps' })).id;
  const plan = await call<{ id: string }>(ana, 'POST', '/training/plans', {
    requestId: randomUUID(),
    name: 'Upper focus',
    workouts: [{ name: 'Push', exercises: [{ exerciseId: bench, targets: [{ type: 'working', reps: 6 }] }] }],
  });

  await signIn(page, ana);
  await page.goto(`/training?plan=${plan.id}`);
  await page.getByRole('button', { name: 'Share', exact: true }).first().click();
  const sheet = page.getByRole('dialog', { name: 'Share Upper focus' });
  await expect(sheet.getByRole('button', { name: 'Post' })).toBeVisible();
  await snap(page, '19-share-sheet');
  await sheet.getByRole('button', { name: 'Send to Beka' }).click();
  await expect(sheet.getByRole('button', { name: 'Sent to Beka' })).toBeVisible();
  // Still on the plan: nothing opened a post page.
  await expect(page).toHaveURL(/\/training/);

  await signIn(page, beka);
  await page.goto('/messages');
  await page.getByText('Ana', { exact: true }).first().click();
  // The plan itself, whole, with Copy: not a card that says "Post".
  await expect(page.getByText('Bench press').first()).toBeVisible();
  await expect(page.getByRole('button', { name: /copy/i }).first()).toBeVisible();
  await expect(page.getByRole('link', { name: 'Open post →' })).toBeVisible();
  await snap(page, '19-plan-in-chat');
  // Scrolled up under the floating header, in dark mode too.
  await page.emulateMedia({ colorScheme: 'dark' });
  await snap(page, '19-plan-in-chat-dark');
  await page.emulateMedia({ colorScheme: 'light' });

  // LP-478: opened, it is what was sent in a message: said so, with no like, comment or share.
  await page.getByRole('link', { name: 'Open post →' }).click();
  await expect(page.getByText('Ana sent this privately. It is not on any wall or feed', { exact: false })).toBeVisible();
  await expect(page.getByRole('button', { name: /^(Like|Unlike|Share)/ })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /comment/i })).toHaveCount(0);
  await snap(page, '19-sent-post');
  const sentPost = page.url();

  // LP-462: the author's Send again opens the Share sheet on <body>, over the floating tab bar, with real logos.
  await signIn(page, ana);
  await page.goto(sentPost);
  await expect(page.getByText('You sent this privately. It is not on any wall or feed', { exact: false })).toBeVisible();
  // LP-483: nor an audience to change.
  await expect(page.getByLabel('Change post audience')).toHaveCount(0);
  await page.getByRole('button', { name: 'Send again' }).click();
  const postSheet = page.getByRole('dialog', { name: /^Share/ });
  const whatsapp = postSheet.getByRole('button', { name: 'WhatsApp' });
  await expect(whatsapp).toBeVisible();
  await expect(whatsapp.locator('svg path')).toHaveCount(1);
  const bottom = (await postSheet.boundingBox())!;
  const atBottom = await page.evaluate(([x, y]) => !!document.elementFromPoint(x, y)?.closest('[role="dialog"]'), [bottom.x + bottom.width / 2, bottom.y + bottom.height - 30]);
  expect(atBottom).toBe(true);
  await snap(page, '19-post-share-sheet');
});

/** Owner, 2026-12-07: a person's "My library", from Menu, shares like a page's. */
test('My library gathers what you made and shares it from one place', async ({ page }) => {
  const ana = await account('Ana');
  await call(ana, 'POST', '/nutrition/foods', { name: 'Overnight oats', unit: 'g', servingSize: 100, entryMode: 'per_100', energyKcal: 180, proteinMg: 8000, carbMg: 28000, fatMg: 4000 });
  await signIn(page, ana);
  await page.goto('/menu');
  await page.getByRole('link', { name: 'My library' }).first().click();
  await expect(page.getByRole('heading', { name: 'My library' })).toBeVisible();
  await expect(page.getByText('Overnight oats').filter({ visible: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Share Overnight oats' }).filter({ visible: true }).first().click();
  await expect(page.getByRole('dialog', { name: 'Share Overnight oats' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Post' })).toBeVisible();
  await snap(page, '19-my-library');
});

/** LP-484: a food diary sent in a chat is compact: the rings in a row, three foods on a line each. */
test('a food diary in a chat shows its rings in one row and three foods', async ({ page }) => {
  const ana = await account('Ana');
  const beka = await account('Beka');
  for (const who of [ana, beka]) await call(who, 'GET', '/social/me');
  await call(ana, 'PUT', `/social/connections/${beka.id}`, { action: 'request' });
  await call(beka, 'PUT', `/social/connections/${ana.id}`, { action: 'accept' });
  const day = today();
  for (const [index, name] of ['Oats', 'Banana', 'Chicken', 'Rice', 'Yogurt'].entries()) {
    const food = await call<{ id: string }>(ana, 'POST', '/nutrition/foods', { name: `E2E ${name}`, unit: 'g', servingSize: 100, entryMode: 'per_100', energyKcal: 100 + index * 20, proteinMg: 5000, carbMg: 20_000, fatMg: 2000 });
    await call(ana, 'POST', '/nutrition/entries', { day, slot: index < 2 ? 'breakfast' : 'lunch', foodId: food.id, amount: 150 });
  }
  const source = { kind: 'day', day };
  const { previewHash } = await call<{ previewHash: string }>(ana, 'POST', '/posts/preview', { source });
  const post = await call<{ id: string }>(ana, 'POST', '/posts', { requestId: randomUUID(), title: '', caption: '', audience: 'private', linkOnly: true, source, previewHash });
  const { id: conversation } = await call<{ id: string }>(ana, 'POST', '/messages/conversations', { userId: beka.id });
  await call(ana, 'POST', `/messages/conversations/${conversation}/messages`, { requestId: randomUUID(), postId: post.id });

  await signIn(page, beka);
  await page.goto(`/messages/${conversation}`);
  const card = page.locator('article.portal-post').last();
  await expect(card.getByText('E2E Oats')).toBeVisible();
  await expect(card.getByText('E2E Rice')).toHaveCount(0);
  await expect(card.getByText('+2 more')).toBeVisible();
  // The four rings side by side: one row, not two.
  const tiles = card.locator('dl > div');
  await expect(tiles).toHaveCount(4);
  const [first, last] = [(await tiles.first().boundingBox())!, (await tiles.last().boundingBox())!];
  expect(Math.abs(first.y - last.y)).toBeLessThan(2);
  await snap(page, '19-food-day-in-chat');
});
