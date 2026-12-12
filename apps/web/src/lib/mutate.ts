import { mutate as swrMutate } from 'swr';
import { askedFor } from './refresh-scope';

/**
 * SWR's `mutate`, remembering what it asked of a tab that is out of sight (LP-364). Such a tab
 * reads nothing (`useApi`), so without this a write made elsewhere was forgotten: Home kept
 * yesterday's calories after a meal was logged. It reads those keys when it opens.
 *
 * Use this instead of SWR's own; a lint rule says so. It cannot be done in `useApi`'s `isPaused`:
 * SWR asks that on every render too, so every redraw of a hidden tab looked like a request.
 */
export const mutate = ((...args: [key: unknown, data?: unknown, options?: boolean | { revalidate?: unknown }]) => {
  const [key, , options] = args;
  const asks = typeof options === 'object' ? options.revalidate !== false : options !== false;
  if (asks && (typeof key === 'string' || typeof key === 'function'))
    askedFor(typeof key === 'string' ? (each) => each === key : (key as (each: string) => boolean));
  // As many arguments as were given: to SWR an `undefined` second one means "clear the data".
  return (swrMutate as (...all: unknown[]) => unknown)(...args);
}) as typeof swrMutate;
