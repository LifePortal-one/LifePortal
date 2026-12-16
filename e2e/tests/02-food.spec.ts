import { randomUUID } from 'node:crypto';
import { account, call, db, expect, signIn, snap, test, today } from '../support';

const food = (name: string, kcal: number, protein: number) => ({
  name,
  unit: 'g',
  servingSize: 100,
  entryMode: 'per_100',
  energyKcal: kcal,
  proteinMg: protein * 1000,
  fatMg: 5_000,
  carbMg: 20_000,
});

const daysAgo = (days: number) => new Date(Date.parse(today()) - days * 86_400_000).toISOString().slice(0, 10);

test('logs a recipe in portions and shows it as one row that opens to its foods', async ({ page }) => {
  const ana = await account('Ana');
  const rice = await call<{ id: string }>(ana, 'POST', '/nutrition/foods', food('E2E rice', 130, 3));
  const chicken = await call<{ id: string }>(ana, 'POST', '/nutrition/foods', food('E2E chicken', 165, 31));
  await call(ana, 'POST', '/nutrition/meals', {
    name: 'E2E rice bowl',
    servings: 2,
    defaultSlot: 'lunch',
    components: [
      { foodId: rice.id, amount: 300 },
      { foodId: chicken.id, amount: 300 },
    ],
  });
  // One plain food logged too, so the meal has a row of each kind.
  await call(ana, 'POST', '/nutrition/entries', { id: undefined, day: today(), slot: 'breakfast', foodId: rice.id, amount: 150 });

  await signIn(page, ana);
  await page.goto('/nutrition');
  await expect(page.getByRole('heading', { name: 'Breakfast' })).toBeVisible();
  await expect(page.getByText('they need your sex, a weigh-in, your height and your date of birth.')).toBeVisible();
  // However the meal's line wraps, a letter stays with its number (LP-368).
  const fat = page.locator('span.whitespace-nowrap', { hasText: /^F 8g$/ }).first();
  await expect(fat).toBeVisible();
  expect(await fat.evaluate((el) => new Set([...el.getClientRects()].map((r) => Math.round(r.top))).size)).toBe(1);
  await snap(page, '02-food-day');

  // Log it again → the recipe → one and a half servings.
  const row = page.locator('li', { hasText: 'E2E rice bowl' }).filter({ has: page.getByRole('button', { name: 'Log' }) });
  await row.scrollIntoViewIfNeeded();
  await row.getByRole('button', { name: 'Log' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('button', { name: '1½' }).click();
  await snap(page, '02-recipe-sheet');
  await page.getByRole('button', { name: 'Log it' }).click();

  // One row for the recipe in Lunch; it opens to its two foods.
  const group = page.getByRole('button', { name: /E2E rice bowl/ }).first();
  await group.scrollIntoViewIfNeeded();
  await expect(group).toContainText('1½ servings');
  await expect(group).toContainText('2 foods');
  await group.click();
  await expect(page.getByText('E2E chicken').first()).toBeVisible();
  await snap(page, '02-recipe-row-open');
});

test('makes a recipe with a new food from inside the recipe editor', async ({ page }) => {
  const ana = await account('Ana');
  await signIn(page, ana);
  await page.goto('/nutrition');
  // The Foods view holds the recipes, behind its Foods / Recipes switch (LP-115).
  await page.getByRole('button', { name: 'Foods', exact: true }).first().click();
  await page.getByRole('group', { name: 'Foods or recipes' }).getByRole('button', { name: 'Recipes' }).click();
  const newRecipe = page.getByRole('button', { name: /new recipe/i }).first();
  await newRecipe.scrollIntoViewIfNeeded();
  await newRecipe.click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByLabel('Name').first().fill(`E2E soup ${randomUUID().slice(0, 4)}`);
  // "New food" opens the food form from inside the recipe.
  await page.getByRole('button', { name: 'New food' }).click();
  await expect(page.getByRole('dialog').last()).toBeVisible();
  await snap(page, '02-recipe-editor-new-food');
});

test('finds a food in the world database, adds it and logs it (spec 050)', async ({ page }) => {
  const ana = await account('Ana');
  const word = `zorbo${randomUUID().slice(0, 6)}`;
  // Eight catalogue rows, so the search is answered from the catalogue without asking Open Food Facts.
  await (await db()).collection('world_foods').insertMany(
    Array.from({ length: 8 }, (_, index) => ({
      source: 'usda',
      ref: `e2e-${word}-${index}`,
      name: index === 0 ? `${word} oats, raw` : `${word} oats variety ${index}`,
      unit: 'g',
      servingSize: 100,
      energyKcalPer100: 380 + index,
      proteinMgPer100: 13_000,
      fatMgPer100: 7_000,
      carbMgPer100: 60_000,
      attribution: 'Source: USDA FoodData Central (public domain).',
      words: [word, 'oats', ...(index === 0 ? ['raw'] : ['variety', String(index)])],
      uses: index === 0 ? 5 : 0,
      createdAt: new Date(),
      updatedAt: new Date(),
    })),
  );

  // LP-261: a USDA description is shown as people say it.
  const shown = `${word.charAt(0).toUpperCase()}${word.slice(1)} oats (raw)`;
  await signIn(page, ana);
  await page.goto('/nutrition');
  await page.getByRole('button', { name: 'Log food' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('combobox', { name: 'Search foods' }).fill(`${word} oat`);
  const world = dialog.getByTestId('world-foods');
  const pattern = new RegExp(`Add ${shown.replace(/[()]/g, '\\$&')}`);
  await expect(world.getByRole('button', { name: pattern })).toBeVisible();
  await snap(page, '02-world-search');
  await world.getByRole('button', { name: pattern }).click();
  await expect(dialog.getByRole('button', { name: `Food: ${shown}. Change` })).toBeVisible();
  await dialog.getByRole('button', { name: 'Record meal' }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByText(shown).first()).toBeVisible();
  const foods = await call<{ name: string; source: string }[]>(ana, 'GET', '/nutrition/foods');
  expect(foods.find((row) => row.name === shown)?.source).toBe('usda');
});

/** LP-225: a food made from the log sheet is the one chosen, amount ready, with no extra taps. */
test('a food added while logging is chosen at once', async ({ page }) => {
  const ana = await account('Ana');
  const name = `E2E bread ${randomUUID().slice(0, 4)}`;
  await signIn(page, ana);
  await page.goto('/nutrition');
  await page.getByRole('button', { name: 'Log food' }).first().click();
  const sheet = page.getByRole('dialog').first();
  await sheet.getByRole('combobox', { name: 'Search foods' }).fill(name);
  await sheet.getByRole('button', { name: `Add “${name}” as a new food` }).click();
  const form = page.getByRole('dialog', { name: 'Add a food' });
  await expect(form.getByLabel('Name', { exact: true })).toHaveValue(name);
  await form.getByLabel(/^Calories/).fill('250');
  await form.getByLabel('Protein (g)', { exact: true }).fill('9');
  await form.getByLabel('Carbs (g)', { exact: true }).fill('48');
  await form.getByLabel('Fat (g)', { exact: true }).fill('3');
  await form.getByRole('button', { name: 'Add food' }).click();
  await expect(form).toBeHidden();
  await expect(sheet.getByRole('button', { name: new RegExp(`Food: ${name}`) })).toBeVisible();
  await sheet.getByRole('button', { name: 'Record meal' }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByText(name).first()).toBeVisible();
});

// LP-361: iOS can leave IndexedDB without any answer after the app comes back from the background.
test('saves a meal within seconds when the phone storage has stopped answering', async ({ page }) => {
  const ana = await account('Ana');
  const rice = await call<{ id: string }>(ana, 'POST', '/nutrition/foods', food('E2E rice', 130, 3));
  await call(ana, 'POST', '/nutrition/meals', { name: 'E2E rice bowl', servings: 1, defaultSlot: 'lunch', components: [{ foodId: rice.id, amount: 300 }] });
  await page.addInitScript(() => {
    const state = window as unknown as { storageSilent?: boolean };
    const silence = (prototype: object, method: string) => {
      const real = (prototype as Record<string, (...args: unknown[]) => unknown>)[method];
      (prototype as Record<string, unknown>)[method] = function (this: unknown, ...args: unknown[]) {
        return state.storageSilent ? {} : real.apply(this, args);
      };
    };
    for (const method of ['get', 'getAll', 'put', 'delete', 'count']) silence(IDBObjectStore.prototype, method);
    silence(IDBFactory.prototype, 'open');
  });
  await signIn(page, ana);
  await page.goto('/nutrition');
  const row = page.locator('li', { hasText: 'E2E rice bowl' }).filter({ has: page.getByRole('button', { name: 'Log' }) });
  // LP-363: one food is "1 food".
  await expect(row).toContainText('· 1 food');
  await expect(row).not.toContainText('foods');
  await row.scrollIntoViewIfNeeded();
  await page.waitForTimeout(1000);
  await page.evaluate(() => ((window as unknown as { storageSilent?: boolean }).storageSilent = true));
  await row.getByRole('button', { name: 'Log' }).click();
  await page.getByRole('button', { name: 'Log it' }).click();
  // Finding the storage out takes about 12 seconds; the save must not wait for it.
  await expect(page.getByRole('dialog')).toHaveCount(0, { timeout: 8000 });
  expect(await (await db()).collection('meal_entries').countDocuments({ userId: ana.id })).toBe(1);
});

test('the Food card on Home shows all of "No goal" under every ring, on phones of every width (LP-413)', async ({ page }) => {
  const nia = await account('Nia');
  await signIn(page, nia);
  for (const [width, height] of [[375, 667], [390, 844], [412, 915], [430, 932], [480, 932]]) {
    await page.setViewportSize({ width, height });
    await page.goto('/');
    await expect(page.getByRole('link', { name: 'Set nutrition goals →' })).toBeVisible();
    const rings = page.locator('.home-widget .widget-rings');
    await expect(rings.getByText('No goal')).toHaveCount(4);
    // The link around the rings hides what does not fit the card's fixed height.
    const cut = await rings.evaluate((element) => {
      const box = element.parentElement!;
      return box.scrollHeight - box.clientHeight;
    });
    expect(cut, `cut off at ${width} px`).toBeLessThanOrEqual(0);
  }
});

test('the Food card on Home keeps "est" with the calories figure, on phones of every width (LP-414)', async ({ page }) => {
  const eva = await account('Eva');
  await (await db()).collection('nutrition_profiles').updateOne(
    { userId: eva.id },
    { $set: { sex: 'female', heightCm: 170, birthDate: '1995-05-05', activityLevel: 'light', goal: 'maintain', cheatDays: [], dayStartHour: 4, proteinOverrideG: 150, fatOverrideG: 80, carbOverrideG: 270 } },
    { upsert: true },
  );
  await call(eva, 'PUT', '/nutrition/weigh-ins', { day: today(), weightGrams: 70_000 });
  // A calculated calorie goal: one typed by hand is exact and has no "est" (LP-415).
  const { targets } = await call<{ targets: { energyKcal: { value: number } } }>(eva, 'GET', `/nutrition?today=${today()}&day=${today()}`);
  const goal = targets.energyKcal.value;
  const feast = await call<{ id: string }>(eva, 'POST', '/nutrition/foods', food('E2E feast', 400, 30));
  await signIn(page, eva);

  const check = async (figure: string) => {
    for (const [width, height] of [[360, 740], [375, 667], [390, 844], [412, 915], [430, 932], [480, 932]]) {
      await page.setViewportSize({ width, height });
      await page.goto('/');
      const rings = page.locator('.home-widget .widget-rings');
      await expect(rings.getByText(figure)).toBeVisible();
      await expect(rings.getByText('est', { exact: true }).first()).toBeVisible();
      const seen = await rings.evaluate((element) => {
        const box = element.parentElement!;
        const lines = [...element.querySelectorAll('.ring-left')];
        return {
          cut: box.scrollHeight - box.clientHeight,
          tooWide: Math.max(...lines.map((line) => line.scrollWidth - line.clientWidth)),
          tops: lines.map((line) => line.firstElementChild!.getBoundingClientRect().top),
        };
      });
      expect(seen.cut, `cut off at ${width} px`).toBeLessThanOrEqual(0);
      expect(seen.tooWide, `wider than its column at ${width} px`).toBeLessThanOrEqual(0);
      expect(Math.max(...seen.tops) - Math.min(...seen.tops), `not level at ${width} px`).toBeLessThan(0.6);
    }
  };
  await check(`${goal.toLocaleString('en-US')} left`);
  await call(eva, 'POST', '/nutrition/entries', { day: today(), slot: 'lunch', foodId: feast.id, amount: 900 });
  await check(`${(3600 - goal).toLocaleString('en-US')} over`);

  // LP-417: the Food page's rings, the same.
  for (const [width, height] of [[360, 740], [390, 844], [430, 932]]) {
    await page.setViewportSize({ width, height });
    await page.goto('/nutrition');
    const tiles = page.locator('.macro-tile .ring-left').filter({ visible: true });
    await expect(tiles).toHaveCount(4);
    await expect(tiles.first().getByText('est', { exact: true })).toBeVisible();
    const seen = await tiles.evaluateAll((lines) => ({
      heights: lines.map((line) => line.getBoundingClientRect().height),
      tooWide: Math.max(...lines.map((line) => line.scrollWidth - line.clientWidth)),
      tops: lines.map((line) => line.firstElementChild!.getBoundingClientRect().top),
    }));
    expect(seen.tooWide, `wider than its tile at ${width} px`).toBeLessThanOrEqual(0);
    expect(Math.max(...seen.tops) - Math.min(...seen.tops), `not level at ${width} px`).toBeLessThan(0.6);
    expect(Math.max(...seen.heights) - Math.min(...seen.heights), `a taller line at ${width} px`).toBeLessThan(0.6);
    await snap(page, `02-food-page-estimated-${width}`);
  }
  // LP-418: the food's row writes its calories as the meal and the rings do.
  await expect(page.locator('li', { hasText: 'E2E feast' }).getByText('3,600', { exact: true }).first()).toBeVisible();
  await expect(page.getByText(/\d{4,} ?kcal/)).toHaveCount(0);

  // LP-419: a tap on "est" shows how the figure was worked out; a phone has no hover.
  const explanation = page.getByRole('dialog', { name: 'How this was worked out' });
  await page.locator('.macro-tile .estimate-mark').filter({ visible: true }).first().tap();
  await expect(explanation).toBeVisible();
  // LP-424: in words, not as "maintenance 1,990 kcal × 1".
  await expect(explanation).toContainText(/You chose “No change”, so this is the [\d,]+ kcal your body is estimated to use in a day/);
  await snap(page, '02-food-est-opened');
  await explanation.getByRole('button', { name: 'Close' }).tap();
  await expect(explanation).toHaveCount(0);
  await page.getByRole('button', { name: 'You', exact: true }).click();
  await page.locator('dt', { hasText: 'Maintenance' }).locator('.estimate-mark').tap();
  await expect(explanation).toBeVisible();
  await page.emulateMedia({ colorScheme: 'dark' });
  await snap(page, '02-food-est-opened-dark');
});

test('LP-422: the weight trend explains its measured rate without calling it an estimate', async ({ page }) => {
  const me = await account('Trend');
  const weekAgo = new Date(Date.parse(today()) - 7 * 86_400_000).toISOString().slice(0, 10);
  await call(me, 'PUT', '/nutrition/weigh-ins', { day: weekAgo, weightGrams: 70_500 });
  await call(me, 'PUT', '/nutrition/weigh-ins', { day: today(), weightGrams: 70_000 });
  await signIn(page, me);
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto('/nutrition');
  await page.getByRole('button', { name: 'You', exact: true }).click();
  const card = page.locator('section', { has: page.getByRole('heading', { name: 'Weight trend' }) }).last();
  await expect(card.getByText('-0.5 kg a week across 2 weigh-ins')).toBeVisible();
  await expect(card.locator('.estimate-mark')).toHaveCount(0);
  await card.scrollIntoViewIfNeeded();
  // LP-425: the axis goes up in even steps.
  await expect(card.locator('.recharts-yAxis-tick-labels text')).toHaveText(['69.0', '69.5', '70.0', '70.5', '71.0', '71.5']);
  await snap(page, '02-weight-trend');
  await card.getByRole('button', { name: 'How the weekly rate was measured' }).tap();
  await expect(page.getByRole('dialog', { name: 'How this was measured' })).toBeVisible();
  await page.emulateMedia({ colorScheme: 'dark' });
  await snap(page, '02-weight-trend-explained-dark');
});

test('LP-432: tapping a point of the weight trend draws no frame around the line', async ({ page }) => {
  const me = await account('Trend tap');
  await call(me, 'PUT', '/nutrition/weigh-ins', { day: daysAgo(7), weightGrams: 70_500 });
  await call(me, 'PUT', '/nutrition/weigh-ins', { day: today(), weightGrams: 70_000 });
  await signIn(page, me);
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/nutrition');
  await page.getByRole('button', { name: 'You', exact: true }).click();
  const card = page.locator('section', { has: page.getByRole('heading', { name: 'Weight trend' }) }).last();
  const point = card.locator('.recharts-line-dot').last();
  await point.scrollIntoViewIfNeeded();
  await page.waitForTimeout(1800);
  const box = (await point.boundingBox())!;
  await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  await expect(card.getByText('70.0 kg')).toBeVisible();
  await snap(page, '02-weight-trend-tapped-dark');
  const framed = () =>
    card.evaluate((section) =>
      [...section.querySelectorAll('.recharts-wrapper, .recharts-wrapper *')]
        .filter((each) => getComputedStyle(each).outlineStyle !== 'none')
        .map((each) => `${each.tagName} ${each.getAttribute('class')} ${each.getAttribute('tabindex')}`),
    );
  expect(await framed()).toEqual([]);

  // Near the chart's top edge the tap focuses the chart itself, and beside the line a layer of it: no frame either.
  const chart = card.locator('svg.recharts-surface').first();
  const area = (await chart.boundingBox())!;
  const tapAt = (height: number) => page.touchscreen.tap(area.x + area.width * 0.6, area.y + area.height * height);
  await tapAt(0.1);
  await expect(chart).toBeFocused();
  expect(await framed()).toEqual([]);
  await tapAt(0.5);
  await page.waitForTimeout(300);
  expect(await framed()).toEqual([]);
  await snap(page, '02-weight-trend-tapped-beside-dark');

  // Reached with the keyboard, the chart still shows where the focus is.
  await page.keyboard.press('Shift+Tab');
  await expect(chart).toBeFocused();
  expect(await framed()).toHaveLength(1);
});

test('LP-430: the panel of an earlier week offers no calories for the next cheat day', async ({ page }) => {
  const me = await account('Past week');
  await call(me, 'PUT', '/nutrition/profile', { sex: 'female', heightCm: 165, birthDate: '1992-01-01', goal: 'maintain', energyOverrideKcal: 2000 });
  await call(me, 'PUT', '/nutrition/weigh-ins', { day: today(), weightGrams: 70_000 });
  const rice = await call<{ id: string }>(me, 'POST', '/nutrition/foods', food('E2E rice', 130, 3));
  await call(me, 'POST', '/nutrition/entries', { day: daysAgo(7), slot: 'lunch', foodId: rice.id, amount: 300 });
  await signIn(page, me);
  await page.goto('/nutrition');
  await expect(page.getByRole('heading', { name: 'This week' })).toBeVisible();
  await expect(page.getByText('Target so far')).toBeVisible();
  for (let back = 1; back <= 7; back += 1) await page.getByRole('button', { name: 'Previous day' }).click();
  const panel = page.locator('section', { has: page.getByRole('heading', { name: 'That week' }) }).last();
  await expect(panel.getByText('1 of 7 days logged')).toBeVisible();
  await expect(panel.getByText('Target, logged days')).toBeVisible();
  // 2,000 for the one day logged, 390 eaten: what would have been offered as banked.
  await expect(panel.getByText('1,610')).toBeVisible();
  await expect(panel.getByText(/banked/)).toHaveCount(0);
  await panel.scrollIntoViewIfNeeded();
  await snap(page, '02-food-past-week');
});

test('LP-431: another day keeps the strip and the place on the page while it is read', async ({ page }) => {
  const me = await account('Day change');
  const rice = await call<{ id: string }>(me, 'POST', '/nutrition/foods', food('E2E rice', 130, 3));
  const soup = await call<{ id: string }>(me, 'POST', '/nutrition/foods', food('E2E soup', 60, 2));
  await call(me, 'POST', '/nutrition/entries', { day: today(), slot: 'breakfast', foodId: rice.id, amount: 100 });
  await call(me, 'POST', '/nutrition/entries', { day: daysAgo(8), slot: 'breakfast', foodId: soup.id, amount: 100 });
  await signIn(page, me);
  await page.goto('/nutrition');
  const breakfast = page.locator('section', { has: page.getByRole('heading', { name: 'Breakfast' }) }).last();
  await expect(breakfast.getByText('E2E rice').first()).toBeVisible();
  // Every other day answers slowly, so what shows meanwhile can be looked at.
  let slow = true;
  await page.route(/\/api\/nutrition\?today=/, async (route) => {
    while (slow) await new Promise((resolve) => setTimeout(resolve, 50));
    await route.continue();
  });
  const scroller = () => page.evaluate(() => document.scrollingElement!.scrollTop);
  for (let back = 1; back <= 8; back += 1) await page.getByRole('button', { name: 'Previous day' }).click();
  // The strip is on the day tapped at once; the other day's meals are not under its date.
  await expect(page.getByText('8 days ago', { exact: true })).toBeVisible();
  const pressed = page.getByRole('group', { name: 'That week' }).locator('[aria-pressed="true"]');
  await expect(pressed).toHaveCount(1);
  await expect(pressed).not.toHaveAccessibleName(/nothing logged/);
  await expect(page.getByText('Adding up the day…')).toBeVisible();
  await expect(page.getByText('E2E rice').filter({ visible: true })).toHaveCount(0);
  await snap(page, '02-food-day-waiting');
  await page.emulateMedia({ colorScheme: 'dark' });
  await snap(page, '02-food-day-waiting-dark');
  await page.evaluate(() => window.scrollTo(0, 150));
  await expect.poll(scroller).toBe(150);
  slow = false;
  await expect(breakfast.getByText('E2E soup').first()).toBeVisible();
  await expect(page.getByText('Adding up the day…')).toHaveCount(0);
  await expect(pressed).toHaveAccessibleName(/60 kcal/);
  expect(await scroller()).toBe(150);
  await snap(page, '02-food-day-waited');
});

test('LP-433: without a connection, a logged day not opened before is not said to be empty', async ({ page }) => {
  const me = await account('Offline day');
  const rice = await call<{ id: string }>(me, 'POST', '/nutrition/foods', food('E2E rice', 130, 3));
  await call(me, 'POST', '/nutrition/entries', { day: daysAgo(8), slot: 'lunch', foodId: rice.id, amount: 500 });
  await call(me, 'POST', '/nutrition/entries', { day: today(), slot: 'lunch', foodId: rice.id, amount: 100 });
  await signIn(page, me);
  await page.goto('/nutrition');
  const lunch = page.locator('section', { has: page.getByRole('heading', { name: 'Lunch' }) }).last();
  await expect(lunch.getByText('E2E rice').first()).toBeVisible();
  await page.waitForTimeout(1500);
  await page.context().setOffline(true);
  for (let back = 1; back <= 8; back += 1) await page.getByRole('button', { name: 'Previous day' }).click();
  const note = page.getByText('What you logged on this day is not on this device.');
  await expect(note).toBeVisible();
  await expect(lunch.getByText('Not on this device')).toBeVisible();
  await expect(page.getByText('Nothing yet').filter({ visible: true })).toHaveCount(0);
  // LP-439: the strip is that day's week, with the day selected and none of it said to be empty.
  const strip = page.getByRole('group', { name: 'That week' });
  await expect(strip.getByRole('button', { pressed: true })).toHaveAccessibleName(new RegExp(` ${Number(daysAgo(8).slice(8))}, .*, not on this device$`));
  await expect(strip.getByRole('button', { name: /nothing logged/ })).toHaveCount(0);
  await expect(page.getByText(/of 7 days logged/).filter({ visible: true })).toHaveCount(0);
  await snap(page, '02-food-day-not-kept');
  await page.emulateMedia({ colorScheme: 'dark' });
  await snap(page, '02-food-day-not-kept-dark');
  // A day that is on the device is as it was, and back online the other one is read.
  await page.getByRole('button', { name: 'Today', exact: true }).filter({ visible: true }).last().click();
  await expect(lunch.getByText('E2E rice').first()).toBeVisible();
  await expect(note).toHaveCount(0);
  for (let back = 1; back <= 8; back += 1) await page.getByRole('button', { name: 'Previous day' }).click();
  await expect(note).toBeVisible();
  await page.context().setOffline(false);
  await expect(lunch.getByText('E2E rice').first()).toBeVisible({ timeout: 40_000 });
  await expect(note).toHaveCount(0);
  await expect(strip.getByRole('button', { pressed: true })).toHaveAccessibleName(/, 650 kcal$/);
});

test('LP-442: Food left open overnight moves to the new day, and breakfast is saved on it', async ({ page }) => {
  const me = await account('Overnight');
  const rice = await call<{ id: string }>(me, 'POST', '/nutrition/foods', food('E2E rice', 130, 3));
  const evening = today();
  const morning = new Date(Date.parse(evening) + 86_400_000).toISOString().slice(0, 10);
  await call(me, 'POST', '/nutrition/entries', { day: evening, slot: 'lunch', foodId: rice.id, amount: 300 });
  await page.clock.install({ time: new Date(`${evening}T22:00:00`) });
  await signIn(page, me);
  await page.goto('/nutrition');
  const meal = (name: string) => page.locator('section', { has: page.getByRole('heading', { name }) }).last();
  await expect(meal('Lunch').getByText('E2E rice').first()).toBeVisible();
  const comeBackAt = async (time: string) => {
    await page.clock.setSystemTime(new Date(time));
    await page.evaluate(() => void document.dispatchEvent(new Event('visibilitychange')));
  };
  await page.getByRole('button', { name: 'Previous day' }).click();
  await expect(meal('Lunch').getByText('Nothing yet')).toBeVisible();
  await page.getByRole('button', { name: 'Next day' }).click();
  await expect(meal('Lunch').getByText('E2E rice').first()).toBeVisible();

  await comeBackAt(`${morning}T09:00:00`);
  await expect(meal('Lunch').getByText('Nothing yet')).toBeVisible();
  await snap(page, '02-food-new-day');
  await page.getByRole('button', { name: 'Log food' }).first().click();
  const sheet = page.getByRole('dialog').first();
  await sheet.getByRole('combobox', { name: 'Search foods' }).fill('E2E rice');
  await sheet.getByRole('option', { name: /E2E rice/ }).first().click();
  await sheet.getByRole('button', { name: 'Record meal' }).click();
  await expect(sheet).toBeHidden();
  await expect
    .poll(async () => {
      const day = await call<{ dayTotals: { slots: { slot: string; entries: unknown[] }[] } }>(me, 'GET', `/nutrition?today=${morning}&day=${morning}`);
      return day.dayTotals.slots.filter((slot) => slot.entries.length).map((slot) => slot.slot);
    })
    .toEqual(['breakfast']);

  // The evening before, gone back to, is kept the next morning.
  await page.getByRole('button', { name: 'Previous day' }).click();
  await expect(meal('Lunch').getByText('E2E rice').first()).toBeVisible();
  const next = new Date(Date.parse(morning) + 86_400_000).toISOString().slice(0, 10);
  await comeBackAt(`${next}T09:00:00`);
  await page.waitForTimeout(1000);
  await expect(meal('Lunch').getByText('E2E rice').first()).toBeVisible();
});

test('LP-435: without a connection, the log sheet gives no total for a day that is not on the device', async ({ page }) => {
  const me = await account('Offline log');
  const rice = await call<{ id: string }>(me, 'POST', '/nutrition/foods', food('E2E rice', 130, 3));
  await call(me, 'POST', '/nutrition/entries', { day: daysAgo(8), slot: 'lunch', foodId: rice.id, amount: 500 });
  await call(me, 'POST', '/nutrition/entries', { day: today(), slot: 'lunch', foodId: rice.id, amount: 100 });
  await signIn(page, me);
  await page.goto('/nutrition');
  const meal = (name: string) => page.locator('section', { has: page.getByRole('heading', { name }) }).last();
  await expect(meal('Lunch').getByText('E2E rice').first()).toBeVisible();
  // The sheet's own code is on the device once it has been opened; today's total is known.
  const sheet = page.getByRole('dialog').first();
  const choose = async () => {
    await meal('Dinner').getByRole('button', { name: /^(Add|Log)/ }).first().click();
    await sheet.getByRole('combobox', { name: 'Search foods' }).fill('E2E rice');
    await sheet.getByRole('option', { name: /E2E rice/ }).first().click();
  };
  await choose();
  await expect(sheet.getByText('Your day after this')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet).toBeHidden();
  await page.waitForTimeout(1000);
  await page.context().setOffline(true);
  for (let back = 1; back <= 8; back += 1) await page.getByRole('button', { name: 'Previous day' }).click();
  await expect(page.getByText('What you logged on this day is not on this device.')).toBeVisible();
  await choose();
  await expect(sheet.getByText(/This adds 130 kcal\. What you already logged on this day is not on this device/)).toBeVisible();
  await expect(sheet.getByText('Your day after this')).toHaveCount(0);
  await snap(page, '02-food-log-not-kept');
  await page.emulateMedia({ colorScheme: 'dark' });
  await snap(page, '02-food-log-not-kept-dark');
  await sheet.getByRole('button', { name: 'Record meal' }).click();
  await expect(sheet).toBeHidden();
  await expect(page.getByText('1 meal is not saved yet; kept on this device')).toBeVisible();
  await expect(page.getByText(/These totals include/)).toHaveCount(0);
  await snap(page, '02-food-day-not-kept-logged');
  await page.context().setOffline(false);
  await expect(meal('Lunch').getByText('E2E rice').first()).toBeVisible({ timeout: 40_000 });
  await expect(meal('Dinner').getByText('E2E rice').first()).toBeVisible();
  await expect(page.getByText(/not saved yet/)).toHaveCount(0, { timeout: 40_000 });
});

test('LP-427: Repeat shows the meal at once, without a connection too, and saves it once', async ({ page }) => {
  const ana = await account('Ana');
  const food = await call<{ id: string }>(ana, 'POST', '/nutrition/foods', { name: 'E2E porridge', unit: 'g', servingSize: 100, entryMode: 'per_100', energyKcal: 137, proteinMg: 5000, carbMg: 20_000, fatMg: 2000 });
  const earlier = new Date(Date.now() - 2 * 86_400_000).toISOString().slice(0, 10);
  await call(ana, 'POST', '/nutrition/entries', { day: earlier, slot: 'breakfast', foodId: food.id, amount: 100 });
  await signIn(page, ana);
  await page.goto('/nutrition');
  const repeat = page.getByRole('button', { name: 'Repeat' }).filter({ visible: true }).first();
  await expect(repeat).toBeVisible();
  await page.waitForTimeout(1500);
  await page.context().setOffline(true);
  // A double tap is one meal.
  await repeat.dblclick();
  // The meal is under Breakfast before any server has heard of it.
  await expect(page.getByText('E2E porridge').filter({ visible: true }).first()).toBeVisible();
  await snap(page, '02-repeat-offline');
  const saved = page.waitForResponse((response) => response.url().endsWith('/nutrition/entries/batch') && response.ok(), { timeout: 60_000 });
  await page.context().setOffline(false);
  await saved;
  await page.waitForTimeout(2500);
  const rows = await call<{ day: string; slot: string; facts: { name: string } }[]>(ana, 'GET', `/nutrition/entries?from=${earlier}&to=${today()}`);
  expect(rows.map((row) => [row.slot, row.facts.name])).toEqual([['breakfast', 'E2E porridge'], ['breakfast', 'E2E porridge']]);
});

test('LP-427: the log sheet uses the day behind it, and reads another day when one is chosen', async ({ page }) => {
  const ana = await account('Ana');
  await call(ana, 'POST', '/nutrition/foods', { name: 'E2E porridge', unit: 'g', servingSize: 100, entryMode: 'per_100', energyKcal: 137, proteinMg: 5000, carbMg: 20_000, fatMg: 2000 });
  await signIn(page, ana);
  await page.goto('/nutrition');
  const log = page.getByRole('button', { name: 'Log food' }).filter({ visible: true }).first();
  await expect(log).toBeVisible();
  await page.waitForTimeout(3000);
  const days: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (url.pathname === '/api/nutrition') days.push(url.searchParams.get('day') ?? '');
  });
  await log.click();
  const sheet = page.getByRole('dialog').first();
  await expect(sheet.getByRole('combobox', { name: 'Search foods' })).toBeVisible();
  await page.waitForTimeout(1500);
  expect(days).toEqual([]);
  await sheet.getByRole('button', { name: 'Day before' }).click();
  await expect.poll(() => days.length).toBe(1);
});

/**
 * LP-467, LP-470: hold a logged food and carry it to another meal, with a finger and with a mouse;
 * the row itself rides along, a placeholder opens where it lands, and a meal can be reordered.
 */
test('LP-467: a logged food is held and dragged to another meal, and reordered in it', async ({ page }) => {
  const me = await account('Drag meals');
  const burger = await call<{ id: string }>(me, 'POST', '/nutrition/foods', food('E2E burger', 250, 12));
  const apple = await call<{ id: string }>(me, 'POST', '/nutrition/foods', food('E2E apple', 52, 0));
  const entry = await call<{ id: string }>(me, 'POST', '/nutrition/entries', { day: today(), slot: 'dinner', foodId: burger.id, amount: 300 });
  await call(me, 'POST', '/nutrition/entries', { day: today(), slot: 'breakfast', foodId: apple.id, amount: 150 });
  await signIn(page, me);
  await page.goto('/nutrition');
  const section = (name: string) => page.locator('section', { has: page.getByRole('heading', { name, exact: true }) }).last();
  const rows = () => call<{ id: string; slot: string; position?: number; facts: { name: string } }[]>(me, 'GET', `/nutrition/entries?today=${today()}&day=${today()}`);
  const slotOf = async () => (await rows()).find((row) => row.id === entry.id)?.slot;
  const breakfastNames = () => section('Breakfast').locator('[data-meal-row]').allInnerTexts();
  await expect(section('Dinner').getByText('E2E burger').first()).toBeVisible();

  // A finger: hold, then move onto Lunch's heading, and lift.
  const row = section('Dinner').getByText('E2E burger').first();
  // In the middle of the screen: at the bottom it would sit under the floating tab bar.
  await row.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const from = (await row.boundingBox())!;
  const cdp = await page.context().newCDPSession(page);
  const point = (x: number, y: number) => [{ x, y, id: 1 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: point(from.x + 10, from.y + 5) });
  await page.waitForTimeout(650);
  // Lifted: the whole row rides with the finger, and a gap its size holds its place.
  await expect(page.locator('[data-meal-ghost]')).toContainText('E2E burger');
  await expect(section('Dinner').locator('[data-meal-placeholder]')).toHaveCount(1);
  const to = (await section('Lunch').getByRole('heading', { name: 'Lunch' }).boundingBox())!;
  for (let step = 1; step <= 8; step += 1) {
    const x = from.x + 10 + ((to.x - from.x) * step) / 8;
    const y = from.y + 5 + ((to.y + 8 - from.y) * step) / 8;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: point(x, y) });
    await page.waitForTimeout(30);
  }
  await expect(section('Lunch').locator('[data-meal-placeholder]')).toHaveCount(1);
  await expect(section('Dinner').locator('[data-meal-placeholder]')).toHaveCount(0);
  await snap(page, '02-food-drag-meal');
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await expect(section('Lunch').getByText('E2E burger').first()).toBeVisible();
  await expect(page.locator('[data-meal-ghost]')).toHaveCount(0);
  await expect.poll(slotOf).toBe('lunch');

  // A mouse: press and hold, then carry it to Breakfast's heading: it lands above the apple.
  const lunchRow = section('Lunch').getByText('E2E burger').first();
  await lunchRow.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const box = (await lunchRow.boundingBox())!;
  await page.mouse.move(box.x + 10, box.y + 5);
  await page.mouse.down();
  await page.waitForTimeout(650);
  const breakfast = (await section('Breakfast').getByRole('heading', { name: 'Breakfast' }).boundingBox())!;
  await page.mouse.move(breakfast.x + 10, breakfast.y + 8, { steps: 8 });
  await page.mouse.up();
  await expect.poll(slotOf).toBe('breakfast');
  await expect.poll(async () => (await breakfastNames()).map((text) => text.split('\n')[0])).toEqual(['E2E burger', 'E2E apple']);

  // Within Breakfast: carry the burger below the apple.
  const top = section('Breakfast').getByText('E2E burger').first();
  await top.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  const held = (await top.boundingBox())!;
  const below = (await section('Breakfast').locator('[data-meal-row]').nth(1).boundingBox())!;
  await page.mouse.move(held.x + 10, held.y + 5);
  await page.mouse.down();
  await page.waitForTimeout(650);
  await page.mouse.move(held.x + 10, below.y + below.height - 4, { steps: 8 });
  await expect(section('Breakfast').locator('[data-meal-row], [data-meal-placeholder]').last()).toHaveAttribute('data-meal-placeholder');
  await page.mouse.up();
  await expect.poll(async () => (await breakfastNames()).map((text) => text.split('\n')[0])).toEqual(['E2E apple', 'E2E burger']);
  await expect
    .poll(async () => (await rows()).filter((each) => each.slot === 'breakfast').sort((a, b) => (a.position ?? 99) - (b.position ?? 99)).map((each) => each.facts.name))
    .toEqual(['E2E apple', 'E2E burger']);
});
