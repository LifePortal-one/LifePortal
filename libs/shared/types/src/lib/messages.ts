import type { CommentMention, PostMedia } from './posts';
/** Direct messages between friends. See docs/modules/messages.md. */

export const MAX_MESSAGE_LENGTH = 2000;
export const MESSAGE_PAGE = 30;
/** Sends allowed per member per minute. */
export const MESSAGE_RATE_PER_MINUTE = 30;

import type { ChallengeView } from './challenges';

export interface ChatPerson {
  userId: string;
  displayName: string;
  username: string;
  /** A signed, short-lived link to their profile photo. */
  avatarUrl?: string;
  /** Spec 040: a page, not a person; and the app's own page. */
  isPage?: true;
  official?: true;
  /** LP-90: a verified person. */
  verified?: true;
  aiManaged?: true;
}

/** A shared post as the viewer may see it right now, or nothing at all. */
export type SharedPostCard =
  | {
      id: string;
      title: string;
      authorName: string;
      totalKcal?: number;
      /** The post's first photo (or a video's still). A signed link, valid for an hour or more. */
      thumbnailUrl?: string;
    }
  | { unavailable: true };

/** LP-84: at most this many photos and videos in one message. */
export const MAX_MESSAGE_MEDIA = 10;

export interface ChatMessage {
  id: string;
  /** Only on your own messages, so an optimistic bubble can be matched to the stored one. */
  requestId?: string;
  mine: boolean;
  /**
   * `media` (LP-84): photos and short videos, with an optional caption in `text`. `event` (spec
   * 057): a line in a group chat ("Ana added Beka"), its words in `text`, already written for the
   * reader ("You", names).
   */
  kind: 'text' | 'post' | 'media' | 'unsent' | 'event' | 'challenge';
  text?: string;
  /** LP-548: in a group, the members tagged in `text`, as in a comment. */
  mentions?: CommentMention[];
  post?: SharedPostCard;
  /** Signed, expiring links, for the two members only. */
  media?: PostMedia[];
  /** Spec 045: written by a person on a page run with AI, not by its assistant. */
  byPerson?: boolean;
  /** Spec 057: in a group, who wrote it (absent on your own and on event lines). */
  sender?: ChatPerson;
  /**
   * Spec 057, slice 2: a challenge in the group chat, as it stands when read: `invite` when it
   * was started (with Join), `standings` when someone shared the standings.
   */
  challenge?: ChallengeView;
  card?: 'invite' | 'standings' | 'results';
  /** Spec 057: a card the app posted (weekly standings, results); no one sent it. */
  auto?: true;
  /**
   * LP-264: reactions, one per person, most given first; `userIds` say who (the viewer's own
   * reaction is also `myReaction`). Absent when there are none.
   */
  reactions?: MessageReaction[];
  myReaction?: string;
  /** LP-488: the message this one answers, as it stands now. */
  replyTo?: ChatReplyQuote;
  createdAt: string;
}

/**
 * LP-488: the start of the message a reply answers, read again each time: an unsent original says
 * so. `name` only in a group (in a direct chat the reader knows who); `mine` when the reader wrote it.
 */
export interface ChatReplyQuote {
  id: string;
  mine: boolean;
  name?: string;
  text: string;
  unsent?: true;
}

/** LP-264: one emoji on a message and who gave it. */
export interface MessageReaction {
  emoji: string;
  userIds: string[];
}

/** LP-264: the quick reactions above a long-pressed message; `+` offers `MORE_REACTIONS`. */
export const QUICK_REACTIONS = ['❤️', '😂', '😮', '😢', '😡', '👍'] as const;
export const MORE_REACTIONS = ['🔥', '👏', '🙏', '💪', '🎉', '😍', '🤔', '😅', '🥲', '😴', '🤤', '🍕', '🥗', '🏋️', '🏃', '✅', '💯', '👀'] as const;

/** Spec 057: a group's limits. */
export const GROUP_LIMITS = { title: 40, members: 100 } as const;

/** Spec 057: a group chat: its name, emoji, admin (who may rename and remove) and members. */
export interface GroupInfo {
  title: string;
  emoji: string;
  adminId: string;
  /** Open: anyone in it adds their friends and removes people (never the admin). Closed: only the admin. */
  open: boolean;
  members: ChatPerson[];
  /** LP-468: the chat of a group gift: people join and leave the gift, not the chat. */
  giftWishId?: string;
}

/** `page-first`: a page only replies, within 7 days of the person's last message to it. */
export type CannotSendReason = 'not-friends' | 'blocked' | 'feature' | 'page-first';

export interface ConversationView {
  id: string;
  other: ChatPerson;
  canSend: boolean;
  cannotSendReason?: CannotSendReason;
  muted: boolean;
  /** When the other member last read the conversation. Drives "Seen". */
  otherLastReadAt?: string;
  /** Spec 057: a group chat. `other` then carries the group's name. */
  group?: GroupInfo;
  /** Spec 057: when each other member of a group last read it, for "Seen by 3". */
  otherReads?: string[];
  /** LP-266: when the other member's phone last had the conversation. Drives "Delivered". */
  otherDeliveredAt?: string;
  /** LP-266: what a double tap on a message sends, the same for both (default ❤️). */
  quickReaction: string;
}

/** LP-266: the double tap's reaction when nobody chose one. */
export const DEFAULT_QUICK_REACTION = '❤️';

export interface MessagesPage {
  /** Oldest first within the page. */
  messages: ChatMessage[];
  nextBefore?: string;
}

export interface SyncResult {
  /** Messages newer than `after`, oldest first. */
  messages: ChatMessage[];
  /** Messages unsent since `since`, so older bubbles can update too. */
  unsentIds: string[];
  /** LP-264: older messages whose reactions changed since `since`, as they stand now. */
  reacted?: ChatMessage[];
  /** LP-266: when the other member's phone last had the conversation, and the double tap's reaction. */
  otherDeliveredAt?: string;
  quickReaction?: string;
  otherLastReadAt?: string;
  /** Spec 057: a group's other members' read times. */
  otherReads?: string[];
  canSend: boolean;
  /** Pass back as `since` on the next sync. */
  serverTime: string;
}

export interface InboxEntry {
  id: string;
  other: ChatPerson;
  preview: string;
  lastMessageAt: string;
  /** The other member's messages since you last read, capped at 99. */
  unread: number;
  /** Spec 057: a group chat; `other` then carries its name. */
  group?: { title: string; emoji: string; memberCount: number };
}
