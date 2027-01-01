/**
 * Push notifications and Activity. One shared system: a module that wants to notify adds its
 * type here and registers a definition with the API's NotificationsService. See
 * docs/modules/notifications.md.
 */
export const NOTIFICATION_TYPES = [
  'friendRequest',
  'friendAccepted',
  'postComment',
  'commentReply',
  'commentLike',
  /** LP-541: a friend tagged the recipient in a comment. */
  'commentMention',
  'pageInvite',
  'postLike',
  'postRepost',
  'message',
  /** LP-264: someone reacted to your message. */
  'messageReaction',
  'badgeEarned',
  'restOver',
  /** Spec 053: AI this month (on pace to run out, 90%, 100%). Personal, sent with `remind()`. */
  'aiUsage',
  'tournamentEnrollmentOpen',
  'tournamentGroupAssigned',
  'tournamentResultsReady',
  /** LP-123: the coach's weekly look-back is ready. Personal, sent with `remind()`. */
  'coachReview',
  /** LP-605: in the evening, when today has payments nobody has sorted. Personal, sent with `remind()`. */
  'moneyReview',
  /** Spec 057: survival's evening nudge, today not reached yet. Personal, sent with `remind()`. */
  'challengeNudge',
  /**
   * LP-279: the developer decided on the person's creator application (targetId: `approved`,
   * `declined` or `revoked`). Personal, sent with `remind()`: no member did anything.
   */
  'creatorProgram',
  /**
   * LP-468: about a gift the recipient reserved (targetId `<wishId>:letGo|today|lapsed`): the last
   * day to let it go, the day itself, and the day after a day that passed without it. Personal.
   */
  'wishReminder',
  /** LP-468: someone asked to join the recipient's group gift. */
  'wishGroupRequest',
  /** LP-468: a member invited the recipient to chip in on a group gift. */
  'wishGroupInvite',
  /** LP-468: the organiser let the recipient into a group gift. */
  'wishGroupJoined',
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/**
 * What a sending module hands to `notify()`. It carries only data the sender already loaded,
 * so the notifications module never reads another module's collections.
 */
export interface NotificationEvent {
  type: NotificationType;
  recipientId: string;
  actorId: string;
  actorName: string;
  /** The thing the notification is about: a post ID, or the actor for friend events. */
  targetId: string;
  /** The recipient's own post title. Never another member's private text. */
  postTitle?: string;
  /** Shown only when the recipient enabled comment previews. */
  commentText?: string;
  /** The comment or reply this is about, so opening it lands on that comment. */
  commentId?: string;
  /** For `message`: what was sent, and its text (shown only with message previews on). */
  messageKind?: 'text' | 'post' | 'media' | 'event';
  /** For `media`: it holds a video. */
  messageVideo?: boolean;
  messageText?: string;
  /** LP-548: this message tags the recipient, in a group. */
  tagged?: boolean;
  /** LP-264: the emoji of a `messageReaction`. */
  reaction?: string;
  /** Spec 057: the group a message was written in ("Ana in Gym crew"). */
  groupTitle?: string;
  /**
   * For `message` (owner, 2026-12-06): the recipient's unread messages in this chat, oldest first,
   * as short lines ("Photo" for media, never a caption; "Ana: hi" in a group), at most
   * `UNREAD_LINES`; and how many are unread in all. Shown as lines only with previews on.
   */
  unreadLines?: string[];
  unreadCount?: number;
  /** For `pageInvite` (targetId is the page): its name. */
  pageName?: string;
  /** For `badgeEarned` (targetId is the badge id): its tier, and how many awards arrived together. */
  badgeTier?: number;
  count?: number;
}

/** The encrypted push message body. Only the service worker reads it. */
export interface PushPayload {
  title: string;
  body: string;
  /** Same-origin path inside the app. */
  url: string;
  /** Collapse key on the device: a newer notification with the same tag replaces the older. */
  tag: string;
  /** Unseen count for the app icon. */
  badge?: number;
}

export interface ActivityActor {
  userId: string;
  displayName: string;
}

export interface ActivityItem {
  /** Stable for the same underlying rows, e.g. `postLike:<postId>`. */
  id: string;
  type: NotificationType;
  /** Most recent first. Likes on one post are grouped. */
  actors: ActivityActor[];
  /** Actors beyond `actors` in a grouped item. */
  othersCount: number;
  url: string;
  postTitle?: string;
  /** For `badgeEarned`: which badge, at which tier. */
  badgeId?: string;
  badgeTier?: number;
  /** ISO time of the newest underlying action. */
  createdAt: string;
  unseen: boolean;
}

export interface ActivityPage {
  items: ActivityItem[];
  nextBefore?: string;
}

export interface NotificationPreferences {
  enabled: boolean;
  /** Always complete in responses. A key the member never touched reads as on. */
  types: Record<NotificationType, boolean>;
  showCommentPreviews: boolean;
  showMessagePreviews: boolean;
  /** Spec 045: pages whose notifications reach you only while a device is using the app as them. */
  pagesWhileActing: string[];
  /** Set when the in-app offer is hidden; the offer may show again after this time. */
  offerHiddenUntil?: string;
}

export interface PushDeviceSummary {
  id: string;
  label: string;
  createdAt: string;
  lastUsedAt: string;
}

export interface NotificationsConfig {
  available: boolean;
  /** Web Push's key; absent when only the apps can be reached. */
  publicKey?: string;
  /** LP-134: the Android app can receive notifications. */
  native?: boolean;
  /** LP-186: the iPhone app can receive notifications. */
  ios?: boolean;
}

/** Push service hosts a subscription endpoint may point at. Anything else is refused. */
export const PUSH_SERVICE_HOSTS = [
  /(^|\.)push\.apple\.com$/,
  /^fcm\.googleapis\.com$/,
  /^android\.googleapis\.com$/,
  /(^|\.)notify\.windows\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
] as const;
