import { account, call, expect, signIn, snap, test } from '../support';

/**
 * LP-488: swiping a message to the right answers it; the reply carries a quote of it, and the
 * long-press menu has Reply too.
 */
test('a message is answered by swiping it right, or from its menu', async ({ page }) => {
  const ana = await account('Ana');
  const beka = await account('Beka');
  for (const who of [ana, beka]) await call(who, 'GET', '/social/me');
  await call(ana, 'PUT', `/social/connections/${beka.id}`, { action: 'request' });
  await call(beka, 'PUT', `/social/connections/${ana.id}`, { action: 'accept' });
  const { id } = await call<{ id: string }>(ana, 'POST', '/messages/conversations', { userId: beka.id });
  await call(beka, 'POST', `/messages/conversations/${id}/messages`, { requestId: crypto.randomUUID(), text: 'Leg day tomorrow?' });
  await call(beka, 'POST', `/messages/conversations/${id}/messages`, { requestId: crypto.randomUUID(), text: 'Or Friday' });

  await signIn(page, ana);
  await page.goto(`/messages/${id}`);
  const first = page.getByText('Leg day tomorrow?', { exact: true });
  await expect(first).toBeVisible();

  // A finger drags the message to the right and lets go.
  const box = (await first.boundingBox())!;
  const cdp = await page.context().newCDPSession(page);
  const at = (x: number) => [{ x, y: box.y + box.height / 2, id: 1 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: at(box.x + 10) });
  for (let step = 1; step <= 8; step += 1) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: at(box.x + 10 + step * 12) });
    await page.waitForTimeout(16);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(page.getByText('Replying to Beka')).toBeVisible();
  await page.getByPlaceholder('Message…').fill('Tomorrow works');
  await page.getByRole('button', { name: 'Send' }).click();
  const quote = page.getByRole('button', { name: 'Reply to Beka: Leg day tomorrow?' });
  await expect(quote).toBeVisible();
  await expect(page.getByText('Replying to Beka')).toHaveCount(0);
  await snap(page, '12c-reply');

  // From the menu: Reply on Beka's second message.
  const second = (await page.getByText('Or Friday', { exact: true }).boundingBox())!;
  await page.mouse.move(second.x + second.width / 2, second.y + second.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(650);
  await page.mouse.up();
  await page.getByRole('dialog', { name: 'Message options' }).getByRole('button', { name: 'Reply' }).click();
  await expect(page.getByText('Replying to Beka')).toBeVisible();
  await page.getByRole('button', { name: 'Cancel reply' }).click();
  await expect(page.getByText('Replying to Beka')).toHaveCount(0);

  // Beka sees the quote, said as theirs.
  await signIn(page, beka);
  await page.goto(`/messages/${id}`);
  await expect(page.getByRole('button', { name: 'Reply to You: Leg day tomorrow?' })).toBeVisible();
});

/**
 * LP-104, LP-491: with the keyboard up, dragging down on the composer, or on the messages, puts it
 * away (the field loses the focus). It was lost once without anyone noticing; this keeps it.
 */
test('dragging down on the composer or the messages closes the keyboard', async ({ page }) => {
  const ana = await account('Ana');
  const beka = await account('Beka');
  for (const who of [ana, beka]) await call(who, 'GET', '/social/me');
  await call(ana, 'PUT', `/social/connections/${beka.id}`, { action: 'request' });
  await call(beka, 'PUT', `/social/connections/${ana.id}`, { action: 'accept' });
  const { id } = await call<{ id: string }>(ana, 'POST', '/messages/conversations', { userId: beka.id });
  for (let index = 0; index < 20; index += 1)
    await call(index % 2 ? ana : beka, 'POST', `/messages/conversations/${id}/messages`, { requestId: crypto.randomUUID(), text: `Message ${index}` });

  await signIn(page, ana);
  await page.goto(`/messages/${id}`);
  const field = page.getByRole('textbox', { name: 'Message' });
  await expect(page.getByText('Message 19', { exact: true })).toBeVisible();
  const cdp = await page.context().newCDPSession(page);
  const drag = async (x: number, y: number) => {
    const point = (dy: number) => [{ x, y: y + dy, id: 1 }];
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: point(0) });
    for (let step = 1; step <= 8; step += 1) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: point(step * 12) });
      await page.waitForTimeout(16);
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  const focused = () => field.evaluate((el) => document.activeElement === el);

  // A tap still opens it.
  await field.tap();
  await expect.poll(focused).toBe(true);
  // Down on the composer: closed.
  const box = (await field.boundingBox())!;
  await drag(box.x + box.width / 2, box.y + 4);
  await expect.poll(focused).toBe(false);

  // Down on the messages: closed too.
  await field.tap();
  await expect.poll(focused).toBe(true);
  const message = (await page.getByText('Message 15', { exact: true }).boundingBox())!;
  await drag(message.x + message.width / 2, message.y);
  await expect.poll(focused).toBe(false);
});
