import type { Page } from '@playwright/test';
import { account, call, db, expect, signIn, snap, test, today, type Account } from '../support';

/** The app's own day, `back` days ago: it starts at four in the morning. */
const day = (back = 0) => new Date(Date.parse(today()) - back * 86_400_000).toISOString().slice(0, 10);
const printed = (back: number) => day(back).split('-').reverse().join('/');
const ahead = (days: number) => day(-days);

async function full(): Promise<{ me: Account; text: (raw: string, back: number) => Promise<unknown> }> {
  const me = await account('Money');
  await (await db()).collection('fx_rate_history').updateOne({ base: 'GEL' }, { $set: { points: [{ date: '2026-01-01', rates: { USD: 2.6, EUR: 3 } }] } }, { upsert: true });
  await call(me, 'PUT', '/settings', { displayCurrency: 'GEL' });
  const { token } = await call<{ token: string }>(me, 'POST', '/spending/tokens', { label: 'Phone', expiresAt: '2099-01-01' });
  const text = (raw: string, back: number) => call(null, 'POST', '/spending/ingest', { source: 'notification', raw, at: `${day(back)}T10:00:00+04:00` }, { 'X-Ingest-Token': token });
  const on = (back: number) => Number(day(back).slice(8));
  const line = (label: string, amountCents: number, category: string, recurrence: object, settlement = 'manual') => call(me, 'POST', '/cashflow/expenses', { label, amountCents, currency: 'GEL', category, kind: 'recurring', recurrence: { interval: 1, startDate: '2026-01-15', ...recurrence }, active: true, settlement });
  await call(me, 'POST', '/cashflow/incomes', { label: 'Salary', amountCents: 800_000, currency: 'GEL', active: true, recurrence: { cadence: 'monthly', interval: 1, dayOfMonth: Math.min(28, on(3)), startDate: '2026-01-01' } });
  await line('Rent', 200_000, 'housing', { cadence: 'monthly', dayOfMonth: Math.min(28, on(6)) });
  await line('Internet', 6_000, 'subscriptions', { cadence: 'monthly', dayOfMonth: Math.min(28, on(6)) });
  await line('Groceries', 7_000, 'food', { cadence: 'daily' }, 'auto');
  const loan = await call<{ id: string }>(me, 'POST', '/loans', { lender: 'Bank loan', principalCents: 500_000, currency: 'GEL', startDate: '2026-06-01', interestRate: 0.16 });
  await call(me, 'POST', `/loans/${loan.id}/plans`, { kind: 'recurring', label: 'Monthly', amountCents: 100_000, currency: 'GEL', cadence: 'monthly', dayOfMonth: 8, createLinkedExpense: true });
  await call(me, 'POST', '/money/accounts', { name: 'Main card', bank: 'tbc', role: 'spending', cards: ['1111'], figures: [{ currency: 'USD', amountCents: 30_000 }] });
  await call(me, 'POST', '/money/accounts', { name: 'Card', bank: 'bog', role: 'spending', cards: ['3333'], figures: [{ currency: 'GEL', amountCents: 55_000 }] });
  await call(me, 'POST', '/money/accounts', { name: 'Savings account', bank: 'tbc', role: 'savings', figures: [{ currency: 'GEL', amountCents: 1_300_000 }], yearlyRate: 0.1 });
  await call(me, 'POST', '/money/accounts', { name: 'Cash at home', role: 'savings', figures: [{ currency: 'GEL', amountCents: 120_000 }] });
  // Typed this morning: after eight in the evening UTC a text dated today would else be older than they are.
  await (await db()).collection('money_accounts').updateMany({ 'figures.0': { $exists: true } }, { $set: { 'figures.$[].at': `${day()}T00:00:00.000Z` } });
  const pot = (body: object) => call(me, 'POST', `/money/pots?today=${day()}`, body);
  await pot({ name: 'Safety fund', targetMonths: 3, startCents: 630_000 });
  await pot({ name: 'Japan trip', targetCents: 350_000, by: ahead(120), startCents: 190_000 });
  await pot({ name: 'House', startCents: 600_000 });
  await text(`Charicxva: 8000.00 GEL\nTBC CARD\n${printed(3)}`, 3);
  await text(`45.00GEL\n(*1111)\nCorner Market\nNashti: 4200.00GEL\n${printed(1).replace(/\/20(\d\d)$/, '/$1')} 12:10`, 1);
  await text(`12.00GEL\n(*4444)\nCafe\nNashti: 80.00GEL\n${printed(1).replace(/\/20(\d\d)$/, '/$1')} 13:10`, 1);
  return { me, text };
}

