import type { Page } from '@playwright/test';
import { account, call, db, expect, signIn, snap, test, today, type Account } from '../support';

const day = (back = 0) => new Date(Date.parse(today()) - back * 86_400_000).toISOString().slice(0, 10);
const fits = async (page: Page, name: string) => expect([name, await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)]).toEqual([name, 0]);

/** Two months of payments, already looked at by the AI: its guesses are put in by hand. */
async function history(): Promise<{ me: Account; ids: Record<string, string> }> {
  const me = await account('Sorting');
  await call(me, 'PUT', '/settings', { displayCurrency: 'GEL' });
  const pay = (merchant: string, amountCents: number, back: number) => call<{ id: string }>(me, 'POST', '/spending/payments', { amountCents, currency: 'GEL', merchant, at: `${day(back)}T12:00:00+04:00` });
  for (const back of [1, 8, 15, 33, 41, 62]) await pay('Green Market', 4_000, back);
  for (const back of [1, 2, 35]) await pay('Corner Cafe', 900, back);
  for (const back of [3, 30]) await pay('Mystery Trade', 15_000, back);
  await pay('Night Bar', 6_000, 2);
  const ids: Record<string, string> = {};
  for (const name of ['Groceries', 'Eating out', 'Home', 'Transport', 'Health']) ids[name] = (await call<{ id: string }>(me, 'POST', '/spending/categories', { name })).id;
  const guess = (key: string, name: string, confidence: number, other?: string) => ({ userId: me.id, key, guess: { categoryId: ids[name], confidence, ...(other ? { otherId: ids[other] } : {}) }, createdAt: new Date(), updatedAt: new Date() });
  await (await db()).collection('spend_shops').insertMany([guess('green market', 'Groceries', 96), guess('corner cafe', 'Eating out', 91), guess('mystery trade', 'Home', 48, 'Transport'), guess('night bar', 'Eating out', 55, 'Health')]);
  return { me, ids };
}

test('LP-615: the AI’s questions are answered with a tap, and each answer covers the whole shop', async ({ page }) => {
  const { me, ids } = await history();
  await signIn(page, me);
  await page.goto('/money/sorting');
  await expect(page.getByText('Mystery Trade', { exact: true })).toBeVisible();
  await expect(page.getByText('2 to answer')).toBeVisible();
  for (const scheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForTimeout(300);
    await fits(page, 'sorting');
    await page.screenshot({ path: `${__dirname}/../screenshots/43-sorting-${scheme}.png`, fullPage: true });
  }
  // The second choice, then a category of their own, then both put right again.
  await page.getByRole('button', { name: 'Transport', exact: true }).click();
  await expect(page.getByText('Done: Mystery Trade')).toBeVisible();
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByText('2 to answer')).toBeVisible();
  await page.getByRole('button', { name: 'Skip' }).click();
  await expect(page.getByText('Night Bar', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Something else' }).click();
  await page.getByRole('button', { name: '+ New category' }).first().click();
  await page.getByPlaceholder('Gifts').fill('Going out');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByText('1 to answer')).toBeVisible();
  await page.getByRole('button', { name: /^Home \(AI, 48% sure\)$/ }).click();
  await expect(page.getByText('Nothing to ask.')).toBeVisible();
  // What it was sure of is agreed with at once.
  await page.getByRole('button', { name: 'Agree with all 2' }).click();
  await expect(page.getByText('The AI is sure of these')).toHaveCount(0);
  const payments = await call<{ merchant: string; sorted?: { by: string; parts: { categoryId: string }[] } }[]>(me, 'GET', '/spending/payments');
  expect(payments.every((each) => each.sorted?.by === 'person')).toBe(true);
  expect(payments.filter((each) => each.merchant === 'Mystery Trade').map((each) => each.sorted?.parts[0].categoryId)).toEqual([ids['Home'], ids['Home']]);

  await page.getByRole('button', { name: /^Going out/ }).click();
  await page.getByRole('dialog').getByLabel('Name').fill('Nights out');
  await page.waitForTimeout(400);
  await snap(page, '43-category');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('button', { name: /^Nights out/ })).toBeVisible();
});

