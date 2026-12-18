import { decorateEntry, dayTotals, foodListOrder, weekBalance } from '@life-portal/shared-domain';
import type { FoodWithUsage, LoggedFoods, MealEntry, MealSlot, NutritionDay, NutritionLibrary, NutritionOverview, WeekBalance, WeekDayBalance, WeighIn } from '@life-portal/shared-types';

/**
 * Offline food (spec 029, issue #18): the day as the person sees it is the last overview the
 * server sent (kept on the device) with the meals and weigh-ins still waiting in the outbox
 * applied on top. Pure: the same outbox and copy always give the same day, so a reload shows
 * exactly what was there before it.
 *
 * Totals are recomputed with the same domain functions the server uses (`decorateEntry`,
 * `dayTotals`), so they match after sync — except when the food was corrected meanwhile, because
 * the server snapshots the food as it is when the meal arrives (the snapshot rule). A meal not yet
 * saved is marked `unsaved` and never presented as saved.
 */

/** A meal row as built on the device: no `userId`, no derived fields. */
export type LocalEntry = Omit<MealEntry, 'totals' | 'servings' | 'userId' | 'createdAt' | 'updatedAt'>;

export type NutritionWriteMeta =
  | { op: 'entry.add'; entry: LocalEntry }
  | { op: 'meal.log'; mealId: string; entries: LocalEntry[] }
  /** LP-426: several foods saved as one: a photographed plate, an earlier meal repeated. */
  | { op: 'entry.batch'; entries: LocalEntry[] }
  | {
      op: 'entry.patch';
      entryId: string;
      patch: { day?: string; slot?: MealSlot; amount?: number; note?: string };
      /** Spec 030: the version the correction was made against. */
      baseVersion?: number;
      /** Spec 030: the meal as it was, to log it again if another device deleted it. */
      was?: LocalEntry;
    }
  | { op: 'entry.remove'; entryId: string }
  /** LP-470: a meal's foods in the order the person put them (bookkeeping: no version). */
  | { op: 'entry.order'; day: string; slot: MealSlot; ids: string[] }
  | {
      op: 'weighin.put';
      day: string;
      weightGrams: number;
      bodyFatPct?: number;
      note?: string;
      /** Spec 030: the day's weigh-in version this device saw (0: none). */
      baseVersion?: number;
    }
  | { op: 'weighin.remove'; weighInId: string; day: string };

/** A meal on screen. `unsaved` while it (or a change to it) has not reached the server. */
export type ShownEntry = MealEntry & { unsaved?: boolean };

export interface OverlayWrite {
  meta: NutritionWriteMeta;
  /** Acknowledged by the server, waiting only for the refetch. */
  settled?: boolean;
}

export function nutritionMetaOf(meta: unknown): NutritionWriteMeta | undefined {
  const value = meta as Partial<NutritionWriteMeta> | undefined;
  return value && typeof value === 'object' && typeof value.op === 'string' ? (value as NutritionWriteMeta) : undefined;
}

/** The entry ids a write creates, so later writes about them can wait for it (`dependsOn`). */
export function createdEntryIds(meta: NutritionWriteMeta): string[] {
  if (meta.op === 'entry.add') return [meta.entry.id];
  if (meta.op === 'meal.log' || meta.op === 'entry.batch') return meta.entries.map((entry) => entry.id);
  return [];
}

function shown(entry: LocalEntry | MealEntry, unsaved: boolean): ShownEntry {
  const row = decorateEntry({ userId: '', createdAt: '', updatedAt: '', ...entry } as Omit<MealEntry, 'totals' | 'servings'>);
  return unsaved ? { ...row, unsaved: true } : row;
}

/**
 * Every meal the writes know of, by id: the server's rows for the viewed day, plus rows created
 * or moved by the writes (which may belong to any day).
 */
function applyEntries(base: MealEntry[], writes: readonly OverlayWrite[]): ShownEntry[] {
  const rows = new Map<string, ShownEntry>(base.map((entry) => [entry.id, entry]));
  for (const { meta, settled } of writes) {
    const unsaved = !settled;
    switch (meta.op) {
      case 'entry.add':
        if (!rows.has(meta.entry.id)) rows.set(meta.entry.id, shown(meta.entry, unsaved));
        break;
      case 'meal.log':
      case 'entry.batch':
        for (const entry of meta.entries) if (!rows.has(entry.id)) rows.set(entry.id, shown(entry, unsaved));
        break;
      case 'entry.patch': {
        const current = rows.get(meta.entryId);
        if (!current) break;
        const next = { ...current };
        if (meta.patch.day) next.day = meta.patch.day;
        if (meta.patch.slot) next.slot = meta.patch.slot;
        if (meta.patch.amount != null) next.amount = meta.patch.amount;
        if (meta.patch.note != null) next.note = meta.patch.note;
        // LP-472: as on the server, a food moved to another meal or day goes to the end of it.
        if (next.slot !== current.slot || next.day !== current.day) delete next.position;
        if (meta.baseVersion !== undefined) next.version = Math.max(current.version ?? 0, meta.baseVersion + 1);
        // The snapshot is never refreshed by a correction, here or on the server.
        rows.set(meta.entryId, shown(next, unsaved || Boolean(current.unsaved)));
        break;
      }
      case 'entry.remove':
        rows.delete(meta.entryId);
        break;
      case 'entry.order':
        meta.ids.forEach((id, position) => {
          const current = rows.get(id);
          if (current && current.day === meta.day) rows.set(id, { ...current, position });
        });
        break;
      default:
        break;
    }
  }
  return [...rows.values()];
}

