import { randomUUID } from 'node:crypto';
import { account, call, expect, signIn, snap, test, today } from '../support';
import type { Page } from '@playwright/test';

test('a post, a comment and a reply written under it', async ({ page }) => {
  const ana = await account('Ana');
  const beka = await account('Beka');
  const post = await call<{ id: string }>(ana, 'POST', '/posts', { requestId: randomUUID(), title: '', caption: 'E2E: what is your go-to breakfast?', audience: 'public' });
  await call(beka, 'POST', `/posts/${post.id}/comments`, { text: 'Oats with yoghurt', requestId: randomUUID() });

  await signIn(page, ana);
  await page.goto(`/posts/${post.id}`);
  // The Home feed stays mounted behind the post page and may hold the same post: take the first.
  await expect(page.getByText('E2E: what is your go-to breakfast?').first()).toBeVisible();
  // Comments are folded until asked for.
  await page.getByText('1 comment').filter({ visible: true }).first().click();
  await expect(page.getByText('Oats with yoghurt').first()).toBeVisible();
  await page.getByRole('button', { name: 'Reply', exact: true }).first().click();
  const box = page.getByPlaceholder('Write a reply…');
  await box.fill('Good one, with berries?');
  await page.getByRole('button', { name: 'Post reply' }).click();
  await expect(page.getByText('Good one, with berries?').first()).toBeVisible();
  await snap(page, '05-post-thread');
});