test('LP-615: an opened payment shows its category, to agree with, change or split', async ({ page }) => {
  const { me } = await history();
  // A usual month needs two whole ones before.
  for (const back of [75, 105, 135]) await call(me, 'POST', '/spending/payments', { amountCents: 5_000, currency: 'GEL', merchant: 'Green Market', at: `${day(back)}T12:00:00+04:00` });
  await signIn(page, me);
  await page.goto('/money/payments');
  await expect(page.getByText('AI 96%').first()).toBeVisible();
  await snap(page, '43-payments');
  await page.getByRole('button', { name: /^Green Market/ }).first().click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByText('The AI thinks so, 96% sure')).toBeVisible();
  await expect(sheet.getByText('Which allowance')).toHaveCount(0);
  for (const scheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForTimeout(500);
    await snap(page, `43-sheet-${scheme}`);
  }
  await sheet.getByRole('button', { name: 'Yes, Groceries' }).click();
  await expect(page.getByText('You said').first()).toBeVisible();
  await expect(page.getByText('AI 96%')).toHaveCount(0);

  // Only this one, in two parts that add up by themselves.
  await page.getByRole('button', { name: /^Green Market/ }).first().click();
  await sheet.getByRole('button', { name: 'Split it' }).click();
  await sheet.getByRole('button', { name: 'Health' }).click();
  await sheet.locator('input[inputmode=decimal]').fill('10');
  await expect(sheet.getByText('₾30', { exact: true })).toBeVisible();
  await snap(page, '43-split');
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Groceries · Health')).toHaveCount(1);

  await page.goto('/money/spending');
  await expect(page.getByText(/^usually/).first()).toBeVisible();
  for (const scheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForTimeout(300);
    await fits(page, 'where it went');
    await page.screenshot({ path: `${__dirname}/../screenshots/43-spending-${scheme}.png`, fullPage: true });
  }
  await page.getByLabel('Month').selectOption({ index: 1 });
  await page.getByRole('button', { name: /^Groceries/ }).click();
  await expect(page.getByRole('button', { name: /^Green Market/ }).first()).toBeVisible();
});

test('LP-615: daily life is one amount, set or really spent', async ({ page }) => {
  const { me } = await history();
  await call(me, 'POST', '/cashflow/incomes', { label: 'Salary', amountCents: 300_000, currency: 'GEL', recurrence: { cadence: 'monthly', interval: 1, dayOfMonth: 7, startDate: '2026-01-01' } });
  await signIn(page, me);
  await page.goto('/money/payday');
  await expect(page.getByText(/Your real average/)).toBeVisible();
  await page.getByRole('button', { name: 'Change daily life' }).click();
  await page.getByRole('dialog').locator('input[inputmode=decimal]').fill('800');
  await page.waitForTimeout(400);
  await snap(page, '43-daily-life');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText(/You set this/)).toBeVisible();
  await page.getByRole('button', { name: 'Change daily life' }).click();
  await page.getByRole('button', { name: 'Use my real average' }).click();
  await expect(page.getByText(/Your real average/)).toBeVisible();
});

