import type {
  ActivityItem,
  FeatureAccess,
  FeatureId,
  NotificationEvent,
  NotificationType,
} from '@life-portal/shared-types';
import { PUSH_SERVICE_HOSTS, badgeDefinition, badgeText } from '@life-portal/shared-types';

/** The parts of stored preferences the send rules read. `undefined` = never turned on. */
export interface StoredNotificationPreferences {
  enabled?: boolean;
  types?: Partial<Record<NotificationType, boolean>>;
  showCommentPreviews?: boolean;
  showMessagePreviews?: boolean;
}

export type SkipReason =
  | 'self'
  | 'not-enabled'
  | 'type-off'
  | 'recipient-feature'
  | 'actor-feature'
  | 'blocked'
  | 'muted';

/** A missing type key reads as on (spec FR-023). */
export function typeEnabled(
  prefs: StoredNotificationPreferences | undefined,
  type: NotificationType,
): boolean {
  return prefs?.types?.[type] ?? true;
}

/**
 * Whether a notification may be sent, before collapsing. Returns why not, or `null` to send.
 * Order matters only for which reason is reported; every rule must pass.
 */
export function shouldNotify(input: {
  event: Pick<NotificationEvent, 'type' | 'recipientId' | 'actorId'>;
  prefs: StoredNotificationPreferences | undefined;
  requires: FeatureId[];
  recipientAccess: FeatureAccess;
  actorAccess: FeatureAccess;
  /** The pair's connection row, if any. */
  connection?: { blockedBy: string[]; mutedBy: string[] } | null;
  /** Only a type about the recipient's own doing (a badge) may be sent to its own actor. */
  selfAllowed?: boolean;
}): SkipReason | null {
  const { event, prefs, requires, recipientAccess, actorAccess, connection } = input;
  if (event.actorId === event.recipientId && !input.selfAllowed) return 'self';
  if (!prefs?.enabled) return 'not-enabled';
  if (!typeEnabled(prefs, event.type)) return 'type-off';
  if (!recipientAccess.push || requires.some((id) => !recipientAccess[id]))
    return 'recipient-feature';
  if (!actorAccess.social) return 'actor-feature';
  if (connection?.blockedBy.length) return 'blocked';
  if (connection?.mutedBy.includes(event.recipientId)) return 'muted';
  return null;
}

/**
 * Whether a personal reminder (spec 025: rest over) may be sent. It has no actor, so only the
 * recipient's own switches and features apply: no self, block or mute rules.
 */
export function shouldRemind(input: {
  type: NotificationType;
  prefs: StoredNotificationPreferences | undefined;
  requires: FeatureId[];
  recipientAccess: FeatureAccess;
}): SkipReason | null {
  if (!input.prefs?.enabled) return 'not-enabled';
  if (!typeEnabled(input.prefs, input.type)) return 'type-off';
  if (!input.recipientAccess.push || input.requires.some((id) => !input.recipientAccess[id]))
    return 'recipient-feature';
  return null;
}

/** Sends after this instant count as "inside the window", so the next one is suppressed. */
export function collapseCutoff(now: Date, windowMs: number): Date {
  return new Date(now.getTime() - windowMs);
}

export function notificationTag(type: NotificationType, collapseKey: string): string {
  return `${type}:${collapseKey}`;
}

const TITLE_LIMIT = 60;
const PREVIEW_LIMIT = 80;
/** At most this many unread messages are listed in one message notification. */
export const UNREAD_LINES = 4;

function clip(text: string, limit: number): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > limit ? `${flat.slice(0, limit - 1).trimEnd()}…` : flat;
}

function postName(title: string | undefined): string {
  const clipped = title ? clip(title, TITLE_LIMIT) : '';
  return clipped ? `“${clipped}”` : 'your post';
}

/**
 * Lock-screen text. It only ever sees names, the action, the recipient's own post title and
 * (opted in) the comment, so no tracking data can reach it (spec FR-016–FR-018).
 */
