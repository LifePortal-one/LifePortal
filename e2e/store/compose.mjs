/**
 * LP-74: frames raw phone screens as store images: the headline on the app's own dark colour and
 * the screen below it in a rounded phone frame. Two sets:
 *
 * - Google Play, 1080 × 1920 (9:16), from `raw/` (the web app at phone size, store-shots.spec.ts,
 *   not kept in git). The screen runs off the bottom edge.
 * - The App Store, 1206 × 2622 (the 6.3-inch iPhone size App Store Connect asks for), from
 *   `raw-ios/`: the iPhone app itself on an iPhone 16 Pro Max simulator against a local stack
 *   filled by seed-local.mjs (docs/store/app-store.md says how). The whole screen shows. A screen
 *   that needs Plus says so in its line (App Store guideline 2.3.2).
 * - The App Store's iPad set, 2064 × 2752 (13-inch), from `raw-ipad/`: the same screens on an
 *   iPad Pro 13-inch simulator, portrait (LP-209).
 *
 *   npm i --no-save sharp && node e2e/store/compose.mjs
 *
 * Writes apps/mobile/assets/store/play-screens/, appstore-screens/ and appstore-ipad-screens/. A set whose raw folder is
 * missing is skipped. Edit the SHOTS lists to change the order or the words.
 */
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const here = dirname(fileURLToPath(import.meta.url));

const PLAY_SHOTS = [
  ['2-food', 'Log a meal\nin seconds', 'Search, scan a barcode or snap a photo'],
  ['1-home', 'Your day,\nin one place', 'Food, training and friends together'],
  ['6-workout', 'Train with\na plan', 'Sets, rest timer and records as you go'],
  ['7-training', 'Watch yourself\nget stronger', 'Records, levels and every workout'],
  ['3-portal', 'Your portal,\nyour rules', 'Choose exactly what friends can see'],
  ['4-post', 'Share your wins', 'Post meals and workouts with friends'],
  ['5-messages', 'Stay close', 'Message friends, ask the AI coach'],
];

const APPSTORE_SHOTS = [
  ['food', 'Log a meal\nin seconds', 'Search, scan a barcode or snap a photo'],
  ['home', 'Your day,\nin one place', 'Food, training and friends together'],
  ['coach', 'Ask your\nAI coach', 'The head coach, part of LifePortal Plus'],
  ['workout', 'Train with\na plan', 'Sets, rest timer and records as you go'],
  ['training', 'Watch yourself\nget stronger', 'Records, levels and every workout'],
  ['portal', 'Your portal,\nyour rules', 'Choose exactly what friends can see'],
  ['post', 'Share your wins', 'Post meals and workouts with friends'],
];

const escape = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;');

/** Each store's size; everything else is drawn in proportion to the width (Play's 1080 is 1). */
const TARGETS = [
  { folder: 'play-screens', raw: 'raw', shots: PLAY_SHOTS, W: 1080, H: 1920 },
  { folder: 'appstore-screens', raw: 'raw-ios', shots: APPSTORE_SHOTS, W: 1206, H: 2622, whole: true },
  // LP-209: the 13-inch iPad size App Store Connect asks for, from an iPad simulator (portrait).
  // An iPad is far wider for its height than a phone: in the phone's proportions its frame covered the
  // line under the headline (the coach's names Plus, guideline 2.3.2) and its corners cut the clock.
  { folder: 'appstore-ipad-screens', raw: 'raw-ipad', shots: APPSTORE_SHOTS, W: 2064, H: 2752, whole: true, device: { width: 1340, top: 850, radius: 44 } },
];

for (const { folder, raw, shots: SHOTS, W, H, whole: showWhole, device } of TARGETS) {
if (!existsSync(join(here, raw))) {
  console.log(`skipped ${folder}: e2e/store/${raw}/ is not here`);
  continue;
}
const out = join(here, '../../apps/mobile/assets/store', folder);
mkdirSync(out, { recursive: true });
// A renamed or dropped screen must not stay behind as an eighth image.
for (const old of readdirSync(out)) if (old.endsWith('.png')) rmSync(join(out, old));
const k = W / 1080;
const px = (value) => Math.round(value * k);
const PHONE_W = device?.width ?? px(760);
// The taller App Store frame gives the headline more room above the phone.
const PHONE_TOP = device?.top ?? px(520) + Math.round((H / W - 1920 / 1080) * W * 0.25);
const RADIUS = device?.radius ?? px(64);

for (const [index, [file, title, subtitle]] of SHOTS.entries()) {
  const lines = title.split('\n');
  const screen = await sharp(join(here, raw, `${file}.png`)).resize(PHONE_W).toBuffer();
  const { height } = await sharp(screen).metadata();
  // The phone sits lower when the screen is shorter than the frame, so it always runs off the bottom.
  // The App Store set shows the whole iPhone screen, so it stays under the headline and its frame
  // is closed when it ends above the bottom edge.
  const top = showWhole ? Math.min(PHONE_TOP, Math.max(0, H - height - px(60))) : Math.max(PHONE_TOP, H - height);
  const whole = top + height + px(10) < H;
  const frameH = whole ? height + px(20) : H;
  const background = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}">
    <defs>
      <radialGradient id="g" cx="0.2" cy="0.1" r="1"><stop offset="0" stop-color="#16324A"/><stop offset="0.7" stop-color="#0C0E14"/></radialGradient>
      <filter id="s" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="28"/></filter>
    </defs>
    <rect width="${W}" height="${H}" fill="url(#g)"/>
    <text x="${px(80)}" y="${px(118)}" font-family="Inter" font-weight="700" font-size="${px(30)}" letter-spacing="${px(6)}" fill="#38BDF8">LIFEPORTAL</text>
    ${lines.map((line, i) => `<text x="${px(80)}" y="${px(210 + i * 92)}" font-family="Inter" font-weight="800" font-size="${px(84)}" letter-spacing="-1.5" fill="#F4F5F8">${escape(line)}</text>`).join('')}
    <text x="${px(80)}" y="${px(210 + lines.length * 92 + 8)}" font-family="Inter" font-weight="500" font-size="${px(38)}" fill="#9AA3B2">${escape(subtitle)}</text>
    <rect x="${(W - PHONE_W) / 2 - px(6)}" y="${top + px(24)}" width="${PHONE_W + px(12)}" height="${whole ? height : H}" rx="${RADIUS + px(6)}" fill="#000" opacity="0.55" filter="url(#s)"/>
    <rect x="${(W - PHONE_W) / 2 - px(10)}" y="${top - px(10)}" width="${PHONE_W + px(20)}" height="${frameH}" rx="${RADIUS + px(10)}" fill="#2A3446"/>
  </svg>`);
  const mask = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${PHONE_W}" height="${height}"><rect width="${PHONE_W}" height="${height}" rx="${RADIUS}" fill="#fff"/></svg>`);
  const rounded = await sharp(screen).composite([{ input: mask, blend: 'dest-in' }]).png().toBuffer();
  const visible = Math.min(height, H - top);
  const cropped = await sharp(rounded).extract({ left: 0, top: 0, width: PHONE_W, height: visible }).toBuffer();
  await sharp(background)
    .composite([{ input: cropped, left: Math.round((W - PHONE_W) / 2), top }])
    .png()
    .toFile(join(out, `${index + 1}-${file.replace(/^\d-/, '')}.png`));
}
console.log(`wrote ${SHOTS.length} images to ${out}`);
}
