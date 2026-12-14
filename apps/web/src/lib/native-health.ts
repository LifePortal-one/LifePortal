'use client';

import { registerPlugin } from '@capacitor/core';
import type { ExternalWorkoutSync, MealEntry, NutritionDay, SessionPage, WeighIn } from '@life-portal/shared-types';
import { api, API_URL } from './api';
import { todayLocal } from './local-day';
import { nativePlatform, nativePluginAvailable } from './native';

/**
 * LP-132: Apple Health, read by the iPhone app itself (`LpHealthPlugin.swift`); the Shortcut is
 * gone. The app asks once (the system's sheet), then reads hourly steps and active energy and the
 * body weights since its last sync and posts them with the person's own session
 * (`POST /nutrition/health/native`). It syncs when the app opens and when it comes back after a
 * while, never more than every `SYNC_EVERY_MS`.
 */
interface ActivityHour {
  type: 'steps' | 'activeEnergy';
  start: string;
  end: string;
  value: number;
}
interface WeightReading {
  id: string;
  at: string;
  grams: number;
  source?: string;
}
export type WriteKind = 'workouts' | 'weight' | 'nutrition';
interface LpHealth {
  isAvailable(): Promise<{ available: boolean }>;
  requestWriteAuthorization(options: { kinds: WriteKind[] }): Promise<Partial<Record<WriteKind, boolean>>>;
  writeStatus(options: { kinds: WriteKind[] }): Promise<Partial<Record<WriteKind, boolean>>>;
  writeWorkouts(options: { workouts: { id: string; version: number; start: string; end: string }[] }): Promise<{ saved: number }>;
  writeWeights(options: { weights: { id: string; version: number; at: string; grams: number }[] }): Promise<{ saved: number }>;
  writeMeals(options: { start: string; end: string; meals: { id: string; at: string; kcal: number; proteinG: number; carbG: number; fatG: number }[] }): Promise<{ saved: number }>;
  setBackgroundUpload(options: { url: string; key: string }): Promise<void>;
  clearBackgroundUpload(): Promise<void>;
  requestAuthorization(): Promise<{ granted: boolean }>;
  readActivity(options: { since: string }): Promise<{ hours: ActivityHour[] }>;
  readWeights(options: { since: string }): Promise<{ weights: WeightReading[] }>;
  readWorkouts(options: { anchor?: string }): Promise<{ workouts: ExternalWorkoutSync['upserts']; deleted: string[]; anchor?: string }>;
}

const LpHealth = registerPlugin<LpHealth>('LpHealth');

export const SYNC_EVERY_MS = 15 * 60 * 1000;
/** How far back the first sync reads activity, and weights. */
const FIRST_ACTIVITY_DAYS = 14;
/**
 * How far back a later sync may reach: everything since the last successful one, up to this.
 * Health is the buffer while the phone is offline (nothing is kept on our side); a long gap is
 * sent in pieces of `HOURS_PER_REQUEST`.
 */
const CATCH_UP_DAYS = 60;
const FIRST_WEIGHT_DAYS = 365;
/** Each later sync rereads the last hours too: an hour still going on was sent half-full. */
const OVERLAP_MS = 3 * 3600 * 1000;
/** The server's cap per request (`HEALTH_MAX_HOURS`). */
const HOURS_PER_REQUEST = 2 * 24 * 31;

const syncedKey = (userId: string) => `lp.health.synced:${userId}`;
/** LP-153: where Health's workout changes were last read up to (an opaque anchor). */
const workoutAnchorKey = (userId: string) => `lp.health.workouts:${userId}`;

/**
 * LP-153: other apps' workouts since the last read, deletions included, to Training. The anchor
 * moves only once the server has them, so nothing is skipped after a failed send.
 */