test('a comment can be liked, and the post has no title bar or frame', async ({ page }) => {
  const ana = await account('Ana');
  const beka = await account('Beka');
  const post = await call<{ id: string }>(ana, 'POST', '/posts', { requestId: randomUUID(), title: '', caption: 'E2E: rate my lunch', audience: 'public' });
  await call(beka, 'POST', `/posts/${post.id}/comments`, { text: 'Looks great', requestId: randomUUID() });

  await signIn(page, ana);
  await page.goto(`/posts/${post.id}`);
  await expect(page.getByText('E2E: rate my lunch').filter({ visible: true }).first()).toBeVisible();
  // No "Post" heading; the way back is the arrow in the top bar.
  await expect(page.getByRole('heading', { name: 'Post', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Back' })).toBeVisible();
  await page.getByText('1 comment').filter({ visible: true }).first().click();
  await page.getByRole('button', { name: 'Like comment' }).first().click();
  await expect(page.getByRole('button', { name: 'Unlike comment' }).first()).toContainText('1');
  // The like reached the server: a fresh read counts it for Ana.
  await expect
    .poll(async () => (await call<{ comments: { liked?: boolean; likeCount?: number }[] }>(ana, 'GET', `/posts/${post.id}/comments`)).comments[0])
    .toMatchObject({ liked: true, likeCount: 1 });
  await snap(page, '05-comment-like');
});

// LP-564
test('a double tap on an attached food likes the post, and only likes', async ({ page }) => {
  const ana = await account('Ana');
  const food = await call<{ id: string }>(ana, 'POST', '/nutrition/foods', { name: 'E2E porridge', unit: 'g', servingSize: 100, entryMode: 'per_100', energyKcal: 120, proteinMg: 5000, carbMg: 20_000, fatMg: 2000 });
  await call(ana, 'POST', '/nutrition/entries', { day: today(), slot: 'breakfast', foodId: food.id, amount: 150 });
  const source = { kind: 'day', day: today() };
  const { previewHash } = await call<{ previewHash: string }>(ana, 'POST', '/posts/preview', { source });
  const post = await call<{ id: string }>(ana, 'POST', '/posts', { requestId: randomUUID(), title: '', caption: 'E2E: double tap me', audience: 'public', source, previewHash });

  await signIn(page, ana);
  await page.goto(`/posts/${post.id}`);
  const card = page.locator('article.portal-post').filter({ hasText: 'E2E: double tap me', visible: true }).first();
  const likes = () => call<{ liked: boolean; likeCount: number }>(ana, 'GET', `/posts/${post.id}/engagement`);
  await expect(card.getByRole('button', { name: 'Like', exact: true })).toBeEnabled();
  await card.getByText('E2E porridge').dblclick();
  await expect(page.locator('[data-like-burst]')).toBeVisible();
  await snap(page, '05-double-tap-like');
  await expect(card.getByRole('button', { name: 'Like', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(likes).toMatchObject({ liked: true, likeCount: 1 });
  // Again: the heart, and the like stays.
  await expect(page.locator('[data-like-burst]')).toHaveCount(0);
  await card.getByText('E2E porridge').dblclick();
  await expect(page.locator('[data-like-burst]')).toBeVisible();
  await expect(card.getByRole('button', { name: 'Like', exact: true })).toHaveAttribute('aria-pressed', 'true');
  expect(await likes()).toMatchObject({ liked: true, likeCount: 1 });
});

test('search starts with the box, no title', async ({ page }) => {
  const ana = await account('Ana');
  await signIn(page, ana);
  await page.goto('/search');
  await expect(page.getByRole('searchbox', { name: 'Search people' })).toBeVisible();
  await expect(page.getByText('Find your people')).toHaveCount(0);
  await snap(page, '05-search');
});

test('a portal address opens for a visitor, then asks them to join', async ({ page }) => {
  const ana = await account('Ana');
  const username = `e2e-${randomUUID().slice(0, 8)}`;
  await call(ana, 'PUT', '/social/me', { username, displayName: 'Ana Portal', bio: 'Lentils and lifts', discoverable: true });
  await call(ana, 'POST', '/posts', { requestId: randomUUID(), title: 'Lentil soup', caption: 'Warm and cheap.', audience: 'public' });
  await page.goto(`/@${username}`);
  await expect(page.getByRole('heading', { name: 'Ana Portal' })).toBeVisible();
  await expect(page.getByText('Lentil soup')).toBeVisible();
  await snap(page, '05-public-portal');
  await page.getByRole('tab', { name: 'Badges' }).click();
  await expect(page.getByRole('dialog', { name: /See more of Ana Portal/ })).toBeVisible();
  await snap(page, '05-public-portal-gate');
});

// LP-394: "this audience" read like a setting; an empty portal now says who sees nothing.
test('an empty portal says so plainly, to a visitor, to its owner and under View as', async ({ page }) => {
  const ana = await account('Ana');
  const beka = await account('Beka');
  await call(beka, 'PUT', '/social/me', { username: `e2e-${randomUUID().slice(0, 8)}`, displayName: 'Beka', bio: '', discoverable: true });
  await signIn(page, ana);
  await page.goto(`/people/${beka.id}`);
  await expect(page.getByText('No posts to see here yet.')).toBeVisible();
  await snap(page, '05-empty-portal-visitor');
  await page.goto('/profile');
  await expect(page.getByText('You haven’t shared any posts yet.')).toBeVisible();
  await expect(page.getByText(/this audience/)).toHaveCount(0);
  await snap(page, '05-empty-portal-own');
  await page.getByRole('button', { name: /View my profile as/ }).click();
  await page.getByRole('menuitemradio', { name: 'A friend' }).click();
  await expect(page.getByText('Friends see no posts here yet.')).toBeVisible();
  await snap(page, '05-empty-portal-view-as');
});

test('your portal shows Food as a large widget, and you can arrange it', async ({ page }) => {
  const ana = await account('Ana');
  const day = today();
  await call(ana, 'PUT', '/nutrition/profile', { sex: 'female', heightCm: 165, birthDate: '1992-01-01', goal: 'maintain', shareMeals: true, shareTargets: true, shareDiary: true });
  await call(ana, 'PUT', `/nutrition/weigh-ins?today=${day}`, { day, weightGrams: 62_000 });
  const food = await call<{ id: string }>(ana, 'POST', '/nutrition/foods', { name: 'E2E oats', unit: 'g', servingSize: 100, entryMode: 'per_100', energyKcal: 380, proteinMg: 13000, fatMg: 7000, carbMg: 60000 });
  await call(ana, 'POST', '/nutrition/entries', { foodId: food.id, amount: 150, slot: 'breakfast', day });
  await call(ana, 'PUT', '/portal', { moduleVisibility: { nutrition: 'friends' } });
  await signIn(page, ana);
  await page.goto('/profile');
  await expect(page.getByRole('tab', { name: 'Portal' })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByRole('button', { name: 'Open Food' }).filter({ visible: true }).first()).toBeVisible();
  await snap(page, '05-own-portal');
  // LP-165: on your own portal a widget opens the module itself.
  await page.getByRole('button', { name: 'Open Food' }).filter({ visible: true }).first().click();
  await expect(page).toHaveURL(/\/nutrition/);
  await page.goto('/profile');
  // LP-456: the eye in its corner opens it as friends see it, without leaving your own view.
  await page.getByRole('button', { name: 'See Food as your friends see it' }).filter({ visible: true }).first().click();
  const seen = page.getByRole('dialog', { name: 'Food' });
  await expect(seen.getByText('As friends see it')).toBeVisible();
  await expect(seen.getByRole('region', { name: 'Breakfast' })).toContainText('E2E oats');
  await page.waitForTimeout(400);
  await snap(page, '05-portal-eye-preview');
  await seen.getByRole('button', { name: 'Close' }).last().click();
  await expect(seen).toHaveCount(0);
  await expect(page).toHaveURL(/\/profile/);
  // What friends see opens like a folder, with the week.
  await viewAsFriend(page);
  await page.getByRole('button', { name: 'Open Food' }).filter({ visible: true }).first().click();
  const folder = page.getByRole('dialog', { name: 'Food' });
  await expect(folder.getByText('This week', { exact: true })).toBeVisible();
  await page.waitForTimeout(400);
  await snap(page, '05-portal-folder');
  // Food's own day, read only: the meal card and the food row as the Food page draws them.
  await expect(folder.getByRole('region', { name: 'Breakfast' })).toContainText('E2E oats');
  await expect(folder.getByRole('button', { name: /Edit|Remove/ })).toHaveCount(0);
  // Touching a day's bar reads it out, like Apple Health.
  const bars = folder.getByRole('img', { name: /Calories each day this week/ });
  await bars.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  const area = (await bars.boundingBox())!;
  // LP-455: the week runs Monday to Sunday, so today's bar is at its weekday.
  const weekday = (new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7;
  const bar = [area.x + (area.width * (weekday + 0.5)) / 7, area.y + area.height - 4] as const;
  await page.touchscreen.tap(...bar);
  await expect(folder.getByRole('status')).toContainText('kcal');
  // A second tap puts it away.
  await page.touchscreen.tap(...bar);
  await expect(folder.getByRole('status')).toHaveCount(0);
  // LP-453: a mouse reads the bar by pointing at it, and a click there keeps it.
  await page.mouse.move(...bar);
  await expect(folder.getByRole('status')).toContainText('kcal');
  await page.mouse.down();
  await page.mouse.up();
  await page.waitForTimeout(300);
  await expect(folder.getByRole('status')).toContainText('kcal');
  await snap(page, '05-portal-folder-bar');
  await folder.getByRole('button', { name: 'Close' }).last().click();
  await expect(folder).toHaveCount(0);
  await page.getByRole('button', { name: 'Done' }).filter({ visible: true }).first().click();
  // Hold to arrange; the size button opens the board of squares.
  const widget = page.getByRole('button', { name: 'Open Food' }).filter({ visible: true }).first();
  const box = await widget.boundingBox();
  if (!box) throw new Error('No widget');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(700);
  await page.mouse.up();
  // The widgets jiggle while arranging, which a finger does not mind.
  await page.getByRole('button', { name: /Size of Food: 4 by 2/ }).click({ force: true });
  await expect(page.getByRole('dialog', { name: 'Widget size' })).toBeVisible();
  await page.waitForTimeout(300);
  await snap(page, '05-portal-size-picker');
  await page.getByRole('button', { name: '4 by 4' }).click();
  await expect(page.getByRole('button', { name: /Size of Food: 4 by 4/ })).toBeVisible();
  await expect.poll(async () => (await call<{ portalSizes?: Record<string, string> }>(ana, 'GET', '/settings')).portalSizes?.['nutrition']).toBe('4x4');
});

test('Training shows on your portal and opens into the week, records and workouts', async ({ page }) => {
  const ana = await account('Ana');
  const day = today();
  const exercise = await call<{ id: string }>(ana, 'POST', '/training/exercises', { name: 'E2E portal squat', primaryMuscles: ['quadriceps'], equipmentType: 'barbell', measure: 'weight_reps' });
  for (const weightGrams of [60_000, 80_000]) {
    const session = await call<{ id: string }>(ana, 'POST', '/training/sessions', { requestId: randomUUID(), day });
    const added = await call<{ id: string }>(ana, 'POST', `/training/sessions/${session.id}/exercises`, { requestId: randomUUID(), exerciseId: exercise.id });
    await call(ana, 'POST', `/training/sessions/${session.id}/exercises/${added.id}/sets`, { requestId: randomUUID(), reps: 5, weightGrams });
    await call(ana, 'POST', `/training/sessions/${session.id}/finish`, { endedAt: new Date().toISOString() });
  }
  await call(ana, 'PUT', '/training/profile', { shareWorkouts: true, shareRecords: true, shareLevel: true });
  await call(ana, 'PUT', '/nutrition/profile', { sex: 'female', heightCm: 165, birthDate: '1992-01-01', goal: 'maintain', shareMeals: true });
  await call(ana, 'PUT', '/portal', { moduleVisibility: { training: 'friends', nutrition: 'friends' } });
  await call(ana, 'PUT', '/portal/arrangement', { order: ['training', 'nutrition'], sizes: { training: '4x3', nutrition: '2x2' } });
  await call(ana, 'POST', '/posts', { requestId: randomUUID(), title: 'Squat day', caption: 'New best on squats.', audience: 'public' });
  await signIn(page, ana);
  await page.goto('/profile');
  const training = page.getByRole('button', { name: 'Open Training' }).filter({ visible: true }).first();
  await expect(training).toBeVisible();
  await expect(page.getByRole('link', { name: 'Who sees your portal' }).filter({ visible: true }).first()).toHaveAttribute('href', '/settings/privacy');
  await snap(page, '05-portal-training');
  // Posts follow the widgets on the same tab.
  await expect(page.getByText('New best on squats.').filter({ visible: true }).first()).toBeVisible();
  await page.getByText('New best on squats.').filter({ visible: true }).first().scrollIntoViewIfNeeded();
  await snap(page, '05-portal-posts');
  // LP-165: your own widget opens Training itself; the folder is what friends see.
  await training.click();
  await expect(page).toHaveURL(/\/training/);
  await page.goto('/profile');
  await viewAsFriend(page);
  await page.getByRole('button', { name: 'Open Training' }).filter({ visible: true }).first().click();
  const folder = page.getByRole('dialog', { name: 'Training' });
  await expect(folder.getByText('History')).toBeVisible();
  await expect(folder.getByText(/\b\d+ sets?\b/).first()).toBeVisible();
  await page.waitForTimeout(400);
  await snap(page, '05-portal-training-folder');
});

test('a wallpaper fills the portal behind a see-through header, and the picker changes it', async ({ page }) => {
  const ana = await account('Ana');
  await call(ana, 'PUT', '/social/me/wallpaper', { preset: 'dusk' });
  await call(ana, 'POST', '/posts', { requestId: randomUUID(), title: '', caption: 'Morning run along the river.', audience: 'public' });
  await signIn(page, ana);
  await page.goto('/profile');
  const wallpaper = page.locator('img[src="/wallpapers/dusk.jpg"]').first();
  await expect(wallpaper).toBeAttached();
  await expect(page.locator('html')).toHaveAttribute('data-wallpaper', 'on');
  await page.waitForTimeout(400);
  await snap(page, '05-portal-wallpaper');
  // Dark mode too: the veil follows the theme's own surface.
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForTimeout(300);
  await snap(page, '05-portal-wallpaper-dark');
  // Scrolled: the header turns to glass over what passes under it, and posts are glass too.
  await page.mouse.wheel(0, 500);
  await page.waitForTimeout(400);
  await page.mouse.wheel(0, -120);
  await page.waitForTimeout(400);
  await snap(page, '05-portal-wallpaper-scrolled');
  await page.mouse.wheel(0, -2000);
  await page.emulateMedia({ colorScheme: 'light' });
  await page.getByRole('button', { name: 'Wallpaper' }).filter({ visible: true }).first().click();
  const picker = page.getByRole('dialog', { name: 'Wallpaper' });
  await expect(picker.getByRole('button', { name: 'Dusk' })).toHaveAttribute('aria-pressed', 'true');
  // Every modal is placed on the page itself, never inside a card (a glass card would trap it).
  expect(await picker.evaluate((node) => node.closest('section') === null)).toBe(true);
  await snap(page, '05-portal-wallpaper-picker');
  await picker.getByRole('button', { name: 'Aurora' }).click();
  await expect(page.locator('img[src="/wallpapers/aurora.jpg"]').first()).toBeAttached();
  // Home shows the same wallpaper behind its top, down to the feed; posts there keep their look.
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-wallpaper', 'band');
  // Fixed on the page itself, as on a portal: scrolling and pulling to refresh never move it.
  expect(await page.locator('img[src^="/wallpapers/"]').first().evaluate((node) => getComputedStyle(node.parentElement!).position === 'fixed' && node.parentElement!.parentElement === document.body)).toBe(true);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForTimeout(400);
  await snap(page, '05-home-wallpaper');
  await page.emulateMedia({ colorScheme: 'light' });
  // Your portal and Home show the same picture, shared (one layer, owner 2026-12-02): switching
  // between them keeps it uncovered, never hidden (iOS drops a hidden picture's pixels).
  await page.locator('nav a[href="/profile"]').first().click();
  await expect(page.locator('html')).toHaveAttribute('data-wallpaper', 'on');
  await expect(page.locator('[data-wallpaper-layer]')).toHaveCount(1);
  const shown = page.locator('[data-wallpaper-layer="on"] img');
  expect(await shown.evaluate((node: HTMLImageElement) => node.complete && node.naturalWidth > 0 && getComputedStyle(node).visibility === 'visible')).toBe(true);
  await page.locator('nav a[href="/"]').first().click();
  await expect(page.locator('html')).toHaveAttribute('data-wallpaper', 'band');
  // The picture on screen is uncovered.
  expect(await page.locator('[data-wallpaper-layer="on"]').evaluate((node) => (node.lastElementChild as HTMLElement).style.display)).toBe('none');
  // A screen without one hands the header and the status bar back.
  await page.goto('/menu');
  await expect(page.locator('html')).not.toHaveAttribute('data-wallpaper', /.+/);
});

test('someone else’s portal: their wallpaper, and the buttons beside their photo', async ({ page }) => {
  const ana = await account('Ana');
  const beka = await account('Beka');
  await call(ana, 'PUT', '/social/me/wallpaper', { preset: 'aurora' });
  // A long name wraps beside the photo and must stay below the buttons.
  await call(ana, 'PUT', '/social/me', { username: `ana-${randomUUID().slice(0, 6)}`, displayName: 'Anastasia Konstantinopolskaya-Beridze', bio: '', discoverable: false });
  await signIn(page, beka);
  await page.goto(`/people/${ana.id}`);
  await expect(page.locator('img[src="/wallpapers/aurora.jpg"]').first()).toBeAttached();
  await expect(page.getByRole('button', { name: 'Add friend' }).filter({ visible: true }).first()).toBeVisible();
  const button = (await page.getByRole('button', { name: 'Add friend' }).filter({ visible: true }).first().boundingBox())!;
  const name = (await page.getByRole('heading', { level: 1, name: /Anastasia/ }).filter({ visible: true }).first().boundingBox())!;
  expect(name.y).toBeGreaterThanOrEqual(button.y + button.height - 1);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.waitForTimeout(300);
  await snap(page, '05-portal-someone-else');
});

test('a friend’s portal: the name stays at the middle of the photo, with a long username and the chip', async ({ page }) => {
  const ana = await account('Ana');
  const beka = await account('Beka');
  // A profile is made on first read.
  await call(ana, 'GET', '/social/me');
  await call(beka, 'GET', '/social/me');
  await call(ana, 'PUT', `/social/connections/${beka.id}`, { action: 'request' });
  await call(beka, 'PUT', `/social/connections/${ana.id}`, { action: 'accept' });
  await signIn(page, beka);
  await page.goto(`/people/${ana.id}`);
  await expect(page.getByText('Friends', { exact: true }).filter({ visible: true }).first()).toBeVisible();
  const photo = (await page.locator('section').filter({ visible: true }).first().locator('img, span.rounded-full').first().boundingBox())!;
  const name = (await page.getByRole('heading', { level: 1, name: 'Ana' }).filter({ visible: true }).first().boundingBox())!;
  // The name's middle is within a few pixels of the photo's.
  expect(Math.abs(name.y + name.height / 2 - (photo.y + photo.height / 2))).toBeLessThan(6);
  await page.emulateMedia({ colorScheme: 'dark' });
  await snap(page, '05-portal-friend');
});

/** Your own portal as a friend sees it: widgets open into the shared folder there. */
async function viewAsFriend(page: Page) {
  await page.getByRole('button', { name: 'View my profile as' }).filter({ visible: true }).first().click();
  await page.getByRole('menuitemradio', { name: 'A friend' }).click();
}

/** LP-234: "1 new" on your profile opens Requests, and the tab says how many are waiting. */
test('a waiting friend request opens on Requests, with its count on the tab', async ({ page }) => {
  const ana = await account('Ana');
  const ben = await account('Ben');
  for (const [who, name] of [[ana, 'ana'], [ben, 'ben']] as const) {
    await call(who, 'PUT', '/social/me', { username: `${name}-${randomUUID().slice(0, 6)}`, displayName: name === 'ana' ? 'Ana' : 'Ben', bio: '', discoverable: true });
  }
  await call(ben, 'PUT', `/social/connections/${ana.id}`, { action: 'request' });
  await signIn(page, ana);
  await page.goto('/profile');
  // The one on the page: the tab bar's Portal link says the same, and has its number first.
  await page.getByRole('main').getByRole('link', { name: /pending friend request/ }).first().click();
  await expect(page.getByRole('tab', { name: /Requests/, selected: true })).toBeVisible();
  await expect(page.getByRole('tab', { name: /Requests/ })).toContainText('1');
  await expect(page.getByText('Ben').first()).toBeVisible();
  // LP-458: a compact row, with the answer on it; the count sits beside "Requests", on one line.
  await expect(page.getByRole('button', { name: 'Accept', exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Decline Ben’s request' })).toBeVisible();
  const tab = (await page.getByRole('tab', { name: /Requests/ }).boundingBox())!;
  expect(tab.height).toBeLessThan(50);
  await snap(page, '05-friend-requests');
});

/** LP-458: a friend request is answered on its notification. */
test('a friend request is accepted from Activity', async ({ page }) => {
  const ana = await account('Ana');
  const ben = await account('Ben');
  for (const [who, name] of [[ana, 'Ana'], [ben, 'Ben']] as const) {
    await call(who, 'PUT', '/social/me', { username: `${name.toLowerCase()}-${randomUUID().slice(0, 6)}`, displayName: name, bio: '', discoverable: true });
  }
  await call(ben, 'PUT', `/social/connections/${ana.id}`, { action: 'request' });
  await signIn(page, ana);
  await page.goto('/activity');
  await expect(page.getByText('Ben sent you a friend request')).toBeVisible();
  await snap(page, '05-activity-friend-request');
  await page.getByRole('button', { name: 'Accept', exact: true }).click();
  await expect(page.getByText('You and Ben are friends now.')).toBeVisible();
  const friends = await call<{ people: { userId: string }[] }>(ana, 'GET', '/social/connections?kind=friends');
  expect(friends.people.map((person) => person.userId)).toContain(ben.id);
});