/** Nothing may run past the screen's edge. */
const fits = async (page: Page, name: string) => expect([name, await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)]).toEqual([name, 0]);

test('spec 065: what there is, the plan, and a text that ticks a move off', async ({ page }) => {
  const { me, text } = await full();
  await signIn(page, me);
  await page.goto('/money');
  await expect(page.getByText('You can spend')).toBeVisible();
  // 4,200 on one card, its $300 among them (LP-611), and 550 on the other.
  await expect(page.getByText('₾4,750', { exact: true })).toBeVisible();
  await expect(page.getByText('New card: TBC, ends 4444')).toBeVisible();

  const { debts, pots } = await call<{ debts: { id: string }[]; pots: { id: string; name: string }[] }>(me, 'GET', `/money?today=${day()}`);
  const pot = (name: string) => pots.find((each) => each.name === name)?.id;
  await call(me, 'PUT', `/money/plan?today=${day()}`, { lines: [
    { id: 'a', to: 'debt', targetId: debts[0].id, give: 'agreed' }, { id: 'b', to: 'pot', targetId: pot('Japan trip'), give: 'byDate' }, { id: 'c', to: 'pot', targetId: pot('Safety fund'), give: 'fixed', cents: 80_000 },
    { id: 'd', to: 'stocks', give: 'percent', pct: 10 }, { id: 'e', to: 'pot', targetId: pot('House'), give: 'rest' },
  ] });
  const open = async () => (await call<{ payday: { steps: { id: string; to: string; cents: number; done: boolean }[] } }>(me, 'GET', `/money/payday?today=${day()}`)).payday.steps;
  const debt = (await open()).find((step) => step.to === 'debt');
  expect(debt).toMatchObject({ cents: 100_000, done: false });
  await text(`Gadaricxva:\n1000.00 GEL\nTBC CARD\n${printed(0)}`, 0);
  expect((await open()).find((step) => step.to === 'debt')?.done).toBe(true);
  // One the app cannot explain: answered in two taps.
  await text(`Gadaricxva:\n77.00 GEL\nTBC CARD\n${printed(0)}`, 0);
  for (const scheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    for (const screen of ['', '/accounts', '/savings', '/payday', '/future', '/payments']) {
      await page.goto(`/money${screen}`);
      await expect(page.locator('section.card:visible').first()).toBeVisible();
      await page.waitForTimeout(500);
      await fits(page, screen);
      await page.screenshot({ path: `${__dirname}/../screenshots/42-money${screen.replace('/', '-')}-${scheme}.png`, fullPage: true });
    }
  }
  await page.goto('/money');
  await page.getByRole('button', { name: 'Say what it was' }).click();
  await page.getByRole('button', { name: 'To my savings' }).click();
  await snap(page, '42-answer');
  await page.getByRole('button', { name: 'Japan trip' }).click();
  await expect(page.getByText('What was this?')).toHaveCount(0);
  await page.goto('/money/savings');
  await expect(page.getByText('₾1,977', { exact: true })).toBeVisible();
});

test('spec 065: a card from a text, a pot and a changed plan are made on the phone', async ({ page }) => {
  const { me } = await full();
  await signIn(page, me);
  await page.goto('/money');
  await page.getByRole('button', { name: 'Daily life', exact: true }).click();
  await expect(page.getByText('New card: TBC, ends 4444')).toHaveCount(0);
  await page.goto('/money/savings');
  await page.getByRole('button', { name: 'New pot' }).click();
  await page.getByPlaceholder('Japan trip').fill('Phone');
  await page.getByRole('dialog').locator('input[inputmode=decimal]').first().fill('1500');
  await snap(page, '42-new-pot');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('of ₾1,500')).toBeVisible();

  await page.goto('/money/payday');
  await page.getByRole('button', { name: 'Change the plan' }).click();
  await page.getByLabel('Add to the plan').selectOption({ label: 'Stocks' });
  await page.locator('div.border', { hasText: /^Stocks/ }).getByLabel('How much it gets').first().selectOption('percent');
  await page.getByLabel(/^Percent/).first().fill('10');
  await snap(page, '42-plan');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect(page.getByText('10% of what is left after bills and daily life')).toBeVisible();
  await expect(page.getByText('To your investment account')).toBeVisible();

  await page.goto('/money/future');
  await expect(page.getByText('if you live as now')).toBeVisible();
  await page.getByLabel(/^Extra to debts/).fill('100000');
  await expect(page.getByText(/than living as now|the same as living as now/)).toBeVisible();
});

