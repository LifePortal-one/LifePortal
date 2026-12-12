'use client';
import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import type { WidgetColours, WidgetSnapshot } from '@life-portal/shared-types';
import { api, onSuccessfulWrite, tokens } from './api';
import { revalidate } from './hooks';
import { todayLocal } from './local-day';
import { nativePluginAvailable } from './native';

/**
 * LP-143: the phone's home-screen and lock-screen widgets. They draw what the app last handed
 * over and never call the API, so the app refreshes them a few seconds after a meal or a workout is
 * saved, and otherwise only when what they show may be old (LP-380): on opening, on coming back after
 * a quarter of an hour, and on leaving with something saved since. Signing out clears them.
 */
interface LpWidgetsPlugin {
  update(options: { snapshot: string }): Promise<void>;
  clear(): Promise<void>;
  /** A food was logged with a widget's button: what is on screen is fetched again. */
  addListener(event: 'widgetLogged', listener: () => void): Promise<PluginListenerHandle>;
  /** Start or + on a widget: open this screen (an app path, e.g. `/nutrition?log=1`). */
  addListener(event: 'widgetOpen', listener: (data: { path: string }) => void): Promise<PluginListenerHandle>;
}
const LpWidgets = registerPlugin<LpWidgetsPlugin>('LpWidgets');
const available = () => nativePluginAvailable('LpWidgets');

/**
 * LP-143: the food widget's + opens `/nutrition?log=1`. Like Start, it becomes a one-time request
 * that Food takes once (mounted already, or when it mounts).
 */
export const WIDGET_LOG_EVENT = 'lp:widget-log-food';
let pendingLog = false;
export function requestWidgetLog(): void {
  pendingLog = true;
  window.dispatchEvent(new Event(WIDGET_LOG_EVENT));
}
export function takeWidgetLog(): boolean {
  const asked = pendingLog;
  pendingLog = false;
  return asked;
}

let running: Promise<void> | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;

/** The numbers the widgets have: when they were read, for which day, and whether something was saved since. */
let readAt = 0;
let readDay = '';
let saved = false;
const FRESH_FOR_MS = 15 * 60 * 1000;

/** Reads today's numbers and hands them to the widgets. Never throws. */
export function refreshWidgets(): Promise<void> {
  if (!available() || !tokens.present) return Promise.resolve();
  if (running) return running;
  const day = todayLocal();
  // What is saved while this is on its way is not in the answer, so it marks them old again.
  saved = false;
  const whose = tokens.subject;
  running = api
    .get<WidgetSnapshot>(`/widgets/today?today=${day}`)
    .then(async (snapshot) => {
      // Signed out, or somebody else, while it was on its way: not theirs to show.
      if (tokens.subject !== whose) return;
      await LpWidgets.update({ snapshot: JSON.stringify({ ...snapshot, colours: themeColours() }) });
      readAt = Date.now();
      readDay = day;
    })
    .catch(() => {
      saved = true;
    })
    .finally(() => {
      running = null;
    });
  return running;
}

/** Only when the widgets may show something old. `leaving`: the app is going out of sight. */
export function refreshOldWidgets(leaving = false): void {
  const age = Date.now() - readAt;
  if (saved || readDay !== todayLocal() || (!leaving && !(age >= 0 && age < FRESH_FOR_MS))) void refreshWidgets();
}

/** After a write: once things settle, so a meal of five foods refreshes once. */
function soon() {
  clearTimeout(timer);
  timer = setTimeout(() => void refreshWidgets(), 4000);
}

/** Signing out: the widgets stop showing this account's numbers at once. */
export function clearWidgets(): void {
  clearTimeout(timer);
  readAt = 0;
  readDay = '';
  if (available()) void LpWidgets.clear().catch(() => undefined);
}

/** Sets, rests, notes and exercises of an open workout. Starting, finishing and deleting one are not here. */
const DURING_A_WORKOUT = /^\/training\/(sets|live-workout|sessions\/[^/]+\/(exercises|rest-alarm|pause|resume))\b/;

/** Starts the refreshing; returns the way to stop it. Mounted once by the native shell. */
export function startWidgetSync(open: (path: string) => void): () => void {
  if (!available()) return () => undefined;
  refreshOldWidgets();
  const handles = [
    LpWidgets.addListener('widgetLogged', () => {
      void revalidate('/nutrition');
      soon();
    }),
    LpWidgets.addListener('widgetOpen', ({ path }) => {
      if (path.startsWith('/') && !path.startsWith('//')) open(path);
    }),
  ];
  const visibility = () => refreshOldWidgets(document.visibilityState === 'hidden');
  document.addEventListener('visibilitychange', visibility);
  const stopWrites = onSuccessfulWrite((_method, path) => {
    // Food and training, and the coach's cards (a logged meal, a weigh-in, a plan).
    if (!/^\/(nutrition|training|programmes|ai\/chat\/messages\/[^/]+\/cards)\b/.test(path)) return;
    saved = true;
    // LP-380: a set changes nothing the widgets say until the workout is finished (a record it made
    // shows then, or when the app is left), so a workout is not a read after every set.
    if (!DURING_A_WORKOUT.test(path)) soon();
  });
  return () => {
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', visibility);
    stopWrites();
    for (const handle of handles) void handle.then((h) => h.remove()).catch(() => undefined);
  };
}

/** The theme's colours on screen now, as `r g b`, so the widgets match the app (LP-143). */
function themeColours(): WidgetColours | undefined {
  const style = getComputedStyle(document.documentElement);
  const read = (name: string) => style.getPropertyValue(name).trim();
  const colours = {
    accent: read('--accent'),
    kcal: read('--macro-kcal'),
    protein: read('--macro-protein'),
    carb: read('--macro-carbs'),
    fat: read('--macro-fat'),
    food: read('--train-legs-solid'),
    training: read('--train-arms-solid'),
    danger: read('--danger-solid'),
  };
  return Object.values(colours).every((value) => /^\d{1,3} \d{1,3} \d{1,3}$/.test(value)) ? colours : undefined;
}
