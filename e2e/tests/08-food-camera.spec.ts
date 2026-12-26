import { randomInt, randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { account, call, db, expect, signIn, snap, test, today } from '../support';

/**
 * Spec 051: the centre button opens the Food camera, which reads a barcode on its own. The
 * camera is replaced by a canvas showing a real EAN-13 barcode, so the actual reader runs.
 */

/** A random EAN-13 with a correct check digit. */
function ean13(): string {
  const body = `20${String(randomInt(0, 1e10)).padStart(10, '0')}`;
  const sum = body
    .split('')
    .map(Number)
    .reduce((total, digit, index) => total + digit * (index % 2 === 0 ? 1 : 3), 0);
  return body + String((10 - (sum % 10)) % 10);
}

/** The camera shows `code` as an EAN-13 barcode, drawn with its real bar patterns (null: a plate). */
async function cameraShowing(page: Page, code: string | null) {
  await page.addInitScript((digits: string | null) => {
    const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
    const G = ['0100111', '0110011', '0011011', '0100001', '0011101', '0111001', '0000101', '0010001', '0001001', '0010111'];
    const R = ['1110010', '1100110', '1101100', '1000010', '1011100', '1001110', '1010000', '1000100', '1001000', '1110100'];
    const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];
    const pattern = (shown: string) => {
      const d = shown.split('').map(Number);
      let bits = '101';
      for (let i = 1; i <= 6; i += 1) bits += (PARITY[d[0]][i - 1] === 'L' ? L : G)[d[i]];
      bits += '01010';
      for (let i = 7; i <= 12; i += 1) bits += R[d[i]];
      return bits + '101';
    };
    // `turnCameraTo` changes what the camera sees while the page is open.
    let current = digits;
    window.addEventListener('e2e-camera', (event) => (current = (event as CustomEvent<string | null>).detail));
    const canvas = document.createElement('canvas');
    canvas.width = 1280;
    canvas.height = 720;
    const draw = () => {
      const context = canvas.getContext('2d');
      if (!context) return;
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      const module = 6;
      context.fillStyle = '#000';
      if (!current) {
        // A plate, not a barcode.
        context.beginPath();
        context.arc(640, 360, 250, 0, Math.PI * 2);
        context.fill();
        return;
      }
      const bits = /^[01]{60,}$/.test(current) ? current : pattern(current);
      const left = (canvas.width - bits.length * module) / 2;
      for (let i = 0; i < bits.length; i += 1) if (bits[i] === '1') context.fillRect(left + i * module, 220, module, 280);
    };
    draw();
    const stream = canvas.captureStream(10);
    setInterval(draw, 100);
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: async () => stream },
    });
  }, code);
}

/** Points the open camera at another barcode (null: a plate). */
async function turnCameraTo(page: Page, code: string | null) {
  await page.evaluate((detail) => void window.dispatchEvent(new CustomEvent('e2e-camera', { detail })), code);
}

