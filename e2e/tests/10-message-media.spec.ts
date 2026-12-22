import { join } from 'node:path';
import { account, call, expect, signIn, snap, test } from '../support';

/**
 * LP-84: a photo in a chat between friends. The test server has no file storage, so the upload
 * and the send are stubbed; the conversation, the friendship and the picker are real.
 */
test('a photo with a caption goes into a chat and shows in the bubble', async ({ page }) => {
  const ana = await account('Ana');
  const beka = await account('Beka');
  await call(ana, 'GET', '/social/me');
  await call(beka, 'GET', '/social/me');
  await call(ana, 'PUT', `/social/connections/${beka.id}`, { action: 'request' });
  await call(beka, 'PUT', `/social/connections/${ana.id}`, { action: 'accept' });
  const { id: conversation } = await call<{ id: string }>(ana, 'POST', '/messages/conversations', { userId: beka.id });
  // A second friend, to forward to (LP-85).
  const cy = await account('Cy');
  await call(cy, 'GET', '/social/me');
  await call(ana, 'PUT', `/social/connections/${cy.id}`, { action: 'request' });
  await call(cy, 'PUT', `/social/connections/${ana.id}`, { action: 'accept' });
  const { id: withCy } = await call<{ id: string }>(ana, 'POST', '/messages/conversations', { userId: cy.id });
  await call(ana, 'POST', `/messages/conversations/${withCy}/messages`, { requestId: crypto.randomUUID(), text: 'Hi Cy' });

  // Photos in chats use the posts' switch; this server may have it off.
  await page.route('**/api/portal', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, access: { ...body.access, postMedia: true } } });
  });
  let sent: Record<string, unknown> | undefined;
  await page.route('**/api/media', async (route) => {
    await route.fulfill({ status: 201, json: { id: '6b0000000000000000000010', upload: { url: 'https://upload.test/photo', headers: { 'content-type': 'image/jpeg' } } } });
  });
  await page.route('https://upload.test/**', (route) => route.fulfill({ status: 200 }));
  await page.route(`**/api/messages/conversations/${conversation}/messages`, async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    sent = route.request().postDataJSON();
    await route.fulfill({
      status: 201,
      json: { id: '6b0000000000000000000011', requestId: sent!['requestId'], mine: true, kind: 'media', text: 'Our dinner', createdAt: new Date().toISOString(), media: [{ id: '6b0000000000000000000010', kind: 'image', width: 1200, height: 800, url: '/meal-tests/banana-oatmeal.jpg' }] },
    });
  });

  await signIn(page, ana);
  await page.goto(`/messages/${conversation}`);
  await page.getByRole('button', { name: 'Add photos or a video' }).click();
  await page.locator('input[type="file"][accept="image/*,video/*"]').setInputFiles(join(__dirname, '../../apps/web/public/meal-tests/banana-oatmeal.jpg'));
  await expect(page.getByRole('img', { name: 'Photo to send' })).toBeVisible();
  await page.getByRole('textbox', { name: 'Message' }).fill('Our dinner');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('Our dinner')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Open the photo' })).toBeVisible();
  expect(sent).toMatchObject({ mediaIds: ['6b0000000000000000000010'], text: 'Our dinner' });
  await snap(page, '10-message-photo');
  await page.emulateMedia({ colorScheme: 'dark' });
  await snap(page, '10-message-photo-dark');
  await page.emulateMedia({ colorScheme: 'light' });

  // LP-495: a tap opens it on the whole screen, not in a dialog card: close, forward and a reply box.
  await page.getByRole('button', { name: 'Open the photo' }).last().click();
  const viewer = page.getByRole('dialog', { name: 'Photo from You' });
  await expect(viewer).toBeVisible();
  const frame = (await viewer.boundingBox())!;
  const screen = page.viewportSize()!;
  expect([Math.round(frame.width), Math.round(frame.height)]).toEqual([screen.width, screen.height]);
  await expect(viewer.getByRole('button', { name: 'Forward' })).toBeVisible();
  await expect(viewer.getByRole('textbox', { name: 'Reply to yourself' })).toBeVisible();
  await snap(page, '10-message-photo-viewer');
  await viewer.getByRole('button', { name: 'Close' }).click();
  await expect(viewer).toHaveCount(0);

  // LP-85: forward it to Cy from the message's menu (LP-264: a long press, here a right click).
  let forwarded: Record<string, unknown> | undefined;
  await page.route('**/api/messages/conversations/*/messages/*/forward', async (route) => {
    forwarded = route.request().postDataJSON();
    await route.fulfill({ status: 201, json: { id: '6b0000000000000000000012', mine: true, kind: 'media', createdAt: new Date().toISOString(), media: [] } });
  });
  await page.getByRole('button', { name: 'Open the photo' }).last().click({ button: 'right' });
  await page.getByRole('dialog', { name: 'Message options' }).getByRole('button', { name: 'Forward' }).click();
  await page.getByRole('dialog', { name: 'Forward to' }).getByRole('button', { name: /Cy/ }).click();
  await expect(page.getByText('Sent to Cy.')).toBeVisible();
  expect(forwarded).toMatchObject({ to: withCy, requestId: expect.any(String) });
});
