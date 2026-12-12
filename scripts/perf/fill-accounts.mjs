#!/usr/bin/env node
/**
 * LP-357 part 5: fills an lp-perf database with the rows of many accounts, written straight to Mongo
 * from one seeded database's own documents (so sizes are real), to see what a scan costs at scale.
 * Start the API on the new database first, so every index exists. Local only; drop it afterwards.
 *
 *   node scripts/perf/fill-accounts.mjs --from lp-perf-1 --to lp-perf-10k [--accounts 10000] [--days 90]
 *
 * A third of the accounts are active on a given day: five meals each, and some of them a workout,
 * a weigh-in, messages, likes, comments and posts.
 */
import mongoose from 'mongoose';

const arg = (name, fallback) => {
  const at = process.argv.indexOf(`--${name}`);
  return at > 0 ? process.argv[at + 1] : fallback;
};
const [from, to] = [arg('from', ''), arg('to', '')];
if (!/^lp-perf/.test(from) || !/^lp-perf/.test(to) || from === to) {
  console.error('--from and --to must be two different lp-perf databases');
  process.exit(2);
}
const ACCOUNTS = Number(arg('accounts', 10_000));
const DAYS = Number(arg('days', 90));
const root = await mongoose.createConnection(`mongodb://127.0.0.1:${process.env.LP_MONGO_PORT ?? 27041}`).asPromise();
const source = root.useDb(from).db;
const target = root.useDb(to).db;
const { ObjectId } = mongoose.mongo;
if (await target.collection('meal_entries').countDocuments()) {
  console.error(`${to} already has data`);
  process.exit(2);
}
const sample = async (name, filter = {}) => source.collection(name).findOne(filter);
const ids = Array.from({ length: ACCOUNTS }, () => new ObjectId());
const now = Date.now();
const at = (d) => new Date(now - d * 86_400_000 - Math.floor(Math.random() * 40_000_000));
const buffers = new Map();
async function flush(name) {
  const rows = buffers.get(name);
  buffers.set(name, []);
  if (rows?.length) await target.collection(name).insertMany(rows, { ordered: false });
}
async function put(name, row) {
  // Copies of one document: what is unique per row gets its own value.
  if (row.requestId) row.requestId = String(new ObjectId());
  if (!buffers.has(name)) buffers.set(name, []);
  buffers.get(name).push(row);
  if (buffers.get(name).length >= 10_000) await flush(name);
}
const base = {};
for (const name of ['users', 'meal_entries', 'workout_sessions', 'weigh_ins', 'food_posts', 'post_comments', 'post_likes', 'messages', 'nutrition_profiles', 'auth_sessions', 'social_profiles', 'social_connections']) base[name] = await sample(name);
// The seeded accounts themselves, so one of them can sign in and read the numbers.
await target.collection('users').insertMany(await source.collection('users').find().toArray());
for (const [index, id] of ids.entries()) {
  const userId = String(id);
  await put('users', { ...base.users, _id: id, email: `fill${index}@perf.test`, name: `Person ${index}`, cohort: index % 2000 ? 'friend' : 'team', createdAt: at((index / ACCOUNTS) * DAYS * 2) });
  await put('nutrition_profiles', { ...base.nutrition_profiles, _id: new ObjectId(), userId });
  await put('social_profiles', { ...base.social_profiles, _id: new ObjectId(), userId, username: `fill${index}`, usernameLower: `fill${index}` });
  await put('ai_chat_settings', { _id: new ObjectId(), userId, consent: { openai: new Date().toISOString() } });
}
for (let d = 0; d < DAYS; d += 1) {
  const day = new Date(now - d * 86_400_000).toISOString().slice(0, 10);
  for (let i = d % 3; i < ACCOUNTS; i += 3) {
    const userId = String(ids[i]);
    const createdAt = at(d);
    for (let n = 0; n < 5; n += 1) await put('meal_entries', { ...base.meal_entries, _id: new ObjectId(), userId, day, createdAt, updatedAt: createdAt });
    if (i % 2 === 0) await put('workout_sessions', { ...base.workout_sessions, _id: new ObjectId(), userId, day, status: 'finished', createdAt });
    if (i % 4 === 0) await put('weigh_ins', { ...base.weigh_ins, _id: new ObjectId(), userId, day, createdAt });
    if (i % 10 === 0) await put('food_posts', { ...base.food_posts, _id: new ObjectId(), userId, createdAt });
    if (i % 5 === 0) await put('post_comments', { ...base.post_comments, _id: new ObjectId(), userId, createdAt });
    for (let n = 0; n < 2; n += 1) await put('post_likes', { ...base.post_likes, _id: new ObjectId(), userId, postId: String(new ObjectId()), createdAt });
    if (i % 2) for (let n = 0; n < 4; n += 1) await put('messages', { ...base.messages, _id: new ObjectId(), senderId: userId, conversationId: String(ids[(i * 7) % ACCOUNTS]), createdAt });
  }
}
for (const name of [...buffers.keys()]) await flush(name);
for (const name of buffers.keys()) console.log(name, await target.collection(name).estimatedDocumentCount());
await root.close();