export function notificationText(
  event: Pick<
    NotificationEvent,
    'type' | 'actorName' | 'postTitle' | 'commentText' | 'messageKind' | 'messageVideo' | 'messageText'
  > &
    Partial<Pick<NotificationEvent, 'pageName' | 'groupTitle' | 'tagged' | 'reaction' | 'unreadLines' | 'unreadCount'>> &
    Partial<Pick<NotificationEvent, 'targetId' | 'badgeTier' | 'count'>>,
  options: {
    showCommentPreviews: boolean;
    showMessagePreviews?: boolean;
    others?: number;
  },
): { title: string; body: string } {
  const title = clip(event.actorName, TITLE_LIMIT) || 'Someone';
  const others = options.others ?? 0;
  switch (event.type) {
    case 'friendRequest':
      return { title, body: 'sent you a friend request' };
    case 'friendAccepted':
      return { title, body: 'accepted your friend request' };
    case 'postComment': {
      const base = `commented on ${postName(event.postTitle)}`;
      const preview =
        options.showCommentPreviews && event.commentText
          ? clip(event.commentText, PREVIEW_LIMIT)
          : '';
      return { title, body: preview ? `${base}: ${preview}` : base };
    }
    case 'message': {
      // Spec 057: in a group, the title names the group too ("Ana in Gym crew").
      const heading = event.groupTitle ? `${title} in ${clip(event.groupTitle, PREVIEW_LIMIT)}` : title;
      if (event.messageKind === 'event') return { title: heading, body: event.messageText ? clip(event.messageText, PREVIEW_LIMIT) : 'added you to a group' };
      // LP-548: a tag says so on its own, before any list of unread messages.
      if (event.tagged) {
        const said = options.showMessagePreviews && event.messageText ? clip(event.messageText, PREVIEW_LIMIT) : '';
        return { title: heading, body: said ? `tagged you: ${said}` : 'tagged you in a message' };
      }
      const base = event.messageKind === 'post' ? 'shared a post' : event.messageKind === 'media' ? `${event.groupTitle ? 'sent' : 'sent you'} a ${event.messageVideo ? 'video' : 'photo'}` : event.groupTitle ? 'sent a message' : 'sent you a message';
      const unread = event.unreadCount ?? 0;
      // Owner, 2026-12-06: several unread messages show together, like other messengers: the
      // newest lines with previews on, a count without them.
      if (options.showMessagePreviews && (event.unreadLines?.length ?? 0) > 1) {
        const lines = event.unreadLines!.slice(-UNREAD_LINES).map((line) => clip(line, PREVIEW_LIMIT));
        return { title: heading, body: lines.join('\n') };
      }
      if (!options.showMessagePreviews && unread > 1) {
        return { title: heading, body: event.groupTitle ? `${unread} new messages` : `sent you ${unread} messages` };
      }
      const preview =
        options.showMessagePreviews && event.messageKind !== 'post' && event.messageKind !== 'media' && event.messageText
          ? clip(event.messageText, PREVIEW_LIMIT)
          : '';
      return { title: heading, body: preview || base };
    }
    case 'messageReaction': {
      const heading = event.groupTitle ? `${title} in ${clip(event.groupTitle, PREVIEW_LIMIT)}` : title;
      const preview = options.showMessagePreviews && event.messageText ? `: ${clip(event.messageText, PREVIEW_LIMIT)}` : '';
      return { title: heading, body: `reacted ${event.reaction ?? '❤️'} to your message${preview}` };
    }
    case 'commentReply': {
      const preview = options.showCommentPreviews && event.commentText ? clip(event.commentText, PREVIEW_LIMIT) : '';
      return { title, body: preview ? `replied to your comment: ${preview}` : 'replied to your comment' };
    }
    case 'commentMention': {
      const preview = options.showCommentPreviews && event.commentText ? clip(event.commentText, PREVIEW_LIMIT) : '';
      return { title, body: preview ? `tagged you in a comment: ${preview}` : 'tagged you in a comment' };
    }
    case 'postRepost':
      return { title, body: `reposted ${postName(event.postTitle)}` };
    case 'pageInvite':
      return { title, body: `invited you to help run ${clip(event.pageName ?? 'a page', PREVIEW_LIMIT)}` };
    case 'commentLike': {
      const preview = options.showCommentPreviews && event.commentText ? clip(event.commentText, PREVIEW_LIMIT) : '';
      const who = others > 0 ? `and ${others} ${others === 1 ? 'other' : 'others'} liked` : 'liked';
      return { title, body: preview ? `${who} your comment: ${preview}` : `${who} your comment` };
    }
    case 'badgeEarned':
      return badgeEarnedText(event.targetId ?? '', event.badgeTier, event.count);
    case 'aiUsage':
      // Generic: no meal, photo or number beyond the share reaches the lock screen.
      return event.targetId === 'p100'
        ? { title: 'AI this month', body: 'This month’s AI is used up until the 1st. See what is left.' }
        : event.targetId === 'p90'
          ? { title: 'AI this month', body: 'You have used 90% of this month’s AI.' }
          : { title: 'AI this month', body: 'You are using AI faster than usual this month. See how much is left.' };
    case 'coachReview':
      // Generic: nothing about weight, food or training reaches the lock screen.
      return { title: 'Your coach', body: 'Your weekly look-back is ready.' };
    case 'moneyReview':
      // Generic: no shop, amount or count reaches the lock screen.
      return { title: 'Today’s spending', body: 'Check what it was for. It takes a minute.' };
    case 'challengeNudge':
      // Generic: which challenge, its metric and anyone's score stay off the lock screen.
      return { title: 'Challenge', body: 'Today isn’t done yet. You’re still in: keep it going.' };
    case 'creatorProgram':
      // LP-279: the decision only; a reason is shown on /creators, never on the lock screen.
      // LP-344: approval names the next step; /creators (where it opens) has the checklist.
      return event.targetId === 'approved'
        ? { title: 'LifePortal creator', body: 'You’re a LifePortal creator: Plus is on. Next: join our program on Trybe.' }
        : event.targetId === 'revoked'
          ? { title: 'LifePortal creator', body: 'Your creator Plus has ended. Thank you for being part of it.' }
          : { title: 'LifePortal creator', body: 'We have answered your creator application.' };
    // LP-468: no wish, wisher or price reaches the lock screen: whose gift it is stays a surprise.
    case 'wishReminder': {
      const kind = (event.targetId ?? '').split(':')[1];
      return kind === 'letGo'
        ? { title: 'Wishlist', body: 'A gift you reserved is due in two days. Today is the last day you can let it go.' }
        : kind === 'lapsed'
          ? { title: 'Wishlist', body: 'The day you picked for a gift has passed without it, so it is open again and they can see it was you.' }
          : { title: 'Wishlist', body: 'Today is the day you picked for a gift. Mark it given once it is.' };
    }
    case 'wishGroupRequest':
      return { title, body: 'asked to join your group gift' };
    case 'wishGroupInvite':
      return { title, body: 'invited you to chip in on a group gift' };
    case 'wishGroupJoined':
      return { title, body: 'let you into the group gift' };
    case 'restOver':
      // Lock-screen text stays generic: no exercise, weight or plan reaches it.
      return { title: 'Rest over', body: 'Time for your next set.' };
    // Tournaments (#12): generic too. No exercise, rank, group or other member reaches the lock screen.
    case 'tournamentEnrollmentOpen':
      return { title: 'Tournaments', body: 'Next month’s tournaments are open to join.' };
    case 'tournamentGroupAssigned':
      return { title: 'Tournaments', body: 'Your tournament groups are set.' };
    case 'tournamentResultsReady':
      return { title: 'Tournaments', body: 'Tournament results are in.' };
    case 'postLike':
      return {
        title,
        body:
          others > 0
            ? `and ${others} ${others === 1 ? 'other' : 'others'} liked ${postName(event.postTitle)}`
            : `liked ${postName(event.postTitle)}`,
      };
  }
}

