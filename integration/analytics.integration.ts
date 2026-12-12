/**
 * Spec 059 (LP-252): the growth report is the developer's alone, follows a campaign from the
 * visit to the payment, and carries counts, never a person.
 */
import { CONFIG } from '../apps/api/src/config/configuration';
import { SubscriptionEventsService } from '../apps/api/src/billing/subscription-events';
import { USAGE_TIMEZONE } from '../apps/api/src/usage/usage.module';
import { startApi, type TestApi } from './harness';

let api: TestApi;
beforeAll(async () => {
  api = await startApi();
});
afterAll(() => api?.close());

const today = new Date().toISOString().slice(0, 10);
/** Accounts are counted by the day in Tbilisi, already tomorrow from 20:00 UTC. */
const until = new Date().toLocaleDateString('sv-SE', { timeZone: USAGE_TIMEZONE });

describe('growth analytics', () => {
  it('follows a campaign from the visit to the payment, for the developer only', async () => {
    const owner = await api.account('owner');
    api.app.get<{ developerUserId?: string }>(CONFIG).developerUserId = owner.id;
    const ana = await api.account('ana');
    await api.call(null, 'POST', '/public/visit', { page: 'home', landing: true, source: 'meta', medium: 'cpc', campaign: 'nz-hook-a' }, { 'user-agent': 'Mozilla/5.0 (iPhone)' });
    expect((await api.call(ana, 'POST', '/auth/arrival', { group: 'paid', source: 'meta', medium: 'cpc', campaign: 'nz-hook-a' })).status).toBe(204);
    await api.app.get(SubscriptionEventsService).record(ana.id, 'paddle', ['trial', 'paid'], { interval: 'month', currency: 'usd' });
    await new Promise((resolve) => setTimeout(resolve, 200));

    const path = `/usage/analytics?from=${today}&to=${until}&today=${until}`;
    expect((await api.call(ana, 'GET', path)).status).toBe(403);
    const report = await api.call<{
      funnel: Record<string, number>;
      previous: Record<string, number>;
      channels: { key: string; accounts: number; trials: number; paid: number; revenueCents: Record<string, number> }[];
      campaigns: { key: string; visits: number; accounts: number; paid: number }[];
      subscriptions: { totals: Record<string, number> };
    }>(owner, 'GET', path);
    expect(report.status).toBe(200);
    expect(report.body.funnel.trials).toBe(1);
    expect(report.body.funnel.paid).toBe(1);
    expect(report.body.previous.paid).toBe(0);
    const paid = report.body.channels.find((row) => row.key === 'paid');
    expect(paid).toMatchObject({ accounts: 1, trials: 1, paid: 1 });
    expect(paid?.revenueCents['usd']).toBeGreaterThan(0);
    expect(report.body.campaigns.find((row) => row.key === 'meta|nz-hook-a')).toMatchObject({ visits: 1, accounts: 1, paid: 1 });
    expect(report.body.subscriptions.totals['trial']).toBe(1);

    // Counts only: no account id or e-mail anywhere in the answer or in the stored events.
    const text = JSON.stringify(report.body);
    expect(text).not.toContain(ana.id);
    expect(text).not.toContain(ana.email);
    const stored = JSON.stringify(await api.db.collection('subscription_events').find().toArray());
    expect(stored).not.toContain(ana.id);
  });
});
