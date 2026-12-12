#!/usr/bin/env node
/**
 * LP-357 part 5: the money, board, AI, account and admin reads, plus a few of their writes, tagged
 * `r:` (reads) and `rw:` (writes). Fills the money modules first (three loans, incomes, expenses, a
 * year of payments, shares, things to sell) when they are empty. The API must run with
 * DEVELOPER_USER_ID set to the account in LP_CREDS, or the money and admin routes answer 403.
 * Local only.
 *
 *   LP_MONGO=mongodb://127.0.0.1:27041/lp-perf-1 LP_CREDS=tmp/perf-audit/creds.json \
 *     node scripts/perf/sweep-rest.mjs [--runs 3]
 *   node scripts/perf/trace-report.mjs <trace> --tag r:
 */
import { readFileSync } from 'node:fs';
import mongoose from 'mongoose';

const creds = JSON.parse(readFileSync(process.env.LP_CREDS ?? '', 'utf8'));
const mongoUrl = process.env.LP_MONGO ?? '';
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(creds.api) || !/^mongodb:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/lp-perf/.test(mongoUrl)) {
  console.error('both the API and an lp-perf database must be on this machine');
  process.exit(2);
}
const at = process.argv.indexOf('--runs');
const RUNS = at > 0 ? Number(process.argv[at + 1]) : 3;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const login = await fetch(`${creds.api}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-perf-tag': 'rw:login' }, body: JSON.stringify({ email: creds.email, password: creds.password }) });
const token = (await login.json()).accessToken;
async function call(method, path, body, tag) {
  const response = await fetch(creds.api + path, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}), ...(tag ? { 'x-perf-tag': tag } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  if (response.status >= 400) console.error(`! ${method} ${path} → ${response.status} ${text.slice(0, 160)}`);
  if (tag) await sleep(60);
  try {
    return text && response.status < 400 ? JSON.parse(text) : undefined;
  } catch {
    return undefined;
  }
}
const day = (offset) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const userId = JSON.parse(Buffer.from(token.split('.')[1], 'base64url')).sub;
const db = (await mongoose.createConnection(mongoUrl).asPromise()).db;

if (!(await db.collection('loans').countDocuments({ userId }))) {
  await call('PUT', '/cashflow/balance', { amountCents: 320_000, currency: 'GEL', asOf: day(-2) });
  const monthly = (dayOfMonth) => ({ cadence: 'monthly', dayOfMonth, startDate: day(-200) });
  await call('POST', '/cashflow/incomes', { label: 'Salary', amountCents: 900_000, currency: 'GEL', recurrence: monthly(5) });
  await call('POST', '/cashflow/incomes', { label: 'Rent', amountCents: 120_000, currency: 'USD', recurrence: monthly(20) });
  for (let i = 0; i < 12; i += 1) await call('POST', '/cashflow/expenses', { label: `Expense ${i + 1}`, amountCents: 5_000 * (i + 1), currency: 'GEL', kind: 'recurring', recurrence: monthly((i % 28) + 1) });
  for (let i = 0; i < 3; i += 1) {
    const loan = await call('POST', '/loans', { lender: `Lender ${i + 1}`, principalCents: 1_000_000, currency: 'USD', startDate: day(-300), priority: i + 1 });
    for (let p = 0; p < 10; p += 1) await call('POST', `/loans/${loan.id}/payments`, { amountCents: 20_000, currency: 'USD', date: day(-30 * p - 5) });
    await call('POST', `/loans/${loan.id}/plans`, { kind: 'recurring', label: 'Every month', amountCents: 30_000, currency: 'USD', cadence: 'monthly', dayOfMonth: 10, startDate: day(-30), createLinkedExpense: true });
  }
  for (let i = 0; i < 10; i += 1) await call('POST', '/items', { name: `Thing ${i + 1}`, askingPriceCents: 10_000 * (i + 1), currency: 'GEL' });
  const payments = [];
  for (let d = 0; d < 365; d += 1)
    for (let n = 0; n < 5; n += 1) {
      const when = day(-d);
      payments.push({ userId, amountCents: 500 + ((d * 37 + n * 911) % 9000), currency: 'GEL', merchant: `Shop ${(d + n) % 40}`, cardLast4: '1234', at: `${when}T${String(9 + n * 2).padStart(2, '0')}:12:00.000Z`, day: when, direction: 'out', source: 'sms', bank: 'bog', raw: 'x'.repeat(150), status: 'recorded', createdAt: new Date(), updatedAt: new Date() });
    }
  await db.collection('spend_payments').insertMany(payments);
}
const loans = (await call('GET', '/loans')) ?? [];
const firstLoan = (Array.isArray(loans) ? loans : Object.values(loans).find(Array.isArray))?.[0];
const loanId = firstLoan?.id ?? firstLoan?.loan?.id;
const listBoards = async () => {
  const value = (await call('GET', '/boards')) ?? [];
  return Array.isArray(value) ? value : (Object.values(value).find(Array.isArray) ?? []);
};
if (!(await listBoards()).length) {
  await call('POST', '/boards', { key: 'perf', name: 'Perf board', kind: 'side_project' });
  for (let i = 0; i < 40; i += 1) await call('POST', '/boards/perf/tasks', { title: `Task ${i + 1}` });
}
const boardKey = (await listBoards())[0]?.key;
const t = `today=${day(0)}`;
const reads = {
  cashflow: `/cashflow?${t}`, 'cashflow-summary': `/cashflow/summary?${t}`, 'cashflow-snapshot': `/cashflow/snapshot?${t}`, 'cashflow-balance': '/cashflow/balance', 'cashflow-incomes': '/cashflow/incomes', 'cashflow-expenses': '/cashflow/expenses',
  loans: `/loans?${t}`, 'loans-summary': `/loans/summary?${t}`, loan: `/loans/${loanId}?${t}`, 'loan-payments': `/loans/${loanId}/payments`, 'loan-plans': `/loans/${loanId}/plans`,
  spending: `/spending?${t}`, 'spending-day': `/spending/day?${t}&day=${day(0)}`, 'spending-savings': `/spending/savings?${t}`, 'spending-payments': '/spending/payments', 'spending-suggestions': `/spending/suggestions?${t}`, 'spending-gaps': `/spending/gaps?${t}`, 'spending-tokens': '/spending/tokens',
  stocks: `/stocks?${t}`, 'stocks-summary': `/stocks/summary?${t}`, 'stocks-positions': '/stocks/positions', 'stocks-lots': '/stocks/lots', 'stocks-targets': '/stocks/targets', espp: '/stocks/espp', 'espp-projection': `/stocks/espp/projection?${t}`,
  items: '/items', 'items-summary': '/items/summary', personal: '/personal', 'personal-summary': `/personal/summary?${t}`, boards: '/boards', board: `/boards/${boardKey}`, 'board-tasks': `/boards/${boardKey}/tasks`, fx: '/fx',
  'ai-chat': `/ai/chat?${t}`, 'ai-usage': `/ai/usage?${t}`, 'ai-admin-settings': '/ai/admin/settings', 'ai-economics': `/ai/admin/economics?${t}`, billing: `/billing?${t}`,
  'auth-methods': '/auth/methods', 'auth-sessions': '/auth/sessions', 'auth-suspended': '/auth/accounts/suspended', capabilities: '/auth/capabilities', access: '/access/users', policies: '/access/users/policies',
  verification: `/verification?${t}`, 'verification-admin': '/verification/admin', themes: '/themes', errors: '/errors', feedback: '/feedback', 'feedback-unseen': '/feedback/unseen', 'sync-health': '/sync-health', roadmap: '/roadmap',
  usage: `/usage?${t}`, analytics: `/usage/analytics?${t}&from=${day(-29)}&to=${day(0)}`, 'team-board': '/team/board', 'team-integrations': '/team/integrations', 'mcp-tools': '/mcp/tools', 'mcp-openapi': '/mcp/openapi.json', 'assistant-caps': '/page-assistant/caps', 'assistant-overview': '/page-assistant/overview', 'assistant-upcoming': '/page-assistant/upcoming',
  'creator-me': '/creators/me', export: '/account/export',
};
for (let run = 0; run < RUNS; run += 1) for (const [name, path] of Object.entries(reads)) if (name !== 'export' || !run) await call('GET', path, undefined, `r:${name}`);

// What a bank message costs, and an assistant's call over MCP.
const ingest = await call('POST', '/spending/tokens', { label: 'perf sweep', expiresAt: day(30) });
const secret = ingest?.secret ?? ingest?.token;
if (secret)
  for (let i = 0; i < 3; i += 1) {
    await fetch(`${creds.api}/spending/ingest`, { method: 'POST', headers: { 'x-ingest-token': secret, 'content-type': 'application/json', 'x-perf-tag': 'rw:ingest' }, body: JSON.stringify({ bank: 'bog', raw: `Gadaxda: ${10 + i}.00 GEL, Perf Shop ${i}` }) }).then((r) => r.text());
    await sleep(60);
  }
const mcp = (await call('POST', '/mcp/token'))?.token;
for (const [name, body] of [['tools-list', { jsonrpc: '2.0', id: 1, method: 'tools/list' }], ['get-profile', { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'get_profile', arguments: {} } }]])
  for (let i = 0; i < 5; i += 1) {
    await fetch(`${creds.api}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${mcp}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'mcp-session-id': 'perf-sweep-unknown', 'x-perf-tag': `rw:mcp-${name}` }, body: JSON.stringify(body) }).then((r) => r.text());
    await sleep(60);
  }
for (const token of (await call('GET', '/spending/tokens')) ?? []) if (token.label === 'perf sweep') await call('DELETE', `/spending/tokens/${token.id}`);
await db.client.close();
console.log('done');
