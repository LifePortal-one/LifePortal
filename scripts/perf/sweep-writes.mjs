#!/usr/bin/env node
/**
 * LP-357: makes the everyday saves of the people-facing modules once each, one at a time, on the
 * heavy seeded account, tagged `w:`: foods, meals, plans, a whole workout with its edits, posts,
 * comments, groups, challenges. What it adds it removes again, so the account stays comparable (a
 * few of the diary's entries are the exception). Local only.
 *
 *   LP_CREDS=tmp/perf-audit/creds.json node scripts/perf/sweep-writes.mjs
 *   node scripts/perf/trace-report.mjs <trace> --tag w:
 *
 * A workout left open on the account (by `measure.mjs`) is finished first.
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';

const creds = JSON.parse(readFileSync(process.env.LP_CREDS ?? '', 'utf8'));
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(creds.api)) {
  console.error('the API in LP_CREDS is not on this machine');
  process.exit(2);
}
const today = creds.phoneToday;
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
const objectId = () => Math.floor(Date.now() / 1000).toString(16) + randomBytes(8).toString('hex');
const signIn = async (email, password) =>
  (await (await fetch(`${creds.api}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password }) })).json()).accessToken;
const me = await signIn(creds.email, creds.password);
const friend = await signIn(creds.friendEmail, creds.friendPassword);

/** One request; `tag` empty for the ones that only prepare. Waits, so late work is counted alone. */
async function send(who, tag, method, path, body) {
  const response = await fetch(creds.api + path, {
    method,
    headers: { authorization: `Bearer ${who}`, 'x-lp-today': today, ...(body ? { 'content-type': 'application/json' } : {}), ...(tag ? { 'x-perf-tag': `w:${tag}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  if (response.status >= 400) console.error(`! ${tag} ${method} ${path} → ${response.status} ${text.slice(0, 220)}`);
  await new Promise((resolve) => setTimeout(resolve, 120));
  try {
    return text && response.status < 400 ? JSON.parse(text) : {};
  } catch {
    return {};
  }
}

// ---------------------------------------------------------------- food
const facts = { servingSize: 100, unit: 'g', energyKcal: 200, proteinMg: 20000, fatMg: 5000, carbMg: 20000 };
const food = await send(me, 'food-create', 'POST', '/nutrition/foods', { name: 'Sweep food', ...facts });
await send(me, 'food-edit', 'PATCH', `/nutrition/foods/${food.id}`, { name: 'Sweep food two', ...facts });
await send(me, 'food-brand', 'PATCH', `/nutrition/foods/${food.id}`, { name: 'Sweep food two', brand: 'Sweep brand', ...facts });
const entry = await send(me, 'entry-add', 'POST', '/nutrition/entries', { day: today, slot: 'snack', foodId: food.id, amount: 50 });
await send(me, 'entry-edit', 'PATCH', `/nutrition/entries/${entry.id}`, { amount: 60 });
await send(me, 'entry-repeat', 'POST', '/nutrition/entries/repeat', { sourceDay: today, entryIds: [entry.id], day: today });
await send(me, 'entry-remove', 'DELETE', `/nutrition/entries/${entry.id}`);
const meal = await send(me, 'recipe-create', 'POST', '/nutrition/meals', { name: 'Sweep meal', components: [{ foodId: food.id, amount: 50 }, { foodId: creds.foodId, amount: 80 }] });
await send(me, 'recipe-edit', 'PATCH', `/nutrition/meals/${meal.id}`, { name: 'Sweep meal two' });
await send(me, 'recipe-log', 'POST', `/nutrition/meals/${meal.id}/log`, { day: today, slot: 'snack' });
const dayMeal = await send(me, 'recipe-from-day', 'POST', '/nutrition/meals/from-day', { name: 'Sweep day meal', day: today, slot: 'snack' });
const weighIn = await send(me, 'weigh-in', 'PUT', '/nutrition/weigh-ins', { day: addDays(today, -300), weightGrams: 80000 });
await send(me, 'weigh-in-remove', 'DELETE', `/nutrition/weigh-ins/${weighIn.id}`);
await send(me, 'cheat-add', 'POST', '/nutrition/cheat', { foodId: food.id, amount: 100 });
const cheat = ((await send(me, '', 'GET', '/nutrition/cheat')).queue ?? []).find((row) => row.foodId === food.id);
await send(me, 'cheat-remove', 'DELETE', `/nutrition/cheat/${cheat?.id}`);
await send(me, 'food-profile', 'PUT', '/nutrition/profile', { dayStartHour: 4 });
const mealPlan = await send(me, 'meal-plan-create', 'POST', '/nutrition/meal-plans', { name: 'Sweep week', days: [{ name: 'A', entries: [{ slot: 'breakfast', savedMealId: meal.id }, { slot: 'lunch', foodId: food.id, amount: 100 }] }] });
await send(me, 'meal-plans', 'GET', '/nutrition/meal-plans');
await send(me, 'meal-plan-follow', 'PUT', `/nutrition/meal-plans/${mealPlan.id}/follow`, { today });
await send(me, 'meal-plan-log', 'POST', `/nutrition/meal-plans/${mealPlan.id}/days/${mealPlan.days?.[0]?.id}/log`, { day: today });
await send(me, 'meal-plan-unfollow', 'DELETE', `/nutrition/meal-plans/${mealPlan.id}/follow?today=${today}`);
await send(me, 'meal-plan-remove', 'DELETE', `/nutrition/meal-plans/${mealPlan.id}`);

// ---------------------------------------------------------------- plans and exercises
const strength = { primaryMuscles: ['chest'], equipmentType: 'barbell', measure: 'weight_reps' };
const exercise = await send(me, 'exercise-create', 'POST', '/training/exercises', { name: 'Sweep press', ...strength });
await send(me, 'exercise-edit', 'PATCH', `/training/exercises/${exercise.id}`, { name: 'Sweep press two' });
const planBody = { name: 'Sweep plan', workouts: [{ name: 'Day', exercises: [{ exerciseId: creds.liftId, targets: [{ type: 'working', reps: 8 }] }, { exerciseId: exercise.id, targets: [{ type: 'working', reps: 8 }] }] }] };
const plan = await send(me, 'plan-create', 'POST', '/training/plans', { requestId: randomUUID(), ...planBody });
await send(me, 'plan-edit', 'PUT', `/training/plans/${plan.id}`, { ...planBody, name: 'Sweep plan two', workouts: plan.workouts?.map(({ id, revision, name, exercises }) => ({ id, revision, name, exercises: exercises.map((row) => ({ id: row.id, exerciseId: row.exerciseId, targets: [{ type: 'working', reps: 9 }] })) })) ?? planBody.workouts });
const copy = await send(me, 'plan-copy', 'POST', `/training/plans/${plan.id}/copy`, { requestId: randomUUID() });
await send(me, 'plan-remove', 'DELETE', `/training/plans/${copy.id}`);
await send(me, 'plan-remove', 'DELETE', `/training/plans/${plan.id}`);

// ---------------------------------------------------------------- a workout, edited the whole way
const open = await send(me, '', 'GET', '/training/sessions/current');
if (open.id) await send(me, '', 'POST', `/training/sessions/${open.id}/finish`, {});
const started = await send(me, 'workout-start', 'POST', '/training/sessions', { requestId: randomUUID(), id: objectId(), day: today, planId: creds.planId, planWorkoutId: creds.planWorkoutId, startedAt: new Date().toISOString() });
const at = `/training/sessions/${started.id}`;
await send(me, 'workout-add-exercise', 'POST', `${at}/exercises`, { requestId: randomUUID(), id: objectId(), exerciseId: exercise.id });
let rows = (await send(me, '', 'GET', at)).exercises ?? [];
await send(me, 'workout-reorder', 'POST', `${at}/exercises/order`, { ids: rows.map((row) => row.id).reverse() });
await send(me, 'workout-edit-exercise', 'PATCH', `${at}/exercises/${rows[0]?.id}`, { notes: 'sweep' });
await send(me, 'workout-swap', 'POST', `${at}/exercises/${rows.at(-1)?.id}/swap`, { requestId: randomUUID(), id: objectId(), exerciseId: creds.liftId });
for (let i = 0; i < 2; i += 1) await send(me, 'set-add', 'POST', `${at}/exercises/${rows[0]?.id}/sets`, { requestId: randomUUID(), id: objectId(), reps: 8, weightGrams: 60_000, loggedAt: new Date().toISOString() });
rows = (await send(me, '', 'GET', at)).exercises ?? [];
const set = rows.find((row) => row.sets?.length > 1)?.sets?.[0];
await send(me, 'set-edit', 'PATCH', `/training/sets/${set?.id}`, { reps: 9 });
await send(me, 'set-remove', 'DELETE', `/training/sets/${set?.id}`);
await send(me, 'workout-pause', 'POST', `${at}/pause`, {});
await send(me, 'workout-resume', 'POST', `${at}/resume`, {});
await send(me, 'rest-alarm', 'PUT', `${at}/rest-alarm`, { at: new Date(Date.now() + 90_000).toISOString() });
await send(me, 'rest-alarm-clear', 'PUT', `${at}/rest-alarm`, { at: null });
await send(me, 'workout-remove-exercise', 'DELETE', `${at}/exercises/${rows.find((row) => !row.sets?.length)?.id}`);
await send(me, 'workout-edit', 'PATCH', at, { notes: 'sweep' });
await send(me, 'workout-finish', 'POST', `${at}/finish`, {});
await send(me, 'workout-recap', 'GET', `${at}/recap`);
await send(me, 'workout-plan-update', 'GET', `${at}/plan-update`);
await send(me, 'workout-remove', 'DELETE', at);
await send(me, 'exercise-remove', 'DELETE', `/training/exercises/${exercise.id}`);
await send(me, 'training-profile', 'PUT', '/training/profile', { defaultRestSeconds: 90 });
let long = { n: 0 };
for (const row of ((await send(me, '', 'GET', '/training/sessions')).sessions ?? []).filter((one) => one.status === 'finished').slice(0, 8)) {
  const n = ((await send(me, '', 'GET', `/training/sessions/${row.id}`)).exercises ?? []).filter((one) => one.sets?.length).length;
  if (n > long.n) long = { id: row.id, n };
}
if (long.id) await send(me, `recap-${long.n}-exercises`, 'GET', `/training/sessions/${long.id}/recap`);

// ---------------------------------------------------------------- posts
const post = await send(me, 'post-create', 'POST', '/posts', { requestId: randomUUID(), title: '', caption: 'sweep', audience: 'public' });
await send(me, 'post-edit', 'PATCH', `/posts/${post.id}`, { title: '', caption: 'sweep two', audience: 'public' });
await send(me, 'post-audience', 'PATCH', `/posts/${post.id}/audience`, { audience: 'friends' });
await send(me, 'post-audience', 'PATCH', `/posts/${post.id}/audience`, { audience: 'public' });
await send(friend, 'post-repost', 'PUT', `/posts/${post.id}/repost`);
await send(friend, 'post-unrepost', 'DELETE', `/posts/${post.id}/repost`);
const comment = await send(friend, 'comment-add', 'POST', `/posts/${post.id}/comments`, { requestId: randomUUID(), text: 'sweep' });
await send(me, 'comment-like', 'PUT', `/posts/${post.id}/comments/${comment.id}/like`);
await send(me, 'comment-unlike', 'DELETE', `/posts/${post.id}/comments/${comment.id}/like`);
await send(me, 'comment-remove', 'DELETE', `/posts/${post.id}/comments/${comment.id}`);
await send(friend, 'not-interested', 'PUT', `/posts/${post.id}/not-interested`);
await send(friend, 'not-interested-undo', 'DELETE', `/posts/${post.id}/not-interested`);
await send(friend, 'hide-author', 'PUT', `/posts/${post.id}/hide-author`);
await send(friend, 'hide-author-undo', 'DELETE', `/posts/${post.id}/hide-author`);
const feed = ((await send(me, '', 'GET', '/posts/explore')).posts ?? []).map((row) => row.id);
await send(me, 'post-views', 'POST', '/posts/views', { ids: feed.slice(0, 10) });
await send(me, 'feed-metrics', 'POST', '/posts/for-you/metrics/events', { visit: true, events: feed.slice(0, 10).map((postId) => ({ postId, type: 'impression' })) });
await send(me, 'post-remove', 'DELETE', `/posts/${post.id}`);

// ---------------------------------------------------------------- chats, groups, challenges
const chat = `/messages/conversations/${creds.chatId}`;
await send(me, 'chat-sync', 'POST', `${chat}/sync`, {});
await send(me, 'typing', 'PUT', '/messages/typing', { show: true });
await send(me, 'online', 'PUT', '/messages/online', { show: true });
const message = await send(me, 'message-send', 'POST', `${chat}/messages`, { requestId: randomUUID(), text: 'sweep' });
await send(friend, 'message-react', 'PUT', `${chat}/messages/${message.id}/reaction`, { emoji: '👍' });
await send(friend, 'message-unreact', 'DELETE', `${chat}/messages/${message.id}/reaction`);
await send(me, 'message-unsend', 'DELETE', `${chat}/messages/${message.id}`);
const group = await send(me, 'group-create', 'POST', '/messages/groups', { title: 'Sweep group', memberIds: [creds.friendId] });
if (group.id) {
  const { challenge = {} } = await send(me, 'challenge-create', 'POST', '/challenges', { groupId: group.id, metric: 'workouts', days: 7, startDay: today });
  await send(friend, 'challenge-join', 'POST', `/challenges/${challenge.id}/join`, {});
  await send(me, 'challenge-list', 'GET', `/challenges?groupId=${group.id}`);
  await send(me, 'challenge-one', 'GET', `/challenges/${challenge.id}`);
  await send(me, 'challenge-share', 'POST', `/challenges/${challenge.id}/share`, {});
  await send(friend, 'challenge-leave', 'DELETE', `/challenges/${challenge.id}/join`);
  await send(me, 'group-message', 'POST', `/messages/conversations/${group.id}/messages`, { requestId: randomUUID(), text: 'sweep' });
  await send(me, 'group-edit', 'PATCH', `/messages/groups/${group.id}`, { title: 'Sweep group two' });
  await send(me, 'group-remove-member', 'DELETE', `/messages/groups/${group.id}/members/${creds.friendId}`);
}
await send(me, 'follow', 'PUT', `/follows/${creds.pageId}`);
await send(me, 'notification-settings', 'PUT', '/notifications/preferences', { enabled: true });
await send(me, 'activity-seen', 'POST', '/notifications/activity/seen', {});

// ---------------------------------------------------------------- the rare saves
const settings = await send(me, '', 'GET', '/settings');
await send(me, 'settings', 'PUT', '/settings', { displayCurrency: settings.displayCurrency ?? 'GEL' });
await send(me, 'home-order', 'PUT', '/dashboard/order', { order: settings.widgetOrder ?? [] });
await send(me, 'home-size', 'PUT', '/dashboard/size', { id: 'nutrition', size: settings.widgetSizes?.nutrition ?? 'full' });
await send(me, 'portal-arrangement', 'PUT', '/portal/arrangement', { order: settings.portalOrder ?? [], sizes: settings.portalSizes ?? {} });
await send(me, 'badges-equip', 'PUT', '/badges/me/equipped', { badgeIds: [] });
await send(me, 'chat-mute', 'PUT', `${chat}/mute`, { muted: false });
await send(me, 'for-you-interests', 'PUT', '/posts/for-you/preferences', { interests: [] });
await send(me, 'for-you-reset', 'POST', '/posts/for-you/reset', {});
await send(me, 'for-you-metrics-choice', 'PUT', '/posts/for-you/metrics', { optedOut: false });
const brand = await send(me, 'brand-create', 'POST', '/nutrition/brands', { name: `Sweep ${randomBytes(3).toString('hex')}` });
await send(me, 'brand-edit', 'PATCH', `/nutrition/brands/${brand.id}`, { name: `Sweep ${randomBytes(3).toString('hex')}` });
await send(me, 'brand-remove', 'DELETE', `/nutrition/brands/${brand.id}`);
await send(me, '', 'POST', '/nutrition/cheat', { foodId: food.id, amount: 100 });
const queue = (await send(me, '', 'GET', '/nutrition/cheat')).queue ?? [];
const treat = queue.find((row) => row.foodId === food.id);
await send(me, 'cheat-edit', 'PATCH', `/nutrition/cheat/${treat?.id}`, { note: 'sweep' });
await send(me, 'cheat-order', 'POST', '/nutrition/cheat/order', { order: queue.map((row) => row.id) });
await send(me, 'cheat-log', 'POST', `/nutrition/cheat/${treat?.id}/log`, { day: today, slot: 'snack' });
await send(me, '', 'DELETE', `/nutrition/cheat/${treat?.id}`);
const health = { provider: 'appleHealth', deletes: [], upserts: Array.from({ length: 10 }, (_, i) => ({ healthId: `sweep-${i}`, activity: 'run', sourceName: 'sweep', startedAt: `${addDays(today, -400 - i)}T08:00:00Z`, endedAt: `${addDays(today, -400 - i)}T09:00:00Z`, day: addDays(today, -400 - i), durationSeconds: 3600 })) };
await send(me, 'health-workouts-10', 'POST', '/training/external-workouts/sync', health);
await send(me, '', 'POST', '/training/external-workouts/sync', { provider: 'appleHealth', upserts: [], deletes: health.upserts.map((row) => row.healthId) });
const live = await send(me, '', 'POST', '/training/sessions', { requestId: randomUUID(), id: objectId(), day: today, planId: creds.planId, planWorkoutId: creds.planWorkoutId, startedAt: new Date().toISOString() });
await send(me, 'lock-screen-key', 'POST', '/training/live-workout/key', { sessionId: live.id });
await send(me, '', 'DELETE', `/training/sessions/${live.id}`);
for (const id of [meal.id, dayMeal.id]) await send(me, 'recipe-remove', 'DELETE', `/nutrition/meals/${id}`);
await send(me, 'food-remove', 'DELETE', `/nutrition/foods/${food.id}`);