test('spec 065: the coach asks first, answers, and its offer waits for a tap', async ({ page }) => {
  const { me } = await full();
  await signIn(page, me);
  const now = new Date().toISOString();
  const view = { available: true, consented: false, thinking: false, messages: [] as object[] };
  const card = { id: 'c1', title: 'New pot: Phone', rows: [{ label: 'Needs', value: '₾1,500' }, { label: 'In a year', value: '₾61,546', was: '₾63,046' }], proposal: { kind: 'pot', name: 'Phone', currency: 'GEL', targetCents: 150_000 } as object };
  await page.route(/\/api\/money\/coach/, async (route) => {
    const [method, url] = [route.request().method(), route.request().url()];
    if (url.includes('/consent')) view.consented = true;
    else if (url.includes('/cards/')) Object.assign(card, { doneAt: now });
    else if (method === 'POST') view.messages = [{ id: 'm1', role: 'user', text: 'Can I afford a 1,500 phone?', createdAt: now }, { id: 'm2', role: 'assistant', text: '**Not from this month.** You would have ₾90 a day left.\n\nPut it aside from the House pot for two paydays instead.', cards: [card], createdAt: now }];
    await route.fulfill({ json: view });
  });
  await page.goto('/money');
  await page.getByRole('link', { name: 'Ask about my money' }).click();
  await page.getByRole('button', { name: 'Allow' }).click();
  await snap(page, '42-coach-start');
  await page.getByLabel('Ask about your money').fill('Can I afford a 1,500 phone?');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('Not from this month.')).toBeVisible();
  for (const scheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await fits(page, 'coach');
    await snap(page, `42-coach-${scheme}`);
  }
  await page.getByRole('button', { name: 'Do it' }).click();
  await expect(page.getByText('Done', { exact: true })).toBeVisible();
});

test('LP-601: two new cards on one account are added together and counted once', async ({ page }) => {
  const me = await account('Cards');
  await call(me, 'PUT', '/settings', { displayCurrency: 'GEL' });
  const { token } = await call<{ token: string }>(me, 'POST', '/spending/tokens', { label: 'Phone', expiresAt: '2099-01-01' });
  const at = printed(1).replace(/\/20(\d\d)$/, '/$1');
  const text = (raw: string) => call(null, 'POST', '/spending/ingest', { source: 'notification', raw, at: `${day(1)}T10:00:00+04:00` }, { 'X-Ingest-Token': token });
  await text(`10.00GEL\n(*4444)\nCafe\nNashti: 500.00GEL\n${at} 12:10`);
  await text(`20.00GEL\n(*5555)\nCorner Market\nNashti: 480.00GEL\n${at} 13:10`);
  await signIn(page, me);
  await page.goto('/money');
  await expect(page.getByText('New cards: TBC')).toBeVisible();
  await expect(page.getByLabel('Ends 4444')).toBeChecked();
  await expect(page.getByLabel('Ends 5555')).toBeChecked();
  await fits(page, 'two cards');
  await snap(page, '42-two-cards');
  await page.emulateMedia({ colorScheme: 'dark' });
  await snap(page, '42-two-cards-dark');
  await page.getByRole('button', { name: 'Daily life', exact: true }).click();
  await expect(page.getByText('New cards: TBC')).toHaveCount(0);
  const { accounts, spendByCurrency } = await call<{ accounts: { cards: string[] }[]; spendByCurrency: object[] }>(me, 'GET', `/money?today=${day()}`);
  expect(accounts.map((each) => [...each.cards].sort())).toEqual([['4444', '5555']]);
  expect(spendByCurrency).toEqual([{ currency: 'GEL', cents: 48_000 }]);
  // A third one, seen later, says which account it is on.
  await text(`30.00GEL\n(*6666)\nPharmacy\nNashti: 450.00GEL\n${at} 14:10`);
  await page.reload();
  await expect(page.getByText('The balances in the texts say it is on TBC card.')).toBeVisible();
  await snap(page, '42-third-card');
  await page.getByRole('button', { name: 'TBC card', exact: true }).click();
  await expect(page.getByText('New card: TBC, ends 6666')).toHaveCount(0);
});