function applyWeighIns(base: WeighIn[], writes: readonly OverlayWrite[]): WeighIn[] {
  const byDay = new Map(base.map((row) => [row.day, row]));
  for (const { meta } of writes) {
    if (meta.op === 'weighin.put') {
      const existing = byDay.get(meta.day);
      byDay.set(meta.day, {
        ...(existing ?? { id: `local:${meta.day}`, userId: '', createdAt: '', updatedAt: '' }),
        day: meta.day,
        weightGrams: meta.weightGrams,
        ...(meta.bodyFatPct != null ? { bodyFatPct: meta.bodyFatPct } : {}),
        ...(meta.note != null ? { note: meta.note } : {}),
        ...(meta.baseVersion !== undefined ? { version: Math.max(existing?.version ?? 0, meta.baseVersion + 1) } : {}),
      } as WeighIn);
      if (meta.bodyFatPct == null) delete (byDay.get(meta.day) as Partial<WeighIn>).bodyFatPct;
    }
    if (meta.op === 'weighin.remove') byDay.delete(meta.day);
  }
  return [...byDay.values()].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
}

/**
 * The overview with the writes applied. The day's slots and totals are recomputed; the week's
 * figure for that day moves by the same amount. Other derived figures (banked calories, the
 * cheat-day countdown, suggestions) stay the server's until it answers.
 */
export function overlayOverview<T extends NutritionDay>(base: T, writes: readonly OverlayWrite[]): T {
  if (!writes.length) return base;
  const entries = applyEntries(entriesOf(base), writes).filter((entry) => entry.day === base.day);
  return { ...withEntries(base, entries), ...(base.weighIns ? { weighIns: applyWeighIns(base.weighIns, writes) } : {}) };
}

const entriesOf = (day: NutritionDay): MealEntry[] => day.dayTotals.slots.flatMap((slot) => slot.entries);

/** The day with these meals instead of its own, and the figures that follow from them. */
function withEntries<T extends NutritionDay>(base: T, entries: ShownEntry[]): T {
  const totals = dayTotals(base.day, entries);
  const delta = totals.totals.energyKcal - base.dayTotals.totals.energyKcal;
  const days = base.week.days.map((day) =>
    day.day === base.day ? { ...day, eatenKcal: day.eatenKcal + delta, logged: totals.entryCount > 0 || (mealsNotKept(base) && day.logged) } : day,
  );
  const eatenKcal = base.week.eatenKcal + (days.some((day) => day.day === base.day) ? delta : 0);
  return {
    ...base,
    dayTotals: totals,
    week: {
      ...base.week,
      days,
      eatenKcal,
      daysLogged: days.filter((day) => day.logged).length,
      ...(base.week.targetKcal != null ? { differenceKcal: eatenKcal - base.week.targetKcal } : {}),
    },
  };
}

const isEntry = (value: unknown): value is MealEntry =>
  !!value && typeof value === 'object' && typeof (value as MealEntry).id === 'string' && typeof (value as MealEntry).day === 'string' && !!(value as MealEntry).facts;

/** The meals in a write's answer: one, several, or several with the foods made for them (`LoggedFoods`). */
export function savedEntriesOf(result: unknown): MealEntry[] {
  const several = (result as Partial<LoggedFoods> | undefined)?.entries ?? result;
  return (Array.isArray(several) ? several : [several]).filter(isEntry);
}

/** LP-426: the foods a write's answer says are new to the person's foods. */
export const savedFoodsOf = (result: unknown): FoodWithUsage[] => (result as Partial<LoggedFoods> | undefined)?.foods ?? [];

/** LP-427: the lists with foods the server just added, without reading them all again. */
export function withFoods(library: NutritionLibrary, added: readonly FoodWithUsage[]): NutritionLibrary {
  const known = new Set(library.foods.map((food) => food.id));
  const fresh = added.filter((food) => !food.archived && !known.has(food.id));
  return fresh.length ? { ...library, foods: [...library.foods, ...fresh].sort(foodListOrder) } : library;
}

/**
 * LP-378: a kept day once the server has a write: the write, with the meals as the server saved
 * them where it sent them (its own snapshot of the food, its version). Nothing is read again.
 */
