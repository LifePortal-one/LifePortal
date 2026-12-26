import type { CannotSendReason, FeatureAccess } from '@life-portal/shared-types';

/** One conversation per pair: the same key whichever member asks. */
export function pairKey(a: string, b: string): string {
  return [a, b].sort().join(':');
}

/**
 * Whether `a` may message `b` now. Only accepted friends, unblocked, both with the feature.
 * History stays readable whatever this says; it only governs sending (spec FR-001, FR-003).
 */
export function canMessage(input: {
  connection?: { state: string; blockedBy: string[] } | null;
  accessA: FeatureAccess | null;
  accessB: FeatureAccess | null;
  /**
   * Spec 040, when either side is a page. Anyone may write to a page. A page only replies: it may
   * write to a person within `PAGE_REPLY_WINDOW_MS` of that person's last message to it (owner,
   * 2026-12-04, as on Facebook and Instagram). Following the page is not permission, and a page
   * never writes first. Friendship plays no part.
   */
  page?: { aIsPage: boolean; bIsPage: boolean; bLastWroteToA?: Date | null; now: Date };
}): CannotSendReason | null {
  const { connection, accessA, accessB, page } = input;
  if (connection?.blockedBy.length) return 'blocked';
  const features = accessA?.messages && accessA.social && accessB?.messages && accessB.social;
  if (page?.aIsPage || page?.bIsPage) {
    if (!features) return 'feature';
    if (!page.bIsPage && !pageMayReply(page.bLastWroteToA, page.now)) return 'page-first';
    return null;
  }
  if (connection?.state !== 'accepted') return 'not-friends';
  if (!features) return 'feature';
  return null;
}

/** How long after a person's last message a page may still answer them (owner, 2026-12-04). */
export const PAGE_REPLY_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

export function pageMayReply(lastFromPerson: Date | null | undefined, now: Date): boolean {
  return !!lastFromPerson && now.getTime() - lastFromPerson.getTime() <= PAGE_REPLY_WINDOW_MS;
}

const PREVIEW_LIMIT = 80;

/** LP-538: whether what was sent is called a video: any video in it makes it one. */
export function hasVideo(media: readonly { kind: string }[] | undefined): boolean {
  return (media ?? []).some((item) => item.kind === 'video');
}

/** One line for the inbox: "You: …", "Shared a post", "Message unsent". */
export function messagePreview(input: {
  kind: 'text' | 'post' | 'media';
  text?: string;
  /** For `media`: it holds a video (`hasVideo`). */
  video?: boolean;
  unsent: boolean;
  fromMe: boolean;
}): string {
  const body = input.unsent
    ? 'Message unsent'
    : input.kind === 'post'
      ? 'Shared a post'
      : input.kind === 'media'
        ? `${input.video ? 'Video' : 'Photo'}${input.text?.trim() ? `: ${input.text.replace(/\s+/g, ' ').trim()}` : ''}`
        : (input.text ?? '').replace(/\s+/g, ' ').trim();
  const line = input.fromMe ? `You: ${body}` : body;
  return line.length > PREVIEW_LIMIT ? `${line.slice(0, PREVIEW_LIMIT - 1).trimEnd()}…` : line;
}

/** A member who synced the conversation this recently is looking at it (spec FR-018). */
export const VIEWING_WINDOW_MS = 15_000;

export function isViewing(viewingAt: Date | undefined, now: Date): boolean {
  return !!viewingAt && now.getTime() - viewingAt.getTime() <= VIEWING_WINDOW_MS;
}

/** The label under your most recent message. */
/**
 * Under your newest message in a direct chat (LP-266, like other messengers): Seen once the other
 * person has read past it, Delivered once their phone has it (their app fetched the chat, or a
 * notification reached it), Sent otherwise.
 */
export function seenLabel(
  lastMineAt: string | undefined,
  otherLastReadAt: string | undefined,
  otherDeliveredAt?: string,
): 'Seen' | 'Delivered' | 'Sent' | null {
  if (!lastMineAt) return null;
  const mine = Date.parse(lastMineAt);
  if (otherLastReadAt && Date.parse(otherLastReadAt) >= mine) return 'Seen';
  if (otherDeliveredAt && Date.parse(otherDeliveredAt) >= mine) return 'Delivered';
  return 'Sent';
}

/** Messages further apart than this get a time label between them. */
export const SEPARATOR_GAP_MS = 15 * 60_000;

/** Indexes (into a chronological list) that start a new time group. The first always does. */
export function timeSeparators(createdAt: string[]): number[] {
  return createdAt.flatMap((at, index) =>
    index === 0 || Date.parse(at) - Date.parse(createdAt[index - 1]) > SEPARATOR_GAP_MS
      ? [index]
      : [],
  );
}