test('LP-602 to LP-604: money ran out, an own category, and another currency', async ({ page }) => {
  const { me, text } = await full();
  await text(`Sakutar angarishebze gadaricxva:\n200.00 USD\n${printed(0)}`, 0);
  await text(`Gadaricxva:\n77.00 GEL\nTBC CARD\n${printed(0)}`, 0);
  await signIn(page, me);
  await page.goto('/money');
  await page.getByText('Between my accounts', { exact: true }).waitFor();
  await page.getByRole('button', { name: /Something else|Say what it was/ }).last().scrollIntoViewIfNeeded();
  const row = (name: string) => page.locator('div.space-y-2').filter({ has: page.getByText(name, { exact: true }) }).last();
  await row('Between my accounts').getByRole('button').last().click();
  await expect(page.getByText('From savings: money ran out')).toBeVisible();
  await page.waitForTimeout(500);
  await snap(page, '42-ran-out');
  await page.getByText('From savings: money ran out').click();
  await page.getByRole('button', { name: 'House' }).click();
  await expect(page.getByText('Overspent', { exact: true })).toBeVisible();
  await expect(page.getByText('₾520', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Say what it was' }).click();
  await page.getByRole('button', { name: /^I spent it/ }).click();
  await page.getByPlaceholder('Gifts').fill('Wedding gift');
  await page.getByRole('button', { name: 'Add', exact: true }).click();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByText('What was this?')).toHaveCount(0);

  await expect(page.getByText('$500', { exact: true }).first()).toBeVisible();
  for (const scheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(400);
    await snap(page, `42-overspent-${scheme}`);
  }
  await page.getByRole('button', { name: 'Shown in Lari. Change currency' }).click();
  await page.waitForTimeout(500);
  await snap(page, '42-currency');
  await page.getByRole('button', { name: 'US dollar' }).click();
  await expect(page.getByRole('button', { name: 'Shown in US dollar. Change currency' })).toBeVisible();
  await expect(page.getByText('$200', { exact: true })).toBeVisible();
  await fits(page, 'money in dollars');
  await page.goto('/money/payments');
  await expect(page.getByText('From savings, money ran out')).toBeVisible();
  await expect(page.getByText('Wedding gift')).toBeVisible();
  await fits(page, 'payments');
  await snap(page, '42-overspent-payments');
});

test('LP-605: the evening review is approved, changed, and the chat says who answers', async ({ page }) => {
  const { me } = await full();
  await signIn(page, me);
  const list = await call<{ id: string; merchant?: string; kind?: string; direction: string; day: string }[]>(me, 'GET', '/spending/payments');
  const spent = list.filter((each) => !each.kind && each.direction === 'out').slice(0, 2).map((each) => ({ ...each, day: day() }));
  const categories = [] as { id: string }[];
  for (const name of ['Coffee', 'Groceries']) categories.push(await call(me, 'POST', '/spending/categories', { name }));
  const sorted = (place: number, by: 'ai' | 'person') => ({ parts: [{ categoryId: categories[place].id, cents: 100 }], by, ...(by === 'ai' ? { confidence: place ? 94 : 41 } : {}) });
  const view = { available: true, allowed: false, sorting: false, rows: spent as object[] };
  const bodies: Record<string, unknown>[] = [];
  await page.route(/\/api\/(money\/(review|coach)|spending\/sorting\/allowed)/, async (route) => {
    const url = route.request().url();
    if (url.includes('/money/coach')) {
      if (route.request().method() === 'POST') bodies.push(route.request().postDataJSON());
      return route.fulfill({ json: { available: true, consented: true, thinking: false, messages: [] } });
    }
    if (url.includes('/allowed')) Object.assign(view, { allowed: true, rows: spent.map((payment, place) => ({ ...payment, sorted: sorted(place, 'ai') })) });
    if (url.includes('/approve')) view.rows = view.rows.map((row, place) => (place ? { ...row, sorted: sorted(1, 'person') } : row));
    return route.fulfill({ json: view });
  });
  await page.goto('/money/coach?review=1');
  await page.getByRole('button', { name: 'Let the AI sort them' }).click();
  await expect(page.getByText('AI, 94% sure')).toBeVisible();
  for (const scheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await fits(page, 'review');
    await snap(page, `42-review-${scheme}`);
  }
  await page.getByRole('button', { name: /^Approve .*: Groceries$/ }).click();
  await expect(page.getByText('✓ You said')).toBeVisible();
  await page.getByRole('button', { name: 'Opus', exact: true }).click();
  await page.getByLabel('Ask about your money').fill('How was today?');
  await page.getByLabel('Ask about your money').scrollIntoViewIfNeeded();
  await snap(page, '42-review-models');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect.poll(() => bodies.at(-1)).toMatchObject({ model: 'claude-opus-5-6' });
  await page.getByRole('button', { name: /^Change / }).first().click();
  await expect(page.getByText('What was it for?')).toBeVisible();
});

test('two cards are typed on a number pad, which has no comma', async ({ page }) => {
  const me = await account('Pad');
  await signIn(page, me);
  await page.goto('/money/accounts');
  await page.getByRole('button', { name: 'Add an account' }).first().click();
  await page.getByLabel('Name').fill('Main card');
  const cards = page.getByLabel(/^Cards on it/);
  await cards.pressSequentially('111122223');
  await expect(cards).toHaveValue('1111, 2222, 3');
  await cards.press('Backspace');
  await expect(cards).toHaveValue('1111, 2222');
  await page.getByRole('button', { name: 'Save' }).click();
  await expect.poll(async () => (await call<{ accounts: { cards: string[] }[] }>(me, 'GET', `/money?today=${day()}`)).accounts.map((each) => each.cards)).toEqual([['1111', '2222']]);
});

test('LP-611: a text’s balance is lari and dollars together, and dollars cover missing lari', async ({ page }) => {
  const me = await account('Both');
  await (await db()).collection('fx_rate_history').updateOne({ base: 'GEL' }, { $set: { points: [{ date: '2026-01-01', rates: { USD: 2.6, EUR: 3 } }] } }, { upsert: true });
  const { token } = await call<{ token: string }>(me, 'POST', '/spending/tokens', { label: 'Phone', expiresAt: '2099-01-01' });
  const short = printed(1).replace(/\/20(\d\d)$/, '/$1');
  const text = (raw: string, clock: string) => call(null, 'POST', '/spending/ingest', { source: 'notification', raw, at: `${day(1)}T${clock}:00+04:00` }, { 'X-Ingest-Token': token });
  await call(me, 'POST', '/money/accounts', { name: 'Main card', bank: 'tbc', role: 'spending', cards: ['1111'], figures: [] });
  await (await db()).collection('money_accounts').updateMany({ name: 'Main card' }, { $set: { createdAt: new Date(`${day(3)}T00:00:00Z`) } });
  await text(`5.00GEL\n(*1111)\nCorner Market\nNashti: 20.00GEL\n${short} 10:00`, '10:00');
  await text(`Charicxva: 100.00 USD\nTBC CARD\n${printed(1)}`, '11:00');
  // It prints no clock, so the moment it arrived is its time.
  await (await db()).collection('spend_payments').updateOne({ amountCents: 10_000, currency: 'USD', kind: 'transfer', day: day(1) }, { $set: { rawReceivedAt: `${day(1)}T07:00:00.000Z` } });
  await text(`10.00USD\n(*1111)\nHOSTING\nNashti: 249.50GEL\n${short} 12:00`, '12:00');
  await signIn(page, me);
  await page.goto('/money/accounts');
  await expect(page.getByText('₾20', { exact: true })).toBeVisible();
  await expect(page.getByText('$90', { exact: true })).toBeVisible();
  // 30 lari short at 2.55 takes $11.77, and no text says so (LP-612).
  await text(`50.00GEL\n(*1111)\nCorner Market\nNashti: 199.49GEL\n${short} 13:00`, '13:00');
  await page.reload();
  await expect(page.getByText('$78.23', { exact: true })).toBeVisible();
  await expect(page.getByText('₾0', { exact: true }).last()).toBeVisible();
  await fits(page, 'dollars covered lari');
  await snap(page, '42-covered');
});