test('LP-617: categories in groups, seen together in a month, and a split used before is one tap', async ({ page }) => {
  const { me, ids } = await history();
  const add = async (name: string, groupId?: string) => (await call<{ id: string }>(me, 'POST', '/spending/categories', { name, groupId })).id;
  const car = await add('Car');
  const fuel = await add('Fuel', car);
  const parking = await add('Parking', car);
  const pay = (merchant: string, amountCents: number, back: number) => call<{ id: string }>(me, 'POST', '/spending/payments', { amountCents, currency: 'GEL', merchant, at: `${day(back)}T12:00:00+04:00` });
  const old = await pay('Pump One', 9_000, 1);
  await pay('Pump One', 8_000, 0);
  await pay('City Parking', 300, 0);
  await call(me, 'PUT', `/spending/sorting/answers?today=${today()}`, { answers: [{ key: 'pump one', categoryId: fuel }, { key: 'city parking', categoryId: parking }] });
  await call(me, 'PUT', `/spending/payments/${old.id}/decision?today=${today()}`, { kind: 'sorted', parts: [{ categoryId: fuel }, { categoryId: ids['Eating out'], amountCents: 700 }] });
  await signIn(page, me);

  await page.goto('/money/payments');
  await page.getByRole('button', { name: /^Pump One/ }).first().click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByText('Car: Fuel')).toBeVisible();
  for (const scheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForTimeout(500);
    await snap(page, `43-groups-sheet-${scheme}`);
  }
  await sheet.getByRole('button', { name: 'Fuel + Eating out' }).click();
  await sheet.locator('input[inputmode=decimal]').fill('6.5');
  await expect(sheet.getByText('₾73.50', { exact: true })).toBeVisible();
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('Fuel · Eating out')).toHaveCount(2);

  // Transport becomes a group, and Parking moves there.
  await page.goto('/money/sorting');
  await page.getByRole('button', { name: /^Parking/ }).last().click();
  await sheet.getByLabel('Where it goes').selectOption({ label: 'Inside Transport' });
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('button', { name: /^Transport Group, 1 inside/ })).toBeVisible();
  // And Health goes into it from the group's own form.
  await page.getByRole('button', { name: /^Transport Group/ }).click();
  await sheet.getByRole('checkbox', { name: 'Health' }).check();
  await page.waitForTimeout(400);
  await snap(page, '43-group-form');
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('button', { name: /^Transport Group, 2 inside/ })).toBeVisible();
  // One payment of a question, alone.
  await page.getByRole('button', { name: 'Answer or split one of the 2' }).click();
  await expect(page.getByRole('button', { name: /AI 48%/ }).first()).toBeVisible();
  await fits(page, 'groups');
  await page.screenshot({ path: `${__dirname}/../screenshots/43-groups-sorting.png`, fullPage: true });

  await page.goto('/money/spending');
  await page.getByLabel('Month').selectOption(today().slice(0, 7));
  await page.getByRole('button', { name: /^Car / }).click();
  await expect(page.getByRole('button', { name: /^Fuel/ })).toBeVisible();
  for (const scheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForTimeout(300);
    await fits(page, 'where it went, by group');
    await page.screenshot({ path: `${__dirname}/../screenshots/43-groups-spending-${scheme}.png`, fullPage: true });
  }
  await page.getByRole('button', { name: /^Fuel/ }).click();
  await expect(page.getByRole('button', { name: /^Pump One/ }).first()).toBeVisible();
});