test('the centre button opens the Food camera; a barcode is read and logged without a tap', async ({ page }) => {
  const ana = await account('Ana');
  const code = ean13();
  const name = `Scan bar ${randomUUID().slice(0, 6)}`;
  await (await db()).collection('world_foods').insertOne({
    source: 'off',
    ref: code,
    barcode: code,
    name,
    brand: 'E2E',
    unit: 'g',
    servingSize: 40,
    energyKcalPer100: 450,
    proteinMgPer100: 10_000,
    fatMgPer100: 20_000,
    carbMgPer100: 55_000,
    attribution: 'Source: Open Food Facts (ODbL).',
    words: name.toLowerCase().split(' '),
    uses: 0,
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  await cameraShowing(page, code);
  await signIn(page, ana);
  await page.goto('/');
  await page.getByRole('link', { name: 'Log food or post' }).click();
  await expect(page).toHaveURL(/\/log$/);
  await expect(page.getByRole('tab', { name: 'Food' })).toBeVisible();

  // No tap: the code is read from the picture and the food's log sheet opens with it chosen.
  const dialog = page.getByRole('dialog', { name: 'Log food' });
  await expect(dialog.getByRole('button', { name: new RegExp(`Food: ${name}`) })).toBeVisible({ timeout: 20_000 });
  await snap(page, '08-scanned');
  await dialog.getByRole('button', { name: 'Record meal' }).click();
  await expect(page.getByText(`Logged ${name}. Scan the next one.`)).toBeVisible();
  await snap(page, '08-food-camera');

  // Post is the other mode, and the button remembers it.
  await page.getByRole('tab', { name: 'Post' }).click();
  await expect(page).toHaveURL(/\/new$/);
  await page.getByRole('tab', { name: 'Switch to the Food camera' }).click();
  await expect(page).toHaveURL(/\/log$/);
});

test('an unknown barcode offers to add the food, with the code saved for next time', async ({ page }) => {
  const ana = await account('Ana');
  const code = ean13();
  await cameraShowing(page, code);
  // Open Food Facts is not asked from the test server's network; an unknown answer is the same.
  await signIn(page, ana);
  await page.goto('/log');
  const card = page.getByRole('dialog', { name: 'Barcode not found' });
  await expect(card).toBeVisible({ timeout: 20_000 });
  // LP-452: the card comes up over the line under the frame, which would cut it in half.
  const hint = page.getByText('Point at a barcode, or take a photo of your meal');
  await expect(hint).toBeHidden();
  await snap(page, '08-not-found');
  await page.emulateMedia({ colorScheme: 'dark' });
  await snap(page, '08-not-found-dark');
  await card.getByRole('button', { name: 'Scan again' }).click();
  await expect(card).toBeHidden();
  await expect(hint).toBeVisible();
});

test('LP-454: a food logged through the not-found card\'s Search puts the card away and says so', async ({ page }) => {
  const ana = await account('Ana');
  const name = `Own soup ${randomUUID().slice(0, 6)}`;
  await call(ana, 'POST', '/nutrition/foods', { name, unit: 'g', servingSize: 100, entryMode: 'per_100', energyKcal: 60, proteinMg: 3000, fatMg: 2000, carbMg: 7000 });
  const next = { name: `Own bar ${randomUUID().slice(0, 6)}`, barcode: ean13() };
  await call(ana, 'POST', '/nutrition/foods', { ...next, unit: 'g', servingSize: 40, entryMode: 'per_100', energyKcal: 400, proteinMg: 9000, fatMg: 9000, carbMg: 60000 });
  await cameraShowing(page, ean13());
  await signIn(page, ana);
  await page.goto('/log');
  const card = page.getByRole('dialog', { name: 'Barcode not found' });
  await expect(card).toBeVisible({ timeout: 20_000 });
  // Closed without logging, the card is still there.
  const sheet = page.getByRole('dialog', { name: 'Log food' });
  await card.getByRole('button', { name: 'Search' }).click();
  await sheet.getByRole('button', { name: 'Close' }).first().click();
  await expect(sheet).toBeHidden();
  await expect(card).toBeVisible();
  await card.getByRole('button', { name: 'Search' }).click();
  await sheet.getByRole('combobox', { name: 'Search foods' }).fill(name);
  await sheet.getByRole('option', { name: new RegExp(name) }).first().click();
  await sheet.getByRole('button', { name: 'Record meal' }).click();
  await expect(page.getByText('Logged your meal. Scan the next one.')).toBeVisible();
  await expect(card).toBeHidden();
  await snap(page, '08-not-found-logged');
  // Still pointed at the same packet for a moment, the camera goes on reading: the next packet opens.
  await page.waitForTimeout(2000);
  await expect(card).toBeHidden();
  await turnCameraTo(page, next.barcode);
  await expect(sheet.getByRole('button', { name: new RegExp(`Food: ${next.name}`) })).toBeVisible();
});

/** 137817007707 as Code 128, the way a Georgian maker prints it (one digit a bar's width). */
const CODE_128 = '11010011100100110111001100001010010011100110110110011001111011101010011000100110110001101100011101011';

test('LP-554: a product number printed as Code 128 is read', async ({ page }) => {
  const ana = await account('Ana');
  const name = `Own jerky ${randomUUID().slice(0, 6)}`;
  await call(ana, 'POST', '/nutrition/foods', { name, barcode: '137817007707', unit: 'g', servingSize: 30, entryMode: 'per_100', energyKcal: 300, proteinMg: 50000, fatMg: 5000, carbMg: 9000 });
  await cameraShowing(page, CODE_128);
  await signIn(page, ana);
  await page.goto('/log');
  await expect(page.getByRole('dialog', { name: 'Log food' }).getByRole('button', { name: new RegExp(`Food: ${name}`) })).toBeVisible({ timeout: 20_000 });
});

test('LP-554: the shutter scans a barcode the live reader cannot read, as in an older app', async ({ page }) => {
  const ana = await account('Ana');
  await page.addInitScript(() => {
    Object.assign(window, { BarcodeDetector: class { static getSupportedFormats = async () => ['ean_13']; detect = async () => []; } });
  });
  await cameraShowing(page, CODE_128);
  await signIn(page, ana);
  await page.goto('/log');
  const shutter = page.getByRole('button', { name: 'Take a photo of your meal' });
  const card = page.getByRole('dialog', { name: 'Barcode not found' });
  await page.waitForTimeout(1500);
  await expect(card).toBeHidden();
  await shutter.click();
  await expect(card).toBeVisible();
  // The card is up, or the code was just scanned: now the photo is wanted as a photo.
  await card.getByRole('button', { name: 'Scan again' }).click();
  await shutter.click();
  await expect(page.getByRole('dialog', { name: 'Meal photo' })).toBeVisible();
});

/** LP-426: a plate shows as logged before the server has it, so reading the server waits for its answer. */
const plateSaved = (page: Page) => page.waitForResponse((answer) => answer.url().endsWith('/nutrition/entries/batch') && answer.request().method() === 'POST' && answer.ok());

test('a meal photo is read, checked and logged (spec 052; the AI answer is stubbed)', async ({ page }) => {
  const ana = await account('Ana');
  const name = `Photo rice ${randomUUID().slice(0, 6)}`;
  await cameraShowing(page, null);
  await page.route('**/api/nutrition/meal-guess', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({ json: { enabled: true, model: 'claude-haiku-5-5', provider: 'anthropic', remainingToday: 30 } });
      return;
    }
    expect(route.request().postDataJSON()).toMatchObject({ consent: true, photo: expect.any(String), thumb: expect.any(String) });
    await route.fulfill({
      json: {
        model: 'claude-haiku-5-5',
        basis: 'Foods and amounts estimated by AI from your photo; check before logging.',
        items: [
          { name, searchTerm: 'rice', amount: 180, unit: 'g', confidence: 0.8, per100: { energyKcal: 130, proteinMg: 2700, carbMg: 28000, fatMg: 300 }, match: { kind: 'estimate' } },
          { name: 'Side salad', searchTerm: 'salad', amount: 60, unit: 'g', confidence: 0.4, per100: { energyKcal: 20, proteinMg: 1000, carbMg: 3000, fatMg: 200 }, match: { kind: 'estimate' } },
        ],
        questions: [{ text: 'Was there dressing on the salad?', choices: ['None', 'Light', 'A lot'], wantsPhoto: false }],
        unsureBelow: 0.5,
      },
    });
  });
  // The free follow-up: the person's answer comes back as a corrected list, with no more questions.
  let followUp: Record<string, unknown> | undefined;
  await page.route('**/api/nutrition/meal-guess/answer', async (route) => {
    followUp = route.request().postDataJSON();
    await route.fulfill({
      json: {
        model: 'claude-haiku-5-5',
        basis: 'Foods and amounts estimated by AI from your photo; check before logging.',
        followUp: true,
        items: [
          { name, searchTerm: 'rice', amount: 180, unit: 'g', confidence: 0.8, per100: { energyKcal: 130, proteinMg: 2700, carbMg: 28000, fatMg: 300 }, match: { kind: 'estimate' } },
          { name: 'Side salad with light dressing', searchTerm: 'salad', amount: 70, unit: 'g', confidence: 0.7, per100: { energyKcal: 60, proteinMg: 1000, carbMg: 3000, fatMg: 5000 }, match: { kind: 'estimate' } },
        ],
      },
    });
  });
  await signIn(page, ana);
  await page.goto('/log');
  await page.getByRole('button', { name: 'Take a photo of your meal' }).click();
  const ask = page.getByRole('dialog', { name: 'Meal photo' });
  await expect(ask.getByText('The photo is sent to Anthropic')).toBeVisible();
  await snap(page, '08-meal-consent');
  await ask.getByRole('button', { name: 'Read it' }).click();

  const review = page.getByRole('dialog', { name: 'Your meal, as the AI saw it' });
  await expect(review.getByText(name)).toBeVisible();
  // A question: tap an answer, Update; the list is corrected and the question goes.
  const questions = review.getByRole('region', { name: 'Questions from the AI' });
  await questions.getByRole('button', { name: 'Light' }).click();
  await snap(page, '08-meal-question');
  await questions.getByRole('button', { name: 'Update' }).click();
  await expect(review.getByText('Side salad with light dressing')).toBeVisible();
  await expect(review.getByRole('region', { name: 'Questions from the AI' })).toHaveCount(0);
  expect(followUp).toMatchObject({ consent: true, answers: [{ question: 'Was there dressing on the salad?', answer: 'Light' }] });
  expect((followUp?.earlier as { name: string }[]).map((item) => item.name)).toEqual([name, 'Side salad']);
  await review.getByRole('textbox', { name: `Amount of ${name}` }).fill('200');
  await review.getByRole('checkbox', { name: 'Log Side salad with light dressing' }).uncheck();
  await snap(page, '08-meal-review');
  const saved = plateSaved(page);
  await review.getByRole('button', { name: 'Log it' }).click();
  await expect(page.getByText('Logged 1 food. Scan the next one.')).toBeVisible();
  await saved;

  // Logged at the corrected amount, labelled as an estimate; the salad was left out.
  // The camera's day starts at 04:00, so the range covers yesterday too.
  const from = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const entries = await call<{ facts: { name: string }; amount: number; note?: string }[]>(ana, 'GET', `/nutrition/entries?from=${from}&to=${today()}`);
  expect(entries.find((row) => row.facts.name === name)).toMatchObject({ amount: 200, note: 'Estimated by AI from a photo' });
  expect(entries.some((row) => row.facts.name.startsWith('Side salad'))).toBe(false);

  // Agreed once on this device: the next photo is read without asking.
  await page.getByRole('button', { name: 'Take a photo of your meal' }).click();
  await expect(page.getByRole('dialog', { name: 'Your meal, as the AI saw it' })).toBeVisible();
});

