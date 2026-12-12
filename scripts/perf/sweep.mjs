#!/usr/bin/env node
/**
 * LP-357: asks every read of the people-facing modules once or more, one at a time, on the heavy
 * seeded account, tagged `s:`. The ids it needs come from the API's own lists. Reads only, except
 * that some of the app's reads write (PERF-013, PERF-023). Local only.
 *
 *   LP_CREDS=tmp/perf-audit/creds.json node scripts/perf/sweep.mjs [--runs 3]
 *   node scripts/perf/trace-report.mjs <trace> --tag s:
 *
 * Reads that go to an outside service (food lookup, barcodes, FX, stock prices) are left out.
 */
import { readFileSync } from 'node:fs';

const creds = JSON.parse(readFileSync(process.env.LP_CREDS ?? '', 'utf8'));
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(creds.api)) {
  console.error('the API in LP_CREDS is not on this machine');
  process.exit(2);
}
const at = process.argv.indexOf('--runs');
const RUNS = at > 0 ? Number(process.argv[at + 1]) : 3;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const signIn = async (email, password) =>
  (await (await fetch(`${creds.api}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) })).json()).accessToken;
const token = await signIn(creds.email, creds.password);
async function get(path, tag) {
  const response = await fetch(creds.api + path, { headers: { authorization: `Bearer ${token}`, ...(tag ? { 'x-perf-tag': `s:${tag}` } : {}) } });
  const text = await response.text();
  if (response.status >= 400) console.error(`! ${path} → ${response.status} ${text.slice(0, 160)}`);
  if (tag) await sleep(80);
  try {
    return text && response.status < 400 ? JSON.parse(text) : undefined;
  } catch {
    return undefined;
  }
}
const list = (value, key) => (Array.isArray(value) ? value : (value?.[key] ?? Object.values(value ?? {}).find(Array.isArray) ?? []));
const today = creds.phoneToday;
const sessions = list(await get('/training/sessions'), 'sessions');
// Of the newest finished workouts, the one with the most exercises that have sets: what a summary costs grows with them.
let finished = { sets: -1 };
for (const row of sessions.filter((one) => one.status === 'finished').slice(0, 8)) {
  const sets = ((await get(`/training/sessions/${row.id}`))?.exercises ?? []).filter((one) => one.sets?.length).length;
  if (sets > finished.sets) finished = { id: row.id, sets };
}
const plans = list(await get(`/training/plans`), 'plans');
const me = await get('/social/me?preview=normal&widgets=none');
const comments = list(await get(`/posts/${creds.postId}/comments`), 'comments');
const reads = {
  // Training
  'sessions': '/training/sessions', 'session-detail': `/training/sessions/${finished?.id}`, 'recap': `/training/sessions/${finished?.id}/recap`,
  'plan-update': `/training/sessions/${finished?.id}/plan-update`, 'level': `/training/level?today=${today}`, 'exercises': '/training/exercises', 'exercises-search': '/training/exercises?query=press',
  'exercises-offline': '/training/exercises/offline', 'exercise': `/training/exercises/${creds.liftId}`, 'exercise-history': `/training/exercises/${creds.liftId}/history`,
  'exercise-progress': `/training/exercises/${creds.liftId}/progress`, 'exercise-rank': `/training/exercises/${creds.liftId}/rank`, 'ranks': '/training/ranks', 'plans': '/training/plans',
  'plans-suggested': '/training/plans/suggested', 'plan': `/training/plans/${creds.planId ?? plans[0]?.id}`, 'weigh-recent': '/training/weigh-ins/recent', 'external': '/training/external-workouts',
  'progress': '/training/progress', 'analysis-access': '/training/progress/analysis', 'analyses': '/training/progress/analyses', 'training-summary': `/training/summary?today=${today}`,
  // Food
  'food-day': `/nutrition?today=${today}&day=${today}`, 'food-summary': `/nutrition/summary?today=${today}`, 'foods': '/nutrition/foods', 'foods-public': '/nutrition/foods/public', 'brands': '/nutrition/brands',
  'entries': `/nutrition/entries?from=2000-01-01&to=${today}`, 'meals': '/nutrition/meals', 'weigh-ins': '/nutrition/weigh-ins', 'cheat': `/nutrition/cheat?today=${today}`, 'health': '/nutrition/health',
  'meal-guess': '/nutrition/meal-guess', 'meal-plans': '/nutrition/meal-plans', 'meal-plans-following': `/nutrition/meal-plans/following?today=${today}&day=${today}`, 'meal-scans': '/nutrition/meal-scans',
  // Social
  'inbox': '/messages/conversations', 'chat-view': `/messages/conversations/${creds.chatId}`, 'chat-shared': `/messages/conversations/${creds.chatId}/shared`, 'notif-prefs': '/notifications/preferences', 'notif-devices': '/notifications/devices',
  'posts-search': '/posts/search?q=food', 'fy-preferences': '/posts/for-you/preferences', 'likers': `/posts/${creds.postId}/likes`, 'comments': `/posts/${creds.postId}/comments`,
  ...(comments[0] ? { 'comment-thread': `/posts/${creds.postId}/comments/${comments[0].id}`, 'replies': `/posts/${creds.postId}/comments/${comments[0].id}/replies` } : {}),
  'post': `/posts/${creds.postId}`, 'public-preview': `/public/posts/${creds.postId}/preview`, 'public-portal': `/public/portals/${me?.username}`,
  'social-search': '/social/search?q=em', 'by-username': `/social/usernames/${me?.username}`, 'profile': `/social/profiles/${creds.friendId}?today=${today}`, 'profile-food': `/social/profiles/${creds.friendId}/food?day=${today}&today=${today}`,
  'connections': '/social/connections', 'requests': '/social/requests/count', 'badges-me': '/badges/me', 'badges-person': `/badges/people/${creds.friendId}`,
  'page': `/social/profiles/${creds.pageId}?today=${today}`, 'invites': '/pages/invites/mine', 'identity': '/identity', 'programmes': '/programmes', 'tournaments': `/tournaments?today=${today}`,
  'activity': '/notifications/activity',
};
for (const [tag, path] of Object.entries(reads)) for (let run = 0; run < RUNS; run += 1) await get(path, tag);