test('LP-618, LP-622: who or what a payment is for, its subscription, and a group made where a category is picked', async ({ page }) => {
  const { me } = await history();
  const pay = (merchant: string, amountCents: number, back: number) => call<{ id: string }>(me, 'POST', '/spending/payments', { amountCents, currency: 'GEL', merchant, at: `${day(back)}T12:00:00+04:00` });
  for (const back of [90, 60, 30, 0]) await pay('Cloud Co', 5_000, back);
  await pay('Design Desk', 30_000, 0);
  await call(me, 'PUT', `/spending/sorting/answers?today=${today()}`, { answers: [{ key: 'cloud co', newCategory: 'Infra - My app' }, { key: 'design desk', newCategory: 'Design' }] });
  await signIn(page, me);

  // The category that was two things is taken apart.
  await page.goto('/money/sorting');
  await page.getByRole('button', { name: /^Infra - My app/ }).click();
  const sheet = page.getByRole('dialog');
  await sheet.getByText('It says what it was and who it was for').click();
  await sheet.getByLabel('The plain category').fill('Hosting');
  await sheet.getByRole('button', { name: '+ Add a name' }).click();
  await sheet.getByLabel('New name').fill('My app');
  await page.waitForTimeout(400);
  await snap(page, '43-apart');
  await sheet.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(page.getByRole('button', { name: /^Hosting/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /^My app 4 payments/ })).toBeVisible();
  await expect(page.getByText('Who and what it’s for')).toBeVisible();
  await expect(page.getByText('Me', { exact: true }).last()).toBeVisible();
  await fits(page, 'projects');
  await page.screenshot({ path: `${__dirname}/../screenshots/43-projects.png`, fullPage: true });

  // A one-time payment for the same project, from the payment itself; and a group, made there.
  await page.goto('/money/payments');
  await page.getByRole('button', { name: /^Design Desk/ }).click();
  await expect(sheet.getByRole('button', { name: 'Me', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await sheet.getByRole('button', { name: 'My app', exact: true }).click();
  await expect(sheet.getByText('For My app', { exact: true })).toBeVisible();
  await sheet.getByRole('button', { name: '+ New group' }).click();
  await sheet.getByLabel('Name of the group').fill('Work');
  await sheet.getByRole('button', { name: 'Design', exact: true }).last().click();
  await sheet.getByRole('button', { name: 'Hosting', exact: true }).last().click();
  await snap(page, '43-new-group');
  await sheet.getByRole('button', { name: 'Make the group' }).click();
  await expect(sheet.getByRole('group', { name: 'Work' })).toBeVisible();
  await expect(sheet.getByText('Work: Design')).toBeVisible();
  for (const scheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForTimeout(400);
    await snap(page, `43-project-sheet-${scheme}`);
  }
  await sheet.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByText('Design for My app')).toBeVisible();

  await page.goto('/money/spending');
  await page.getByLabel('Month').selectOption('all');
  await page.getByRole('button', { name: 'My app', exact: true }).click();
  await expect(page.getByText('₾200 subscriptions, ₾300 one-time')).toBeVisible();
  for (const scheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForTimeout(300);
    await fits(page, 'one project');
    await page.screenshot({ path: `${__dirname}/../screenshots/43-project-${scheme}.png`, fullPage: true });
  }
  await page.getByRole('button', { name: 'Subscriptions', exact: true }).click();
  await page.getByRole('button', { name: /^Work / }).click();
  await page.getByRole('button', { name: /^Hosting/ }).click();
  await expect(page.getByRole('button', { name: /^Cloud Co/ })).toHaveCount(4);
  await expect(page.getByRole('button', { name: /^Design Desk/ })).toHaveCount(0);

  await page.goto('/money/subscriptions');
  await expect(page.getByText('₾50 a month').first()).toBeVisible();
  await fits(page, 'subscriptions');
  await page.screenshot({ path: `${__dirname}/../screenshots/43-subscriptions.png`, fullPage: true });
  await page.getByRole('button', { name: /^Cloud Co/ }).click();
  await page.getByRole('button', { name: 'Not a subscription' }).click();
  await expect(page.getByText('Nothing that repeats yet.')).toBeVisible();
});

test('LP-621: an old transfer shows the bank’s words and goes to a debt that has it already, or not', async ({ page }) => {
  const { me } = await history();
  const loan = await call<{ id: string }>(me, 'POST', '/loans', { lender: 'A friend', principalCents: 1_000_000, currency: 'USD', startDate: '2026-06-01' });
  await call(me, 'POST', `/loans/${loan.id}/payments`, { amountCents: 330_000, date: day(40) });
  const date = (back: number) => day(back).split('-').reverse().join('/');
  await call(me, 'POST', '/spending/import', { save: true, text: [3300, 700].map((sum, place) => `Gadaricxva:\n${sum}.00 USD\nTBC CARD\n${date(40 + place * 3)}`).join('\n\n') });
  await signIn(page, me);
  await page.goto('/money/sorting');
  await expect(page.getByText('Transfer of 3300.00 USD', { exact: true })).toBeVisible();
  await expect(page.getByText(/Gadaricxva:\s+3300.00 USD/)).toBeVisible();
  await fits(page, 'message');
  await snap(page, '43-message');
  const sheet = page.getByRole('dialog');
  const owed = async () => (await call<{ loans: { remainingCents: number }[] }>(me, 'GET', `/loans?today=${today()}`)).loans[0].remainingCents;
  await page.getByRole('button', { name: 'To a debt, savings or stocks' }).click();
  await sheet.getByRole('button', { name: 'To pay A friend' }).click();
  await expect(sheet.getByText(/^Written down there: \$3,300/)).toBeVisible();
  for (const scheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForTimeout(400);
    await snap(page, `43-debt-${scheme}`);
  }
  await sheet.getByRole('button', { name: /^Yes, it is in there/ }).click();
  await expect(page.getByText('Transfer of 700.00 USD', { exact: true })).toBeVisible();
  expect(await owed()).toBe(670_000);
  await page.getByRole('button', { name: 'To a debt, savings or stocks' }).click();
  await sheet.getByRole('button', { name: 'To pay A friend' }).click();
  await sheet.getByRole('button', { name: /^No, take it off now/ }).click();
  await expect(page.getByText('Transfer of 700.00 USD', { exact: true })).toHaveCount(0);
  expect(await owed()).toBe(600_000);
});

test('LP-623: a receipt is checked against its payment, makes the split, and its products are found', async ({ page }) => {
  const { me } = await history();
  const categories = await call<{ id: string; name: string }[]>(me, 'GET', '/spending/categories');
  const id = (name: string) => categories.find((each) => each.name === name)?.id;
  const payment = await call<{ id: string }>(me, 'POST', '/spending/payments', { amountCents: 4_000, currency: 'GEL', merchant: 'Big Market', at: `${today()}T12:00:00+04:00` });
  await call(me, 'PUT', `/spending/payments/${payment.id}/receipt`, { otherCents: 0, items: [{ name: 'Eggs, 10', printed: 'KVERCXI 10C', cents: 1_380, count: 2, categoryId: id('Groceries') }, { name: 'Vitamins', printed: 'VIT C 500', cents: 1_500, categoryId: id('Health'), unsure: true }] });
  // The tests have no storage and no AI: a photo is put in on the way.
  const picture = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="300" height="600"><rect width="300" height="600" fill="#eee"/><text x="30" y="60" font-size="24">BIG MARKET</text></svg>')}`;
  let bare = true;
  await page.route(/\/receipt$/, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const response = await route.fetch();
    const view = await response.json();
    return route.fulfill({ response, json: { ...view, canKeep: true, canRead: true, allowed: !bare, receipt: { ...view.receipt, photos: [{ url: picture, width: 300, height: 600 }], ...(bare ? { items: [] } : {}) } } });
  });
  await signIn(page, me);
  await page.goto('/money/payments');
  const sheet = page.getByRole('dialog');
  const open = async () => {
    await page.getByRole('button', { name: /^Big Market/ }).click();
    await sheet.getByRole('button', { name: /^Receipt/ }).click();
  };
  await open();
  await expect(sheet.getByRole('button', { name: 'Allow and read it' })).toBeVisible();
  await page.waitForTimeout(400);
  await snap(page, '43-receipt-ask');
  bare = false;
  await page.reload();
  await open();
  await expect(sheet.getByText(/^₾11\.20 of the payment is not in the list/)).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Use this split' })).toHaveCount(0);
  await sheet.getByRole('button', { name: '+ Add a line' }).click();
  await sheet.getByLabel('Product').fill('Taxi home');
  await sheet.getByLabel('Category').selectOption({ label: 'Transport' });
  await sheet.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(sheet.getByText('Adds up to the payment.')).toBeVisible();
  await fits(page, 'receipt');
  for (const scheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForTimeout(400);
    await snap(page, `43-receipt-${scheme}`);
  }
  await sheet.getByRole('button', { name: 'Use this split' }).scrollIntoViewIfNeeded();
  await snap(page, '43-receipt-split');
  await sheet.getByRole('button', { name: 'Use this split' }).click();
  await expect(sheet).toHaveCount(0);
  const saved = await call<{ sorted: { by: string; parts: { categoryId: string; cents: number }[] } }>(me, 'GET', `/spending/payments/${payment.id}`);
  expect(saved.sorted.by).toBe('person');
  expect(saved.sorted.parts.map((part) => [part.categoryId, part.cents])).toEqual([[id('Health'), 1_500], [id('Groceries'), 1_380], [id('Transport'), 1_120]]);

  await page.goto('/money/spending');
  await page.getByRole('link', { name: 'What I bought' }).click();
  await page.getByLabel('Find a product').fill('kverc');
  await expect(page.getByText('1 bought, the newest first')).toBeVisible();
  await expect(page.getByText('₾6.90 each')).toBeVisible();
  await fits(page, 'products');
  await snap(page, '43-products');
});

test('LP-624: a friend’s half of a gift is joined to it, from either side, and old transfers are not asked about', async ({ page }) => {
  const { me } = await history();
  const pay = (amountCents: number, back: number, over: object) => call<{ id: string }>(me, 'POST', '/spending/payments', { amountCents, currency: 'GEL', at: `${day(back)}T12:00:00+04:00`, ...over });
  const gift = await pay(19_900, 1, { merchant: 'Toy shop' });
  const half = await pay(10_000, 0, { direction: 'in', kind: 'transfer' });
  await pay(70_000, 90, { kind: 'transfer' });
  const read = () => call<{ repaid?: { cents: number }[] }>(me, 'GET', `/spending/payments/${gift.id}`);
  await signIn(page, me);
  await page.goto('/money/payments');
  await expect(page.getByText('Half of Toy shop?')).toBeVisible();
  const sheet = page.getByRole('dialog');
  await page.getByText('Half of Toy shop?').click();
  await page.waitForTimeout(400);
  await snap(page, '43-repaid-answers');
  await sheet.getByRole('button', { name: /^Paid back to me/ }).click();
  await sheet.getByRole('button', { name: /^Toy shop/ }).click();
  await expect(sheet.getByText('Your part: ₾99')).toBeVisible();
  for (const scheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForTimeout(400);
    await snap(page, `43-repaid-${scheme}`);
  }
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText(/₾100 paid back, your part ₾99/)).toBeVisible();
  expect((await read()).repaid).toMatchObject([{ cents: 10_000 }]);

  // From the payment: taken off, and put back.
  await page.getByText('Toy shop', { exact: true }).click();
  await expect(sheet.getByText(/came back on/)).toBeVisible();
  await page.waitForTimeout(400);
  await snap(page, '43-repaid-payment');
  await sheet.getByRole('button', { name: 'Take it off' }).click();
  await expect(sheet.getByText(/came back on/)).toHaveCount(0);
  await sheet.getByRole('button', { name: 'Someone paid me back' }).click();
  await sheet.getByRole('button', { name: /Half of this/ }).click();
  await expect(sheet.getByText(/came back on/)).toBeVisible();
  expect((await call<{ move?: { to: string } }>(me, 'GET', `/spending/payments/${half.id}`)).move?.to).toBe('repaid');

  await page.goto('/money/sorting');
  await expect(page.getByText('Mystery Trade', { exact: true })).toBeVisible();
  await page.getByText('Older ones, not asked about (1)').click();
  await fits(page, 'older');
  await snap(page, '43-older');
  await page.getByRole('button', { name: /^Transfer of 700.00 GEL/ }).click();
  await expect(page.getByText('An older one')).toBeVisible();
  await page.getByRole('button', { name: 'Skip' }).click();
  await expect(page.getByText('An older one')).toHaveCount(0);
});