test('a meal photo matched to your food shows servings beside grams, either one correcting the other', async ({ page }) => {
  const ana = await account('Ana');
  const food = await call<Record<string, unknown> & { id: string; name: string }>(ana, 'POST', '/nutrition/foods', {
    name: `Khinkali ${randomUUID().slice(0, 4)}`, unit: 'g', servingSize: 80, servingLabel: '1 piece', entryMode: 'per_100', energyKcal: 175, proteinMg: 8000, fatMg: 6000, carbMg: 22000,
  });
  await cameraShowing(page, null);
  await page.route('**/api/nutrition/meal-guess', async (route) => {
    if (route.request().method() === 'GET') {
      await route.fulfill({ json: { enabled: true, model: 'claude-haiku-5-5', provider: 'anthropic', remainingToday: 30 } });
      return;
    }
    await route.fulfill({
      json: {
        model: 'claude-haiku-5-5',
        basis: 'Foods and amounts estimated by AI from your photo; check before logging.',
        items: [{ name: food.name, searchTerm: 'khinkali', amount: 720, unit: 'g', confidence: 0.8, per100: { energyKcal: 175, proteinMg: 8000, carbMg: 22000, fatMg: 6000 }, myFood: `own:${food.id}`, servings: 9, match: { kind: 'own', food: { ...food, perServing: { energyKcal: 140, proteinMg: 6400, carbMg: 17600, fatMg: 4800 }, useCount: 3 } } }],
        unsureBelow: 0.5,
      },
    });
  });
  await signIn(page, ana);
  await page.goto('/log');
  await page.getByRole('button', { name: 'Take a photo of your meal' }).click();
  await page.getByRole('dialog', { name: 'Meal photo' }).getByRole('button', { name: 'Read it' }).click();
  const review = page.getByRole('dialog', { name: 'Your meal, as the AI saw it' });
  const servings = review.getByRole('textbox', { name: `Servings of ${food.name}` });
  const grams = review.getByRole('textbox', { name: `Amount of ${food.name}` });
  await expect(servings).toHaveValue('9');
  await expect(grams).toHaveValue('720');
  await expect(review.getByText('1 serving = 80 g (1 piece)')).toBeVisible();
  await snap(page, '08-meal-servings');
  await page.emulateMedia({ colorScheme: 'dark' });
  await snap(page, '08-meal-servings-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  // Half a serving more: 9.5 × 80 g.
  await review.getByRole('button', { name: `Half a serving more of ${food.name}` }).click();
  await expect(grams).toHaveValue('760');
  await expect(servings).toHaveValue('9.5');
  // Typing servings sets the grams; typing grams sets the servings.
  await servings.fill('8');
  await expect(grams).toHaveValue('640');
  await grams.fill('400');
  await expect(servings).toHaveValue('5');
  const saved = plateSaved(page);
  await review.getByRole('button', { name: 'Log it' }).click();
  await expect(page.getByText('Logged 1 food. Scan the next one.')).toBeVisible();
  await saved;
  const from = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const entries = await call<{ foodId: string; amount: number }[]>(ana, 'GET', `/nutrition/entries?from=${from}&to=${today()}`);
  expect(entries).toEqual([expect.objectContaining({ foodId: food.id, amount: 400 })]);
});

test('LP-426: a plate whose answer is lost is logged once, whole, and shows at once', async ({ page }) => {
  const ana = await account('Ana');
  const mark = randomUUID().slice(0, 6);
  const item = (name: string) => ({ name: `${name} ${mark}`, searchTerm: name, amount: 100, unit: 'g', confidence: 0.8, per100: { energyKcal: 111, proteinMg: 2000, carbMg: 9000, fatMg: 300 }, match: { kind: 'estimate' } });
  await cameraShowing(page, null);
  await page.route('**/api/nutrition/meal-guess', (route) =>
    route.fulfill({
      json:
        route.request().method() === 'GET'
          ? { enabled: true, model: 'claude-haiku-5-5', provider: 'anthropic', remainingToday: 30 }
          : { model: 'claude-haiku-5-5', basis: 'Estimated by AI from your photo.', items: ['Rice', 'Beans', 'Salad', 'Egg'].map(item), unsureBelow: 0.5 },
    }),
  );
  // The server saves the plate, and the phone never hears of it: once.
  let sent = 0;
  await page.route('**/api/nutrition/entries/batch', async (route) => {
    sent += 1;
    if (sent > 1) return route.fallback();
    await route.fetch();
    return route.abort();
  });
  await signIn(page, ana);
  await page.goto('/log');
  await page.getByRole('button', { name: 'Take a photo of your meal' }).click();
  await page.getByRole('dialog', { name: 'Meal photo' }).getByRole('button', { name: 'Read it' }).click();
  await page.getByRole('dialog', { name: 'Your meal, as the AI saw it' }).getByRole('button', { name: 'Log 4 foods' }).click();
  await expect(page.getByText('Logged 4 foods. Scan the next one.')).toBeVisible();
  await expect.poll(() => sent, { timeout: 60_000 }).toBeGreaterThan(1);
  const from = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  const meals = () => call<{ facts: { name: string } }[]>(ana, 'GET', `/nutrition/entries?from=${from}&to=${today()}`);
  await page.waitForTimeout(2500);
  expect((await meals()).map((row) => row.facts.name).sort()).toEqual(['Beans', 'Egg', 'Rice', 'Salad'].map((name) => `${name} ${mark}`));
  expect((await call<{ name: string }[]>(ana, 'GET', '/nutrition/foods')).length).toBe(4);
  await page.goto('/nutrition');
  await expect(page.getByText('444').filter({ visible: true }).first()).toBeVisible();
});

test('LP-436: a meal photo waiting to be checked names its meal and day as the app does', async ({ page }) => {
  const ana = await account('Ana');
  await cameraShowing(page, null);
  let reachable = false;
  await page.route('**/api/nutrition/meal-guess', (route) => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { enabled: true, model: 'claude-haiku-5-5', provider: 'anthropic', remainingToday: 30 } });
    if (!reachable) return route.abort();
    return route.fulfill({
      json: {
        model: 'claude-haiku-5-5',
        basis: 'Estimated by AI from your photo.',
        items: [{ name: 'Rice', searchTerm: 'rice', amount: 100, unit: 'g', confidence: 0.8, per100: { energyKcal: 130 }, match: { kind: 'estimate' } }],
        unsureBelow: 0.5,
      },
    });
  });
  await signIn(page, ana);
  await page.goto('/log');
  await page.getByRole('button', { name: 'Take a photo of your meal' }).click();
  const ask = page.getByRole('dialog', { name: 'Meal photo' });
  await ask.getByRole('button', { name: 'Read it' }).click();
  await ask.getByRole('button', { name: 'Read it when back online' }).click();
  await expect(ask).toBeHidden(); // kept on the phone
  const card = page.getByRole('region', { name: 'Meal photos to check' });
  const named = card.getByText(/^(Breakfast|Lunch|Dinner|Snack|Meal) · \d{1,2} [A-Z][a-z]{2,3} \d{4}$/);
  await page.goto('/nutrition');
  await expect(named).toBeVisible();
  reachable = true;
  await page.reload();
  await expect(card.getByText('Your photo is read')).toBeVisible({ timeout: 40_000 });
  await expect(named).toBeVisible();
  await snap(page, '08-waiting-photo');
  // In full on a small phone too, beside the two buttons.
  await page.setViewportSize({ width: 360, height: 780 });
  expect(await named.evaluate((line) => line.scrollWidth <= line.clientWidth && line.clientHeight < 20)).toBe(true);
  await expect(card.getByRole('button', { name: 'Check' })).toBeInViewport({ ratio: 1 });
  await expect(card.getByRole('button', { name: 'Discard' })).toBeInViewport({ ratio: 1 });
  await snap(page, '08-waiting-photo-360');
  await page.emulateMedia({ colorScheme: 'dark' });
  await snap(page, '08-waiting-photo-dark');
});

