import { account, call, expect, signIn, snap, test } from '../support';

/**
 * LP-266: "Delivered" once the other phone had the chat, a double tap reacts with the chat's
 * emoji, and tapping the name drops the chat's options down from the header.
 */
test('delivered, double tap to react, and the chat options', async ({ page }) => {
  const ana = await account('Ana');
  const beka = await account('Beka');
  await call(ana, 'GET', '/social/me');
  await call(beka, 'GET', '/social/me');
  await call(ana, 'PUT', `/social/connections/${beka.id}`, { action: 'request' });
  await call(beka, 'PUT', `/social/connections/${ana.id}`, { action: 'accept' });
  const { id } = await call<{ id: string }>(ana, 'POST', '/messages/conversations', { userId: beka.id });
  await call(beka, 'POST', `/messages/conversations/${id}/messages`, { requestId: crypto.randomUUID(), text: 'Leg day done' });
  await call(ana, 'POST', `/messages/conversations/${id}/messages`, { requestId: crypto.randomUUID(), text: 'Nice, how heavy?' });

  await signIn(page, ana);
  await page.goto(`/messages/${id}`);
  await expect(page.getByText('Sent', { exact: true })).toBeVisible();
  // Beka's app fetches his chats: his phone has it.
  await call(beka, 'GET', '/messages/conversations');
  await expect(page.getByText('Delivered', { exact: true })).toBeVisible({ timeout: 15_000 });

  // A double tap reacts with ❤️.
  await page.getByText('Leg day done', { exact: true }).dblclick();
  await expect(page.getByRole('button', { name: /Reactions: ❤️ 1/ })).toBeVisible();

  // The name opens the chat's options; the double tap becomes 👍 for both.
  await page.getByRole('button', { name: 'Beka: chat options' }).click();
  const options = page.getByRole('dialog', { name: 'Chat options' });
  await expect(options.getByRole('link', { name: 'View profile' })).toBeVisible();
  await snap(page, '12b-chat-options');
  await page.emulateMedia({ colorScheme: 'dark' });
  await snap(page, '12b-chat-options-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await options.getByRole('button', { name: /Double tap/ }).click();
  await options.getByRole('option', { name: '👍' }).click();
  await expect(options.getByText('Reacts with 👍, for both of you to change')).toBeVisible();
  expect((await call<{ quickReaction: string }>(beka, 'GET', `/messages/conversations/${id}`)).quickReaction).toBe('👍');

  // LP-539: the chat says so.
  await expect(page.getByText('You changed the double-tap emoji to 👍')).toBeVisible();

  await options.getByRole('button', { name: 'Shared photos and posts' }).click();
  await expect(page.getByText('No photos, videos or posts in this chat yet.')).toBeVisible();

  await page.reload();
  await expect(page.getByText('You changed the double-tap emoji to 👍')).toBeVisible();
  // LP-542: the receipt stays under the message it belongs to, above the line.
  const receipt = await page.getByText('Delivered', { exact: true }).boundingBox();
  const line = await page.getByText('You changed the double-tap emoji to 👍').boundingBox();
  expect(receipt!.y).toBeLessThan(line!.y);
  await snap(page, '12b-chat-emoji-line');
  await page.emulateMedia({ colorScheme: 'dark' });
  await snap(page, '12b-chat-emoji-line-dark');
});
