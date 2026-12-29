/**
 * LP-519: what the person clearly asked for is done with the answer, through the real API and
 * Mongo, and Undo takes it back exactly. The provider is stubbed; its tools run for real.
 */
import { randomUUID } from 'node:crypto';
import type { AiChatMessage, AiChatSendResult, AiChatView, AiFoodCard, AiLogCard } from '@life-portal/shared-types';
import { CONFIG } from '../apps/api/src/config/configuration';
import { AiChatService } from '../apps/api/src/ai/ai-chat';
import { NutritionService } from '../apps/api/src/nutrition/nutrition.service';
import type { ChatProvider, ChatTurn } from '../apps/api/src/ai/chat-providers';
import { startApi, type TestApi } from './harness';

const TODAY = new Date().toISOString().slice(0, 10);
let api: TestApi;
let ana: Awaited<ReturnType<TestApi['account']>>;
let oats: string;
const turns: ChatTurn[] = [];
type Execute = (name: string, input: unknown) => Promise<string>;
let script: (execute: Execute) => Promise<string>;

beforeAll(async () => {
  api = await startApi();
  Object.assign(api.app.get(CONFIG), { anthropicApiKey: 'test-key', openaiApiKey: 'test-key' });
  for (const name of ['anthropic', 'openai'] as const) {
    const provider = api.app.get(AiChatService).provider(name) as ChatProvider & { available: boolean };
    Object.defineProperty(provider, 'available', { value: true, configurable: true });
    provider.turn = async (_model, turn, execute) => {
      turns.push(turn);
      return { text: await script(execute), usage: { inputTokens: 100, outputTokens: 10, costMicros: 10 } };
    };
  }
  ana = await api.account('ana');
  oats = (await api.call<{ id: string }>(ana, 'POST', '/nutrition/foods', { name: 'Direct oats', unit: 'g', servingSize: 40, entryMode: 'per_100', energyKcal: 380, proteinMg: 13000, fatMg: 7000, carbMg: 60000 })).body.id;
  const view = (await api.call<AiChatView>(ana, 'GET', `/ai/chat?today=${TODAY}`)).body;
  await api.call(ana, 'POST', '/ai/chat/consent', { provider: view.provider });
  // Plus, so the free daily messages do not run out.
  await api.db.collection('entitlements').updateOne({ userId: ana.id }, { $set: { userId: ana.id, plus: { source: 'comp', active: true } } }, { upsert: true });
});
afterAll(() => api.close());

const say = async (text: string) => {
  const sent = await api.call<AiChatSendResult>(ana, 'POST', `/ai/chat/messages?today=${TODAY}`, { text });
  expect(sent.status).toBe(200);
  return sent.body.messages[1];
};
const undo = (message: AiChatMessage, index = 0) => api.call<AiChatMessage>(ana, 'POST', `/ai/chat/messages/${message.id}/cards/${message.cards![index].id}/undo`);
const entries = async () => (await api.call<{ id: string; foodId: string; amount: number; slot: string; facts: { energyKcalPer100: number } }[]>(ana, 'GET', `/nutrition/entries?day=${TODAY}`)).body;
const log = (amount: number, decided: boolean) => async (execute: Execute) => execute('propose_log', { day: TODAY, slot: 'breakfast', items: [{ ref: `own:${oats}`, amount }], decided });