test('LP-625: an answer given for a shop paid once is moved to that payment alone, and back', async ({ page }) => {
  const { me, ids } = await history();
  const pay = (back: number) => call<{ id: string }>(me, 'POST', '/spending/payments', { amountCents: 29_000, currency: 'GEL', merchant: 'Gadget Store', at: `${day(back)}T13:00:00+04:00` });
  const gift = await pay(1);
  const friend = await call<{ id: string }>(me, 'POST', '/spending/projects', { name: 'Friend' });
  await call(me, 'PUT', `/spending/sorting/answers?today=${today()}`, { answers: [{ key: 'gadget store', categoryId: ids['Home'] }] });
  await call(me, 'PUT', `/spending/sorting/projects?today=${today()}`, { key: 'gadget store', projectId: friend.id });
  type Read = { decision?: { parts: { categoryId: string }[] }; sorted?: { parts: { categoryId: string }[] }; project?: { id?: string } };
  const read = (id: string) => call<Read>(me, 'GET', `/spending/payments/${id}`);
  await signIn(page, me);
  await page.goto('/money/payments');
  await page.getByText('Gadget Store', { exact: true }).click();
  const sheet = page.getByRole('dialog');
  await expect(sheet.getByRole('button', { name: 'Always at Gadget Store' })).toHaveAttribute('aria-pressed', 'true');
  await sheet.getByRole('button', { name: 'Only this one' }).click();
  await expect(sheet.getByText(/^Your answer stays with this payment/)).toBeVisible();
  await expect.poll(async () => (await read(gift.id)).decision?.parts[0].categoryId).toBe(ids['Home']);
  await expect(sheet.getByText('For Friend')).toBeVisible();
  await page.waitForTimeout(500);
  await snap(page, '43-only-this');
  // The next one there starts afresh.
  const next = await pay(0);
  await expect.poll(async () => { const { sorted, project } = await read(next.id); return [sorted?.parts.length ?? 0, project?.id ?? '']; }).toEqual([0, '']);
  await call(me, 'DELETE', `/spending/payments/${next.id}`);
  await sheet.getByRole('button', { name: 'Always at Gadget Store' }).click();
  await expect.poll(async () => (await read(gift.id)).decision === undefined).toBe(true);
  const last = await read((await pay(0)).id);
  expect([last.sorted?.parts[0].categoryId, last.project?.id]).toEqual([ids['Home'], friend.id]);
});

