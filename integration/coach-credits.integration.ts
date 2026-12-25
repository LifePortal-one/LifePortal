/**
 * Spec 058: the coach's credits. The balance is derived from recorded cost and bought lots;
 * both coaches out is a wall; top-ups are granted only from the provider's verified word (a
 * Paddle transaction re-read with the server's signature, an App Store purchase RevenueCat lists),
 * once per purchase, and a refund takes back what is left. Providers are stubbed.
 */
import { createHmac } from 'node:crypto';
import type { AiChatView, AiUsageMe, BillingCheckout } from '@life-portal/shared-types';
import { AiCoreService } from '../apps/api/src/ai/ai-core';
import { CONFIG } from '../apps/api/src/config/configuration';
import { creditTag, PaddleGateway, type CreditOrder, type PaddleTransaction } from '../apps/api/src/billing/paddle';
import { RevenueCatGateway, type RevenueCatSubscriber } from '../apps/api/src/billing/revenuecat';
import { startApi, type TestApi } from './harness';

let api: TestApi;
const secret = 'pdl_ntfset_credits';
const TODAY = '2026-12-10';
const orders: CreditOrder[] = [];
const transactions = new Map<string, PaddleTransaction>();
const subscribers = new Map<string, RevenueCatSubscriber>();

beforeAll(async () => {
  api = await startApi();
  Object.assign(api.app.get(CONFIG), {
    anthropicApiKey: 'test-key',
    openaiApiKey: 'test-key',
    paddle: { apiKey: 'pdl_live_apikey', webhookSecret: secret, clientToken: 'test_client_token', prices: { usd: 'pri_usd' }, sandbox: false },
    revenueCat: { secretKey: 'sk_rc', webhookAuth: 'Bearer rc-secret', entitlement: 'plus', appleKey: 'appl_public' },
  });
  const gateway = api.app.get(PaddleGateway);
  gateway.createCreditTransaction = async (order) => {
    orders.push(order);
    return `txn_credits_${orders.length}`;
  };
  gateway.transaction = async (id) => transactions.get(id)!;
  api.app.get(RevenueCatGateway).subscriber = async (id) => subscribers.get(id) ?? {};
});
afterAll(() => api?.close());

