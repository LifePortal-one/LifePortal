import { onSuccessfulWrite } from './api';
import { CHANGES_NO_PART } from './shell-read';

/**
 * LP-403: answers a write brought along for what the app asks next. Finishing a workout also says
 * its recap and what it would change in its plan; whoever asks for those paths is handed them, once,
 * instead of a request each. Only for a moment, and never past another write: after either, the
 * path's own route answers as always.
 */
const GOOD_FOR_MS = 30_000;
/** Writes that say nothing about a finished workout: its rest alarm being cleared goes with it. */
const CHANGES_NOTHING_GIVEN = /^\/training\/(sessions\/[^/]+\/rest-alarm|live-workout\/)/;

const given = new Map<string, { value: unknown; at: number }>();
let listening = false;

export function giveAnswer(path: string, value: unknown): void {
  if (value === undefined) return;
  if (!listening)
    onSuccessfulWrite((_method, written) => {
      if (!CHANGES_NO_PART.test(written) && !CHANGES_NOTHING_GIVEN.test(written)) given.clear();
    });
  listening = true;
  given.set(path, { value, at: Date.now() });
}

export function readGiven(path: string): Promise<unknown> | undefined {
  const found = given.get(path);
  given.delete(path);
  return found && Date.now() - found.at < GOOD_FOR_MS ? Promise.resolve(found.value) : undefined;
}

/** Another account, or none. */
export function forgetGiven(): void {
  given.clear();
}