/** "You earned the 30-day logging streak", or a count when several arrived together. */
export function badgeEarnedText(
  badgeId: string,
  tier: number | undefined,
  count = 1,
): { title: string; body: string } {
  if (count > 1) return { title: 'New badges', body: `You earned ${count} badges` };
  const def = badgeDefinition(badgeId);
  const name = def ? badgeText(def.name, tier ?? def.tiers[0]) : 'a badge';
  return { title: 'New badge', body: `You earned ${name}` };
}

/** One underlying action, as an Activity source reports it. */
export interface ActivityRow {
  type: NotificationType;
  actorId: string;
  actorName: string;
  targetId: string;
  url: string;
  postTitle?: string;
  badgeId?: string;
  badgeTier?: number;
  createdAt: Date;
}

/** Types whose rows on one target merge into a single Activity item. */
const GROUPED: ReadonlySet<NotificationType> = new Set(['postLike', 'commentLike']);
const MAX_ACTORS = 3;

/**
 * Turns rows from every source into Activity items, newest first. Likes on one post become one
 * item naming the most recent likers. `seenAt` marks which items are unseen.
 */
export function groupActivity(rows: ActivityRow[], seenAt?: Date): ActivityItem[] {
  const sorted = [...rows].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  const groups = new Map<string, ActivityRow[]>();
  for (const row of sorted) {
    const key = GROUPED.has(row.type)
      ? `${row.type}:${row.targetId}`
      : `${row.type}:${row.targetId}:${row.actorId}:${row.createdAt.getTime()}`;
    const group = groups.get(key);
    if (group) {
      if (!group.some((r) => r.actorId === row.actorId)) group.push(row);
    } else groups.set(key, [row]);
  }
  return [...groups.entries()].map(([id, group]) => {
    const [newest] = group;
    return {
      id,
      type: newest.type,
      actors: group
        .slice(0, MAX_ACTORS)
        .map((r) => ({ userId: r.actorId, displayName: r.actorName })),
      othersCount: Math.max(0, group.length - MAX_ACTORS),
      url: newest.url,
      ...(newest.postTitle ? { postTitle: newest.postTitle } : {}),
      ...(newest.badgeId ? { badgeId: newest.badgeId, badgeTier: newest.badgeTier } : {}),
      createdAt: newest.createdAt.toISOString(),
      unseen: !seenAt || newest.createdAt > seenAt,
    };
  });
}

/**
 * Spec 040: a notification for a page, shown on its manager's device. It is titled with the
 * page, so it never reads as the manager's own, and it opens the app as the page.
 */
export function pageNotification(
  text: { title: string; body: string },
  url: string,
  page: { id: string; name: string },
): { title: string; body: string; url: string } {
  return {
    title: `${clip(page.name, TITLE_LIMIT) || 'Your page'} (page)`,
    body: `${text.title}: ${text.body}`,
    url: `${url}${url.includes('?') ? '&' : '?'}as=${page.id}`,
  };
}

/** Whether a subscription endpoint points at a known push service over HTTPS. */
export function isPushServiceEndpoint(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  return (
    url.protocol === 'https:' &&
    !url.username &&
    !url.password &&
    PUSH_SERVICE_HOSTS.some((host) => host.test(url.hostname))
  );
}
