/**
 * LP-54: the AI chat through the real API and Mongo. The provider is stubbed, but its tools run
 * for real: it searches the person's foods, proposes a card, remembers a fact, and reads the day.
 * Nothing is logged until the person taps Log, and a card logs once.
 */
import type { AiChatMessage, AiChatSendResult, AiChatView, AiLogCard, AiSettingsView, MealGuess, MealGuessStatus, MealScan } from '@life-portal/shared-types';
import { MealGuessService, type MealGuesser } from '../apps/api/src/nutrition/meal-guess';
import { MealScansService } from '../apps/api/src/nutrition/meal-scans';
import { StorageService } from '../apps/api/src/storage/storage.module';
import { CONFIG } from '../apps/api/src/config/configuration';
import { AiChatService, LOOKUP_LIMIT, PASS_ON_TOOL } from '../apps/api/src/ai/ai-chat';
import type { ChatProvider, ChatTurn } from '../apps/api/src/ai/chat-providers';
import { startApi, type TestApi } from './harness';

let api: TestApi;
const turns: ChatTurn[] = [];
/** LP-516: the assistant coach passes the next messages on, when it may. */
let passOn = false;
let script: (execute: (name: string, input: unknown) => Promise<string>) => Promise<string>;

beforeAll(async () => {
  api = await startApi();
  Object.assign(api.app.get(CONFIG), { anthropicApiKey: 'test-key', openaiApiKey: 'test-key' });
  for (const name of ['anthropic', 'openai'] as const) {
    const provider = api.app.get(AiChatService).provider(name) as ChatProvider & { available: boolean };
    Object.defineProperty(provider, 'available', { value: true, configurable: true });
    provider.turn = async (_model, turn, execute) => {
      turns.push(turn);
      if (passOn && turn.endsTurn) return { text: '', ended: true as const, usage: { inputTokens: 900, outputTokens: 10, costMicros: 20 } };
      return { text: await script(execute), usage: { inputTokens: 2500, outputTokens: 120, costMicros: 310 } };
    };
  }
});
afterAll(() => api?.close());

const settle = () => new Promise((resolve) => setTimeout(resolve, 150));
const TODAY = '2026-12-07';
function jpeg(width = 640, height = 480): string {
  const sof = [0xff, 0xc0, 0x00, 0x0b, 0x08, height >> 8, height & 0xff, width >> 8, width & 0xff, 0x01, 0x01, 0x11, 0x00];
  return Buffer.from([0xff, 0xd8, ...sof, 0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x00, 0xff, 0xd9]).toString('base64');
}

