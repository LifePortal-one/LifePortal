import { mutate } from './mutate';

/**
 * LP-374: reads what a run of writes changed once, shortly after the last of them, instead of
 * after each. A write first puts its own answer on screen (`training-after-write.ts`); this
 * brings the rest, which only the server works out. `name` keeps one entry per kind of read, so
 * asking again only moves the moment.
 */
export const REFETCH_AFTER_MS = 1500;

const wanted = new Map<string, (key: string) => boolean>();
let timer: ReturnType<typeof setTimeout> | undefined;

export function refetchSoon(name: string, matches: (key: string) => boolean): void {
  wanted.set(name, matches);
  clearTimeout(timer);
  timer = setTimeout(() => {
    const all = [...wanted.values()];
    wanted.clear();
    void mutate((key) => typeof key === 'string' && all.some((each) => each(key)));
  }, REFETCH_AFTER_MS);
}
