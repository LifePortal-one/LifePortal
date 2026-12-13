import type { ShellAnswer } from '@life-portal/shared-types';
import { api, ApiError, onSuccessfulWrite } from './api';
import { actingPageId } from './identity';
import { todayLocal } from './local-day';

/**
 * LP-377: the small reads the app's frame needs (who is signed in, what they may use, the theme,
 * the counters) come in one answer, `GET /shell`, instead of one request each. Each part is what
 * its own route answers, so whoever asks for that path gets the part and nothing else changes.
 *
 * The whole answer is asked for when the app opens, with Home's cards when it opens on Home
 * (LP-397). Afterwards, when several of these are wanted at the same moment (a pull, a reconnect,
 * coming back to the app), one request names just those parts (LP-380): the whole frame is three
 * times the work of its counters. A part is handed out once: asking for it again means somebody
 * wants it fresh. A part that is missing is asked of its own route, which says why.
 */
const PARTS = new Set([
  '/auth/me',
  '/themes/active',
  '/notifications/config',
  '/notifications/activity/unseen',
  '/messages/presence',
  '/messages/unread',
  '/portal',
  '/social/me?preview=normal&widgets=none',
  '/social/requests/count',
  '/posts/for-you/metrics',
  '/ai/plan',
  '/nutrition/profile',
  '/training/profile',
  '/training/sessions/current',
  '/dashboard',
  '/training/plans',
  '/training/plans/suggested',
  '/training/summary',
  '/training/level',
  '/training/exercises/offline',
]);

/**
 * Not in the frame unless it was asked for with them (the server's `ASKED_FOR`). LP-403: whoever
 * wants one of these gathers with the others, as the Training tab's reads do.
 */
const NAMED_ONLY = new Set(['/dashboard', '/training/plans', '/training/plans/suggested', '/training/summary', '/training/level', '/training/exercises/offline']);

/** An answer older than this no longer serves a part nobody took yet. */
const GOOD_FOR_MS = 10_000;
/** Long enough to gather one pull's reads, too short to see. */
const GATHER_MS = 10;
/** From this many wanted together, one request asks for them all: one sign-in check, not one each. */
const TOGETHER = 2;

interface Frame {
  today: string;
  startedAt: number;
  taken: Set<string>;
  /** The parts of `NAMED_ONLY` it was asked for with. */
  named: Set<string>;
  answer: Promise<ShellAnswer['parts']>;
}
interface Waiting {
  path: string;
  part: string;
  resolve: (value: unknown) => void;
  reject: (error: unknown) => void;
}
let frame: Frame | null = null;
let waiting: Waiting[] = [];
/** Nothing has been asked yet: the app is opening, and the rest of the frame follows this read. */
let opening = true;
/** An API from before this address existed. */
let unknownHere = false;

/** The part that answers `path`, if it is one and for today. */
function partOf(path: string, today: string): string | undefined {
  const asked = path.match(/[?&]today=(\d{4}-\d{2}-\d{2})/);
  if (asked && asked[1] !== today) return undefined;
  const part = path.replace(/([?&])today=\d{4}-\d{2}-\d{2}(&|$)/, (_all, before: string, after: string) => (after ? before : ''));
  return PARTS.has(part) ? part : undefined;
}

let listening = false;
/** Writes the app makes by itself while opening; no part says anything about them. */
export const CHANGES_NO_PART = /^\/(badges\/check|posts\/views|auth\/arrival)(\?|$)/;

/** Asks for the frame, or for the parts of it named in `only`. */
function ask(today: string, only?: string[]): Frame {
  // What a write changed may be among the parts not handed out yet.
  if (!listening)
    onSuccessfulWrite((_method, path) => {
      if (!CHANGES_NO_PART.test(path)) forgetShell();
    });
  listening = true;
  const more = !only && opensOnHome() ? ['/dashboard'] : [];
  const parts = only ? `&parts=${encodeURIComponent(only.join(','))}` : more.length ? `&with=${encodeURIComponent(more.join(','))}` : '';
  const shell = api.get<ShellAnswer>(`/shell?today=${today}${parts}`);
  const answer = shell.then((found) => found?.parts ?? {});
  if (!only)
    openedAt = shell.then(
      (found) => found?.at,
      () => undefined,
    );
  // Whoever waits for a part hears of a failure; with nobody waiting it must not be an unhandled one.
  answer.catch((error: unknown) => {
    if (error instanceof ApiError && error.status === 404) unknownHere = true;
    forgetShell();
  });
  const asked: Frame = { today, startedAt: Date.now(), taken: new Set(), named: new Set(only ?? more), answer };
  // Only a whole answer may serve what is read next.
  if (!only) frame = asked;
  return asked;
}

const opensOnHome = () => window.location.pathname === '/' && !actingPageId();

/**
 * LP-397: the server's clock when it read the frame the app opened with; undefined when that failed
 * or an older server did not say. What the live connection says happened before then is in it.
 */
let openedAt: Promise<number | undefined> = Promise.resolve(undefined);
export const shellReadAt = () => openedAt;

/** Answers one of the frame's reads; undefined for any other path. */
export function readShell(path: string): Promise<unknown> | undefined {
  if (unknownHere) return undefined;
  const today = todayLocal();
  const part = partOf(path, today);
  if (!part) return undefined;
  if (opening) {
    opening = false;
    ask(today);
  }
  const inFrame = frame && frame.today === today && !frame.taken.has(part) && (!NAMED_ONLY.has(part) || frame.named.has(part));
  if (frame && inFrame && Date.now() - frame.startedAt < GOOD_FOR_MS) return take(frame, part, path);
  return new Promise((resolve, reject) => {
    if (!waiting.length) setTimeout(send, GATHER_MS);
    waiting.push({ path, part, resolve, reject });
  });
}

async function take(from: Frame, part: string, path: string): Promise<unknown> {
  from.taken.add(part);
  let parts: ShellAnswer['parts'];
  try {
    parts = await from.answer;
  } catch (error) {
    // The session is over, or nothing answered: its own route would say the same.
    if (!(error instanceof ApiError) || error.status === 401) throw error;
    return api.get(path);
  }
  return part in parts ? parts[part] : api.get(path);
}

function send() {
  const asked = waiting;
  waiting = [];
  const wanted = [...new Set(asked.map(({ part }) => part))];
  const together = wanted.length >= TOGETHER && !unknownHere ? ask(todayLocal(), wanted) : undefined;
  for (const { path, part, resolve, reject } of asked) (together ? take(together, part, path) : api.get(path)).then(resolve, reject);
}

/** Parts nobody took are no longer handed out: something changed, or another account is here. */
export function forgetShell() {
  frame = null;
}

/** One part changed and the rest did not: whoever asks for it next reads it fresh. */
export function forgetShellPart(part: string) {
  frame?.taken.add(part);
}

/** Another account signed in: its frame is asked for as one again. */
export function openShellAgain() {
  forgetShell();
  openedAt = Promise.resolve(undefined);
  opening = true;
}
