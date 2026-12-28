import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import type { AiChatMessage } from '@life-portal/shared-types';
import { account, call, expect, signIn, snap, test, today } from '../support';

/**
 * LP-54: the AI coach is pinned in Messages. The first message asks for consent; the answer can
 * carry a card that logs only when tapped. The test server has no AI keys, so the chat routes are
 * stubbed; the Log tap writes to the real diary (the API side is covered by ai-chat.integration).
 */
test('the AI coach asks first, answers, and logs a proposed food only on a tap', async ({ page }) => {
  const ana = await account('Ana');
  const food = await call<{ id: string; name: string }>(ana, 'POST', '/nutrition/foods', { name: `Coach oats ${randomUUID().slice(0, 6)}`, unit: 'g', servingSize: 40, entryMode: 'per_100', energyKcal: 380, proteinMg: 13000, fatMg: 7000, carbMg: 60000 });
  const day = today();
  const reply: AiChatMessage = {
    id: '6b0000000000000000000001',
    role: 'assistant',
    text: 'Here is your breakfast. Tap Log if it looks right.',
    coach: 'head',
    passedOn: true,
    cards: [{ id: 'card-1', kind: 'log', day, slot: 'breakfast', status: 'proposed', items: [{ ref: { kind: 'own', foodId: food.id }, name: food.name, amount: 60, unit: 'g', energyKcal: 228, proteinMg: 7800 }] }],
    createdAt: new Date().toISOString(),
  };
  // The test server has no AI keys, so the view is stubbed too; consent is remembered here.
  let consented = false;
  await page.route('**/api/ai/chat?*', async (route) => {
    await route.fulfill({ json: { enabled: true, provider: 'anthropic', consented, messages: [], hasMore: false, memories: [], weeklyReview: { available: false, on: false }, coach: { picked: 'assistant', choosable: true } } });
  });
  await page.route('**/api/ai/chat/consent', async (route) => {
    expect(route.request().postDataJSON()).toEqual({ provider: 'anthropic' });
    consented = true;
    await route.fulfill({ status: 204 });
  });
  await page.route('**/api/ai/chat/messages?*', async (route) => {
    const body = route.request().postDataJSON();
    if (body.photos) {
      expect(body.photos).toEqual(Array.from({ length: 3 }, () => ({ photo: expect.any(String), thumb: expect.any(String) })));
      const photo = { thumbUrl: '/meal-tests/banana-oatmeal.jpg', photoUrl: '/meal-tests/banana-oatmeal.jpg' };
      const both = [
        { id: '6b00000000000000000000a2', role: 'user', text: 'What do you think of these photos?', photo, photos: [photo, photo, photo], createdAt: new Date().toISOString() },
        { id: '6b00000000000000000000a3', role: 'assistant', text: 'Three bowls of oatmeal.', createdAt: new Date().toISOString() },
      ];
      return route.fulfill({ status: 201, json: { messages: both } });
    }
    if (body.photo) {
      // LP-83: a photo goes as a re-drawn JPEG with a small copy, even with no text.
      expect(body).toMatchObject({ text: '', photo: expect.any(String), thumb: expect.any(String) });
      await route.fulfill({ json: { messages: [
        { id: '6b0000000000000000000002', role: 'user', text: 'What do you think of this photo?', photo: { thumbUrl: '/meal-tests/banana-oatmeal.jpg', photoUrl: '/meal-tests/banana-oatmeal.jpg' }, createdAt: new Date().toISOString() },
        { id: '6b0000000000000000000003', role: 'assistant', text: 'Oatmeal with berries, about 300 g.', createdAt: new Date().toISOString() },
      ] } });
      return;
    }
    expect(body).toEqual({ text: 'I had 60 g of oats for breakfast', requestId: expect.any(String) });
    await route.fulfill({ json: { messages: [{ id: '6b0000000000000000000000', role: 'user', text: 'I had 60 g of oats for breakfast', createdAt: new Date().toISOString() }, reply] } });
  });
  // The tap logs through the diary's own write; the card's state comes back from the server.
  await page.route('**/api/ai/chat/messages/*/cards/card-1/log', async (route) => {
    await call(ana, 'POST', '/nutrition/entries', { day, slot: 'breakfast', foodId: food.id, amount: 60 });
    await route.fulfill({ json: { ...reply, cards: [{ ...reply.cards![0], status: 'logged' }] } });
  });

  await signIn(page, ana);
  await page.goto('/messages');
  await page.getByRole('link', { name: /AI coach/ }).click();
  await expect(page.getByText(/Each message you send goes to/)).toBeVisible();
  await snap(page, '09-ai-consent');
  await page.getByRole('button', { name: 'Agree and start' }).click();

  const box = page.getByRole('textbox', { name: 'Message' });
  await box.fill('I had 60 g of oats for breakfast');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('Here is your breakfast.')).toBeVisible();
  await expect(page.getByText('228 kcal').first()).toBeVisible();
  // Spec 058: the answer says which coach wrote it.
  await expect(page.getByText(/Head coach$/).last()).toBeVisible();
  await expect(page.getByText('The assistant coach passed this on.')).toBeVisible();
  await snap(page, '09-ai-card');
  await page.emulateMedia({ colorScheme: 'dark' });
  await snap(page, '09-ai-card-dark');
  await page.emulateMedia({ colorScheme: 'light' });

  // LP-516: the header lists the coaches; tapping one tags them in front of what is typed.
  await page.getByRole('textbox', { name: 'Message' }).fill('plan my week');
  await page.getByRole('button', { name: 'Choose the coach' }).click();
  await expect(page.getByRole('dialog', { name: 'Your coaches' })).toBeVisible();
  await snap(page, '09-ai-coach-picker');
  await page.emulateMedia({ colorScheme: 'dark' });
  await snap(page, '09-ai-coach-picker-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.getByRole('button', { name: 'Ask the head coach' }).click();
  await expect(page.getByRole('textbox', { name: 'Message' })).toHaveValue('@Head coach plan my week');
  await expect(page.getByRole('dialog', { name: 'Your coaches' })).toBeHidden();
  // The other one takes its place rather than joining it.
  await page.getByRole('button', { name: 'Choose the coach' }).click();
  await page.getByRole('button', { name: 'Ask the assistant coach' }).click();
  const words = page.getByRole('textbox', { name: 'Message' });
  await expect(words).toHaveValue('@Assistant coach plan my week');
  // LP-547: `@` offers them by name; a backspace leaves "@Head", which still tags.
  await words.fill('');
  await words.pressSequentially('@hea');
  const offer = page.getByRole('listbox', { name: 'Coaches to tag' });
  await expect(offer.getByRole('option')).toHaveCount(1);
  await snap(page, '09-ai-tag-offer');
  await offer.getByRole('button', { name: /Head coach/ }).click();
  await expect(words).toHaveValue('@Head coach ');
  await expect(offer).toBeHidden();
  await words.pressSequentially('how was my week, and what should I change about my dinners next week?');
  await expect(page.locator('mark')).toHaveText('@Head coach');
  await snap(page, '09-ai-tag-name');
  await page.emulateMedia({ colorScheme: 'dark' });
  await snap(page, '09-ai-tag-name-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await words.fill('@Head coach');
  await words.press('Backspace');
  await expect(words).toHaveValue('@Head');
  await expect(page.locator('mark')).toHaveText('@Head');
  await words.press('Backspace');
  await expect(words).toHaveValue('');

  await page.getByRole('button', { name: 'Log', exact: true }).click();
  await expect(page.getByText('Logged', { exact: true })).toBeVisible();
  const entries = await call<{ facts: { name: string }; amount: number }[]>(ana, 'GET', `/nutrition/entries?day=${day}`);
  expect(entries).toEqual([expect.objectContaining({ amount: 60, facts: expect.objectContaining({ name: food.name }) })]);

  // LP-83: a photo with no words; it shows in the bubble.
  await page.getByRole('button', { name: 'Add photos' }).click();
  await page.locator('input[type="file"][accept="image/*"]').last().setInputFiles(join(__dirname, '../../apps/web/public/meal-tests/banana-oatmeal.jpg'));
  await expect(page.getByRole('img', { name: 'Photo to send' })).toBeVisible();
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('Oatmeal with berries, about 300 g.')).toBeVisible();
  await expect(page.getByRole('img', { name: 'Your photo' })).toBeVisible();
  await snap(page, '09-ai-photo');

  // LP-499: up to five in one message; a sixth is left out, and says so.
  const oatmeal = join(__dirname, '../../apps/web/public/meal-tests/banana-oatmeal.jpg');
  await page.locator('input[type="file"][accept="image/*"]').last().setInputFiles(Array.from({ length: 6 }, () => oatmeal));
  await expect(page.getByRole('img', { name: 'Photo to send' })).toHaveCount(5);
  await expect(page.getByText('A message can have up to 5 photos.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add photos' })).toBeDisabled();
  await page.getByRole('button', { name: 'Remove the photo' }).first().click();
  await page.getByRole('button', { name: 'Remove the photo' }).first().click();
  await snap(page, '09-ai-photos-to-send');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('Three bowls of oatmeal.')).toBeVisible();
  await expect(page.getByRole('img', { name: 'Your photo' })).toHaveCount(4);
  await snap(page, '09-ai-photos');
  await page.getByRole('button', { name: 'Open the photo' }).last().click();
  const viewer = page.getByRole('dialog', { name: 'Photo from You' });
  await expect(viewer.getByText('3 of 3')).toBeVisible();
  await viewer.getByRole('button', { name: 'Close' }).click();
  await expect(viewer).toHaveCount(0);

  // LP-81: the scans are a tap away; a scan opens to what the AI saw. (The list is stubbed: the test server keeps no photos.)
  await page.route('**/api/nutrition/meal-scans*', async (route) => {
    await route.fulfill({
      json: {
        hasMore: false,
        scans: [{ id: '6b0000000000000000000009', day, createdAt: new Date().toISOString(), status: 'open', photoUntil: '2027-03-01', items: [
          { name: 'Khinkali', amount: 720, unit: 'g', kind: 'own', matchName: 'Khinkali', energyKcal: 1260, proteinMg: 57600, logged: true },
          { name: 'Adjika', amount: 30, unit: 'g', kind: 'estimate', energyKcal: 24, proteinMg: 300 },
        ] }],
      },
    });
  });
  await page.getByRole('button', { name: 'Your scans' }).click();
  await page.getByRole('button', { name: /Scan from .*: Khinkali, Adjika/ }).click();
  await expect(page.getByText('· not logged')).toBeVisible();
  await snap(page, '09-ai-scan');
  // LP-102: "Ask about this" brings the photo and what the AI saw into the conversation.
  await page.route('**/api/ai/chat/scans/6b0000000000000000000009', async (route) => {
    await route.fulfill({ json: { messages: [
      { id: '6b0000000000000000000010', role: 'user', text: 'My meal photo', scanId: '6b0000000000000000000009', photo: { thumbUrl: '/meal-tests/banana-oatmeal.jpg', photoUrl: '/meal-tests/banana-oatmeal.jpg' }, createdAt: new Date().toISOString() },
      { id: '6b0000000000000000000011', role: 'assistant', text: 'Here is what I saw in your photo, about 1284 kcal:\n- Khinkali 720 g, 1260 kcal (your Khinkali)\n- Adjika 30 g, 24 kcal (my estimate)\nTell me what to change, or ask me anything about it.', scanId: '6b0000000000000000000009', createdAt: new Date().toISOString() },
    ] } });
  });
  await page.getByRole('button', { name: 'Ask about this' }).click();
  await expect(page.getByText('Here is what I saw in your photo, about 1284 kcal:')).toBeVisible();
  await snap(page, '09-ai-scan-in-chat');

  // LP-100: a new food from a label, added (and logged) only on a tap.
  const foodCard = {
    id: 'card-2', kind: 'food' as const, status: 'proposed' as const,
    food: { name: 'Tsimbiruli pelmeni', brand: 'Nikora', unit: 'g' as const, servingSize: 400, source: 'label' as const, per100: { energyKcal: 214, proteinMg: 9200, carbMg: 24000, fatMg: 9000 } },
    log: { day, slot: 'dinner' as const, amount: 400, energyKcal: 856, proteinMg: 36800 },
  };
  const foodReply: AiChatMessage = { id: '6b0000000000000000000013', role: 'assistant', text: 'A card is ready: it adds the pelmeni from the label and logs the pack.', cards: [foodCard], createdAt: new Date().toISOString() };
  await page.unroute('**/api/ai/chat/messages?*');
  await page.route('**/api/ai/chat/messages?*', async (route) => {
    await route.fulfill({ json: { messages: [{ id: '6b0000000000000000000012', role: 'user', text: 'Add it as a new food, brand Nikora', createdAt: new Date().toISOString() }, foodReply] } });
  });
  await page.route('**/api/ai/chat/messages/*/cards/card-2/log', async (route) => {
    await route.fulfill({ json: { ...foodReply, cards: [{ ...foodCard, status: 'logged', foodId: '6b0000000000000000000014' }] } });
  });
  await box.fill('Add it as a new food, brand Nikora');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('Copied from your photo: check the numbers.')).toBeVisible();
  await snap(page, '09-ai-food-card');
  await page.emulateMedia({ colorScheme: 'dark' });
  await snap(page, '09-ai-food-card-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.getByRole('button', { name: 'Add and log' }).click();
  await expect(page.getByText('Added and logged')).toBeVisible();

  // LP-551: told it was wrong, the coach corrects the food and the amount in one card, with Undo.
  const fix = {
    id: 'card-3', kind: 'foodEdit' as const, foodId: '6b0000000000000000000014', name: 'Double burger', unit: 'g' as const, status: 'logged' as const, direct: true as const,
    changes: { servingSize: 235, proteinMg: 12000, fatMg: 7800 }, before: { name: 'Double burger', servingSize: 200, proteinMg: 7800, fatMg: 12000 },
    relog: { day, entryIds: ['6b0000000000000000000015'], amount: 235, amountBefore: 200 },
  };
  const fixReply: AiChatMessage = { id: '6b0000000000000000000017', role: 'assistant', text: 'You are right: protein and fat were swapped. Both are corrected.', cards: [fix], createdAt: new Date().toISOString() };
  await page.unroute('**/api/ai/chat/messages?*');
  await page.route('**/api/ai/chat/messages?*', async (route) => {
    await route.fulfill({ json: { messages: [{ id: '6b0000000000000000000016', role: 'user', text: 'You read it wrong', createdAt: new Date().toISOString() }, fixReply] } });
  });
  await page.route('**/api/ai/chat/messages/*/cards/card-3/undo', async (route) => {
    await route.fulfill({ json: { ...fixReply, cards: [{ ...fix, status: 'dismissed', undone: true }] } });
  });
  await box.fill('You read it wrong');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('Amount eaten')).toBeVisible();
  await snap(page, '09-ai-food-fix');
  await page.emulateMedia({ colorScheme: 'dark' });
  await snap(page, '09-ai-food-fix-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.getByRole('button', { name: 'Undo' }).last().click();
  await expect(page.getByText('Undone')).toBeVisible();
  await expect(page.getByText(/keeps its old numbers\./)).toBeVisible();

  // What it remembers is one tap away, and empty until it saves something.
  await page.getByRole('button', { name: 'What the AI remembers' }).click();
  await expect(page.getByText(/Nothing yet/)).toBeVisible();
});

