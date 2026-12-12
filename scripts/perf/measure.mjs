#!/usr/bin/env node
/**
 * LP-357: sends the hot requests to a LOCAL API one at a time, each named with `x-perf-tag`, so
 * the tracer (trace-preload.cjs) writes their query count, CPU and bytes without overlap.
 *
 *   LP_CREDS=tmp/perf-audit/creds.json node scripts/perf/measure.mjs [--runs 5] [--only reads|writes]
 *   node scripts/perf/trace-report.mjs tmp/perf-audit/measured/trace-measure.ndjson --tag m:
 *
 * Reads are sent --runs times. The writes are the things people complained about: a workout
 * start, a set, a finish and a meal, each once with an Idempotency-Key (as the offline outbox
 * sends them) and once without. It ends with a workout open again, so it can be run repeatedly.
 * The account is the one seed.mjs made. Local only.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

if (!process.env.LP_CREDS) {
  console.error('LP_CREDS must name the file seed.mjs wrote.');
  process.exit(2);
}
const creds = JSON.parse(readFileSync(process.env.LP_CREDS, 'utf8'));
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(creds.api)) {
  console.error('the API in LP_CREDS is not on this machine');
  process.exit(2);
}
const flag = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`);
  return at > 0 ? process.argv[at + 1] : fallback;
};
const RUNS = Number(flag('runs', 5));
const ONLY = flag('only', '');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const objectId = () => randomBytes(12).toString('hex');

async function send(token, tag, method, path, body, headers = {}) {
  const response = await fetch(creds.api + path, {
    method,
    headers: { authorization: `Bearer ${token}`, 'x-perf-tag': `m:${tag}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  if (response.status >= 400) console.error(`! ${tag}: ${method} ${path} → ${response.status} ${text.slice(0, 200)}`);
  // Fire-and-forget work the request started should not land in the next request's CPU figure.
  await sleep(60);
  return text ? JSON.parse(text) : undefined;
}
const login = async (email, password) =>
  (await (await fetch(`${creds.api}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) })).json()).accessToken;

const me = await login(creds.email, creds.password);
const today = creds.phoneToday;
const keyed = () => ({ 'Idempotency-Key': randomUUID() });

if (ONLY !== 'writes') {
  const READS = [
    // The shell and Home, exactly as the browser asked for them (ui-requests.mjs).
    ['auth-me', '/auth/me'],
    ['themes-active', '/themes/active'],
    ['portal', '/portal'],
    ['notifications-config', '/notifications/config'],
    ['ai-plan', `/ai/plan?today=${today}`],
    ['pages', '/pages'],
    ['nutrition-profile', '/nutrition/profile'],
    ['requests-count', '/social/requests/count'],
    ['social-me-light', `/social/me?preview=normal&widgets=none&today=${today}`],
    ['sessions-current', '/training/sessions/current'],
    ['dashboard', '/dashboard'],
    ['messages-unread', '/messages/unread'],
    ['messages-presence', '/messages/presence'],
    ['for-you-metrics', '/posts/for-you/metrics'],
    ['training-profile', '/training/profile'],
    ['follows-suggested', '/follows/suggested'],
    ['for-you', '/posts/for-you'],
    ['engagement', `/posts/${creds.otherPostId}/engagement`],
    // The rest of "What is known" and the other tabs' first reads.
    ['social-me-full', `/social/me?preview=normal&today=${today}`],
    ['social-me-bare', '/social/me'],
    ['explore', '/posts/explore'],
    ['feed', `/posts?today=${today}`],
    ['activity-unseen', '/notifications/activity/unseen'],
    ['activity', '/notifications/activity'],
    ['widgets-today', `/widgets/today?today=${today}`],
    ['nutrition-day', `/nutrition?today=${today}&day=${today}&library=0`],
    ['nutrition-library', '/nutrition/library'],
    ['nutrition-whole', `/nutrition?today=${today}&day=${today}`],
    ['meal-plans', '/nutrition/meal-plans'],
    ['nutrition-cheat', `/nutrition/cheat?today=${today}`],
    ['meal-guess-status', '/nutrition/meal-guess'],
    ['training-summary', `/training/summary?today=${today}`],
    ['conversations', '/messages/conversations'],
    ['chat-messages', `/messages/conversations/${creds.chatId}/messages`],
    ['connections', '/social/connections'],
    ['badges-me', '/badges/me'],
    ['post-detail', `/posts/${creds.postId}`],
    ['post-comments', `/posts/${creds.postId}/comments`],
    ['friend-profile', `/social/profiles/${creds.friendId}?today=${today}`],
    ['media-config', '/media/config'],
    ['settings', '/settings'],
  ];
  for (const [tag, path] of READS) for (let run = 0; run < RUNS; run += 1) await send(me, tag, 'GET', path);
  for (let run = 0; run < RUNS; run += 1) await send(me, 'badges-check', 'POST', `/badges/check?today=${today}`, {});
}

if (ONLY !== 'reads') {
  // Food: one entry as the outbox sends it (device id + key), one as an online tap does.
  await send(me, 'log-food-keyed', 'POST', '/nutrition/entries', { id: objectId(), day: today, slot: 'snack', foodId: creds.foodId, amount: 120 }, keyed());
  await send(me, 'log-food', 'POST', '/nutrition/entries', { day: today, slot: 'snack', foodId: creds.foodId, amount: 120 });

  // Training: a set in the open workout, finish it, start the next from the plan, a set in that.
  const open = await send(me, 'current-before', 'GET', '/training/sessions/current');
  if (open?.id) {
    const row = open.exercises?.[0];
    if (row) {
      await send(me, 'log-set-keyed', 'POST', `/training/sessions/${open.id}/exercises/${row.id}/sets`, { requestId: randomUUID(), id: objectId(), reps: 8, weightGrams: 60_000, loggedAt: new Date().toISOString() }, keyed());
      await send(me, 'log-set', 'POST', `/training/sessions/${open.id}/exercises/${row.id}/sets`, { requestId: randomUUID(), reps: 8, weightGrams: 60_000 });
    }
    await send(me, 'finish', 'POST', `/training/sessions/${open.id}/finish`, {}, keyed());
  }
  await send(me, 'current-none', 'GET', '/training/sessions/current');
  const started = await send(
    me, 'start-workout-keyed', 'POST', '/training/sessions',
    { requestId: randomUUID(), id: objectId(), day: today, startedAt: new Date().toISOString(), planId: creds.planId, planWorkoutId: creds.planWorkoutId },
    keyed(),
  );
  if (started?.id) {
    const detail = await send(me, 'current-after-start', 'GET', '/training/sessions/current');
    const row = detail?.exercises?.[0];
    if (row) await send(me, 'log-set-first', 'POST', `/training/sessions/${started.id}/exercises/${row.id}/sets`, { requestId: randomUUID(), id: objectId(), reps: 8, weightGrams: 60_000, loggedAt: new Date().toISOString() }, keyed());
    await send(me, 'current-after-set', 'GET', '/training/sessions/current');
  }
  // Social writes people do all day.
  await send(me, 'like', 'PUT', `/posts/${creds.otherPostId}/like`, undefined, keyed());
  await send(me, 'unlike', 'DELETE', `/posts/${creds.otherPostId}/like`, undefined, keyed());
  await send(me, 'send-message', 'POST', `/messages/conversations/${creds.chatId}/messages`, { requestId: randomUUID(), text: 'On my way.' });
}
console.log('Sent. Give the tracer two seconds, then: node scripts/perf/trace-report.mjs <trace> --tag m:');