describe('the AI chat', () => {
  it('needs consent, proposes a card from the person’s own foods, remembers, and logs only on a tap', async () => {
    const ana = await api.account('ana');
    const oats = (await api.call<{ id: string }>(ana, 'POST', '/nutrition/foods', { name: 'Chat oats', unit: 'g', servingSize: 40, entryMode: 'per_100', energyKcal: 380, proteinMg: 13000, fatMg: 7000, carbMg: 60000 })).body.id;

    const first = (await api.call<AiChatView>(ana, 'GET', `/ai/chat?today=${TODAY}`)).body;
    expect(first).toMatchObject({ enabled: true, consented: false, messages: [], memories: [] });
    script = async () => 'hello';
    const refused = await api.call<{ code: string }>(ana, 'POST', `/ai/chat/messages?today=${TODAY}`, { text: 'Hi' });
    expect(refused.status).toBe(403);
    expect(refused.body.code).toBe('CONSENT_REQUIRED');

    expect((await api.call(ana, 'POST', '/ai/chat/consent', { provider: first.provider })).status).toBe(204);
    const seen: string[] = [];
    script = async (execute) => {
      const found = await execute('search_foods', { query: 'chat oats' });
      seen.push(found);
      const ref = /own:[0-9a-f]{24}/.exec(found)![0];
      seen.push(await execute('propose_log', { day: TODAY, slot: 'breakfast', items: [{ ref, amount: 60 }, { ref: 'own:000000000000000000000000', amount: 10 }] }));
      seen.push(await execute('remember', { fact: '  Has oats most mornings ' }));
      seen.push(await execute('get_day', { day: '2027-01-01' }));
      return 'A card is ready for your oats.';
    };
    const sent = (await api.call<AiChatSendResult>(ana, 'POST', `/ai/chat/messages?today=${TODAY}`, { text: 'Log 60 g of my oats for breakfast' })).body;
    expect(seen[0]).toContain('Chat oats');
    expect(seen[1]).toContain('Nothing is saved until the person taps Log');
    expect(seen[1]).toContain('not one of the person');
    expect(seen[3]).toContain('Only days');
    const [mine, reply] = sent.messages;
    expect(mine).toMatchObject({ role: 'user', text: 'Log 60 g of my oats for breakfast' });
    expect(reply.cards).toHaveLength(1);
    expect(reply.cards![0]).toMatchObject({ day: TODAY, slot: 'breakfast', status: 'proposed', items: [{ name: 'Chat oats', amount: 60, energyKcal: 228, proteinMg: 7800, ref: { kind: 'own', foodId: oats } }] });
    // The context carried the person's day and nothing of anyone else's.
    expect(turns.at(-1)!.context).toContain(`Today is ${TODAY}`);
    expect(turns.at(-1)!.history.at(-1)).toEqual({ role: 'user', text: 'Log 60 g of my oats for breakfast' });

    // Nothing logged yet.
    const entries = async () => (await api.call<unknown[]>(ana, 'GET', `/nutrition/entries?day=${TODAY}`)).body;
    expect(await entries()).toHaveLength(0);

    // Someone else cannot log Ana's card.
    const bo = await api.account('bo');
    expect((await api.call(bo, 'POST', `/ai/chat/messages/${reply.id}/cards/${reply.cards![0].id}/log`)).status).toBe(404);
    const logged = (await api.call<AiChatMessage>(ana, 'POST', `/ai/chat/messages/${reply.id}/cards/${reply.cards![0].id}/log`)).body;
    expect(logged.cards![0].status).toBe('logged');
    await api.call(ana, 'POST', `/ai/chat/messages/${reply.id}/cards/${reply.cards![0].id}/log`);
    expect(await entries()).toHaveLength(1);

    // The next turn sees the card's outcome and the remembered fact.
    script = async (execute) => execute('get_day', { day: TODAY });
    const second = (await api.call<AiChatSendResult>(ana, 'POST', `/ai/chat/messages?today=${TODAY}`, { text: 'How am I doing?' })).body;
    expect(second.messages[1].text).toContain('Chat oats 60 g');
    // LP-322: in words, with the entry the Log made, so a correction can point at it.
    const [oatsEntry] = (await api.call<{ id: string }[]>(ana, 'GET', `/nutrition/entries?day=${TODAY}`)).body;
    expect(turns.at(-1)!.history.some((entry) => entry.text.includes('[log card for breakfast') && entry.text.includes(`the person tapped Log: it is in their diary as entry:${oatsEntry.id}]`))).toBe(true);
    expect(turns.at(-1)!.context).toContain('Has oats most mornings');

    await settle();
    const usage = await api.db.collection('ai_usage').findOne({ userId: ana.id, month: '2026-12' });
    expect(usage).toMatchObject({ chatMessages: 2, chatTokens: 5240, chatCostMicros: 620, headCostMicros: 0, assistantCostMicros: 620 });

    const view = (await api.call<AiChatView>(ana, 'GET', `/ai/chat?today=${TODAY}`)).body;
    expect(view.messages).toHaveLength(4);
    expect(view.memories).toEqual([expect.objectContaining({ text: 'Has oats most mornings' })]);
    expect((await api.call(ana, 'DELETE', `/ai/chat/memories/${view.memories[0].id}`)).status).toBe(204);
    expect((await api.call(ana, 'DELETE', '/ai/chat')).status).toBe(204);
    expect((await api.call<AiChatView>(ana, 'GET', `/ai/chat?today=${TODAY}`)).body).toMatchObject({ messages: [], memories: [], consented: true });
  });

  it('stops at the tier’s daily messages and says so', async () => {
    const cy = await api.account('cy');
    const view = (await api.call<AiChatView>(cy, 'GET', `/ai/chat?today=${TODAY}`)).body;
    await api.call(cy, 'POST', '/ai/chat/consent', { provider: view.provider });
    script = async () => 'ok';
    for (let index = 0; index < 5; index += 1) expect((await api.call(cy, 'POST', `/ai/chat/messages?today=${TODAY}`, { text: `Message ${index}` })).status).toBe(200);
    await settle();
    const over = await api.call<{ code: string }>(cy, 'POST', `/ai/chat/messages?today=${TODAY}`, { text: 'One more' });
    expect(over.status).toBe(403);
    expect(over.body.code).toBe('AI_DAY_LIMIT');
    // LP-124: on Free, the message mentions Plus and the coach offers it.
    const stopped = (await api.call<AiChatView>(cy, 'GET', `/ai/chat?today=${TODAY}`)).body;
    expect(stopped).toMatchObject({ enabled: false, offerPlus: true });
    expect(stopped.limitMessage).toMatch(/Plus/);
    // On Plus at its own limit: the plain message, no offer.
    await api.db.collection('entitlements').updateOne({ userId: cy.id }, { $set: { userId: cy.id, plus: { source: 'comp', active: true } } }, { upsert: true });
    await api.db.collection('ai_day_counts').updateMany({ userId: cy.id }, { $set: { chatMessages: 100_000 } });
    const plus = (await api.call<AiChatView>(cy, 'GET', `/ai/chat?today=${TODAY}`)).body;
    expect(plus.enabled).toBe(false);
    expect(plus.offerPlus).toBeUndefined();
    expect(plus.limitMessage).not.toMatch(/Plus/);
  });

  it('caps lookups per answer but never a card, and meters weighted tokens (spec 058)', async () => {
    const dee = await api.account('dee');
    const view = (await api.call<AiChatView>(dee, 'GET', `/ai/chat?today=${TODAY}`)).body;
    await api.call(dee, 'POST', '/ai/chat/consent', { provider: view.provider });
    const answers: string[] = [];
    script = async (execute) => {
      for (let index = 0; index < 12; index += 1) answers.push(await execute('get_day', { day: TODAY }));
      answers.push(await execute('propose_log', { day: TODAY, slot: 'lunch', items: [] }));
      return 'ok';
    };
    const anthropic = api.app.get(AiChatService).provider('anthropic') as ChatProvider;
    const openai = api.app.get(AiChatService).provider('openai') as ChatProvider;
    const stubs = [anthropic.turn, openai.turn];
    for (const provider of [anthropic, openai]) {
      provider.turn = async (_model, turn, execute) => {
        turns.push(turn);
        return { text: await script(execute), usage: { inputTokens: 20_000, outputTokens: 100, costMicros: 900, meteredTokens: 4000 } };
      };
    }
    try {
      expect((await api.call(dee, 'POST', `/ai/chat/messages?today=${TODAY}`, { text: 'Check my whole month' })).status).toBe(200);
    } finally {
      [anthropic.turn, openai.turn] = stubs;
    }
    expect(answers.slice(0, 10).every((answer) => answer !== LOOKUP_LIMIT)).toBe(true);
    expect(answers.slice(10, 12)).toEqual([LOOKUP_LIMIT, LOOKUP_LIMIT]);
    expect(answers[12]).not.toBe(LOOKUP_LIMIT);
    await settle();
    // The meter counts the price-weighted tokens, not every cached one in full.
    expect(await api.db.collection('ai_usage').findOne({ userId: dee.id, month: '2026-12' })).toMatchObject({ chatTokens: 4000, chatCostMicros: 900 });
  });

  it('has two coaches: the assistant answers first and passes on, @mentions for one message, and a resting head coach (spec 058, LP-516)', async () => {
    const eve = await api.account('eve');
    const say = async (text: string) => (await api.call<AiChatSendResult>(eve, 'POST', `/ai/chat/messages?today=${TODAY}`, { text })).body.messages;
    const coach = async () => (await api.call<AiChatView>(eve, 'GET', `/ai/chat?today=${TODAY}`)).body.coach;
    const free = (await api.call<AiChatView>(eve, 'GET', `/ai/chat?today=${TODAY}`)).body;
    // Free has no head coach (no credits): the assistant answers from its reserve.
    expect(free.coach).toEqual({ picked: 'assistant', choosable: false });
    await api.call(eve, 'POST', '/ai/chat/consent', { provider: free.provider });
    script = async () => 'hi';
    // On Free a mention changes nothing, and nothing can be passed on: one coach.
    passOn = true;
    expect((await say('@head hello'))[1]).toMatchObject({ coach: 'assistant', text: 'hi' });
    expect(turns.at(-1)!.endsTurn).toBeUndefined();
    passOn = false;

    await api.db.collection('entitlements').updateOne({ userId: eve.id }, { $set: { userId: eve.id, plus: { source: 'comp', active: true } } }, { upsert: true });
    expect(await coach()).toEqual({ picked: 'assistant', choosable: true });
    // As shipped both coaches are the same model: reading first saves nothing, so the head coach answers (LP-517).
    expect((await say('Morning'))[1]).toMatchObject({ coach: 'head' });
    expect(turns.at(-1)!.endsTurn).toBeUndefined();
    expect(turns.at(-1)!.context).toContain('You are the Head coach');
    // Asked for by name, the assistant still answers.
    expect((await say('@assistant morning'))[1]).toMatchObject({ coach: 'assistant' });
    const owner = await api.account('owner');
    api.app.get<{ developerUserId?: string }>(CONFIG).developerUserId = owner.id;
    const { tiers, providers, trialDays, plusPriceCents } = (await api.call<AiSettingsView>(owner, 'GET', '/ai/admin/settings')).body;
    const saved = await api.call(owner, 'PUT', '/ai/admin/settings', { tiers: { ...tiers, plus: { ...tiers.plus, chatModel: 'claude-sonnet-5-6' } }, providers, trialDays, plusPriceCents });
    expect(saved.status).toBeLessThan(300);
    await settle();
    const before = await api.db.collection('ai_usage').findOne({ userId: eve.id, month: '2026-12' });

    // Something simple: the assistant answers it, with the head coach one tool away.
    const simple = (await say('Are oats good for me?'))[1];
    expect(simple.coach).toBe('assistant');
    expect(simple.passedOn).toBeUndefined();
    expect(turns.at(-1)).toMatchObject({ endsTurn: 'ask_head_coach' });
    expect(turns.at(-1)!.tools.at(-1)).toEqual(PASS_ON_TOOL);
    expect(turns.at(-1)!.context).toContain('You are the Assistant coach');
    expect(turns.at(-1)!.context).not.toMatch(/haiku|sonnet|claude|gpt/i);

    // Something that matters: passed on, answered by the head coach with the same message, once.
    passOn = true;
    const asked = turns.length;
    const passed = await say('Plan my training');
    passOn = false;
    expect(passed).toHaveLength(2);
    expect(passed[1]).toMatchObject({ coach: 'head', passedOn: true, text: 'hi' });
    expect(turns).toHaveLength(asked + 2);
    expect(turns.at(-1)!.history).toEqual(turns.at(-2)!.history);
    expect(turns.at(-1)!.endsTurn).toBeUndefined();
    expect(turns.at(-1)!.tools).not.toContainEqual(PASS_ON_TOOL);
    expect(turns.at(-1)!.context).toContain('It passed you this message');
    await settle();
    // Two messages, though three calls were paid for; each cost is its own coach's.
    const after = await api.db.collection('ai_usage').findOne({ userId: eve.id, month: '2026-12' });
    expect(after!['chatMessages'] - before!['chatMessages']).toBe(2);
    expect(after).toMatchObject({ headCostMicros: before!['headCostMicros'] + 310, assistantCostMicros: before!['assistantCostMicros'] + 310 + 20 });

    // Carrying on with the head coach: the assistant is told who spoke last.
    await say('Four days a week');
    expect(turns.at(-1)!.context).toContain("The last answer was the Head coach's");

    // @head goes straight there; the mention is not sent. @assistant is never passed on.
    const once = await say('@head plan my week');
    expect(once[0].text).toBe('@head plan my week');
    expect(once[1].coach).toBe('head');
    expect(once[1].passedOn).toBeUndefined();
    expect(turns.at(-1)!.history.at(-1)!.text).toBe('plan my week');
    expect(turns.at(-1)!.context).toContain('You are the Head coach');
    passOn = true;
    expect((await say('@assistant plan my week'))[1].coach).toBe('assistant');
    passOn = false;

    // The month's credits spent (400 at 1¢): the head coach rests until the 1st, and @head gets the assistant's note.
    await settle();
    await api.db.collection('ai_usage').updateOne({ userId: eve.id, month: '2026-12' }, { $set: { chatCostMicros: 4_100_000 } });
    expect(await coach()).toEqual({ picked: 'assistant', choosable: true, headResting: { until: '2027-01-01' } });
    expect((await say('@head are you there?'))[1]).toMatchObject({ coach: 'assistant', headResting: { until: '2027-01-01' } });
    expect(turns.at(-1)!.context).toContain('They asked for the Head coach');
    // Without a mention the assistant just answers, with no note and nobody to pass it to.
    const plain = (await say('ok'))[1];
    expect(plain.coach).toBe('assistant');
    expect(plain.headResting).toBeUndefined();
    expect(turns.at(-1)!.endsTurn).toBeUndefined();
  });

  it('uses scans: today’s are in its context, it finds them, looks again, and logs from one (LP-81)', async () => {
    const dia = await api.account('dia');
    const guessService = api.app.get(MealGuessService);
    const guesser = guessService.guesser('anthropic') as MealGuesser & { available: boolean };
    Object.defineProperty(guesser, 'available', { value: true, configurable: true });
    guesser.guess = async () => ({
      items: [
        { name: 'Khinkali', searchTerm: 'khinkali', amount: 400, unit: 'g', confidence: 0.7, per100: { energyKcal: 200, proteinMg: 9000, carbMg: 25000, fatMg: 8000 } },
        { name: 'Adjika', searchTerm: 'adjika', amount: 30, unit: 'g', confidence: 0.4, per100: { energyKcal: 80, proteinMg: 1000, carbMg: 12000, fatMg: 3000 } },
      ],
      usage: { inputTokens: 1500, outputTokens: 300, costMicros: 300, ms: 700 },
    });
    let looked = '';
    guesser.ask = async (_model, _photos, task) => {
      looked = task.prompt;
      return { json: { answer: 'About nine khinkali and a small bowl of red sauce.' }, refused: false, usage: { inputTokens: 1600, outputTokens: 30, costMicros: 190, ms: 500 } };
    };
    // The test API has no storage, so the scan keeps its result without a photo; give it one to read.
    const scanId = (await api.call<MealGuess>(dia, 'POST', `/nutrition/meal-guess?today=${TODAY}`, { photo: jpeg(), consent: true })).body.scanId!;
    const scansService = api.app.get(MealScansService);
    jest.spyOn(scansService, 'photoBase64').mockResolvedValue(jpeg());

    const view = (await api.call<AiChatView>(dia, 'GET', `/ai/chat?today=${TODAY}`)).body;
    await api.call(dia, 'POST', '/ai/chat/consent', { provider: view.provider });
    const seen: string[] = [];
    script = async (execute) => {
      seen.push(await execute('find_scans', { day: '', words: 'khinkali', id: '' }));
      seen.push(await execute('look_at_scan', { scanId, question: 'How many khinkali?' }));
      seen.push(await execute('propose_log', { day: TODAY, slot: 'dinner', items: [{ ref: `scan:${scanId}:1`, amount: 30 }, { ref: `scan:${scanId}:9`, amount: 10 }] }));
      return 'Here is the sauce you left out.';
    };
    const sent = (await api.call<AiChatSendResult>(dia, 'POST', `/ai/chat/messages?today=${TODAY}`, { text: 'Please log the sauce I left out earlier' })).body;
    expect(turns.at(-1)!.context).toContain(`[scan ${scanId} · ${TODAY} · no photo: 0 Khinkali 400 g (AI estimate, 800 kcal, not logged); 1 Adjika 30 g (AI estimate, 24 kcal, not logged)]`);
    expect(seen[0]).toContain(`[scan ${scanId}`);
    expect(seen[1]).toBe('About nine khinkali and a small bowl of red sauce.');
    expect(looked).toContain('How many khinkali?');
    expect(seen[2]).toContain('no such scan item');
    const card = sent.messages[1].cards![0] as AiLogCard;
    expect(card.items).toEqual([expect.objectContaining({ name: 'Adjika', amount: 30, energyKcal: 24, ref: { kind: 'estimate', per100: { energyKcal: 80, proteinMg: 1000, carbMg: 12000, fatMg: 3000 } }, scan: { id: scanId, index: 1 } })]);

    // Logging makes the estimate a food, logs it, and the scan says that item was logged.
    await api.call(dia, 'POST', `/ai/chat/messages/${sent.messages[1].id}/cards/${card.id}/log`);
    const entries = (await api.call<{ facts: { name: string }; amount: number }[]>(dia, 'GET', `/nutrition/entries?day=${TODAY}`)).body;
    expect(entries).toEqual([expect.objectContaining({ amount: 30, facts: expect.objectContaining({ name: 'Adjika' }) })]);
    const scan = (await api.call<MealScan>(dia, 'GET', `/nutrition/meal-scans/${scanId}`)).body;
    expect(scan.items.map((item) => !!item.logged)).toEqual([false, true]);
    expect(scan.status).toBe('logged');
    // Looking again cost one photo: two of Free's three are used.
    await settle();
    expect((await api.call<MealGuessStatus>(dia, 'GET', `/nutrition/meal-guess?today=${TODAY}`)).body.remainingMonth).toBe(1);
  });

  it('LP-559: a captured meal is in the chat by itself, says what was logged, and goes with its scan', async () => {
    const cap = await api.account('capturer');
    const guesser = api.app.get(MealGuessService).guesser('anthropic') as MealGuesser & { available: boolean };
    Object.defineProperty(guesser, 'available', { value: true, configurable: true });
    guesser.guess = async () => ({
      items: [{ name: 'Zzqx stew', searchTerm: 'zzqx stew', amount: 300, unit: 'g', confidence: 0.9, per100: { energyKcal: 100, proteinMg: 5000, carbMg: 10000, fatMg: 4000 } }],
      usage: { inputTokens: 1500, outputTokens: 300, costMicros: 300, ms: 700 },
    });
    const capture = async () => (await api.call<MealGuess>(cap, 'POST', `/nutrition/meal-guess?today=${TODAY}`, { photo: jpeg(), consent: true })).body.scanId!;
    const chat = async () => (await api.call<AiChatView>(cap, 'GET', `/ai/chat?today=${TODAY}`)).body;
    const first = await capture();
    const view = await chat();
    expect(view.messages.map((each) => [each.role, each.scanId])).toEqual([['user', first], ['assistant', first]]);
    expect(view.messages[1].text).toContain('Zzqx stew 300 g, 300 kcal (my estimate)');
    expect(view.messages[1].text).toContain('Not in your diary yet');
    // Logged in the review afterwards: the chat says so, to the person and to the coach.
    await api.call(cap, 'POST', `/nutrition/meal-scans/${first}/logged`, { items: [0], entryIds: ['6b0000000000000000000001'] });
    expect((await chat()).messages[1].text).toContain('It is in your diary');
    await api.call(cap, 'POST', '/ai/chat/consent', { provider: view.provider });
    script = async () => 'Looks good.';
    await api.call(cap, 'POST', `/ai/chat/messages?today=${TODAY}`, { text: 'How was my lunch?' });
    expect(turns.at(-1)!.history.map((each) => each.text).join('\n')).toContain('It is in your diary');
    // A second capture comes after what was said; asked about, the first moves to the end, once.
    const second = await capture();
    await api.call(cap, 'POST', `/ai/chat/scans/${first}`);
    expect((await chat()).messages.map((each) => each.scanId)).toEqual([undefined, undefined, second, second, first, first]);
    // Deleting the photo takes the capture out of the chat; one the person asked about stays.
    await api.call(cap, 'DELETE', `/nutrition/meal-scans/${second}`);
    await api.call(cap, 'DELETE', `/nutrition/meal-scans/${first}`);
    expect((await chat()).messages.map((each) => each.scanId)).toEqual([undefined, undefined, first, first]);
  });

  it('LP-559: an amount changed in the review is what the chat says is in the diary', async () => {
    const cap = await api.account('corrector');
    const guesser = api.app.get(MealGuessService).guesser('anthropic') as MealGuesser & { available: boolean };
    Object.defineProperty(guesser, 'available', { value: true, configurable: true });
    guesser.guess = async () => ({
      items: [{ name: 'Zzqx stew', searchTerm: 'zzqx stew', amount: 300, unit: 'g', confidence: 0.9, per100: { energyKcal: 100, proteinMg: 5000, carbMg: 10000, fatMg: 4000 } }],
      usage: { inputTokens: 1500, outputTokens: 300, costMicros: 300, ms: 700 },
    });
    const scanId = (await api.call<MealGuess>(cap, 'POST', `/nutrition/meal-guess?today=${TODAY}`, { photo: jpeg(), consent: true })).body.scanId!;
    const food = (await api.call<{ id: string }>(cap, 'POST', '/nutrition/foods', { name: 'Zzqx stew', unit: 'g', servingSize: 300, entryMode: 'per_100', energyKcal: 100, proteinMg: 5000, carbMg: 10000, fatMg: 4000 })).body;
    const logged = await api.call(cap, 'POST', '/nutrition/entries/batch', { day: TODAY, slot: 'lunch', items: [{ id: '6b0000000000000000000a01', foodId: food.id, amount: 150 }], scan: { id: scanId, items: [0] } });
    expect(logged.status).toBe(201);
    const text = (await api.call<AiChatView>(cap, 'GET', `/ai/chat?today=${TODAY}`)).body.messages[1].text;
    expect(text).toContain('about 150 kcal');
    expect(text).toContain('Zzqx stew 150 g, 150 kcal (my estimate; you logged 150 g, I saw 300 g)');
    expect(text).toContain('It is in your diary');
    expect(text).not.toContain('300 kcal');
    const scan = (await api.call<MealScan>(cap, 'GET', `/nutrition/meal-scans/${scanId}`)).body;
    expect(scan.items[0]).toMatchObject({ amount: 300, logged: true, loggedAmount: 150, loggedKcal: 150 });
  });

  it('brings a scan read from a label into the chat, and adds a new branded food on a tap (LP-100, LP-101, LP-102)', async () => {
    const eka = await api.account('eka');
    const guesser = api.app.get(MealGuessService).guesser('anthropic') as MealGuesser & { available: boolean };
    Object.defineProperty(guesser, 'available', { value: true, configurable: true });
    guesser.guess = async () => ({
      items: [
        { name: 'Pelmeni with brisket', searchTerm: 'pelmeni', amount: 400, unit: 'g', confidence: 0.9, per100: { energyKcal: 214, proteinMg: 9200, carbMg: 24000, fatMg: 9000 }, fromLabel: true, brand: 'Nikora' },
      ],
      usage: { inputTokens: 1500, outputTokens: 300, costMicros: 300, ms: 700 },
    });
    const guess = (await api.call<MealGuess>(eka, 'POST', `/nutrition/meal-guess?today=${TODAY}`, { photo: jpeg(), consent: true })).body;
    // A label's numbers are the pack's own: nothing is matched to them.
    expect(guess.items[0]).toMatchObject({ fromLabel: true, brand: 'Nikora', match: { kind: 'estimate' } });
    const scanId = guess.scanId!;

    // "Ask in chat instead": the photo and what was seen are in the chat, once, with no AI call.
    const before = turns.length;
    const brought = (await api.call<AiChatSendResult>(eka, 'POST', `/ai/chat/scans/${scanId}`)).body;
    expect(brought.messages.map((message) => [message.role, message.scanId])).toEqual([['user', scanId], ['assistant', scanId]]);
    expect(brought.messages[1].text).toContain('Pelmeni with brisket 400 g, 856 kcal (from the label, Nikora)');
    expect((await api.call<AiChatSendResult>(eka, 'POST', `/ai/chat/scans/${scanId}`)).body.messages.map((message) => message.id)).toEqual(brought.messages.map((message) => message.id));
    expect(turns.length).toBe(before);
    expect((await api.call(eka, 'POST', '/ai/chat/scans/000000000000000000000000')).status).toBe(404);

    const view = (await api.call<AiChatView>(eka, 'GET', `/ai/chat?today=${TODAY}`)).body;
    expect(view.messages).toHaveLength(2);
    await api.call(eka, 'POST', '/ai/chat/consent', { provider: view.provider });
    const seen: string[] = [];
    script = async (execute) => {
      const food = { name: 'Tsimbiruli pelmeni', brand: 'Nikora', unit: 'g', energyKcal: 214, proteinG: 9.2, carbG: 24, fatG: 9, sugarG: 0.6, satFatG: 4.6, fibreG: -1, saltG: 1, servingSize: 400, source: 'label', logAmount: 400, day: TODAY, slot: 'dinner' };
      seen.push(await execute('propose_food', { ...food, proteinG: 90 }));
      seen.push(await execute('propose_food', food));
      return 'A card is ready.';
    };
    const sent = (await api.call<AiChatSendResult>(eka, 'POST', `/ai/chat/messages?today=${TODAY}`, { text: 'Please log as new food, brand Nikora, name Tsimbiruli Pelmeni' })).body;
    // The scan brought in is in the history the model reads.
    expect(turns.at(-1)!.history.map((message) => message.text).join('\n')).toContain(`[the photo of scan ${scanId};`);
    // More than 100 g in 100 g is a portion's numbers, whose calories then do not fit.
    expect(seen[0]).toContain('No card was made');
    expect(seen[1]).toContain('Nothing is saved until the person taps Add');
    const card = sent.messages[1].cards![0];
    expect(card).toMatchObject({ kind: 'food', status: 'proposed', food: { name: 'Tsimbiruli pelmeni', brand: 'Nikora', source: 'label', per100: { energyKcal: 214, proteinMg: 9200, sugarMg: 600, satFatMg: 4600, sodiumMg: 400 } }, log: { day: TODAY, slot: 'dinner', amount: 400, energyKcal: 856 } });
    expect(card.kind === 'food' && card.food.per100.fibreMg).toBeUndefined();
    // Nothing exists until the tap.
    expect((await api.call<{ name: string }[]>(eka, 'GET', '/nutrition/foods?q=tsimbiruli')).body).toEqual([]);

    const added = (await api.call<AiChatMessage>(eka, 'POST', `/ai/chat/messages/${sent.messages[1].id}/cards/${card.id}/log`)).body;
    expect(added.cards![0]).toMatchObject({ status: 'logged', foodId: expect.any(String) });
    const foods = (await api.call<{ id: string; name: string; brand?: string; notes?: string; servingSize: number }[]>(eka, 'GET', '/nutrition/foods?q=tsimbiruli')).body;
    expect(foods).toEqual([expect.objectContaining({ name: 'Tsimbiruli pelmeni', brand: 'Nikora', servingSize: 400, notes: expect.stringContaining('numbers printed in a photo') })]);
    const entries = (await api.call<{ id: string; amount: number; slot: string; facts: { name: string } }[]>(eka, 'GET', `/nutrition/entries?day=${TODAY}`)).body;
    expect(entries).toEqual([expect.objectContaining({ amount: 400, slot: 'dinner', facts: expect.objectContaining({ name: 'Tsimbiruli pelmeni' }) })]);
    // A second tap adds nothing more.
    await api.call(eka, 'POST', `/ai/chat/messages/${sent.messages[1].id}/cards/${card.id}/log`);
    expect((await api.call<unknown[]>(eka, 'GET', '/nutrition/foods?q=tsimbiruli')).body).toHaveLength(1);

    // The same food again is refused: the coach is told to log the one they have.
    script = async (execute) => {
      seen.push(await execute('propose_food', { name: 'Tsimbiruli pelmeni', brand: 'nikora', unit: 'g', energyKcal: 214, proteinG: 9.2, carbG: 24, fatG: 9, sugarG: -1, satFatG: -1, fibreG: -1, saltG: -1, servingSize: 0, source: 'label', logAmount: 0, day: '', slot: 'dinner' }));
      return 'You have it already.';
    };
    await api.call(eka, 'POST', `/ai/chat/messages?today=${TODAY}`, { text: 'Add it again' });
    expect(seen[2]).toContain(`the person already has this food (own:${foods[0].id})`);
    expect(turns.at(-1)!.history.map((message) => message.text).join('\n')).toContain(`the person added it as own:${foods[0].id}, and logged it as entry:${entries[0].id}]`);
  });

  it('sends back an answer that claims a card it never made, once (LP-104)', async () => {
    const fia = await api.account('fia');
    const view = (await api.call<AiChatView>(fia, 'GET', `/ai/chat?today=${TODAY}`)).body;
    await api.call(fia, 'POST', '/ai/chat/consent', { provider: view.provider });
    const food = { name: 'Repair pelmeni', brand: 'Nikora', unit: 'g', energyKcal: 214, proteinG: 9.2, carbG: 24, fatG: 9, sugarG: -1, satFatG: -1, fibreG: -1, saltG: -1, servingSize: 400, source: 'label', logAmount: 600, day: TODAY, slot: 'dinner' };
    let calls = 0;
    script = async (execute) => {
      calls += 1;
      if (calls === 1) return 'I\'ve prepared a card to add Repair pelmeni and log 600 g. Tap Add when ready.';
      await execute('propose_food', food);
      return 'Done.';
    };
    const before = turns.length;
    const sent = (await api.call<AiChatSendResult>(fia, 'POST', `/ai/chat/messages?today=${TODAY}`, { text: 'Add it and log 600 g' })).body;
    expect(turns.length - before).toBe(2);
    expect(turns.at(-1)!.history.at(-1)!.text).toContain('This note is from the app');
    // The card exists now, and the first answer (which described it) is the one kept.
    expect(sent.messages[1]).toMatchObject({ text: expect.stringContaining('I\'ve prepared a card'), cards: [expect.objectContaining({ kind: 'food', log: expect.objectContaining({ amount: 600 }) })] });

    // Still nothing on the second try: the person is told no card was made.
    script = async () => 'Your card is ready, tap Log.';
    const failed = (await api.call<AiChatSendResult>(fia, 'POST', `/ai/chat/messages?today=${TODAY}`, { text: 'And the other one' })).body;
    expect(failed.messages[1].cards).toBeUndefined();
    expect(failed.messages[1].text).toContain('No card was made this time');

    // Talking only about earlier cards is left alone.
    script = async () => (turns.at(-1)!.history.at(-1)!.text.includes('This note is from the app') ? 'OK' : 'Tap Log on the card above when you are ready.');
    const earlier = (await api.call<AiChatSendResult>(fia, 'POST', `/ai/chat/messages?today=${TODAY}`, { text: 'What now?' })).body;
    expect(earlier.messages[1].text).toBe('Tap Log on the card above when you are ready.');
  });

  it('recalls what was said before: search_past finds it, and older messages become a summary (LP-82)', async () => {
    const eli = await api.account('eli');
    const view = (await api.call<AiChatView>(eli, 'GET', `/ai/chat?today=${TODAY}`)).body;
    await api.call(eli, 'POST', '/ai/chat/consent', { provider: view.provider });
    // 40 older messages, written straight to the collection; one of them mentions a sore knee.
    const base = Date.UTC(2026, 10, 20);
    await api.db.collection('ai_chat_messages').insertMany(
      Array.from({ length: 40 }, (_, index) => ({
        userId: eli.id,
        role: index % 2 ? 'assistant' : 'user',
        text: index === 4 ? 'My left knee hurts after squats, so no jumping for now.' : `Message number ${index}`,
        createdAt: new Date(base + index * 60_000),
        updatedAt: new Date(base + index * 60_000),
      })),
    );
    const seen: string[] = [];
    script = async (execute) => {
      const turn = turns.at(-1)!;
      if (turn.system.startsWith('You keep a short running summary')) return 'Has a sore left knee after squats; avoids jumping.';
      seen.push(await execute('search_past', { words: 'my knee' }));
      seen.push(await execute('remember', { fact: 'Sore left knee: no jumping' }));
      return 'Noted your knee.';
    };
    await api.call(eli, 'POST', `/ai/chat/messages?today=${TODAY}`, { text: 'Remember what I told you about my knee?' });
    expect(seen[0]).toContain('they said: My left knee hurts after squats, so no jumping for now.');
    expect(seen[1]).toMatch(/^Remembered/);

    // The summary call ran without tools, and the next message carries it.
    await settle();
    const summaryTurn = turns.find((turn) => turn.system.startsWith('You keep a short running summary'))!;
    expect(summaryTurn.tools).toEqual([]);
    expect(summaryTurn.history[0].text).toContain('Person: Message number 0');
    expect((await api.db.collection('ai_chat_settings').findOne({ userId: eli.id }))?.['summary']).toBe('Has a sore left knee after squats; avoids jumping.');
    script = async () => 'ok';
    await api.call(eli, 'POST', `/ai/chat/messages?today=${TODAY}`, { text: 'And today?' });
    expect(turns.filter((turn) => !turn.system.startsWith('You keep')).at(-1)!.context).toContain('Earlier in your conversation (a summary');
    // The summary counts as chat tokens, never as one of the day's messages.
    await settle();
    expect((await api.db.collection('ai_day_counts').findOne({ userId: eli.id, day: TODAY }))?.['chatMessages']).toBe(2);

    // Clearing the conversation clears the summary.
    await api.call(eli, 'DELETE', '/ai/chat');
    expect((await api.db.collection('ai_chat_settings').findOne({ userId: eli.id }))?.['summary']).toBeUndefined();
  });

  it('takes a photo with a message: sent once, counted as a photo, kept 90 days, a placeholder afterwards (LP-83)', async () => {
    const files = new Map<string, Uint8Array>();
    const storage = api.app.get(StorageService);
    Object.defineProperty(storage, 'configured', { get: () => true, configurable: true });
    storage.write = async (key, _type, bytes) => void files.set(key, bytes);
    storage.delete = async (key) => files.delete(key) || true;
    storage.presignGet = async (key) => `https://files.test/${key}?signed`;
    storage.read = async (key) => files.get(key) ?? null;
    const guesser = api.app.get(MealGuessService).guesser('anthropic') as MealGuesser & { available: boolean };
    Object.defineProperty(guesser, 'available', { value: true, configurable: true });
    guesser.ask = async () => ({ json: { answer: 'Nine khinkali.' }, refused: false, usage: { inputTokens: 1600, outputTokens: 20, costMicros: 180, ms: 400 } });

    const fay = await api.account('fay');
    const view = (await api.call<AiChatView>(fay, 'GET', `/ai/chat?today=${TODAY}`)).body;
    await api.call(fay, 'POST', '/ai/chat/consent', { provider: view.provider });
    script = async () => 'I see a plate of khinkali.';
    const sent = (await api.call<AiChatSendResult>(fay, 'POST', `/ai/chat/messages?today=${TODAY}`, { text: '', photo: jpeg(), thumb: jpeg(256, 192) })).body;
    const mine = sent.messages[0];
    expect(mine).toMatchObject({ text: 'What do you think of this photo?', photo: { thumbUrl: `https://files.test/scans/${fay.id}/chat-${mine.id}-t.jpg?signed`, photoUrl: expect.stringContaining(`chat-${mine.id}.jpg`) } });
    expect(turns.at(-1)!.history.at(-1)).toMatchObject({ role: 'user', text: 'What do you think of this photo?', images: [expect.any(String)] });
    expect([...files.keys()].sort()).toEqual([`scans/${fay.id}/chat-${mine.id}-t.jpg`, `scans/${fay.id}/chat-${mine.id}.jpg`]);
    await settle();
    expect((await api.call<MealGuessStatus>(fay, 'GET', `/nutrition/meal-guess?today=${TODAY}`)).body.remainingMonth).toBe(2);

    // The next turn carries a placeholder, never the picture; looking again is one more photo.
    const looked: string[] = [];
    script = async (execute) => {
      looked.push(await execute('look_at_photo', { messageId: mine.id, question: 'How many?' }));
      return 'Nine of them.';
    };
    await api.call(fay, 'POST', `/ai/chat/messages?today=${TODAY}`, { text: 'How many were there?' });
    const history = turns.at(-1)!.history;
    expect(history.some((entry) => entry.images)).toBe(false);
    expect(history.find((entry) => entry.text.includes(`[photo ${mine.id} sent`))).toBeTruthy();
    expect(looked[0]).toBe('Nine khinkali.');
    await settle();
    expect((await api.call<MealGuessStatus>(fay, 'GET', `/nutrition/meal-guess?today=${TODAY}`)).body.remainingMonth).toBe(1);

    // After 90 days the files go; the placeholder stays.
    await api.app.get(AiChatService).expirePhotos('2027-03-08');
    expect([...files.keys()].filter((key) => key.includes(fay.id))).toEqual([]);
    const later = (await api.call<AiChatView>(fay, 'GET', `/ai/chat?today=${TODAY}`)).body.messages.find((message) => message.id === mine.id)!;
    expect(later.photo).toEqual({});

    // Out of photos: a photo is refused, a plain message still goes.
    await api.call(fay, 'POST', `/nutrition/meal-guess?today=${TODAY}`, { photo: jpeg(), consent: true }).catch(() => undefined);
    await settle();
    script = async () => 'ok';
    const refused = await api.call<{ code: string }>(fay, 'POST', `/ai/chat/messages?today=${TODAY}`, { text: 'And this?', photo: jpeg() });
    expect(refused.status).toBe(403);
    expect(refused.body.code).toBe('AI_MONTH_LIMIT');
  });
  it('takes up to five photos in one message, each counted, kept and deleted (LP-499)', async () => {
    const files = new Map<string, Uint8Array>();
    const storage = api.app.get(StorageService);
    Object.defineProperty(storage, 'configured', { get: () => true, configurable: true });
    storage.write = async (key, _type, bytes) => void files.set(key, bytes);
    storage.delete = async (key) => files.delete(key) || true;
    storage.presignGet = async (key) => `https://files.test/${key}?signed`;
    storage.read = async (key) => files.get(key) ?? null;
    const guesser = api.app.get(MealGuessService).guesser('anthropic') as MealGuesser & { available: boolean };
    Object.defineProperty(guesser, 'available', { value: true, configurable: true });
    guesser.ask = async () => ({ json: { answer: 'The second one.' }, refused: false, usage: { inputTokens: 1600, outputTokens: 20, costMicros: 180, ms: 400 } });
    const gia = await api.account('gia');
    const view = (await api.call<AiChatView>(gia, 'GET', `/ai/chat?today=${TODAY}`)).body;
    await api.call(gia, 'POST', '/ai/chat/consent', { provider: view.provider });
    script = async () => 'Two plates.';
    const one = { photo: jpeg(), thumb: jpeg(256, 192) };
    const send = (count: number) => api.call<AiChatSendResult & { code?: string; message?: string }>(gia, 'POST', `/ai/chat/messages?today=${TODAY}`, { text: '', photos: Array.from({ length: count }, () => one) });
    expect((await send(6)).status).toBe(400);
    // Free has three a month: four are refused as a whole, and say how many fit.
    const tooMany = await send(4);
    expect(tooMany.status).toBe(403);
    expect(tooMany.body).toMatchObject({ code: 'AI_PHOTOS_LEFT', message: 'You have 3 photos left. Send that many or fewer.' });

    const mine = (await send(2)).body.messages[0];
    const base = `scans/${gia.id}/chat-${mine.id}`;
    expect(mine.text).toBe('What do you think of these photos?');
    expect(mine.photos?.map((each) => each.photoUrl)).toEqual([`https://files.test/${base}.jpg?signed`, `https://files.test/${base}-2.jpg?signed`]);
    expect(turns.at(-1)!.history.at(-1)!.images).toHaveLength(2);
    expect([...files.keys()].sort()).toEqual([`${base}-2-t.jpg`, `${base}-2.jpg`, `${base}-t.jpg`, `${base}.jpg`]);
    await settle();
    expect((await api.call<MealGuessStatus>(gia, 'GET', `/nutrition/meal-guess?today=${TODAY}`)).body.remainingMonth).toBe(1);

    // Later turns name each; the second can be looked at again.
    const looked: string[] = [];
    script = async (execute) => {
      looked.push(await execute('look_at_photo', { messageId: `${mine.id}:2`, question: 'Which?' }), await execute('look_at_photo', { messageId: `${mine.id}:3`, question: 'Which?' }));
      return 'The second.';
    };
    await api.call(gia, 'POST', `/ai/chat/messages?today=${TODAY}`, { text: 'Which had more?' });
    expect(turns.at(-1)!.history.some((entry) => entry.text.includes(`photo ${mine.id}:1, photo ${mine.id}:2;`))).toBe(true);
    expect(looked[0]).toBe('The second one.');
    expect(looked[1]).toContain('no such photo');

    // Past 90 days every file goes, and how many there were stays.
    await api.app.get(AiChatService).expirePhotos('2027-03-28');
    expect([...files.keys()].filter((key) => key.includes(gia.id))).toEqual([]);
    const later = (await api.call<AiChatView>(gia, 'GET', `/ai/chat?today=${TODAY}`)).body.messages.find((message) => message.id === mine.id)!;
    expect(later.photos).toEqual([{}, {}]);
  });
  it('saves a meal correction after the food card that logged that meal again (LP-308)', async () => {
    const fia = await api.account('fia');
    const groats = (await api.call<{ id: string }>(fia, 'POST', '/nutrition/foods', { name: 'Coach groats', unit: 'g', servingSize: 100, entryMode: 'per_100', energyKcal: 340, proteinMg: 12000, fatMg: 3000, carbMg: 68000 })).body.id;
    const lunch = (await api.call<{ id: string }>(fia, 'POST', '/nutrition/entries', { day: TODAY, slot: 'lunch', foodId: groats, amount: 300 })).body.id;
    const view = (await api.call<AiChatView>(fia, 'GET', `/ai/chat?today=${TODAY}`)).body;
    await api.call(fia, 'POST', '/ai/chat/consent', { provider: view.provider });
    script = async (execute) => {
      await execute('propose_food_change', { ref: `own:${groats}`, fibreG: 10, relogDay: TODAY });
      await execute('propose_meal_change', { entry: `entry:${lunch}`, amount: 250 });
      return 'Two cards.';
    };
    const reply = (await api.call<AiChatSendResult>(fia, 'POST', `/ai/chat/messages?today=${TODAY}`, { text: 'Add fibre to my groats; lunch was 250 g, not 300' })).body.messages[1];
    const [food, meal] = reply.cards!;
    expect(food.kind).toBe('foodEdit');
    expect(meal.kind).toBe('entryEdit');
    expect((await api.call(fia, 'POST', `/ai/chat/messages/${reply.id}/cards/${food.id}/log`)).status).toBeLessThan(300);
    const saved = await api.call<AiChatMessage>(fia, 'POST', `/ai/chat/messages/${reply.id}/cards/${meal.id}/log`);
    expect(saved.status).toBeLessThan(300);
    expect(saved.body.cards!.find((card) => card.id === meal.id)!.status).toBe('logged');
    const day = (await api.call<{ id: string; amount: number; facts: { fibreMgPer100?: number } }[]>(fia, 'GET', `/nutrition/entries?day=${TODAY}`)).body;
    expect(day).toHaveLength(1);
    expect(day[0].id).not.toBe(lunch);
    expect(day[0]).toMatchObject({ amount: 250, facts: { fibreMgPer100: 10000 } });
  });
});

