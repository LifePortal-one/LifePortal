import type { AttachedMedia } from '../posts/posts.schemas';
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';

/**
 * Two collections (docs/modules/messages.md). Nothing derived is stored: the inbox order, last
 * message, unread counts and "Seen" are all worked out on read from these rows.
 */

/** One member's own state in a conversation. */
export class ConversationMember {
  userId!: string;
  lastReadAt?: Date;
  /** Last sync while the conversation was on screen; drives notification suppression. */
  viewingAt?: Date;
  muted?: boolean;
  /** LP-266: when this member's phone last had the conversation (their app read it, or a push reached it). */
  deliveredAt?: Date;
}

@Schema({ collection: 'conversations', timestamps: true, versionKey: false })
export class Conversation {
  /** Spec 057: `group`, a group chat of 2 to 30 people with a name. */
  @Prop({ type: String, enum: ['direct', 'group'], required: true }) kind!: 'direct' | 'group';
  /** Spec 057: a group's name, emoji, and its admin (who renames and removes). */
  @Prop({ maxlength: 40 }) title?: string;
  @Prop({ maxlength: 16 }) emoji?: string;
  @Prop() adminId?: string;
  /** Spec 057: an open group lets every member add and remove people; closed (absent), the admin only. */
  @Prop() open?: boolean;
  /**
   * LP-468: the chat of a group gift. Its members are the gift's members, set by the wishlist and
   * never by friendship; nobody adds, removes or leaves here (they join or leave the gift).
   */
  @Prop() giftWishId?: string;
  /** LP-266: what a double tap on a message sends; either member changes it for both. Absent: ❤️. */
  @Prop({ maxlength: 16 }) quickReaction?: string;
  /** Sorted member IDs, so a pair has exactly one direct conversation. */
  @Prop() pair?: string;
  @Prop({ type: [String], required: true, index: true }) memberIds!: string[];
  @Prop({
    type: [
      {
        _id: false,
        userId: { type: String, required: true },
        lastReadAt: Date,
        viewingAt: Date,
        muted: Boolean,
        deliveredAt: Date,
      },
    ],
    required: true,
  })
  members!: ConversationMember[];
  createdAt!: Date;
}
export const ConversationSchema = SchemaFactory.createForClass(Conversation);
ConversationSchema.index(
  { pair: 1 },
  { unique: true, partialFilterExpression: { kind: 'direct' } },
);

@Schema({ collection: 'messages', versionKey: false })
export class Message {
  @Prop({ required: true }) conversationId!: string;
  @Prop({ required: true }) senderId!: string;
  @Prop({ required: true }) requestId!: string;
  @Prop({ type: String, enum: ['text', 'post', 'media', 'event', 'challenge'], required: true }) kind!: 'text' | 'post' | 'media' | 'event' | 'challenge';
  /** Spec 057, slice 2: a challenge's card (`kind: 'challenge'`), drawn as it stands when read. */
  @Prop() challengeId?: string;
  @Prop({ type: String, enum: ['invite', 'standings', 'results'] }) card?: 'invite' | 'standings' | 'results';
  /** Spec 057, slice 3: posted by the app (the weekly standings, the results), not by a person. */
  @Prop() auto?: boolean;
  /**
   * Spec 057: a chat's line (`kind: 'event'`): what happened, by `senderId`, to `targetIds`. A direct
   * chat has only `quickReaction` (LP-539), with the new `emoji`.
   * Worded for each reader on read ("You added Beka").
   */
  @Prop({ type: Object }) event?: { type: 'created' | 'added' | 'removed' | 'left' | 'renamed' | 'joined' | 'quickReaction'; targetIds?: string[]; title?: string; emoji?: string };
  @Prop({ maxlength: 2000 }) text?: string;
  /** LP-548: in a group, the members the text tags; as a comment's `mentions` (docs/modules/posts.md). */
  @Prop({ type: [{ _id: false, userId: { type: String, required: true }, username: { type: String, required: true }, start: Number, length: Number }], default: undefined })
  mentions?: { userId: string; username: string; start?: number; length?: number }[];
  @Prop() postId?: string;
  /** LP-488: the message of the same conversation this one answers. */
  @Prop() replyToId?: string;
  /** LP-84: the uploads, checked by `MediaService.reserve()` and claimed as `msg:<id>`. */
  @Prop({ type: [Object], default: undefined }) media?: AttachedMedia[];
  @Prop() unsentAt?: Date;
  /** LP-264: one reaction per person; `reactedAt` is the last change, for the open chat's sync. */
  @Prop({ type: [{ _id: false, userId: { type: String, required: true }, emoji: { type: String, required: true, maxlength: 16 } }], default: undefined })
  reactions?: { userId: string; emoji: string }[];
  @Prop() reactedAt?: Date;
  /** Spec 045: written by a person on a page run with AI, not by its assistant. */
  @Prop() byPerson?: boolean;
  @Prop({ required: true }) createdAt!: Date;
}
export const MessageSchema = SchemaFactory.createForClass(Message);
MessageSchema.index({ conversationId: 1, senderId: 1, requestId: 1 }, { unique: true });
// Pages, "last message" and unread counts all scan one conversation newest first.
MessageSchema.index({ conversationId: 1, _id: -1 });
MessageSchema.index({ senderId: 1, createdAt: -1 });
MessageSchema.index({ conversationId: 1, reactedAt: 1 }, { sparse: true });
// Deleting an account takes its tags out of other people's messages.
MessageSchema.index({ 'mentions.userId': 1 }, { partialFilterExpression: { 'mentions.userId': { $exists: true } } });
