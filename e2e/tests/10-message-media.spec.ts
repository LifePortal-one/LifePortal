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
  // LP-498: a copied picture pasted into the box is attached; pasted words stay words.
  const paste = (picture: boolean) =>
    page.getByRole('textbox', { name: 'Message' }).evaluate(async (box, withPicture) => {
      const data = new DataTransfer();
      if (withPicture) {
        const blob = await (await fetch('/meal-tests/banana-oatmeal.jpg')).blob();
        data.items.add(new File([blob], 'image.jpg', { type: 'image/jpeg' }));
      } else data.setData('text/plain', 'just words');
      // `false`: the app took the paste.
      return box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    }, picture);
  expect(await paste(false)).toBe(true);
  await expect(page.getByRole('img', { name: 'Photo to send' })).toHaveCount(0);
  expect(await paste(true)).toBe(false);
  await expect(page.getByRole('img', { name: 'Photo to send' })).toHaveCount(1);
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(page.getByRole('img', { name: 'Photo to send' })).toHaveCount(0);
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
  // LP-497: it grew out of the bubble's photo and has come to rest at its own size.
  await expect.poll(() => viewer.locator('img').evaluate((el) => (el as HTMLElement).style.scale)).toBe('1');
  await snap(page, '10-message-photo-viewer');
  // LP-496: a tap shows the photo alone, another brings everything back.
  const photo = viewer.locator('img');
  await photo.click();
  await expect(viewer.getByRole('button', { name: 'Close' })).toHaveCount(0);
  await photo.click();
  await expect(viewer.getByRole('button', { name: 'Close' })).toBeVisible();
  // Two fingers apart: zoomed, and alone.
  const box = (await photo.boundingBox())!;
  const [midX, midY] = [box.x + box.width / 2, box.y + box.height / 2];
  const cdp = await page.context().newCDPSession(page);
  const fingers = (spread: number) => [{ x: midX - spread, y: midY, id: 1 }, { x: midX + spread, y: midY, id: 2 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: fingers(30) });
  for (let step = 1; step <= 6; step += 1) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: fingers(30 + step * 20) });
    await page.waitForTimeout(16);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(viewer.getByRole('button', { name: 'Close' })).toHaveCount(0);
  expect(await photo.evaluate((el) => (el as HTMLElement).style.transform)).toMatch(/scale\((?!1\))/);
  await snap(page, '10-message-photo-zoomed');
  // A tap brings the controls back at its whole size.
  await photo.click();
  await expect(viewer.getByRole('button', { name: 'Close' })).toBeVisible();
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

/**
 * LP-509: a video in a chat. iOS reads only a video's length until something plays it; this browser is
 * made to do the same, which used to leave the chat waiting for ever with its buttons locked.
 */
test('a video can be taken out while it is prepared, attaches, and shows its upload', async ({ page }) => {
  const ana = await account('Ana');
  const beka = await account('Beka');
  await call(ana, 'GET', '/social/me');
  await call(beka, 'GET', '/social/me');
  await call(ana, 'PUT', `/social/connections/${beka.id}`, { action: 'request' });
  await call(beka, 'PUT', `/social/connections/${ana.id}`, { action: 'accept' });
  const { id: conversation } = await call<{ id: string }>(ana, 'POST', '/messages/conversations', { userId: beka.id });
  await page.addInitScript(() => {
    const flags = window as unknown as { refusePlay: boolean };
    flags.refusePlay = true;
    const played = new WeakSet<HTMLMediaElement>();
    const proto = HTMLMediaElement.prototype;
    const ready = Object.getOwnPropertyDescriptor(proto, 'readyState')!.get!;
    const play = proto.play;
    Object.defineProperty(proto, 'readyState', { get() { const now = ready.call(this) as number; return played.has(this) ? now : Math.min(now, 1); } });
    proto.play = function (this: HTMLMediaElement) {
      if (flags.refusePlay) return Promise.reject(new DOMException('Not now', 'NotAllowedError'));
      played.add(this);
      return play.call(this);
    };
    document.addEventListener('loadeddata', (event) => event.stopImmediatePropagation(), true);
  });
  await page.route('**/api/portal', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    await route.fulfill({ response, json: { ...body, access: { ...body.access, postMedia: true } } });
  });
  let asked: Record<string, unknown> | undefined;
  const target = (name: string, type: string) => ({ url: `https://upload.test/${name}`, headers: { 'content-type': type } });
  await page.route('**/api/media', async (route) => {
    asked = route.request().postDataJSON();
    await route.fulfill({ status: 201, json: { id: '6b0000000000000000000020', upload: target('video', 'video/webm'), poster: target('poster', 'image/jpeg') } });
  });
  let letGo: () => void = () => undefined;
  let held = new Promise<void>((resolve) => (letGo = resolve));
  await page.route('https://upload.test/**', async (route) => {
    if (route.request().url().endsWith('video')) await held;
    await route.fulfill({ status: 200 }).catch(() => undefined);
  });
  let sent = 0;
  await page.route(`**/api/messages/conversations/${conversation}/messages`, async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    sent += 1;
    const body = route.request().postDataJSON();
    await route.fulfill({ status: 201, json: { id: '6b0000000000000000000021', requestId: body.requestId, mine: true, kind: 'media', text: 'Watch this', createdAt: new Date().toISOString(), media: [{ id: '6b0000000000000000000020', kind: 'video', width: 320, height: 240, url: '/none.webm' }] } });
  });

  await signIn(page, ana);
  await page.goto(`/messages/${conversation}`);
  const picker = page.locator('input[type="file"][accept="image/*,video/*"]');
  const clip = join(__dirname, '../fixtures/short.webm');
  const send = page.getByRole('button', { name: 'Send', exact: true });

  // It never opens: that shows, and it can be taken out, which frees everything.
  await picker.setInputFiles(clip);
  await expect(page.getByText('Preparing the video…')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add photos or a video' })).toBeEnabled();
  await page.getByRole('textbox', { name: 'Message' }).fill('Watch this');
  await expect(send).toBeDisabled();
  await snap(page, '10-message-video-preparing');
  await page.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(page.getByText('Preparing the video…')).toHaveCount(0);
  await expect(send).toBeEnabled();

  // The phone shows a frame once it is played: attached.
  await page.evaluate(() => ((window as unknown as { refusePlay: boolean }).refusePlay = false));
  await picker.setInputFiles(clip);
  await expect(page.getByLabel('Video to send')).toBeVisible();
  await send.click();
  await expect(page.getByRole('progressbar', { name: 'Uploading' })).toBeVisible();
  await snap(page, '10-message-video-uploading');
  await page.getByRole('button', { name: 'Cancel sending' }).click();
  await expect(page.getByRole('progressbar', { name: 'Uploading' })).toHaveCount(0);
  expect(sent).toBe(0);
  letGo();
  held = Promise.resolve();

  await picker.setInputFiles(clip);
  await expect(page.getByLabel('Video to send')).toBeVisible();
  await send.click();
  await expect.poll(() => sent).toBe(1);
  await expect(page.getByRole('progressbar', { name: 'Uploading' })).toHaveCount(0);
  expect(asked).toMatchObject({ kind: 'video', contentType: 'video/webm', width: 320, height: 240, poster: { bytes: expect.any(Number) } });
});
