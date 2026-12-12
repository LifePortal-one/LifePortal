import type { FoodPost, PostEngagement } from '@life-portal/shared-types';
import { api, ApiError } from './api';
import { mutate } from './mutate';

/**
 * The counts under posts (LP-373). A feed page already carries them for each of its posts, and
 * the cards ask again only while on screen. Cards that ask at the same moment (a pull, a live
 * event, the minute's timer) share one request instead of sending one each.
 */
const PATH = /^\/posts\/([0-9a-f]{24})\/engagement$/;
export const engagementKey = (postId: string) => `/posts/${postId}/engagement`;

/** At most this many posts in one request; the API refuses more. */
const BATCH_MAX = 30;
/** Long enough to gather one refresh's cards, too short to see. */
const GATHER_MS = 10;

/** Milliseconds to the next whole minute by the clock (the one after, when it is just passing). */
export function onTheMinute(): number {
  const left = 60_000 - (Date.now() % 60_000);
  return left < 1_000 ? left + 60_000 : left;
}

type Waiting = { resolve: (value: PostEngagement) => void; reject: (error: unknown) => void };
let waiting = new Map<string, Waiting[]>();

/** Reads one post's counts together with any others asked for now; undefined for another path. */
export function readEngagement(path: string): Promise<PostEngagement> | undefined {
  const id = path.match(PATH)?.[1];
  if (!id) return undefined;
  return new Promise((resolve, reject) => {
    if (!waiting.size) setTimeout(send, GATHER_MS);
    waiting.set(id, [...(waiting.get(id) ?? []), { resolve, reject }]);
  });
}

function send() {
  const asked = [...waiting];
  waiting = new Map();
  for (let at = 0; at < asked.length; at += BATCH_MAX) void sendBatch(asked.slice(at, at + BATCH_MAX));
}

const one = ([id, askers]: [string, Waiting[]]) =>
  api.get<PostEngagement>(engagementKey(id)).then(
    (value) => askers.forEach((each) => each.resolve(value)),
    (error) => askers.forEach((each) => each.reject(error)),
  );

async function sendBatch(asked: [string, Waiting[]][]) {
  if (asked.length === 1) return one(asked[0]);
  try {
    const { posts } = await api.get<{ posts: Record<string, PostEngagement> }>(`/posts/engagement?ids=${asked.map(([id]) => id).join(',')}`);
    for (const [id, askers] of asked) {
      const value = posts[id];
      // Left out: gone, or no longer this person's to see. The same answer as asking for it alone.
      for (const each of askers) {
        if (value) each.resolve(value);
        else each.reject(new ApiError('Post not found.', 404, undefined, 'POST_GONE'));
      }
    }
  } catch (error) {
    // An API from before this address existed answers it with a refusal: ask one by one.
    if (error instanceof ApiError && error.status === 404) asked.forEach((each) => void one(each));
    else asked.forEach(([, askers]) => askers.forEach((each) => each.reject(error)));
  }
}

/** When this device last changed a post's counts: an answer already on its way may be older. */
const changedAt = new Map<string, number>();
const OLD_ANSWER_MS = 15_000;

export function engagementChanged(postId: string, now = Date.now()) {
  if (changedAt.size > 200) changedAt.clear();
  changedAt.set(postId, now);
}

/** Puts the counts a fresh feed page brought under each post shown, without asking for them. */
export function bringEngagement(posts: FoodPost[], now = Date.now()) {
  for (const post of posts) {
    if (!post.engagement || now - (changedAt.get(post.id) ?? -Infinity) < OLD_ANSWER_MS) continue;
    void mutate(engagementKey(post.id), post.engagement, { revalidate: false });
  }
}