describe('the coach does what was decided (LP-519)', () => {
  it('logs at once, shows how the food looks, and undoes once', async () => {
    script = log(60, true);
    const reply = await say('Log 60 g of oats');
    expect(reply.text).toContain('Done with your answer');
    expect(reply.cards![0]).toMatchObject({ status: 'logged', direct: true, items: [{ name: 'Direct oats', look: { macros: { carbMg: 60000 } } }] });
    expect(await entries()).toMatchObject([{ amount: 60 }]);
    // Logging it again by hand does nothing: the card is claimed.
    await api.call(ana, 'POST', `/ai/chat/messages/${reply.id}/cards/${reply.cards![0].id}/log`);
    expect(await entries()).toHaveLength(1);
    // Nobody else can undo it.
    const bo = await api.account('bo');
    expect((await api.call(bo, 'POST', `/ai/chat/messages/${reply.id}/cards/${reply.cards![0].id}/undo`)).status).toBe(404);
    expect(await entries()).toHaveLength(1);

    expect((await undo(reply)).body.cards![0]).toMatchObject({ status: 'dismissed', undone: true });
    expect((await undo(reply)).status).toBe(200);
    expect(await entries()).toHaveLength(0);
    script = async () => 'ok';
    await say('Hi');
    expect(turns.at(-1)!.history.some((each) => each.text.includes('the person tapped Undo'))).toBe(true);
  });

  it('LP-561: logs on today unless the person names another day, whatever day earlier cards were for', async () => {
    const yesterday = new Date(Date.parse(TODAY) - 86_400_000).toISOString().slice(0, 10);
    const on = (day: string, otherDayWords?: string) => async (execute: Execute) => execute('propose_log', { day, otherDayWords, slot: 'lunch', items: [{ ref: `own:${oats}`, amount: 45 }], decided: true });
    script = on(yesterday, 'yesterday');
    const first = await say('Log 45 g of oats for lunch yesterday');
    expect(first.cards![0]).toMatchObject({ status: 'logged', day: yesterday });
    // That was a day ago; the model copies its day and has no words for it.
    await api.db.collection('ai_chat_messages').updateMany({ userId: ana.id }, [{ $set: { createdAt: { $subtract: ['$createdAt', 86_400_000] } } }]);
    let answer = '';
    script = async (execute) => (answer = await on(yesterday, 'Log as lunch')(execute));
    const reply = await say('Log as lunch');
    expect(reply.cards![0]).toMatchObject({ status: 'logged', day: TODAY, slot: 'lunch' });
    expect(answer).toContain(`It is for today, ${TODAY}`);
    // Old words name no day for a new meal; the old message says when it was sent.
    script = on(yesterday, 'yesterday');
    const later = await say('And the same again');
    expect(later.cards![0]).toMatchObject({ day: TODAY });
    expect(turns.at(-1)!.history.find((each) => each.text.includes('for lunch yesterday'))!.text).toMatch(new RegExp(`^\\[sent on ${yesterday}\\] `));
    for (const done of [first, reply, later]) await undo(done);
  });

  it('LP-558: a chat opened again shows the message being answered, and a repeated send is answered once', async () => {
    const before = (await entries()).length;
    const requestId = randomUUID();
    let release = () => undefined as void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let started = 0;
    script = async (execute) => {
      started += 1;
      await held;
      return log(33, true)(execute);
    };
    const send = () => api.call<AiChatSendResult>(ana, 'POST', `/ai/chat/messages?today=${TODAY}`, { text: 'Log 33 g of oats', requestId });
    const view = async () => (await api.call<AiChatView>(ana, 'GET', `/ai/chat?today=${TODAY}`)).body;
    const first = send();
    for (let i = 0; i < 100 && !started; i += 1) await new Promise((resolve) => setTimeout(resolve, 20));
    expect(await view()).toMatchObject({ answering: { requestId, text: 'Log 33 g of oats', photos: 0 } });
    // The phone lost the connection and sends it again while the answer is being written.
    const again = send();
    release();
    const [one, two] = await Promise.all([first, again]);
    expect([one.status, two.status]).toEqual([200, 200]);
    expect(two.body.messages.map((each) => each.id)).toEqual(one.body.messages.map((each) => each.id));
    // And once more, after it was saved.
    expect((await send()).body.messages.map((each) => each.id)).toEqual(one.body.messages.map((each) => each.id));
    expect(started).toBe(1);
    expect(await entries()).toHaveLength(before + 1);
    const after = await view();
    expect(after.answering).toBeUndefined();
    expect(after.messages.filter((each) => each.text === 'Log 33 g of oats')).toHaveLength(1);
    await undo(one.body.messages[1]);

    // One that failed left nothing behind, so the same send is answered afresh.
    const failing = randomUUID();
    script = async () => {
      throw new Error('The provider is down.');
    };
    const retry = () => api.call<AiChatSendResult>(ana, 'POST', `/ai/chat/messages?today=${TODAY}`, { text: 'Hello again', requestId: failing });
    expect((await retry()).status).toBe(503);
    expect((await view()).answering).toBeUndefined();
    script = async () => 'Hello';
    expect((await retry()).status).toBe(200);
  });

  it('waits for a tap while they are considering, and a decided log answers the waiting card', async () => {
    script = log(50, false);
    const asked = await say('Should I have oats?');
    expect(asked.cards![0]).toMatchObject({ status: 'proposed' });
    expect((asked.cards![0] as AiLogCard).direct).toBeUndefined();
    expect(await entries()).toHaveLength(0);
    // A card nobody decided on has nothing to undo.
    expect((await undo(asked)).body.cards![0].status).toBe('proposed');
    script = log(50, true);
    await say('Yes, log it');
    expect(await entries()).toHaveLength(1);
    await api.call(ana, 'POST', `/ai/chat/messages/${asked.id}/cards/${asked.cards![0].id}/log`);
    expect(await entries()).toHaveLength(1);
  });

  it('corrects and deletes a logged meal, and Undo puts back the same meal with its frozen facts', async () => {
    const [entry] = await entries();
    script = async (execute) => execute('propose_meal_change', { entry: `entry:${entry.id}`, amount: 90, decided: true });
    const changed = await say('It was 90 g');
    expect(await entries()).toMatchObject([{ id: entry.id, amount: 90 }]);
    await undo(changed);
    expect(await entries()).toMatchObject([{ id: entry.id, amount: 50 }]);

    script = async (execute) => execute('propose_meal_change', { entry: `entry:${entry.id}`, remove: true, decided: true });
    const removed = await say('Delete it');
    expect(await entries()).toHaveLength(0);
    // The food is corrected meanwhile: the meal put back keeps the numbers it was logged with.
    expect((await api.call(ana, 'PATCH', `/nutrition/foods/${oats}`, { energyKcal: 300 })).status).toBeLessThan(300);
    expect(JSON.stringify(removed)).not.toContain('"before"');
    expect((await undo(removed)).status).toBe(200);
    expect(await entries()).toMatchObject([{ id: entry.id, amount: 50, facts: { energyKcalPer100: 380 } }]);

    // Changed by hand since: the person's own change stands.
    script = async (execute) => execute('propose_meal_change', { entry: `entry:${entry.id}`, amount: 70, decided: true });
    const again = await say('Make it 70');
    await api.call(ana, 'PATCH', `/nutrition/entries/${entry.id}`, { amount: 75 });
    expect((await undo(again)).status).toBe(409);
    expect(await entries()).toMatchObject([{ amount: 75 }]);
  });

  it('records a weigh-in keeping the day’s body fat, and undoes to what was there', async () => {
    expect((await api.call(ana, 'PUT', '/nutrition/weigh-ins', { day: TODAY, weightGrams: 82000, bodyFatPct: 0.2 })).body).toMatchObject({ weightGrams: 82000 });
    const now = async () => (await api.db.collection('weigh_ins').findOne({ userId: ana.id, day: TODAY })) as unknown as { weightGrams: number; bodyFatPct?: number } | null;
    expect(await now()).toMatchObject({ weightGrams: 82000 });
    script = async (execute) => execute('propose_weigh_in', { day: TODAY, weightKg: 81.4, decided: true });
    const reply = await say('I weigh 81.4');
    expect(await now()).toMatchObject({ weightGrams: 81400, bodyFatPct: 0.2 });
    await undo(reply);
    expect(await now()).toMatchObject({ weightGrams: 82000, bodyFatPct: 0.2 });
  });

  it('adds and logs a new food, and Undo takes both away', async () => {
    const before = (await entries()).length;
    script = async (execute) => execute('propose_food', { name: 'Granny pie', brand: '', unit: 'g', energyKcal: 250, proteinG: 5, carbG: 35, fatG: 10, sugarG: -1, satFatG: -1, fibreG: -1, saltG: -1, servingSize: 0, source: 'estimate', logAmount: 120, day: TODAY, slot: 'snack', decided: true });
    const reply = await say('I had a piece of granny’s pie');
    expect(reply.cards![0]).toMatchObject({ status: 'logged', direct: true });
    expect(await entries()).toHaveLength(before + 1);
    await undo(reply);
    expect(await entries()).toHaveLength(before);
    expect(await api.db.collection('foods').countDocuments({ userId: ana.id, name: 'Granny pie' })).toBe(0);
  });

  it('questions numbers read from the wrong rows and a made-up weight, then puts food and amount right in one go, with Undo (LP-551)', async () => {
    const before = await entries();
    const said: string[] = [];
    const burger = { name: 'Test burger', brand: '', unit: 'g', printed: 'ცხიმი 7.8 g / 18 g; ცილა 12 g / 28 g', energyKcal: 224, proteinG: 12, carbG: 26, fatG: 7.8, sugarG: 2.7, satFatG: 2, fibreG: -1, saltG: 1.4, portionKcal: 527, servingSize: 235, source: 'label', reread: false, logAmount: 235, day: TODAY, slot: 'lunch', decided: true };
    script = async (execute) => {
      said.push(await execute('propose_food', { ...burger, proteinG: 7.8, fatG: 12 }));
      said.push(await execute('propose_food', { ...burger, servingSize: 200, logAmount: 200 }));
      // It insists (reread): the calories decide, and the coach says so.
      said.push(await execute('propose_food', { ...burger, proteinG: 7.8, fatG: 12, name: 'Insisted burger', reread: true }));
      return 'Please check protein and fat.';
    };
    const doubted = await say('Log this burger');
    expect(doubted.cards![0]).toMatchObject({ status: 'logged', food: { per100: { proteinMg: 12_000, fatMg: 7_800 } } });
    expect(said[2]).toMatch(/protein and fat were put the other way round/);
    await undo(doubted);
    script = async (execute) => execute('propose_food', { ...burger, printed: '', source: 'estimate', proteinG: 7.8, fatG: 12, servingSize: 200, logAmount: 200 });
    const logged = await say('Log it anyway');
    expect(said[0]).toMatch(/No card was made: .*protein and fat change places/);
    expect(said[1]).toMatch(/No card was made: .*about 235 g, not 200/);
    const card = logged.cards![0] as AiFoodCard;
    expect(card).toMatchObject({ status: 'logged', log: { amount: 200 } });
    const wrong = (await entries()).find((each) => each.foodId === card.foodId)!;

    script = async (execute) => execute('propose_food_change', { ref: `own:${card.foodId}`, printed: burger.printed, proteinG: 12, fatG: 7.8, fibreG: 1, servingSizeG: 235, relogDay: TODAY, relogAmount: 235, decided: true });
    const fixed = await say('You got it completely wrong');
    expect(fixed.cards![0]).toMatchObject({ kind: 'foodEdit', status: 'logged', direct: true, relog: { amount: 235, amountBefore: 200 } });
    expect(JSON.stringify(fixed)).not.toContain('proteinMgPer100');
    const food = () => api.db.collection('foods').findOne({ userId: ana.id, name: 'Test burger' });
    expect(await food()).toMatchObject({ proteinMgPer100: 12_000, fatMgPer100: 7_800, fibreMgPer100: 1_000, servingSize: 235 });
    const right = (await entries()).filter((each) => each.foodId === card.foodId);
    expect(right).toMatchObject([{ amount: 235, slot: 'lunch', facts: { proteinMgPer100: 12_000, fatMgPer100: 7_800 } }]);

    // Changed by hand since: Undo leaves everything alone.
    await api.call(ana, 'PATCH', `/nutrition/entries/${right[0].id}`, { amount: 240 });
    expect((await undo(fixed)).status).toBe(409);
    await api.call(ana, 'PATCH', `/nutrition/entries/${right[0].id}`, { amount: 235 });
    expect((await undo(fixed)).body.cards![0]).toMatchObject({ status: 'dismissed', undone: true });
    const back = await food();
    expect(back).toMatchObject({ proteinMgPer100: 7_800, fatMgPer100: 12_000, servingSize: 200 });
    expect(back!['fibreMgPer100']).toBeUndefined();
    expect((await entries()).filter((each) => each.foodId === card.foodId)).toMatchObject([{ id: wrong.id, amount: 200, facts: { proteinMgPer100: 7_800 } }]);
    await undo(logged);
    expect(await entries()).toHaveLength(before.length);

    // Only a portion's numbers printed, called per 100 and in kilojoules, as a small model does: the app converts them, and a corrected weight keeps them.
    script = async (execute) => {
      said.push(await execute('propose_food', { ...burger, name: 'Portion burger', basis: 'per100', energyKcal: 2216, proteinG: 28, carbG: 62, fatG: 18, sugarG: 6.4, satFatG: 4.8, fibreG: 0.4, saltG: 3.4, portionKcal: 527, servingSize: 200, logAmount: 200 }));
      return 'Logged; 200 g is my guess.';
    };
    const portion = (await say('Log this one')).cards![0] as AiFoodCard;
    expect(said.at(-1)).toContain('say it is your guess');
    expect(portion).toMatchObject({ status: 'logged', food: { servingSize: 200, per100: { energyKcal: 264, proteinMg: 14_000, carbMg: 31_000, fatMg: 9_000 } }, log: { amount: 200, energyKcal: 528, proteinMg: 28_000 } });
    // The model's instincts here, changing the amount and then only the serving, are both put right.
    const eaten = (await entries()).find((each) => each.foodId === portion.foodId)!;
    script = async (execute) => {
      said.push(await execute('propose_meal_change', { entry: `entry:${eaten.id}`, amount: 235, decided: true }));
      await execute('propose_food_change', { ref: `own:${portion.foodId}`, servingSizeG: 235, decided: true });
      said.push(await execute('propose_meal_change', { entry: `entry:${eaten.id}`, amount: 235, decided: true }));
      return 'Corrected.';
    };
    expect((await say('It weighs 235 g')).cards).toHaveLength(1);
    expect(said.at(-2)).toMatch(/No card was made: .*servingSizeG 235/);
    expect(said.at(-1)).toMatch(/already corrects this meal/);
    expect((await entries()).find((each) => each.foodId === portion.foodId)).toMatchObject({ amount: 235, facts: { energyKcalPer100: 225, proteinMgPer100: 11_915 } });

    // Deleting a food always waits for a tap.
    script = async (execute) => execute('propose_food_change', { ref: `own:${oats}`, remove: true, decided: true });
    expect((await say('Delete the oats food')).cards![0].status).toBe('proposed');
  });

  it('never does a plan or target by itself, and a failed write leaves a card to tap', async () => {
    script = async (execute) => execute('propose_targets', { energyKcal: 2100, proteinG: 0, fatG: 0, carbG: 0, targetWeightKg: 0, decided: true });
    expect((await say('Set my target to 2,100 kcal')).cards![0].status).toBe('proposed');

    const spy = jest.spyOn(api.app.get(NutritionService), 'createEntry').mockRejectedValueOnce(new Error('down'));
    const before = (await entries()).length;
    script = log(33, true);
    const reply = await say('Log 33 g of oats');
    spy.mockRestore();
    expect(reply.cards![0].status).toBe('proposed');
    expect(reply.text).toContain('Tap the button on the card');
    expect(await entries()).toHaveLength(before);
  });

  it('asks the model again when it was told to log and only talked', async () => {
    let calls = 0;
    script = async (execute) => {
      calls += 1;
      if (calls === 1) return 'How big was it? Tell me the grams.';
      await log(45, true)(execute);
      return 'Logged 45 g of oats.';
    };
    const reply = await say('Log some oats');
    expect(calls).toBe(2);
    expect(reply.text).toBe('Logged 45 g of oats.');
    expect(reply.cards![0].status).toBe('logged');
  });
});
