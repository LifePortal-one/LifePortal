import type { Page } from '@playwright/test';
import sharp from 'sharp';
import type { ProgressPhoto, ProgressPhotosView } from '@life-portal/shared-types';
import { account, db, expect, signIn, snap, test } from '../support';

/**
 * LP-501: Enhance, backgrounds and the timelapse. The test server keeps no files, so the photos and
 * their list are answered here; the joints come with them, so the pose model is not needed (cutting
 * out a person is, and is left to a person's own check with a real photo).
 */
// The service worker would ask for the photos itself, past the answers given here.
test.use({ serviceWorkers: 'block' });

const [WIDTH, HEIGHT] = [900, 1200];
/** Where a drawn figure's joints are, in the order of PROGRESS_POSE_POINTS. */
const JOINTS = [[450, 190], [475, 180], [425, 180], [530, 330], [370, 330], [500, 640], [400, 640], [500, 850], [400, 850], [500, 1060], [400, 1060]];

interface Shot {
  id: string;
  day: string;
  turn: number;
  scale: number;
  light: number;
}
const SHOTS: Shot[] = [
  { id: 'a'.repeat(24), day: '2026-10-01', turn: 7, scale: 0.8, light: 0.7 },
  { id: 'b'.repeat(24), day: '2026-10-02', turn: -4, scale: 0.9, light: 1 },
  { id: 'c'.repeat(24), day: '2026-12-01', turn: 0, scale: 1, light: 1 },
];

function place({ turn, scale }: Shot, [x, y]: number[]): [number, number] {
  const angle = (turn * Math.PI) / 180;
  const [dx, dy] = [(x - WIDTH / 2) * scale, (y - HEIGHT / 2) * scale];
  return [WIDTH / 2 + dx * Math.cos(angle) - dy * Math.sin(angle), HEIGHT / 2 + dx * Math.sin(angle) + dy * Math.cos(angle)];
}