test('LP-626: names are put in groups, which add them up', async ({ page }) => {
  const { me } = await history();
  const made: Record<string, string> = {};
  for (const name of ['Tom', 'Nia', 'Blue car']) made[name] = (await call<{ id: string }>(me, 'POST', '/spending/projects', { name })).id;
  for (const [name, amountCents] of [['Tom', 30_000], ['Nia', 12_000], ['Blue car', 9_000]] as const) {
    const { id } = await call<{ id: string }>(me, 'POST', '/spending/payments', { amountCents, currency: 'GEL', merchant: `Shop ${name}`, at: `${today()}T12:00:00+04:00` });
    await call(me, 'PUT', `/spending/payments/${id}/project`, { projectId: made[name] });
  }
  await signIn(page, me);
  await page.goto('/money/sorting');
  await page.getByRole('button', { name: 'New group of names' }).click();
  await page.getByLabel('Name of the group').fill('Friends');
  await page.getByRole('button', { name: 'Tom', exact: true }).last().click();
  await page.getByRole('button', { name: 'Nia', exact: true }).last().click();
  await page.getByRole('button', { name: 'Make the group' }).click();
  const group = page.getByRole('button', { name: /^Friends Group, 2 inside/ });
  await expect(group).toContainText('₾420');
  await fits(page, 'names in groups');
  await page.screenshot({ path: `${__dirname}/../screenshots/43-names.png`, fullPage: true });
  await group.click();
  const sheet = page.getByRole('dialog');
  await sheet.getByLabel('Nia').uncheck();
  await page.waitForTimeout(400);
  await snap(page, '43-name-group');
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByRole('button', { name: /^Friends Group, 1 inside/ })).toContainText('₾300');
  await page.getByRole('button', { name: /^Nia 1 payment/ }).click();
  await sheet.getByLabel('Group').selectOption({ label: 'In Friends' });
  await sheet.getByRole('button', { name: 'Save' }).click();
  await expect(group).toContainText('₾420');

  await page.goto('/money/spending');
  await page.getByRole('button', { name: 'Friends', exact: true }).click();
  await expect(page.getByRole('button', { name: 'All Friends' })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText('₾420').first()).toBeVisible();
  for (const scheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForTimeout(300);
    await fits(page, 'a group of names');
    await snap(page, `43-friends-${scheme}`);
  }
  await page.getByRole('button', { name: 'Nia', exact: true }).click();
  await expect(page.getByText('₾120').first()).toBeVisible();

  // Picked on a payment, inside the group's own frame.
  await page.goto('/money/payments');
  await page.getByText('Shop Tom', { exact: true }).click();
  await expect(sheet.getByRole('group', { name: 'Friends' }).getByRole('button', { name: 'Tom' })).toHaveAttribute('aria-pressed', 'true');
  await sheet.getByRole('group', { name: 'Friends' }).scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  await snap(page, '43-name-picker');
});
