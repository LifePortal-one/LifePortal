#!/usr/bin/env node
/**
 * The store screenshots' demo data for the native app, on a LOCAL stack only: two accounts
 * (Emma, the one on screen, and Lucas, her friend) with a food day, weigh-ins, two weeks of
 * workouts, one in progress, posts, a chat, Plus and a coach conversation. The same data
 * `store-shots.spec.ts` makes, plus what the app's own screens need.
 *
 *   LP_API=http://localhost:3341/api LP_MONGO=mongodb://127.0.0.1:27031 LP_CREDS=/path/creds.json \
 *     node e2e/store/seed-local.mjs
 *
 * It drops and refills the `lp-e2e` database and writes the sign-in it made to the file named
 * by LP_CREDS (never printed). It refuses any API or database that is not on this machine.
 *
 * Steps, as the first argument, so one signed-in app can be photographed in each state:
 *   (none)   everything on a Free account, with a workout left in progress
 *   finish   finishes that workout (for the screens that should not carry its banner)
 *   plus     gives Emma Plus, this month's AI use and a coach conversation
 *   free     takes Plus away again
 */
import { randomBytes, randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { MongoClient } from 'mongodb';

const API = (process.env.LP_API || '').replace(/\/+$/, '');
const MONGO = (process.env.LP_MONGO || '').replace(/\/+$/, '');
const CREDS = process.env.LP_CREDS;
const local = (url) => /^(https?|mongodb):\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/.test(url);
if (!local(API) || !local(MONGO) || !CREDS) {
  console.error('LP_API and LP_MONGO must be on localhost, and LP_CREDS must name a file.');
  process.exit(2);
}

const STEP = process.argv[2] ?? 'base';
if (!['base', 'finish', 'plus', 'free'].includes(STEP)) {
  console.error('Steps: (none), finish, plus, free.');
  process.exit(2);
}

const client = new MongoClient(MONGO);
await client.connect();
const db = client.db('lp-e2e');

async function call(who, method, path, body, headers = {}) {
  const response = await fetch(API + path, {
    method,
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(who ? { authorization: `Bearer ${who.accessToken}` } : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  if (response.status >= 300) throw new Error(`${method} ${path}: ${response.status} ${text.slice(0, 400)}`);
  return text ? JSON.parse(text) : undefined;
}

async function signupCode(email) {
  for (let tries = 0; tries < 40; tries += 1) {
    const mail = await db.collection('dev_mail').findOne({ to: email.toLowerCase(), subject: /is your LifePortal code$/ }, { sort: { createdAt: -1 } });
    if (mail) return /^(\d{6})/.exec(String(mail.subject))?.[1] ?? '';
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`no sign-up code was emailed to ${email}`);
}

async function account(name) {
  const email = `${name.toLowerCase()}@store.test`;
  const password = `pw-${randomUUID()}`;
  const from = { 'X-Forwarded-For': `10.${[...randomBytes(3)].join('.')}` };
  await call(null, 'POST', '/auth/register', { email, password, name, agreed: true, adult: true }, from);
  await call(null, 'POST', '/auth/register/confirm', { email, code: await signupCode(email) }, from);
  await db.collection('users').updateOne({ email }, { $set: { cohort: 'internal', emailVerifiedAt: new Date() } });
  const login = await call(null, 'POST', '/auth/login', { email, password }, from);
  const id = JSON.parse(Buffer.from(login.accessToken.split('.')[1], 'base64url').toString()).sub;
  await db.collection('user_settings').updateOne({ userId: id }, { $set: { userId: id, completedSetupSteps: [], setupDismissed: true } }, { upsert: true });
  return { id, email, password, name, ...login };
}

const pad = (n) => String(n).padStart(2, '0');
const localDay = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const phoneToday = localDay(new Date(Date.now() - 4 * 3600_000));
const serverToday = new Date(Date.now() - 4 * 3600_000).toISOString().slice(0, 10);
const daysAgo = (n) => {
  const date = new Date(`${phoneToday}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() - n);
  return date.toISOString().slice(0, 10);
};

const FOODS = {
  yogurt: { name: 'Greek yogurt', energyKcal: 97, protein: 9, carb: 4, fat: 5 },
  granola: { name: 'Granola', energyKcal: 471, protein: 10, carb: 64, fat: 20 },
  blueberries: { name: 'Blueberries', energyKcal: 57, protein: 0.7, carb: 14, fat: 0.3 },
  chicken: { name: 'Chicken breast, grilled', energyKcal: 165, protein: 31, carb: 0, fat: 3.6 },
  rice: { name: 'Basmati rice, cooked', energyKcal: 121, protein: 3.5, carb: 25, fat: 0.4 },
  broccoli: { name: 'Broccoli', energyKcal: 35, protein: 2.4, carb: 7, fat: 0.4 },
  almonds: { name: 'Almonds', energyKcal: 579, protein: 21, carb: 22, fat: 50 },
  banana: { name: 'Banana', energyKcal: 89, protein: 1.1, carb: 23, fat: 0.3 },
  salmon: { name: 'Salmon fillet, baked', energyKcal: 206, protein: 22, carb: 0, fat: 13 },
  potatoes: { name: 'Baby potatoes, boiled', energyKcal: 77, protein: 2, carb: 17, fat: 0.1 },
  pizza: { name: 'Pizza Margherita', energyKcal: 250, protein: 11, carb: 31, fat: 9 },
  icecream: { name: 'Vanilla ice cream', energyKcal: 207, protein: 3.5, carb: 24, fat: 11 },
};

if (STEP === 'base') {
await db.dropDatabase();
const emma = await account('Emma');
const lucas = await account('Lucas');
const sofia = await account('Sofia');
for (const who of [emma, lucas, sofia]) await call(who, 'GET', '/social/me');
await call(emma, 'PUT', '/social/me', { username: 'emma', displayName: 'Emma Clarke', bio: 'Lifting, cooking, slowly getting stronger.', discoverable: true });
await call(lucas, 'PUT', '/social/me', { username: 'lucas', displayName: 'Lucas Martin', bio: 'Runner. Coffee first.', discoverable: true });
await call(emma, 'PUT', `/social/connections/${lucas.id}`, { action: 'request' });
await call(lucas, 'PUT', `/social/connections/${emma.id}`, { action: 'accept' });
await call(sofia, 'PUT', '/social/me', { username: 'sofia', displayName: 'Sofia Rossi', bio: 'Home cook, weekend hiker.', discoverable: true });
await call(emma, 'PUT', `/social/connections/${sofia.id}`, { action: 'request' });
await call(sofia, 'PUT', `/social/connections/${emma.id}`, { action: 'accept' });
// The free week is already used, so no screen offers it.
await db.collection('entitlements').updateOne({ userId: emma.id }, { $set: { userId: emma.id, trialStartedOn: daysAgo(40), trialUntil: daysAgo(33), trialOffers: 0 } }, { upsert: true });
await call(emma, 'PUT', '/portal', { selectedModules: ['nutrition', 'training'], moduleVisibility: { nutrition: 'friends', training: 'friends' } });
await call(emma, 'PUT', '/training/profile', { shareWorkouts: true, shareRecords: true, shareLevel: true });
console.log('- accounts: done');

// Food.
await call(emma, 'PUT', '/nutrition/profile', { sex: 'female', heightCm: 168, birthDate: '1996-04-12', goal: 'maintain', shareMeals: true, cheatDays: [6] });
const foods = {};
for (const [key, item] of Object.entries(FOODS)) {
  foods[key] = await call(emma, 'POST', '/nutrition/foods', {
    name: item.name, unit: 'g', servingSize: 100, entryMode: 'per_100',
    energyKcal: item.energyKcal,
    proteinMg: Math.round(item.protein * 1000),
    carbMg: Math.round(item.carb * 1000),
    fatMg: Math.round(item.fat * 1000),
  });
}
const days = [...new Set([phoneToday, serverToday])];
const meals = [
  ['breakfast', 'yogurt', 200], ['breakfast', 'granola', 45], ['breakfast', 'blueberries', 80],
  ['lunch', 'chicken', 160], ['lunch', 'rice', 180], ['lunch', 'broccoli', 120],
  ['snack', 'almonds', 25], ['snack', 'banana', 120],
];
for (const day of days) for (const [slot, key, amount] of meals) await call(emma, 'POST', '/nutrition/entries', { day, slot, foodId: foods[key].id, amount });
// The iPad's Food page shows the cheat-day list beside the meals, so it has to hold something.
for (const [key, amount] of [['pizza', 300], ['icecream', 120]]) await call(emma, 'POST', `/nutrition/cheat?today=${phoneToday}`, { foodId: foods[key].id, amount });
for (let n = 14, grams = 64_950; n >= 0; n -= 2, grams -= 150) {
  await call(emma, 'PUT', `/nutrition/weigh-ins?today=${phoneToday}`, { day: daysAgo(n), weightGrams: grams });
}
console.log('- food: done');

// Training.
const lift = (name, muscle) => call(emma, 'POST', '/training/exercises', { name, primaryMuscles: [muscle], equipmentType: 'barbell', measure: 'weight_reps' });
const squat = await lift('Back squat', 'quadriceps');
const bench = await lift('Bench press', 'chest');
const row = await lift('Barbell row', 'lats');
const deadlift = await lift('Deadlift', 'hamstrings');
const workout = async (day, list, finish) => {
  const started = finish ? new Date(`${day}T15:00:00Z`) : new Date(Date.now() - 38 * 60_000);
  const session = await call(emma, 'POST', '/training/sessions', { requestId: randomUUID(), day, startedAt: started.toISOString() });
  let minute = 4;
  for (const [exercise, kg, sets = 3] of list) {
    const added = await call(emma, 'POST', `/training/sessions/${session.id}/exercises`, { requestId: randomUUID(), exerciseId: exercise.id });
    for (let set = 0; set < sets; set++, minute += 5) {
      const loggedAt = new Date(Math.min(started.getTime() + minute * 60_000, Date.now())).toISOString();
      await call(emma, 'POST', `/training/sessions/${session.id}/exercises/${added.id}/sets`, { requestId: randomUUID(), reps: set === 2 ? 6 : 8, weightGrams: kg * 1000, loggedAt });
    }
  }
  if (finish) await call(emma, 'POST', `/training/sessions/${session.id}/finish`, { endedAt: new Date(started.getTime() + 58 * 60_000).toISOString() });
  return session;
};
const plan = [
  [13, [[squat, 60], [bench, 37.5], [row, 40]]],
  [11, [[deadlift, 80], [bench, 37.5], [row, 42.5]]],
  [9, [[squat, 62.5], [bench, 40], [row, 42.5]]],
  [7, [[deadlift, 85], [bench, 40], [row, 45]]],
  [5, [[squat, 65], [bench, 42.5], [row, 45]]],
  [3, [[deadlift, 87.5], [bench, 42.5], [row, 47.5]]],
  [1, [[deadlift, 90], [bench, 42.5], [row, 47.5]]],
];
for (const [n, list] of plan) await workout(daysAgo(n), list, true);
// Left open: the workout in progress, part-way through (the last lift has one set so far).
const live = await workout(phoneToday, [[squat, 67.5], [bench, 45], [row, 47.5, 1]], false);
console.log('- training: done');

// Social. Public, so the For You feed has them; older ones are moved back in time afterwards.
const publish = async (who, title, caption, hoursAgo) => {
  const made = await call(who, 'POST', '/posts', { requestId: randomUUID(), title, caption, audience: 'public' });
  if (hoursAgo) {
    const when = new Date(Date.now() - hoursAgo * 3600_000);
    await db.collection('food_posts').updateOne({ userId: who.id, title }, { $set: { createdAt: when, updatedAt: when } });
  }
  return made;
};
const post = await publish(emma, 'New deadlift best', '90 kg for 8 today. Two weeks ago 80 felt heavy. Slow and steady.', 3);
await call(lucas, 'PUT', `/posts/${post.id}/like`);
await call(sofia, 'PUT', `/posts/${post.id}/like`);
await call(lucas, 'POST', `/posts/${post.id}/comments`, { requestId: randomUUID(), text: 'That is huge, well done! 💪' });
await call(sofia, 'POST', `/posts/${post.id}/comments`, { requestId: randomUUID(), text: 'Slow and steady wins. See you Thursday?' });
const run = await publish(lucas, 'Sunday long run', '18 km along the river, the first cold morning of the year.', 2);
await call(emma, 'PUT', `/posts/${run.id}/like`);
await call(sofia, 'PUT', `/posts/${run.id}/like`);
await publish(sofia, 'Meal prep Sunday', 'Chicken, rice and roasted vegetables for the week. Five lunches done in an hour.', 20);
await publish(lucas, 'First 10 km under 50 minutes', '49:12. Six months ago I could not run three. Keep showing up.', 44);
const chat = await call(emma, 'POST', '/messages/conversations', { userId: lucas.id });
await call(lucas, 'POST', `/messages/conversations/${chat.id}/messages`, { requestId: randomUUID(), text: 'Training tomorrow at 8?' });
await call(emma, 'POST', `/messages/conversations/${chat.id}/messages`, { requestId: randomUUID(), text: 'Yes! Legs day, bring coffee ☕' });
console.log('- social: done');

writeFileSync(CREDS, JSON.stringify({ api: API, email: emma.email, password: emma.password, emmaId: emma.id, postId: post.id, liveSessionId: live.id }, null, 2), { mode: 0o600 });
console.log(`Seeded. Phone day ${phoneToday}, server day ${serverToday}. Sign-in written to LP_CREDS.`);
}

const saved = STEP === 'base' ? null : JSON.parse(readFileSync(CREDS, 'utf8'));

if (STEP === 'finish') {
  const login = await call(null, 'POST', '/auth/login', { email: saved.email, password: saved.password }, { 'X-Forwarded-For': `10.${[...randomBytes(3)].join('.')}` });
  await call(login, 'POST', `/training/sessions/${saved.liveSessionId}/finish`, { endedAt: new Date().toISOString() });
  console.log('- workout finished');
}

if (STEP === 'free') {
  await db.collection('entitlements').updateOne({ userId: saved.emmaId }, { $unset: { plus: '' } });
  console.log('- Plus removed');
}

if (STEP === 'plus') {
const emma = { id: saved.emmaId };
const foods = {};
for (const [key, item] of Object.entries(FOODS)) {
  const row = await db.collection('foods').findOne({ userId: emma.id, name: item.name });
  foods[key] = { id: String(row._id) };
}
// Plus and the coach: rows the app would have after a subscription and a short conversation.
// No AI provider runs here, so the conversation is written as the coach stores it.
const month = phoneToday.slice(0, 7);
await db.collection('entitlements').updateOne({ userId: emma.id }, { $set: { userId: emma.id, plus: { source: 'apple', active: true } } }, { upsert: true });
await db.collection('ai_usage').updateOne(
  { userId: emma.id, month },
  { $set: { userId: emma.id, month, tier: 'plus', photos: 23, followUps: 4, chatMessages: 41, chatTokens: 0, photoCostMicros: 0, chatCostMicros: 1_360_000, headCostMicros: 1_360_000, assistantCostMicros: 0, creditsGranted: 400, failures: 0, capDays: 0, warned: {} } },
  { upsert: true },
);
await db.collection('ai_chat_settings').updateOne(
  { userId: emma.id },
  { $set: { userId: emma.id, consent: { anthropic: phoneToday, openai: phoneToday }, coach: 'head' } },
  { upsert: true },
);
const item = (key, amount) => ({
  ref: { kind: 'own', foodId: foods[key].id },
  name: FOODS[key].name, amount, unit: 'g',
  energyKcal: Math.round((FOODS[key].energyKcal * amount) / 100),
  proteinMg: Math.round(FOODS[key].protein * amount * 10),
});
const at = (minutesAgo) => new Date(Date.now() - minutesAgo * 60_000);
await db.collection('ai_chat_messages').deleteMany({ userId: emma.id });
await db.collection('ai_chat_messages').insertMany([
  { userId: emma.id, role: 'user', text: 'What should I have for dinner to hit my protein today?', createdAt: at(6), updatedAt: at(6) },
  {
    userId: emma.id, role: 'assistant', coach: 'head',
    text: 'You are at about 85 g of protein so far, so dinner needs roughly 40 g more. Baked salmon with potatoes and broccoli gets you there and keeps the day inside your calories. Want me to log it?',
    cards: [{ id: randomUUID(), kind: 'log', day: phoneToday, slot: 'dinner', items: [item('salmon', 180), item('potatoes', 200), item('broccoli', 150)], status: 'proposed' }],
    createdAt: at(5), updatedAt: at(5),
  },
]);
console.log('- plus and coach: done');
}

await client.close();