test('LP-445: the Food camera left open overnight saves breakfast on the new day', async ({ page }) => {
  const me = await account('Night camera');
  const rice = await call<{ id: string }>(me, 'POST', '/nutrition/foods', { name: 'E2E rice', servingSize: 100, unit: 'g', energyKcal: 130, proteinMg: 3_000, carbMg: 28_000, fatMg: 300 });
  const evening = today();
  const morning = new Date(Date.parse(evening) + 86_400_000).toISOString().slice(0, 10);
  await call(me, 'POST', '/nutrition/entries', { day: evening, slot: 'lunch', foodId: rice.id, amount: 300 });
  await cameraShowing(page, null);
  await page.clock.install({ time: new Date(`${evening}T22:00:00`) });
  await signIn(page, me);
  await page.goto('/log');
  const comeBackAt = async (time: string) => {
    await page.clock.setSystemTime(new Date(time));
    await page.evaluate(() => void document.dispatchEvent(new Event('visibilitychange')));
  };
  const search = page.getByRole('button', { name: 'Search', exact: true });
  const sheet = page.getByRole('dialog', { name: 'Log food' });

  // A sheet opened in the evening stays on the evening, and says so in the morning.
  await search.click();
  await expect(sheet.getByText('Today', { exact: true })).toBeVisible();
  await comeBackAt(`${morning}T09:00:00`);
  await expect(sheet.getByText('Yesterday', { exact: true })).toBeVisible();
  await sheet.getByRole('button', { name: 'Close' }).click();

  // One opened in the morning is on the new day.
  await search.click();
  await expect(sheet.getByText('Today', { exact: true })).toBeVisible();
  await sheet.getByRole('combobox', { name: 'Search foods' }).fill('E2E rice');
  await sheet.getByRole('option', { name: /E2E rice/ }).first().click();
  await snap(page, '08-camera-new-day');
  await sheet.getByRole('button', { name: 'Record meal' }).click();
  await expect(sheet).toBeHidden();
  const slots = async (day: string) => {
    const read = await call<{ dayTotals: { slots: { slot: string; entries: unknown[] }[] } }>(me, 'GET', `/nutrition?today=${morning}&day=${day}`);
    return read.dayTotals.slots.filter((slot) => slot.entries.length).map((slot) => slot.slot);
  };
  await expect.poll(() => slots(morning)).toEqual(['breakfast']);
  expect(await slots(evening)).toEqual(['lunch']);

  // Home's log sheet, left open the same way, says which day it is on too.
  await page.goto('/');
  await page.locator('.home-widget').getByRole('button', { name: 'Log food' }).click();
  await expect(sheet.getByText('Today', { exact: true })).toBeVisible();
  const next = new Date(Date.parse(morning) + 86_400_000).toISOString().slice(0, 10);
  await comeBackAt(`${next}T09:00:00`);
  await expect(sheet.getByText('Yesterday', { exact: true })).toBeVisible();
});