const hook = (event: unknown) => {
  const raw = JSON.stringify(event);
  const ts = Math.floor(Date.now() / 1000);
  const h1 = createHmac('sha256', secret).update(`${ts}:${raw}`).digest('hex');
  return fetch(`${api.url}/billing/paddle-webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'paddle-signature': `ts=${ts};h1=${h1}` }, body: raw });
};

describe('coach credits (spec 058)', () => {
  it('derives credits, walls both coaches, and grants Paddle and App Store top-ups once each', async () => {
    const ana = await api.account('ana');
    const free = await api.account('free');
    await api.db.collection('entitlements').updateOne({ userId: ana.id }, { $set: { userId: ana.id, plus: { source: 'paddle', active: true } } }, { upsert: true });
    const usage = async () => (await api.call<AiUsageMe>(ana, 'GET', `/ai/usage?today=${TODAY}`)).body.credits!;
    expect(await usage()).toMatchObject({ monthGrant: 400, monthLeft: 400, boughtLeft: 0, left: 400, canBuy: true, resetsOn: '2027-01-01', reserve: { usedShare: 0, available: true } });
    expect((await api.call<AiUsageMe>(free, 'GET', `/ai/usage?today=${TODAY}`)).body.credits).toMatchObject({ monthGrant: 0, canBuy: false });

    // 400 credits and the assistant's 300 used up (LP-336: was 100): the wall, back on the 1st, with more to buy.
    await api.db.collection('ai_usage').updateOne({ userId: ana.id, month: '2026-12' }, { $set: { tier: 'plus', chatCostMicros: 7_100_000, creditsGranted: 400 } }, { upsert: true });
    const wall = (await api.call<AiChatView>(ana, 'GET', `/ai/chat?today=${TODAY}`)).body;
    expect(wall).toMatchObject({ enabled: false, creditsOut: { resetsOn: '2027-01-01', canBuy: true } });
    expect(wall.limitMessage).not.toMatch(/token|cost|\$/i);
    expect(await usage()).toMatchObject({ left: 0, reserve: { usedShare: 1, available: false } });

    // Buying on the web: Plus only; the pack and price come from settings, signed into the order.
    expect((await api.call(free, 'POST', `/billing/credits/checkout?today=${TODAY}`, { pack: 'credits-150', currency: 'usd' })).status).toBe(403);
    expect((await api.call(ana, 'POST', `/billing/credits/checkout?today=${TODAY}`, { pack: 'nope', currency: 'usd' })).status).toBe(400);
    const checkout = (await api.call<BillingCheckout>(ana, 'POST', `/billing/credits/checkout?today=${TODAY}`, { pack: 'credits-150', currency: 'usd' })).body;
    expect(checkout).toEqual({ transactionId: 'txn_credits_1' });
    const order = orders[0];
    expect(order).toEqual({ userId: ana.id, packId: 'credits-150', credits: 150, currency: 'usd', cents: 499 });
    const signed = { kind: 'credits', ...order, sig: creditTag(api.app.get(CONFIG).jwtSecret, order) };

    // Paid less than promised, or without the server's signature: nothing.
    transactions.set('txn_cheap', { id: 'txn_cheap', status: 'completed', currency_code: 'USD', custom_data: signed, details: { totals: { total: '100' } }, billed_at: '2026-12-10T10:00:00Z' });
    transactions.set('txn_forged', { id: 'txn_forged', status: 'completed', currency_code: 'USD', custom_data: { ...signed, credits: 5000 }, details: { totals: { total: '499' } }, billed_at: '2026-12-10T10:00:00Z' });
    for (const id of ['txn_cheap', 'txn_forged']) expect((await hook({ event_type: 'transaction.completed', data: { id, custom_data: { kind: 'credits' } } })).status).toBe(200);
    expect((await usage()).boughtLeft).toBe(0);

    // Paid: 150 credits, once however often Paddle says so; the head coach is back.
    transactions.set('txn_credits_1', { id: 'txn_credits_1', status: 'completed', currency_code: 'USD', custom_data: signed, details: { totals: { total: '549' } }, billed_at: '2026-12-10T10:00:00Z' });
    for (let index = 0; index < 2; index += 1) await hook({ event_type: 'transaction.completed', data: { id: 'txn_credits_1', custom_data: { kind: 'credits' } } });
    expect(await usage()).toMatchObject({ boughtLeft: 150, left: 150, nextExpiry: { on: '2027-12-10', credits: 150 } });
    expect(await api.db.collection('coach_credit_lots').countDocuments({ userId: ana.id })).toBe(1);
    expect((await api.call<AiChatView>(ana, 'GET', `/ai/chat?today=${TODAY}`)).body).toMatchObject({ enabled: true, coach: { picked: 'assistant' } });
    expect((await api.call<AiChatView>(ana, 'GET', `/ai/chat?today=${TODAY}`)).body.coach.headResting).toBeUndefined();

    // Answers after the purchase come out of it.
    await api.db.collection('ai_usage').updateOne({ userId: ana.id, month: '2026-12' }, { $inc: { chatCostMicros: 300_000 } });
    expect((await usage()).boughtLeft).toBe(120);

    // In the iPhone app: an App Store purchase RevenueCat lists is granted on the app's sync.
    subscribers.set(ana.id, { non_subscriptions: { credits_350: [{ id: 'rc1', store_transaction_id: '2000000999', purchase_date: '2026-12-10T12:00:00Z', store: 'app_store', is_sandbox: true }] } });
    expect((await api.call(ana, 'POST', '/billing/store/sync')).status).toBe(200);
    expect((await api.call(ana, 'POST', '/billing/store/sync')).status).toBe(200);
    expect((await usage()).boughtLeft).toBe(470);

    // A refund takes back what is left of that purchase; Apple's when RevenueCat no longer lists it.
    await hook({ event_type: 'adjustment.updated', data: { id: 'adj_1', action: 'refund', status: 'approved', transaction_id: 'txn_credits_1', subscription_id: null, totals: { total: '549' } } });
    expect((await usage()).boughtLeft).toBe(350);
    subscribers.set(ana.id, { non_subscriptions: {} });
    await api.call(ana, 'POST', '/billing/store/sync');
    expect((await usage()).boughtLeft).toBe(0);
  });

  it('keeps spending the credits that still count after another purchase was refunded (LP-515)', async () => {
    const ben = await api.account('ben');
    const ai = api.app.get(AiCoreService);
    const month = { userId: ben.id, month: TODAY.slice(0, 7) };
    const usage = async () => (await api.call<AiUsageMe>(ben, 'GET', `/ai/usage?today=${TODAY}`)).body.credits!;
    const spend = (credits: number) => api.db.collection('ai_usage').updateOne(month, { $inc: { chatCostMicros: credits * 10_000 } });
    await api.db.collection('entitlements').updateOne({ userId: ben.id }, { $set: { userId: ben.id, plus: { source: 'apple', active: true } } }, { upsert: true });
    await api.db.collection('ai_usage').updateOne(month, { $set: { tier: 'plus', chatCostMicros: 4_000_000, creditsGranted: 400 } }, { upsert: true });
    const buy = (purchaseId: string, credits: number) => ai.grantLot({ userId: ben.id, provider: 'apple', purchaseId, packId: `credits-${credits}`, credits, boughtOn: TODAY });
    await buy('lp515-gone', 350);
    await buy('lp515-a', 150);
    await buy('lp515-b', 150);
    await spend(20);
    await ai.refundLot('apple', 'lp515-gone', TODAY);
    const kept = (await usage()).boughtLeft;
    expect(kept).toBe(300);
    await spend(30);
    expect(await usage()).toMatchObject({ boughtLeft: 270, reserve: { usedShare: 0 } });

    // A refund from before the figure was kept: closed at start, and spending goes on from there.
    await api.db.collection('coach_credit_lots').updateOne({ purchaseId: 'lp515-gone' }, { $unset: { refundedUsedMicros: '' } });
    expect((await usage()).boughtLeft).toBe(300);
    await (ai as unknown as { closeRefundedLots(): Promise<void> }).closeRefundedLots();
    expect((await usage()).boughtLeft).toBe(300);
    await spend(30);
    expect((await usage()).boughtLeft).toBe(270);
  });
});