/**
 * Spec 058: the coach's credits in Menu → AI this month (one bar, month and bought parts, the
 * assistant's allowance), the purchase sheet with the withdrawal consent, and the chat's wall.
 * The plan and billing are stubbed: the test server sells nothing.
 */
test('coach credits: the bar, buying more, and the wall when both coaches rest', async ({ page }) => {
  const ana = await account('Ana');
  const credits = { monthGrant: 400, monthLeft: 120, boughtLeft: 150, left: 270, nextExpiry: { on: '2027-12-10', credits: 150 }, reserve: { usedShare: 0.3, available: true }, resetsOn: '2027-01-01', canBuy: true };
  await page.route('**/api/ai/usage?*', (route) =>
    route.fulfill({ json: { tier: 'plus', month: '2026-12', resetsOn: '2027-01-01', photos: { used: 12, limit: 150 }, credits, onStandard: false, plan: { tier: 'plus', source: 'paddle', trialAvailable: false, trialDays: 7, offerTrialNow: false } } }),
  );
  await page.route('**/api/billing', (route) =>
    route.fulfill({
      json: {
        available: true,
        provider: 'paddle',
        paddle: { clientToken: 'test_token', sandbox: true },
        prices: { usd: 1199, eur: 1199 },
        yearPrices: {},
        subscription: { status: 'active', endsAtPeriodEnd: false, currency: 'usd', interval: 'month', until: '2027-01-01' },
        creditPacks: [
          { id: 'credits-150', credits: 150, priceCents: { usd: 499, eur: 499 } },
          { id: 'credits-350', credits: 350, priceCents: { usd: 1099, eur: 1099 } },
        ],
      },
    }),
  );
  await signIn(page, ana);
  await page.goto('/settings/ai-usage');
  await expect(page.getByRole('progressbar', { name: 'Coach credits left' })).toBeVisible();
  await expect(page.getByText('270', { exact: true })).toBeVisible();
  await snap(page, '09-ai-credits');
  await page.emulateMedia({ colorScheme: 'dark' });
  await snap(page, '09-ai-credits-dark');
  await page.emulateMedia({ colorScheme: 'light' });

  await page.getByRole('button', { name: 'Get more credits' }).click();
  const pack = page.getByRole('button', { name: /150 credits/ });
  await expect(pack).toBeDisabled();
  await page.getByRole('checkbox').check();
  await expect(pack).toBeEnabled();
  await snap(page, '09-ai-credits-buy');
  await page.emulateMedia({ colorScheme: 'dark' });
  await snap(page, '09-ai-credits-buy-dark');
  await page.emulateMedia({ colorScheme: 'light' });

  // The coach's header menu: the two coaches, then the credits and a way to buy more.
  await page.route('**/api/ai/chat?*', (route) =>
    route.fulfill({ json: { enabled: true, provider: 'anthropic', consented: true, messages: [], hasMore: false, memories: [], weeklyReview: { available: true, on: true }, coach: { picked: 'assistant', choosable: true } } }),
  );
  await page.goto('/messages/ai');
  await page.getByRole('button', { name: 'Choose the coach' }).click();
  await expect(page.getByRole('dialog', { name: 'Your coaches' }).getByText('270', { exact: true })).toBeVisible();
  await snap(page, '09-ai-coach-menu-credits');
  await page.emulateMedia({ colorScheme: 'dark' });
  await snap(page, '09-ai-coach-menu-credits-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  await page.getByRole('dialog', { name: 'Your coaches' }).getByRole('button', { name: 'Get more credits' }).click();
  await expect(page.getByRole('button', { name: /350 credits/ })).toBeVisible();
  await page.unroute('**/api/ai/chat?*');

  // Both coaches out: the chat says when they are back and offers more.
  await page.route('**/api/ai/chat?*', (route) =>
    route.fulfill({ json: { enabled: false, limitMessage: 'Both coaches are resting until 2027-01-01.', creditsOut: { resetsOn: '2027-01-01', canBuy: true }, provider: 'anthropic', consented: true, messages: [], hasMore: false, memories: [], weeklyReview: { available: true, on: true }, coach: { picked: 'assistant', choosable: true } } }),
  );
  await page.goto('/messages/ai');
  await expect(page.getByText(/Both coaches are resting until/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Get more credits' })).toBeVisible();
  await snap(page, '09-ai-credits-wall');
});

test('the coach did what it was asked: the card shows it done, with the food’s photo and Undo (LP-519)', async ({ page }) => {
  const ana = await account('Ana');
  const day = today();
  const done: AiChatMessage = {
    id: '6b00000000000000000000c1',
    role: 'assistant',
    text: 'Logged **one banana**, about 118 g, and a slice of bread.',
    coach: 'assistant',
    cards: [
      {
        id: 'card-9', kind: 'log', day, slot: 'lunch', status: 'logged', direct: true,
        items: [
          { ref: { kind: 'world', worldId: '6b00000000000000000000d1' }, name: 'Banana', amount: 118, unit: 'g', energyKcal: 105, proteinMg: 1300, look: { imageUrl: '/meal-tests/banana-oatmeal.jpg' } },
          { ref: { kind: 'world', worldId: '6b00000000000000000000d2' }, name: 'White bread with a very long name that does not fit', amount: 35, unit: 'g', energyKcal: 93, proteinMg: 3100, look: { macros: { proteinMg: 9000, carbMg: 49000, fatMg: 3000 } } },
        ],
      },
    ],
    createdAt: new Date().toISOString(),
  };
  await page.route('**/api/ai/chat?*', (route) => route.fulfill({ json: { enabled: true, provider: 'anthropic', consented: true, messages: [done], hasMore: false, memories: [], weeklyReview: { available: false, on: false }, coach: { picked: 'assistant', choosable: true } } }));
  await page.route('**/api/ai/chat/messages/*/cards/card-9/undo', (route) => route.fulfill({ json: { ...done, cards: [{ ...done.cards![0], status: 'dismissed', undone: true }] } }));
  await signIn(page, ana);
  await page.goto('/messages/ai');
  await expect(page.getByText('Logged', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Log', exact: true })).toHaveCount(0);
  // A long name is cut, never the amount beside it (LP-520).
  await expect(page.getByText('35 g', { exact: true })).toBeVisible();
  await snap(page, '09-ai-done');
  await page.emulateMedia({ colorScheme: 'dark' });
  await snap(page, '09-ai-done-dark');
  await page.getByRole('button', { name: 'Undo' }).click();
  await expect(page.getByText('Undone')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Undo' })).toHaveCount(0);
});

test('LP-558: a message being answered is still there after a look at another screen', async ({ page }) => {
  const ana = await account('Ana');
  const at = new Date().toISOString();
  const view = { enabled: true, provider: 'anthropic', consented: true, messages: [] as AiChatMessage[], hasMore: false, memories: [], weeklyReview: { available: false, on: false }, coach: { picked: 'assistant', choosable: true } };
  let answering: object | undefined;
  await page.route('**/api/ai/chat?*', (route) => route.fulfill({ json: { ...view, ...(answering ? { answering } : {}) } }));
  await page.route('**/api/ai/chat/progress', (route) => route.fulfill({ json: { steps: ['Looking up burger'] } }));
  let release = () => undefined as void;
  let held = new Promise<void>((resolve) => (release = resolve));
  let fail = false;
  await page.route('**/api/ai/chat/messages?*', async (route) => {
    const { text, requestId } = route.request().postDataJSON() as { text: string; requestId: string };
    answering = { requestId, text, photos: 0 };
    await held;
    answering = undefined;
    if (fail) return route.fulfill({ status: 503, json: { code: 'AI_CHAT_FAILED', message: 'The AI is busy.' } });
    const answer: AiChatMessage[] = [{ id: '6b00000000000000000000d1', role: 'user', text, createdAt: at }, { id: '6b00000000000000000000d2', role: 'assistant', text: 'A burger is about 500 kcal.', createdAt: at }];
    view.messages = answer;
    return route.fulfill({ json: { messages: answer } });
  });
  // Moving inside the app, as a tap does: the page is not loaded again.
  const away = async () => {
    await page.getByRole('link', { name: 'Back to messages' }).click();
    await expect(page).toHaveURL(/\/messages$/);
  };
  const back = async () => {
    await page.getByRole('link', { name: /coach/i }).first().click();
    await expect(page).toHaveURL(/\/messages\/ai$/);
  };
  await signIn(page, ana);
  await page.goto('/messages/ai');
  const box = page.getByRole('textbox', { name: 'Message' });
  await box.fill('I ate a burger');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('I ate a burger')).toBeVisible();
  await away();
  await back();
  await expect(page.getByText('I ate a burger')).toBeVisible();
  await expect(page.getByText('Looking up burger')).toBeVisible();
  await snap(page, '09-ai-still-sending');
  await page.emulateMedia({ colorScheme: 'dark' });
  await snap(page, '09-ai-still-sending-dark');
  await page.emulateMedia({ colorScheme: 'light' });
  // The answer appears on its own, once, and so does the message.
  release();
  await expect(page.getByText('A burger is about 500 kcal.')).toBeVisible();
  await expect(page.getByText('I ate a burger')).toHaveCount(1);
  await expect(page.getByText('Thinking…')).toBeHidden();

  // The app was closed meanwhile: the server says what it is answering, and the answer comes in.
  answering = { requestId: '00000000-0000-4000-8000-000000000001', text: 'And fries?', photos: 0 };
  await page.reload();
  await expect(page.getByText('And fries?')).toBeVisible();
  view.messages = [...view.messages, { id: '6b00000000000000000000d3', role: 'user', text: 'And fries?', createdAt: at }, { id: '6b00000000000000000000d4', role: 'assistant', text: 'Fries are about 300 kcal.', createdAt: at }];
  answering = undefined;
  await expect(page.getByText('Fries are about 300 kcal.')).toBeVisible();
  await expect(page.getByText('And fries?')).toHaveCount(1);

  // One that fails while the person is elsewhere says so, with the words to send again.
  fail = true;
  held = new Promise<void>((resolve) => (release = resolve));
  await box.fill('And a shake?');
  await page.getByRole('button', { name: 'Send' }).click();
  await expect(page.getByText('And a shake?')).toBeVisible();
  await away();
  release();
  await page.waitForTimeout(500);
  await back();
  await expect(page.getByRole('button', { name: /And a shake\? The AI is busy\. Tap to try again\./ })).toBeVisible();
});

test('the coach sets a plan’s days and next workout, and asks before it looks at progress photos (LP-521)', async ({ page }) => {
  const ana = await account('Ana');
  const exercises = [
    {
      exerciseId: '6b00000000000000000000e1',
      name: 'Lat pulldown',
      targets: [{ type: 'working' as const, reps: 8, repsMax: 12 }],
      // LP-522
      alternatives: [{ exerciseId: '6b00000000000000000000e2', name: 'Single-arm half-kneeling cable pulldown with a long name' }, { exerciseId: '6b00000000000000000000e3', name: 'Pull-up', targets: [{ type: 'working' as const, reps: 6 }] }],
      rotation: 'rotate' as const,
    },
  ];
  const answer: AiChatMessage = {
    id: '6b00000000000000000000c2',
    role: 'assistant',
    text: 'The plan is ready to save. Tap **Allow** and I will look at your photos.',
    coach: 'head',
    cards: [
      { id: 'card-10', kind: 'trainingPlan', status: 'proposed', replaces: { id: '6b00000000000000000000f1', name: 'Upper Focus' }, changes: 'Days and next workout', plan: { name: 'CURRENT: Upper Focus', trainingDays: [2, 4, 6, 7], next: 1, workouts: [{ name: 'Push', exercises }, { name: 'Pull (2)', exercises }] } },
      { id: 'card-11', kind: 'progressAccess', provider: 'anthropic', status: 'proposed' },
    ],
    createdAt: new Date().toISOString(),
  };
  const sent: string[] = [];
  let allowed = false;
  await page.route('**/api/ai/chat?*', (route) => route.fulfill({ json: { enabled: true, provider: 'anthropic', consented: true, messages: [answer], hasMore: false, memories: [], ...(allowed ? { progressPhotos: true } : {}), weeklyReview: { available: false, on: false }, coach: { picked: 'assistant', choosable: true } } }));
  await page.route('**/api/ai/chat/messages/*/cards/card-11/log', (route) => {
    allowed = true;
    answer.cards![1] = { id: 'card-11', kind: 'progressAccess', provider: 'anthropic', status: 'logged' };
    return route.fulfill({ json: answer });
  });
  await page.route('**/api/ai/chat/messages?*', (route) => {
    const text = (route.request().postDataJSON() as { text: string }).text;
    sent.push(text);
    const at = new Date().toISOString();
    return route.fulfill({ json: { messages: [{ id: '6b00000000000000000000c3', role: 'user', text, createdAt: at }, { id: '6b00000000000000000000c4', role: 'assistant', text: 'Your chest looks fuller.', createdAt: at }] } });
  });
  await signIn(page, ana);
  await page.goto('/messages/ai');
  await expect(page.getByText('Trains Tue, Thu, Sat, Sun · Next: Pull (2)')).toBeVisible();
  await expect(page.getByText('Takes turns with')).toHaveCount(2);
  // The permission is its own tap, never part of a batch.
  await expect(page.getByRole('button', { name: /Apply all/ })).toHaveCount(0);
  await snap(page, '09-ai-progress-access');
  await page.emulateMedia({ colorScheme: 'dark' });
  await snap(page, '09-ai-progress-access-dark');
  await page.getByRole('button', { name: 'Allow', exact: true }).click();
  // Allowed: the coach carries on by itself.
  await expect(page.getByText('Your chest looks fuller.')).toBeVisible();
  expect(sent).toEqual(['You can look at my progress photos now.']);
  await expect(page.getByText('Allowed', { exact: true })).toBeVisible();
});