async function syncWorkouts(userId: string): Promise<void> {
  let anchor: string | undefined;
  try {
    anchor = localStorage.getItem(workoutAnchorKey(userId)) ?? undefined;
  } catch {
    anchor = undefined;
  }
  const read = await LpHealth.readWorkouts(anchor ? { anchor } : {});
  if (read.workouts.length || read.deleted.length) {
    const body: ExternalWorkoutSync = { provider: healthStore().provider, upserts: read.workouts, deletes: read.deleted };
    await api.post('/training/external-workouts/sync', body);
  }
  if (read.anchor) {
    try {
      localStorage.setItem(workoutAnchorKey(userId), read.anchor);
    } catch {
      /* read again next time */
    }
  }
}

/**
 * LP-133: the phone's health store: Apple Health on an iPhone, Health Connect on Android. The same
 * plugin name and calls on both (`LpHealthPlugin.swift`, `LpHealthPlugin.kt`).
 */
export function healthStore(): { provider: 'appleHealth' | 'healthConnect'; name: string; device: string } {
  return nativePlatform() === 'android'
    ? { provider: 'healthConnect', name: 'Health Connect', device: 'phone' }
    : { provider: 'appleHealth', name: 'Apple Health', device: 'iPhone' };
}

/** Whether this app build can read the phone's health store (an app build with the plugin). */
export function healthAvailable(): boolean {
  return nativePluginAvailable('LpHealth');
}

/** Whether this phone has synced Health for this account before (so it may sync on its own). */
export function healthConnectedHere(userId: string): boolean {
  try {
    return localStorage.getItem(syncedKey(userId)) !== null;
  } catch {
    return false;
  }
}

/** Forgets that this phone syncs Health for this account (Disconnect, sign-out), and its upload key. */
export function forgetHealthHere(userId: string): void {
  try {
    localStorage.removeItem(syncedKey(userId));
    localStorage.removeItem(workoutAnchorKey(userId));
    localStorage.removeItem(writeKey(userId));
    localStorage.removeItem(backgroundKey(userId));
    if (localStorage.getItem(BACKGROUND_OWNER) === userId) localStorage.removeItem(BACKGROUND_OWNER);
  } catch {
    /* nothing kept */
  }
  if (healthAvailable()) void LpHealth.clearBackgroundUpload().catch(() => undefined);
}

// ------------------------------------------------------------------ writing (LP-132 step 2)

const writeKey = (userId: string) => `lp.health.write:${userId}`;
const backgroundKey = (userId: string) => `lp.health.background:${userId}`;

/** Which kinds this phone saves to Apple Health for this account (each switched on in Settings). */
export function writeChoices(userId: string): Record<WriteKind, boolean> {
  try {
    const kept = JSON.parse(localStorage.getItem(writeKey(userId)) ?? '{}') as Partial<Record<WriteKind, boolean>>;
    return { workouts: kept.workouts === true, weight: kept.weight === true, nutrition: kept.nutrition === true };
  } catch {
    return { workouts: false, weight: false, nutrition: false };
  }
}

/**
 * Switches one kind on or off. On asks iOS first (the system sheet, for that kind only) and stays
 * off if iOS says no; then writes what there is.
 */
export async function setWriting(userId: string, kind: WriteKind, on: boolean): Promise<boolean> {
  const choices = writeChoices(userId);
  if (on) {
    const status = await LpHealth.requestWriteAuthorization({ kinds: [kind] });
    on = status[kind] === true;
  }
  choices[kind] = on;
  try {
    localStorage.setItem(writeKey(userId), JSON.stringify(choices));
  } catch {
    /* kept for this session only */
  }
  if (on) await writeToHealth(userId).catch(() => undefined);
  return on;
}

/** `yyyy-mm-dd` in the phone's own calendar. */
const localDay = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;

/** When a meal goes into Health: when it was logged, if that was on its day; else the slot's usual hour. */
export function mealTime(entry: Pick<MealEntry, 'day' | 'slot' | 'createdAt'>): Date {
  const logged = entry.createdAt ? new Date(entry.createdAt) : null;
  if (logged && localDay(logged) === entry.day) return logged;
  const [y, m, d] = entry.day.split('-').map(Number);
  const hour = { breakfast: 8, lunch: 13, dinner: 19, snack: 16 }[entry.slot as string] ?? 12;
  return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1, hour);
}