function picture(shot: Shot): Promise<Buffer> {
  const level = (value: number) => Math.round(value * shot.light);
  const colour = (r: number, g: number, b: number) => `rgb(${level(r)},${level(g)},${level(b)})`;
  return sharp(
    Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}"><rect width="100%" height="100%" fill="${colour(190, 195, 200)}"/>
      <g transform="translate(${WIDTH / 2} ${HEIGHT / 2}) rotate(${shot.turn}) scale(${shot.scale}) translate(${-WIDTH / 2} ${-HEIGHT / 2})" fill="${colour(200, 140, 110)}">
      <ellipse cx="450" cy="185" rx="50" ry="65"/><path d="M370 300 H530 L510 640 L520 1080 H470 L450 680 L430 1080 H380 L390 640 Z"/></g></svg>`),
  )
    .jpeg({ quality: 90 })
    .toBuffer();
}

function photo(shot: Shot): ProgressPhoto {
  return {
    id: shot.id,
    day: shot.day,
    angle: 'front',
    width: WIDTH,
    height: HEIGHT,
    thumbUrl: `/test-photo/${shot.id}.jpg`,
    photoUrl: `/test-photo/${shot.id}.jpg`,
    pose: JOINTS.flatMap((joint) => {
      const [x, y] = place(shot, joint);
      return [x / WIDTH, y / HEIGHT, 0.99];
    }),
    createdAt: `${shot.day}T08:00:00.000Z`,
  };
}

async function answerPhotos(page: Page): Promise<void> {
  const view: ProgressPhotosView = { consented: true, plus: true, angles: ['front'], unassigned: 0, photos: [...SHOTS].reverse().map(photo) };
  await page.route(/\/api\/training\/progress\?/, (route) => route.fulfill({ json: view }));
  await page.route(/\/api\/training\/progress\/photos\/[a-c]{24}$/, (route) => route.fulfill({ json: photo(SHOTS.find((shot) => route.request().url().endsWith(shot.id)) as Shot) }));
  await page.route(/\/test-photo\//, async (route) => route.fulfill({ contentType: 'image/jpeg', body: await picture(SHOTS.find((shot) => route.request().url().includes(shot.id)) as Shot) }));
}

/** Where the figure is in what is shown: its middle and its top, as parts of the picture. */
function figure(page: Page, alt: string) {
  return page.getByRole('img', { name: alt }).evaluate(async (element) => {
    const image = element as HTMLImageElement;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = 300;
    canvas.height = 400;
    const context = canvas.getContext('2d') as CanvasRenderingContext2D;
    context.drawImage(image, 0, 0, 300, 400);
    const { data } = context.getImageData(0, 0, 300, 400);
    let [count, across, top, light] = [0, 0, 400, 0];
    for (let index = 0; index < 120_000; index++) {
      const at = index * 4;
      if (data[at] - data[at + 2] < 35) continue;
      count++;
      across += index % 300;
      light += data[at];
      top = Math.min(top, Math.floor(index / 300));
    }
    return { middle: across / count / 300, top: top / 400, light: light / count };
  });
}

test('Enhance lines two photos up, and a timelapse keeps to real days', async ({ page }) => {
  const ana = await account('Ana');
  await (await db()).collection('entitlements').updateOne({ userId: ana.id }, { $set: { userId: ana.id, plus: { source: 'comp', active: true } } }, { upsert: true });
  await answerPhotos(page);
  await signIn(page, ana);
  await page.goto('/training/progress');
  // LP-506: one grid, so photos of different days share a row.
  const tiles = page.getByRole('list', { name: 'Photos' }).getByRole('button');
  await expect(tiles).toHaveCount(3);
  expect(new Set(await tiles.evaluateAll((all) => all.map((each) => Math.round(each.getBoundingClientRect().top)))).size).toBe(1);
  await tiles.first().scrollIntoViewIfNeeded();
  await snap(page, '29-progress-grid');

  await page.getByRole('button', { name: /^Front, relaxed, .*Dec/ }).last().click();
  await page.getByRole('button', { name: 'Compare', exact: true }).click();
  const [before, after] = [/Oct/, /Dec/];
  const dialog = page.getByRole('dialog', { name: /^Compare/ });
  await expect(dialog.getByRole('img')).toHaveCount(2);
  const names = await dialog.getByRole('img').evaluateAll((images) => images.map((image) => image.getAttribute('alt') ?? ''));
  const [first, second] = [names.find((name) => before.test(name)) as string, names.find((name) => after.test(name)) as string];
  const [loose, still] = [await figure(page, first), await figure(page, second)];
  expect(Math.abs(loose.top - still.top)).toBeGreaterThan(0.04);
  expect(still.light - loose.light).toBeGreaterThan(40);

  await dialog.getByRole('checkbox', { name: /Enhance/ }).check();
  await expect(dialog.getByRole('img', { name: first })).toHaveAttribute('src', /^blob:/);
  await expect(dialog.getByRole('img', { name: second })).toHaveAttribute('src', /^blob:/);
  const [moved, kept] = [await figure(page, first), await figure(page, second)];
  expect(Math.abs(moved.top - kept.top)).toBeLessThan(0.012);
  expect(Math.abs(moved.middle - kept.middle)).toBeLessThan(0.012);
  expect(Math.abs(moved.light - kept.light)).toBeLessThan(20);
  await snap(page, '29-progress-enhance');
  await dialog.getByRole('button', { name: 'Slider' }).click();
  await snap(page, '29-progress-enhance-slider');
  // Off again: the photos as they were taken.
  await dialog.getByRole('checkbox', { name: /Enhance/ }).uncheck();
  await expect(dialog.getByRole('img', { name: first })).toHaveAttribute('src', /test-photo/);
  await dialog.getByRole('checkbox', { name: /Enhance/ }).check();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');

  await page.getByRole('button', { name: /Play timelapse/ }).click();
  const film = page.getByRole('dialog', { name: /^Timelapse/ });
  const time = film.getByRole('slider', { name: 'Move through time' });
  await expect(time).toBeVisible();
  await expect(film.getByRole('img', { name: /Dec/ })).toBeVisible({ timeout: 20_000 });
  // 61 days: the second photo stays from day 1 until the day of the third.
  for (const [position, shown] of [[0, 1], [1, 2], [60, 2], [61, 3]]) {
    await time.fill(String(position));
    await expect(film.getByText(`Photo ${shown} of 3`)).toBeVisible();
  }
  await expect(film.getByRole('button', { name: 'Play' })).toBeVisible();
  await snap(page, '29-progress-timelapse');
  await page.emulateMedia({ colorScheme: 'dark' });
  await snap(page, '29-progress-timelapse-dark');
});