test('LP-447: a meal photo left unchecked overnight says it goes on yesterday', async ({ page }) => {
  const me = await account('Night photo');
  const evening = today();
  const morning = new Date(Date.parse(evening) + 86_400_000).toISOString().slice(0, 10);
  await cameraShowing(page, null);
  await page.route('**/api/nutrition/meal-guess', (route) =>
    route.fulfill({
      json:
        route.request().method() === 'GET'
          ? { enabled: true, model: 'claude-haiku-5-5', provider: 'anthropic', remainingToday: 30 }
          : {
              model: 'claude-haiku-5-5',
              basis: 'Estimated by AI from your photo.',
              items: [{ name: 'Rice', searchTerm: 'rice', amount: 100, unit: 'g', confidence: 0.8, per100: { energyKcal: 130, proteinMg: 3000, carbMg: 28000, fatMg: 300 }, match: { kind: 'estimate' } }],
              unsureBelow: 0.5,
            },
    }),
  );
  await page.clock.install({ time: new Date(`${evening}T22:00:00`) });
  await signIn(page, me);
  await page.goto('/log');
  await page.getByRole('button', { name: 'Take a photo of your meal' }).click();
  await page.getByRole('dialog', { name: 'Meal photo' }).getByRole('button', { name: 'Read it' }).click();
  const review = page.getByRole('dialog', { name: 'Your meal, as the AI saw it' });
  await expect(review.getByText('Rice', { exact: true })).toBeVisible();
  // The same evening there is nothing to say.
  await expect(review.getByText('Yesterday', { exact: true })).toHaveCount(0);
  await page.clock.setSystemTime(new Date(`${morning}T09:00:00`));
  await page.evaluate(() => void document.dispatchEvent(new Event('visibilitychange')));
  await expect(review.getByText('Yesterday', { exact: true })).toBeVisible();
  await snap(page, '08-review-yesterday');
  await page.emulateMedia({ colorScheme: 'dark' });
  await snap(page, '08-review-yesterday-dark');
  const saved = plateSaved(page);
  await review.getByRole('button', { name: 'Log it' }).click();
  await saved;
  const entries = await call<{ day: string }[]>(me, 'GET', `/nutrition/entries?from=${evening}&to=${morning}`);
  expect(entries.map((entry) => entry.day)).toEqual([evening]);
});