/**
 * Writes to Apple Health what the server has, for the kinds switched on: finished workouts and
 * weigh-ins typed in LifePortal from the last 30 days, and the meals of today and yesterday. Each
 * carries its id, so writing it again replaces it; a day's meals replace that day's earlier ones,
 * so a deleted meal goes too. A weigh-in that came from Health is never written back.
 */
export async function writeToHealth(userId: string): Promise<void> {
  if (!healthAvailable()) return;
  const choices = writeChoices(userId);
  const since = Date.now() - 30 * 86_400_000;
  if (choices.workouts) {
    const page = await api.get<SessionPage>('/training/sessions');
    const workouts = page.sessions
      .filter((session) => session.status === 'finished' && session.endedAt && Date.parse(session.endedAt) >= since)
      .map((session) => ({
        id: `workout:${session.id}`,
        // A changed end time is a new version, so Health replaces the old one.
        version: Math.floor(Date.parse(session.endedAt as string) / 1000),
        start: session.startedAt,
        end: session.endedAt as string,
      }));
    if (workouts.length) await LpHealth.writeWorkouts({ workouts });
  }
  if (choices.weight) {
    const rows = await api.get<WeighIn[]>('/nutrition/weigh-ins');
    const weights = rows
      .filter((row) => !row.source && Date.parse(`${row.day}T12:00:00`) >= since)
      .map((row) => {
        const [y, m, d] = row.day.split('-').map(Number);
        return { id: `weighin:${row.id}`, version: row.version ?? 0, at: new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1, 8).toISOString(), grams: row.weightGrams };
      });
    if (weights.length) await LpHealth.writeWeights({ weights });
  }
  if (choices.nutrition) {
    const today = todayLocal();
    const [ty, tm, td] = today.split('-').map(Number);
    for (const back of [0, 1]) {
      const date = new Date(ty ?? 1970, (tm ?? 1) - 1, (td ?? 1) - back);
      const day = localDay(date);
      const overview = await api.get<NutritionDay>(`/nutrition?today=${today}&day=${day}&library=0`);
      const entries = overview.dayTotals.slots.flatMap((slot) => slot.entries);
      const end = new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1);
      await LpHealth.writeMeals({
        start: date.toISOString(),
        end: end.toISOString(),
        meals: entries.map((entry) => ({
          id: `meal:${entry.id}`,
          at: mealTime(entry).toISOString(),
          kcal: entry.totals.energyKcal,
          proteinG: entry.totals.proteinMg / 1000,
          carbG: entry.totals.carbMg / 1000,
          fatG: entry.totals.fatMg / 1000,
        })),
      });
    }
  }
}

/**
 * Once per phone, account and server address: a key for background weigh-ins (a scale's reading
 * arrives while the app is closed). The key can only send Health readings; Disconnect revokes it,
 * sign-out deletes it.
 *
 * LP-440: the phone keeps the address it was given, so what is remembered here is that address and
 * not only that one was given. When the server moves, the next sync gives the phone the new one;
 * what did not arrive meanwhile is in that sync, which reads Health since the last good one.
 */
async function ensureBackgroundUpload(userId: string): Promise<void> {
  const url = `${API_URL}/nutrition/health/device-upload`;
  try {
    if (localStorage.getItem(backgroundKey(userId)) === url) return;
  } catch {
    return;
  }
  const { key } = await api.post<{ key: string }>('/nutrition/health/device-key');
  await LpHealth.setBackgroundUpload({ url, key });
  try {
    localStorage.setItem(backgroundKey(userId), url);
    localStorage.setItem(BACKGROUND_OWNER, userId);
  } catch {
    /* asked again next time */
  }
}

/**
 * The account the phone's background key sends for. A phone has one key, for one account: when
 * anyone else is signed in, or nobody (a session that ended without Sign out), it is deleted, so a
 * phone lent to someone else never keeps uploading the owner's weigh-ins (and could never upload
 * into the borrower's account: the key only knows the owner's).
 */
