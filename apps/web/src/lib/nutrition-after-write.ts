import type { NutritionDay, NutritionLibrary } from '@life-portal/shared-types';
import { mutate } from './mutate';
import { withFoodAnswer, withLibraryWrite, type NutritionWriteMeta } from './offline/nutrition-overlay';
import { keepAnswer } from './offline/reads';
import { refetchSoon } from './refetch-soon';

/**
 * What the screens hold once the server has a food write (LP-378), as Training does (LP-374): the
 * meal as the server saved it goes into the days already read, and the day is read once, 1.5 s
 * after the last write, for what only the server works out (suggestions, the calories banked).
 * Before, every meal read the whole day twice, with every food in it, before and after the save.
 */
export const LIBRARY_KEY = '/nutrition/library';

const isDay = (key: unknown): key is string => typeof key === 'string' && key.startsWith('/nutrition?today=');

/** Puts `change` into the reads already held under `matches`, on screen and on the device. */
async function put<T>(matches: (key: string) => boolean, change: (held: T, key: string) => T): Promise<void> {
  const keys: string[] = [];
  // Only to learn which are held: nothing matches, so nothing is changed or read.
  await mutate(
    (key) => {
      if (typeof key === 'string' && matches(key)) keys.push(key);
      return false;
    },
    undefined,
    { revalidate: false },
  );
  for (const key of keys) {
    const next = await mutate<T>(key, (held?: T) => (held ? change(held, key) : held), { revalidate: false });
    if (next) keepAnswer(key, next);
  }
}

export async function afterFoodWrite(meta: NutritionWriteMeta, result: unknown): Promise<void> {
  await put<NutritionDay>(isDay, (day) => withFoodAnswer(day, meta, result));
  await put<NutritionLibrary>((key) => key === LIBRARY_KEY, (library) => withLibraryWrite(library, meta));
  if (meta.op === 'weighin.put' || meta.op === 'weighin.remove')
    // The targets, and everything worked out from them, follow the weight.
    refetchSoon('food-weight', (key) => /^\/nutrition\/(profile|weigh-ins|summary|library)/.test(key));
  refetchSoon('food-day', isDay);
  // What is ticked off a followed plan is read from the diary.
  refetchSoon('food-plans', (key) => key.startsWith('/nutrition/meal-plans/following'));
  refetchSoon('dashboard', (key) => key === '/dashboard');
}