export function withFoodAnswer<T extends NutritionDay>(day: T, meta: NutritionWriteMeta, result: unknown): T {
  const saved = savedEntriesOf(result);
  if (meta.op === 'entry.remove' || meta.op === 'entry.order' || meta.op === 'weighin.put' || meta.op === 'weighin.remove' || !saved.length)
    return overlayOverview(day, [{ meta, settled: true }]);
  const byId = new Map(saved.map((entry) => [entry.id, entry]));
  const before = entriesOf(day);
  const known = new Set(before.map((entry) => entry.id));
  const entries = [...before.map((entry) => byId.get(entry.id) ?? entry), ...saved.filter((entry) => !known.has(entry.id))]
    .filter((entry) => entry.day === day.day)
    // As the server lists a day: in the order the meals were written down.
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return withEntries(day, entries);
}

/** LP-378: the lists after a write: a weigh-in in its place, a food just eaten counted and moved up. */
export function withLibraryWrite(held: NutritionLibrary, meta: NutritionWriteMeta, result?: unknown): NutritionLibrary {
  const library = withFoods(held, savedFoodsOf(result));
  if (meta.op === 'weighin.put' || meta.op === 'weighin.remove') return { ...library, weighIns: applyWeighIns(library.weighIns, [{ meta }]) };
  // A food added from the database with its meal is known by its id only once the server has answered.
  const saved = meta.op === 'entry.add' ? [meta.entry] : meta.op === 'meal.log' ? meta.entries : meta.op === 'entry.batch' ? (result ? savedEntriesOf(result) : meta.entries) : [];
  if (!saved.length) return library;
  const foods = library.foods.map((food) => {
    const days = saved.filter((entry) => entry.foodId === food.id).map((entry) => entry.day);
    if (!days.length) return food;
    return { ...food, useCount: food.useCount + days.length, lastUsedDay: [food.lastUsedDay ?? '', ...days].sort()[days.length] };
  });
  return { ...library, foods: foods.sort(foodListOrder) };
}

/** How many meals on the day are not saved yet: the UI says the totals include them. */
export function unsavedCount(overview: NutritionDay): number {
  return overview.dayTotals.slots.reduce(
    (sum, slot) => sum + slot.entries.filter((entry) => (entry as ShownEntry).unsaved).length,
    0,
  );
}

/**
 * LP-433: a day whose meals this device does not have, so its figures are only what was logged here
 * since. Set on the device, never by the server: the day read again comes without it.
 */
type DeviceDay = NutritionDay & { notKept?: boolean };
export const mealsNotKept = (day: NutritionDay): boolean => Boolean((day as DeviceDay).notKept);

/** LP-439: the same for one day of a week: nothing on this device says whether it has meals. */
export const weekDayNotKept = (day: WeekDayBalance): boolean => Boolean((day as WeekDayBalance & { notKept?: boolean }).notKept);

/**
 * LP-439: the week of a day not on this device. The latest copy's own week when the day is in it;
 * otherwise that day's week, where every day up to the copy's is not known here and later ones
 * have nothing logged yet.
 */
function weekFrom(latest: NutritionDay, day: string, today: string): WeekBalance {
  const { week } = latest;
  if (day >= week.weekStart && day <= week.weekEnd)
    return { ...week, days: week.days.map((each) => ({ ...each, isToday: each.day === today })) };
  const made = weekBalance([], today, week.targetKcal != null ? week.targetKcal / 7 : undefined, day);
  return { ...made, days: made.days.map((each) => (each.day <= latest.today ? { ...each, notKept: true } : each)) };
}

/**
 * An overview for a day this device has never loaded, built from the latest one it has: the
 * person's foods, meals, targets and weigh-ins, with an empty day. Only used with no connection.
 * The day is known to be empty only when it came after that copy, or the copy's week has it with
 * nothing logged; any other is marked as not kept (LP-433). `today` is the person's, which may be later
 * than the copy's.
 */
export function emptyDayFrom<T extends NutritionDay>(latest: T, day: string, today: string = latest.today): T {
  const inWeek = latest.week.days.find((each) => each.day === day);
  const made: T & DeviceDay = {
    ...latest,
    day,
    dayTotals: dayTotals(day, []),
    recentMeals: latest.recentMeals,
    week: weekFrom(latest, day, today),
    notKept: day <= latest.today && (inWeek?.logged ?? true),
  };
  return made;
}

/** The device copy keeps at most this many foods, most recently used first (owner's cap, #18). */
export const MAX_CACHED_FOODS = 2000;

/** Trims the foods kept with an overview: the most recently used, then the most used. */
export function capFoods<T extends Pick<NutritionOverview, 'foods'>>(overview: T): T {
  if (overview.foods.length <= MAX_CACHED_FOODS) return overview;
  const foods = [...overview.foods]
    .sort((a, b) =>
      (b.lastUsedDay ?? '') !== (a.lastUsedDay ?? '')
        ? (b.lastUsedDay ?? '') > (a.lastUsedDay ?? '')
          ? 1
          : -1
        : b.useCount - a.useCount,
    )
    .slice(0, MAX_CACHED_FOODS);
  return { ...overview, foods };
}