const BACKGROUND_OWNER = 'lp.health.backgroundOwner';

export function claimHealthPhone(userId: string | null): void {
  let owner: string | null = null;
  try {
    owner = localStorage.getItem(BACKGROUND_OWNER);
  } catch {
    return;
  }
  if (!owner || owner === userId) return;
  try {
    localStorage.removeItem(BACKGROUND_OWNER);
    localStorage.removeItem(backgroundKey(owner));
  } catch {
    /* nothing kept */
  }
  if (healthAvailable()) void LpHealth.clearBackgroundUpload().catch(() => undefined);
}

/**
 * One weigh-in per day: a day's latest reading, in whole grams, on the phone's own calendar day.
 * Readings outside what a weigh-in allows are left out. Pure, for the test.
 */
export function dailyWeights(readings: WeightReading[]): { day: string; weightGrams: number }[] {
  const byDay = new Map<string, { at: number; grams: number }>();
  for (const reading of readings) {
    const at = Date.parse(reading.at);
    if (!Number.isFinite(at)) continue;
    const date = new Date(at);
    const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    const kept = byDay.get(day);
    if (!kept || at >= kept.at) byDay.set(day, { at, grams: reading.grams });
  }
  return [...byDay.entries()]
    .map(([day, { grams }]) => ({ day, weightGrams: Math.round(grams) }))
    .filter(({ weightGrams }) => weightGrams >= 20_000 && weightGrams <= 400_000)
    .sort((a, b) => a.day.localeCompare(b.day));
}

let running: Promise<SyncResult> | null = null;

export interface SyncResult {
  hours: number;
  weighIns: number;
}

/**
 * Reads Apple Health since the last sync and sends it. `ask` shows the system sheet first (the
 * first time, from a tap); without it, a sync only happens for an account this phone already
 * syncs. Throws on refusal or a failed upload, so a tap can say so.
 */
export async function syncHealth(userId: string, { ask = false } = {}): Promise<SyncResult | null> {
  if (!healthAvailable()) return null;
  if (!ask && !healthConnectedHere(userId)) return null;
  running ??= (async () => {
    try {
      if (ask) await LpHealth.requestAuthorization();
      const now = Date.now();
      let last: number | null = null;
      try {
        const kept = localStorage.getItem(syncedKey(userId));
        last = kept ? Number(kept) : null;
      } catch {
        last = null;
      }
      const activitySince = new Date(last ? Math.max(last - OVERLAP_MS, now - CATCH_UP_DAYS * 86_400_000) : now - FIRST_ACTIVITY_DAYS * 86_400_000);
      const weightSince = new Date(last ? last - OVERLAP_MS : now - FIRST_WEIGHT_DAYS * 86_400_000);
      const [{ hours }, { weights }] = await Promise.all([
        LpHealth.readActivity({ since: activitySince.toISOString() }),
        LpHealth.readWeights({ since: weightSince.toISOString() }),
      ]);
      const days = dailyWeights(weights);
      let weighIns = 0;
      for (let index = 0; index === 0 || index < hours.length; index += HOURS_PER_REQUEST) {
        const answer = await api.post<{ received: number; weighIns: number }>('/nutrition/health/native', {
          provider: healthStore().provider,
          hours: hours.slice(index, index + HOURS_PER_REQUEST),
          ...(index === 0 && days.length ? { weights: days } : {}),
        });
        weighIns += answer.weighIns;
      }
      try {
        localStorage.setItem(syncedKey(userId), String(now));
      } catch {
        /* the next sync rereads a little more */
      }
      // LP-153: other apps' workouts, to Training.
      await syncWorkouts(userId).catch(() => undefined);
      // Step 2: what LifePortal has goes to Health, and the scale may report while the app is closed.
      await writeToHealth(userId).catch(() => undefined);
      await ensureBackgroundUpload(userId).catch(() => undefined);
      return { hours: hours.length, weighIns };
    } finally {
      running = null;
    }
  })();
  return running;
}
