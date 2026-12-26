import {
  Logger,
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  OnModuleInit,
  Optional,
  UnauthorizedException,
  Inject,
  ServiceUnavailableException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { CHAT_IMAGE_MATCHER } from '../moderation/image-checker';
import { KnownMatchesService } from '../moderation/known-matches';
import type { PhotoDnaMatcher } from '../moderation/photodna';
import { perRequest } from '../common/request-memo';
import { MediaService, mediaFileKeys, pictureUrls } from '../media/media.service';
import { LiveHub } from '../live/live';
import { MealScansService } from '../nutrition/meal-scans';
import type { AttachedMedia } from '../posts/posts.schemas';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types, isValidObjectId } from 'mongoose';
import { randomUUID } from 'node:crypto';
import {
  GROUP_LIMITS,
  MESSAGE_PAGE,
  MESSAGE_RATE_PER_MINUTE,
  type CannotSendReason,
  type ChatMessage,
  type ChatPerson,
  type ChatReplyQuote,
  type ConversationView,
  type FeatureAccess,
  type GroupInfo,
  type InboxEntry,
  type MessagesPage,
  DEFAULT_QUICK_REACTION,
  type SharedPostCard,
  type SyncResult,
  type ChallengeView,
} from '@life-portal/shared-types';
import {
  canMessage,
  isViewing,
  hasVideo,
  mentionsAsNames,
  messagePreview,
  pairKey,
  resolveTags,
  type PlacedTag,
  UNREAD_LINES,
} from '@life-portal/shared-domain';
import { AccessService } from '../access/access.module';
import { NotificationsService } from '../notifications/notifications.service';
import { PostsService } from '../posts/posts.service';
import { FollowsService } from '../follows/follows.module';
import { SocialGraphService } from '../social-graph/social-graph.module';
import { SocialService } from '../social/social.module';
import { Conversation, ConversationMember, Message } from './messages.schemas';

type ConversationRow = Conversation & { _id: Types.ObjectId };
type MessageRow = Message & { _id: Types.ObjectId };

const INBOX_LIMIT = 50;
const UNREAD_CAP = 99;

const CANNOT_SEND: Record<CannotSendReason, string> = {
  'not-friends': 'You can message friends only.',
  'page-first': 'A page can only reply, within 7 days of someone’s last message to it.',
  blocked: 'You can’t message this person.',
  feature: 'Messages aren’t available for this conversation.',
};

type GroupEvent = NonNullable<Message['event']>;

/** Thrown when a member sends faster than MESSAGE_RATE_PER_MINUTE. */
class TooFast extends HttpException {
  constructor() {
    super('You’re sending messages too fast. Wait a moment.', HttpStatus.TOO_MANY_REQUESTS);
  }
}

@Injectable()
export class MessagesService implements OnModuleInit {
  /** Injectable for tests. */
  now: () => Date = () => new Date();

  constructor(
    @InjectModel(Conversation.name) private readonly conversations: Model<Conversation>,
    @InjectModel(Message.name) private readonly messages: Model<Message>,
    private readonly graph: SocialGraphService,
    private readonly access: AccessService,
    private readonly social: SocialService,
    private readonly mediaFiles: MediaService,
    private readonly scans: MealScansService,
    private readonly posts: PostsService,
    private readonly notifications: NotificationsService,
    @Optional() private readonly follows?: FollowsService,
    /** Live updates (`live/live.ts`); absent in tests that build the service alone. */
    @Optional() private readonly live?: LiveHub,
    /** LP-268: PhotoDNA alone, for chat photos, when `PHOTODNA_CHATS=on`. */
    @Optional() @Inject(CHAT_IMAGE_MATCHER) private readonly chatMatcher?: Pick<PhotoDnaMatcher, 'match'> | null,
    @Optional() private readonly knownMatches?: KnownMatchesService,
  ) {}

  /**
   * Spec 057, slice 2: how a challenge card is drawn for a reader, and what happens to a group's
   * challenges when the group is gone. Set by the challenges module, which owns them.
   */
  private challengeCard?: (viewerId: string, challengeId: string) => Promise<ChallengeView | undefined>;
  private groupGone?: (groupId: string) => Promise<void>;
  registerChallenges(hooks: { card: (viewerId: string, challengeId: string) => Promise<ChallengeView | undefined>; groupGone: (groupId: string) => Promise<void> }) {
    this.challengeCard = hooks.card;
    this.groupGone = hooks.groupGone;
  }

  /**
   * Spec 057: who a challenge in this conversation is among: a group's members, or the two people
   * of a direct chat (a duel), for someone in it who may write there (404 for anyone else).
   */
  async groupMembers(userId: string, conversationId: string): Promise<string[]> {
    const row = await this.mine(userId, conversationId);
    if (row.kind === 'direct') {
      const reason = await this.cannotSendIn(userId, row);
      if (reason) throw new ForbiddenException(CANNOT_SEND[reason]);
      if ((await this.social.pagesAmong(row.memberIds)).size) throw new ForbiddenException('A page can’t take part in a challenge.');
    }
    return row.memberIds;
  }

  /** Spec 057: whether a conversation is a direct chat (a challenge there is a duel). */
  async isDirect(conversationId: string): Promise<boolean> {
    return !!(await this.conversations.exists({ _id: conversationId, kind: 'direct' }));
  }

  /** Spec 057, slice 2: a challenge card posted into its group by a member, told to the others. */
  /**
   * Spec 057, slice 3: a card the app posts on its own (the Monday standings, the results). It is
   * no one's message: `senderId` is `app`, it names no sender and sends no notification (the
   * results reach people through their badges). Nothing if the conversation is gone.
   */
  async postAutoChallengeCard(groupId: string, challengeId: string, card: 'standings' | 'results'): Promise<void> {
    const row = await this.conversations.findById(groupId).select('memberIds').lean<{ memberIds: string[] }>();
    if (!row) return;
    const requestId = randomUUID();
    const filter = { conversationId: groupId, senderId: 'app', requestId };
    await this.messages.updateOne(filter, { $setOnInsert: { ...filter, kind: 'challenge', challengeId, card, auto: true, createdAt: this.now() } }, { upsert: true });
    this.live?.publish(row.memberIds, { type: 'chat', conversationId: groupId });
  }

  async postChallengeCard(userId: string, groupId: string, challengeId: string, card: 'invite' | 'standings'): Promise<ChatMessage> {
    const row = await this.mine(userId, groupId);
    const requestId = randomUUID();
    const filter = { conversationId: groupId, senderId: userId, requestId };
    await this.messages.updateOne(filter, { $setOnInsert: { ...filter, kind: 'challenge', challengeId, card, createdAt: this.now() } }, { upsert: true });
    const stored = await this.messages.findOne(filter).lean();
    if (!stored) throw new NotFoundException('Message not found.');
    this.live?.publish(row.memberIds, { type: 'chat', conversationId: groupId });
    const actor = await this.social.own(userId);
    const blocked = new Set(await this.graph.blockedUserIds(userId));
    for (const otherId of this.others(row, userId).filter((other) => !blocked.has(other))) {
      void this.notifications.notify({
        type: 'message',
        recipientId: otherId,
        actorId: userId,
        actorName: actor.displayName,
        targetId: groupId,
        messageKind: 'event',
        messageText: card === 'invite' ? 'started a challenge' : 'shared the standings',
        ...(row.title ? { groupTitle: row.title } : {}),
      });
    }
    return this.dto(stored, userId, await this.people([userId]));
  }

  /** The `message` notification type and the unread badge (docs/modules/notifications.md). */
  onModuleInit() {
    // Live presence: people you chat with hear when you come online or go away, and when you type.
    this.live?.onPresence((userId, online) => void this.announce(userId, online).catch(() => undefined));
    this.live?.onMessage((userId, message) => {
      if (message['type'] === 'typing' && typeof message['conversationId'] === 'string') void this.typing(userId, message['conversationId']).catch(() => undefined);
    });
    this.notifications.register({
      type: 'message',
      requires: ['messages'],
      windowMs: 0,
      // One notification per conversation: a newer one replaces the older on the device.
      collapseKey: (event) => event.targetId,
      url: (event) => `/messages/${event.targetId}`,
      // LP-266: the notification reached a phone, so the message is delivered there.
      onDelivered: (event) => this.markDelivered(event.recipientId, event.targetId, true),
      suppress: async (event) => {
        const conversation = await this.conversations
          .findOne({ _id: event.targetId, memberIds: event.recipientId })
          .lean();
        const member = conversation?.members.find((m) => m.userId === event.recipientId);
        return !member || member.muted === true || isViewing(member.viewingAt, this.now());
      },
    });
    // LP-264: a reaction to your message, opening the chat; quiet when muted or open, like a message.
    this.notifications.register({
      type: 'messageReaction',
      requires: ['messages'],
      windowMs: 0,
      collapseKey: (event) => `react:${event.targetId}`,
      url: (event) => `/messages/${event.targetId}`,
      suppress: async (event) => {
        const conversation = await this.conversations.findOne({ _id: event.targetId, memberIds: event.recipientId }).lean();
        const member = conversation?.members.find((m) => m.userId === event.recipientId);
        return !member || member.muted === true || isViewing(member.viewingAt, this.now());
      },
    });
    // The quiet count: the server works this number out for every push, so it says nothing about
    // whether the person's phone has the messages (LP-367).
    this.notifications.registerBadgeSource({ unseen: (userId) => this.countUnread(userId) });
  }

  // ------------------------------------------------------------------ access

  private async accessFor(userId: string): Promise<FeatureAccess | null> {
    try {
      return (await this.access.forUser(userId)).access;
    } catch (error) {
      if (error instanceof UnauthorizedException) return null;
      throw error;
    }
  }

  private async cannotSend(a: string, b: string): Promise<CannotSendReason | null> {
    const [connection, accessA, accessB] = await Promise.all([
      this.graph.between(a, b),
      this.accessFor(a),
      this.accessFor(b),
    ]);
    // Spec 040: with a page on either side the rule is about replying, not friendship.
    const pages = await this.social.pagesAmong([a, b]);
    if (!pages.size) return canMessage({ connection, accessA, accessB });
    const aIsPage = pages.has(a);
    const bIsPage = pages.has(b);
    const bLastWroteToA = aIsPage && !bIsPage ? await this.lastWrote(b, a) : null;
    return canMessage({ connection, accessA, accessB, page: { aIsPage, bIsPage, bLastWroteToA, now: this.now() } });
  }

  /**
   * Whether `userId` may write in this conversation. Direct: the friendship rules above. A group
   * (spec 057): being a member (checked by `mine()`) with messages and groups switched on.
   */
  private async cannotSendIn(userId: string, row: ConversationRow): Promise<CannotSendReason | null> {
    if (row.kind !== 'group') return this.cannotSend(userId, this.other(row, userId));
    const access = await this.accessFor(userId);
    return access?.messages && access.groups ? null : 'feature';
  }

  /** Everyone in the conversation but `userId`. */
  private others(row: ConversationRow, userId: string): string[] {
    return row.memberIds.filter((id) => id !== userId);
  }

  /** When `from` last wrote to `to` (an unsent message counts: it was written; a chat's line does not). */
  private async lastWrote(from: string, to: string): Promise<Date | null> {
    const row = await this.conversations.findOne({ kind: 'direct', pair: pairKey(from, to) }).select('_id').lean();
    if (!row) return null;
    const last = await this.messages.findOne({ conversationId: String(row._id), senderId: from, kind: { $ne: 'event' } }).sort({ createdAt: -1 }).select('createdAt').lean();
    return last?.createdAt ?? null;
  }

  /** Membership is part of every lookup: someone else's conversation looks like none at all. */
  private async mine(userId: string, id: string): Promise<ConversationRow> {
    if (!isValidObjectId(id)) throw new NotFoundException('Conversation not found.');
    const row = await this.conversations.findOne({ _id: id, memberIds: userId }).lean();
    if (!row) throw new NotFoundException('Conversation not found.');
    return row;
  }

  private member(row: ConversationRow, userId: string): ConversationMember | undefined {
    return row.members.find((m) => m.userId === userId);
  }

  private other(row: ConversationRow, userId: string): string {
    return row.memberIds.find((id) => id !== userId) ?? userId;
  }

  private async people(userIds: string[]): Promise<Map<string, ChatPerson>> {
    return this.social.authors(userIds);
  }

  private person(people: Map<string, ChatPerson>, userId: string): ChatPerson {
    return people.get(userId) ?? { userId: '', displayName: 'Former member', username: '' };
  }

  // ------------------------------------------------------------------ conversations

  /** Get or create the one conversation with a friend (spec FR-002). */
  async open(userId: string, otherId: string): Promise<{ id: string }> {
    if (userId === otherId) throw new BadRequestException('Choose a friend to message.');
    const reason = await this.cannotSend(userId, otherId);
    if (reason) throw new ForbiddenException(CANNOT_SEND[reason]);
    const pair = pairKey(userId, otherId);
    const memberIds = [userId, otherId].sort();
    const filter = { kind: 'direct' as const, pair };
    try {
      await this.conversations.updateOne(
        filter,
        {
          $setOnInsert: {
            ...filter,
            memberIds,
            members: memberIds.map((id) => ({ userId: id })),
          },
        },
        { upsert: true },
      );
    } catch (error) {
      // Both friends tapped Message at once; the other insert won.
      if ((error as { code?: number }).code !== 11000) throw error;
    }
    const row = await this.conversations.findOne(filter).select('_id').lean();
    if (!row) throw new NotFoundException('Conversation not found.');
    return { id: String(row._id) };
  }

  async view(userId: string, id: string): Promise<ConversationView> {
    const row = await this.mine(userId, id);
    if (row.kind === 'group') {
      const [group, reason] = await Promise.all([this.groupInfo(row), this.cannotSendIn(userId, row)]);
      return {
        id: String(row._id),
        other: { userId: '', displayName: group.title, username: '' },
        group,
        canSend: !reason,
        ...(reason ? { cannotSendReason: reason } : {}),
        muted: this.member(row, userId)?.muted === true,
        otherReads: this.otherReads(row, userId),
        quickReaction: row.quickReaction ?? DEFAULT_QUICK_REACTION,
      };
    }
    const otherId = this.other(row, userId);
    const [people, reason] = await Promise.all([
      this.people([otherId]),
      this.cannotSend(userId, otherId),
    ]);
    const otherLastReadAt = this.member(row, otherId)?.lastReadAt;
    const otherDeliveredAt = this.member(row, otherId)?.deliveredAt;
    return {
      id: String(row._id),
      other: this.person(people, otherId),
      canSend: !reason,
      ...(reason ? { cannotSendReason: reason } : {}),
      muted: this.member(row, userId)?.muted === true,
      ...(otherLastReadAt ? { otherLastReadAt: otherLastReadAt.toISOString() } : {}),
      ...(otherDeliveredAt ? { otherDeliveredAt: otherDeliveredAt.toISOString() } : {}),
      quickReaction: row.quickReaction ?? DEFAULT_QUICK_REACTION,
    };
  }

  async mute(userId: string, id: string, muted: boolean) {
    await this.mine(userId, id);
    await this.conversations.updateOne(
      { _id: id, 'members.userId': userId },
      { $set: { 'members.$.muted': muted } },
    );
    return { muted };
  }

  // ------------------------------------------------------------------ messages

  private async card(viewerId: string, postId: string): Promise<SharedPostCard> {
    try {
      // The same authorization as opening the post: audience, friendship, blocks, deletion.
      const post = await this.posts.detail(viewerId, postId);
      return {
        id: post.id,
        // A Training post has no food label: its plan, workout or exercise names it.
        title: post.title || post.contentLabel || post.training?.label || clipCaption(post.caption) || 'Post',
        authorName: post.author.displayName,
        ...(post.kind && post.totalKcal !== undefined && post.totalKcal !== null
          ? { totalKcal: post.totalKcal }
          : {}),
        ...(post.media[0]
          ? { thumbnailUrl: post.media[0].posterUrl ?? post.media[0].tileUrl ?? post.media[0].url }
          : {}),
      };
    } catch {
      return { unavailable: true };
    }
  }

  /**
   * `people` (spec 057, groups): who wrote it, and the names an event line needs. Absent in a
   * direct chat, where the header already says who.
   */
  private async dto(row: MessageRow, viewerId: string, people?: Map<string, ChatPerson>): Promise<ChatMessage> {
    const mine = row.senderId === viewerId;
    const sender = people && !mine && row.kind !== 'event' && !row.auto ? this.person(people, row.senderId) : undefined;
    const base = {
      id: String(row._id),
      ...(mine ? { requestId: row.requestId } : {}),
      mine,
      ...(row.byPerson ? { byPerson: true } : {}),
      ...(sender ? { sender } : {}),
      ...(row.auto ? { auto: true as const } : {}),
      ...(row.reactions?.length && !row.unsentAt ? reactionsFor(row.reactions, viewerId) : {}),
      ...(row.replyToId && !row.unsentAt ? await this.quote(row, viewerId, people) : {}),
      createdAt: row.createdAt.toISOString(),
    };
    if (row.kind === 'event' && row.event) return { ...base, kind: 'event', text: eventText(row.senderId, row.event, viewerId, people ?? (mine ? new Map() : await this.people([row.senderId]))) };
    if (row.kind === 'challenge' && row.challengeId) {
      const challenge = await this.challengeCard?.(viewerId, row.challengeId).catch(() => undefined);
      return challenge ? { ...base, kind: 'challenge', challenge, card: row.card ?? 'invite' } : { ...base, kind: 'event', text: 'This challenge is no longer here.' };
    }
    if (row.unsentAt) return { ...base, kind: 'unsent' };
    const named = row.mentions?.length ? (people ?? (await this.people(row.mentions.map((who) => who.userId)))) : undefined;
    // With the name each has now; someone gone stays as the words written.
    const mentions = (row.mentions ?? []).flatMap(({ userId, username, start, length }) => {
      const who = named?.get(userId);
      return who ? [{ userId, username, displayName: who.displayName, ...(start !== undefined && length ? { start, length } : {}) }] : [];
    });
    const words = mentions.length ? { mentions } : {};
    if (row.kind === 'post' && row.postId)
      return { ...base, kind: 'post', post: await this.card(viewerId, row.postId) };
    // LP-84: only the two members ever reach this (`mine()`); links are signed per read.
    if (row.kind === 'media')
      return { ...base, kind: 'media', media: await this.mediaFiles.sign(row.media), ...(row.text ? { text: row.text, ...words } : {}) };
    return { ...base, kind: 'text', text: row.text ?? '', ...words };
  }

  /**
   * LP-488: the start of the message a reply answers, as it stands now (an unsent one says so),
   * read from the same conversation only. Gone altogether: no quote.
   */
  private async quote(row: MessageRow, viewerId: string, people?: Map<string, ChatPerson>): Promise<{ replyTo?: ChatReplyQuote }> {
    if (!isValidObjectId(row.replyToId)) return {};
    const original = await this.messages
      .findOne({ _id: row.replyToId, conversationId: row.conversationId })
      .select('senderId kind text unsentAt media.kind')
      .lean<Pick<MessageRow, 'senderId' | 'kind' | 'text' | 'unsentAt' | 'media'>>();
    if (!original) return {};
    const mine = original.senderId === viewerId;
    const kind = original.kind === 'post' || original.kind === 'media' ? original.kind : 'text';
    return {
      replyTo: {
        id: String(row.replyToId),
        mine,
        ...(people && !mine ? { name: this.person(people, original.senderId).displayName } : {}),
        text: messagePreview({ kind, video: hasVideo(original.media), text: original.text, unsent: !!original.unsentAt, fromMe: false }),
        ...(original.unsentAt ? { unsent: true as const } : {}),
      },
    };
  }

  async page(userId: string, id: string, before?: string): Promise<MessagesPage> {
    const conversation = await this.mine(userId, id);
    const rows = await this.messages
      .find({ conversationId: id, ...(before ? { _id: { $lt: before } } : {}) })
      .sort({ _id: -1 })
      .limit(MESSAGE_PAGE + 1)
      .lean();
    const page = rows.slice(0, MESSAGE_PAGE);
    const { people, shown } = await this.forGroup(conversation, userId, page);
    // Oldest first on screen. A copy: `shown` can be `page` itself, whose last row is the cursor.
    const messages = await Promise.all([...shown].reverse().map((row) => this.dto(row, userId, people)));
    return {
      messages,
      ...(rows.length > MESSAGE_PAGE ? { nextBefore: String(page[page.length - 1]._id) } : {}),
    };
  }

  /**
   * The open conversation's poll (research R1): new messages, recent unsends and the other
   * member's read time. Calling it records that the caller has read and is viewing it.
   */
  async sync(
    userId: string,
    id: string,
    after?: string,
    since?: string,
  ): Promise<SyncResult> {
    const row = await this.mine(userId, id);
    const now = this.now();
    const otherIds = this.others(row, userId);
    const readBefore = this.member(row, userId)?.lastReadAt;
    await this.conversations.updateOne(
      { _id: id, 'members.userId': userId },
      { $set: { 'members.$.lastReadAt': now, 'members.$.viewingAt': now, 'members.$.deliveredAt': now } },
    );
    // Live: the other member sees "read" at once, only when something of theirs was unread.
    if (this.live && (await this.messages.exists(this.unreadFilter(id, userId, readBefore)))) this.live.publish(otherIds, { type: 'chat', conversationId: id });
    const [fresh, unsent, reason, reacted] = await Promise.all([
      after
        ? this.messages
            .find({ conversationId: id, _id: { $gt: after } })
            .sort({ _id: 1 })
            .limit(100)
            .lean()
        : Promise.resolve([] as MessageRow[]),
      since
        ? this.messages
            .find({ conversationId: id, unsentAt: { $gte: new Date(since) } })
            .select('_id')
            .lean()
        : Promise.resolve([] as { _id: Types.ObjectId }[]),
      this.cannotSendIn(userId, row),
      // LP-264: older messages whose reactions changed, as they stand now.
      since && after
        ? this.messages
            .find({ conversationId: id, reactedAt: { $gte: new Date(since) }, _id: { $lte: after } })
            .limit(100)
            .lean()
        : Promise.resolve([] as MessageRow[]),
    ]);
    const otherLastReadAt = row.kind === 'group' ? undefined : this.member(row, otherIds[0] ?? userId)?.lastReadAt;
    const otherDeliveredAt = row.kind === 'group' ? undefined : this.member(row, otherIds[0] ?? userId)?.deliveredAt;
    const { people, shown } = await this.forGroup(row, userId, fresh);
    const changed = await this.forGroup(row, userId, reacted);
    return {
      messages: await Promise.all(shown.map((m) => this.dto(m, userId, people))),
      unsentIds: unsent.map((m) => String(m._id)),
      ...(changed.shown.length ? { reacted: await Promise.all(changed.shown.map((m) => this.dto(m, userId, changed.people))) } : {}),
      ...(otherLastReadAt ? { otherLastReadAt: otherLastReadAt.toISOString() } : {}),
      ...(otherDeliveredAt ? { otherDeliveredAt: otherDeliveredAt.toISOString() } : {}),
      quickReaction: row.quickReaction ?? DEFAULT_QUICK_REACTION,
      ...(row.kind === 'group' ? { otherReads: this.otherReads(row, userId) } : {}),
      canSend: !reason,
      serverTime: now.toISOString(),
    };
  }

  /**
   * LP-268: photos (and a video's still) sent in a chat are matched with PhotoDNA before anyone
   * else can open them: a fingerprint compared with known child sexual abuse material, nothing
   * judged besides. A match is refused like any photo (the sender is told nothing more), its files
   * kept as evidence (claimed by the match, so the unclaimed-upload sweep never deletes them), the
   * account suspended and the reviewer told. When PhotoDNA cannot answer, nothing is sent (fail
   * closed); the app keeps the message to retry.
   */
  private async checkChatMedia(userId: string, conversationId: string, requestId: string, media: AttachedMedia[]): Promise<void> {
    const signed = await this.mediaFiles.sign(media);
    const urls = pictureUrls(signed);
    if (!urls.length) return;
    let matches;
    try {
      matches = await this.chatMatcher!.match(urls);
    } catch {
      throw new ServiceUnavailableException({ code: 'PHOTO_CHECK_DOWN', message: 'Photos can’t be checked right now. Try again in a minute.' });
    }
    if (!matches.length) return;
    const recordId = await this.knownMatches?.found({
      userId,
      where: 'message',
      conversationId,
      keys: media.flatMap(mediaFileKeys),
      matches,
      developerEmail: () => this.access.developerEmail(),
    });
    await this.mediaFiles.claim(userId, requestId, `match:${recordId ?? 'unrecorded'}`);
    throw new UnprocessableEntityException({ code: 'PHOTO_REFUSED', message: 'That photo can’t be sent.' });
  }

  async send(
    userId: string,
    id: string,
    dto: { requestId: string; text?: string; postId?: string; mediaIds?: string[]; replyToId?: string; tags?: PlacedTag[] },
    /** `preparedMedia` (LP-85): copies already made for a forward or a shared scan. */
    /** `untagged` (LP-548): a forward's words are only words, so no tag is looked for in them. */
    options: { byHand?: boolean; preparedMedia?: AttachedMedia[]; untagged?: boolean } = {},
  ): Promise<ChatMessage> {
    const row = await this.mine(userId, id);
    const filter = { conversationId: id, senderId: userId, requestId: dto.requestId };
    // A retry of something already stored returns it, even if the friendship changed since.
    const existing = await this.messages.findOne(filter).lean();
    if (existing) return this.dto(existing, userId);

    const withMedia = !!dto.mediaIds?.length || !!options.preparedMedia?.length;
    if (!withMedia && (dto.text === undefined) === (dto.postId === undefined))
      throw new BadRequestException('Send either a message or a post.');
    if (withMedia && dto.postId) throw new BadRequestException('Send photos or a post, not both.');
    const otherIds = this.others(row, userId);
    const reason = await this.cannotSendIn(userId, row);
    if (reason) throw new ForbiddenException(CANNOT_SEND[reason]);
    const now = this.now();
    const recent = await this.messages.countDocuments({
      senderId: userId,
      createdAt: { $gte: new Date(now.getTime() - 60_000) },
    });
    if (recent >= MESSAGE_RATE_PER_MINUTE) throw new TooFast();
    // LP-488: a reply answers a message of this same conversation, never one from elsewhere.
    if (dto.replyToId && !(isValidObjectId(dto.replyToId) && (await this.messages.exists({ _id: dto.replyToId, conversationId: id }))))
      throw new BadRequestException({ code: 'REPLY_GONE', message: 'That message is not in this chat.' });
    if (dto.postId) {
      const card = await this.card(userId, dto.postId);
      if ('unavailable' in card)
        throw new BadRequestException('You can only send posts you can see.');
      // A link-only post opens for the people it is sent to.
      for (const otherId of otherIds) await this.posts.shareWith(userId, dto.postId, otherId);
    }
    // LP-84: each upload checked (finished, its size and type) and reserved for this request.
    const media = options.preparedMedia?.length
      ? options.preparedMedia
      : dto.mediaIds?.length
        ? await this.mediaFiles.reserve(userId, dto.requestId, dto.mediaIds)
        : undefined;
    if (media?.length && this.chatMatcher) await this.checkChatMedia(userId, id, dto.requestId, media);
    const text = dto.text?.trim() || undefined;
    // LP-548: a group's members can be tagged; anyone else, and in a direct chat, stays words.
    const tagged = text?.includes('@') && row.kind === 'group' && !dto.postId && !options.untagged ? resolveTags(text, dto.tags ?? [], [...(await this.people(otherIds)).values()]) : [];
    const mentions = tagged.map((who) => ({ userId: who.userId, username: who.username, ...(who.start !== undefined ? { start: who.start, length: who.length } : {}) }));
    const byPerson = !!options.byHand && (await this.social.postAuthor(userId))?.aiManaged === true;
    const result = await this.messages
      .updateOne(
        filter,
        {
          $setOnInsert: {
            ...filter,
            kind: media ? 'media' : dto.postId ? 'post' : 'text',
            ...(media ? { media, ...(text ? { text } : {}) } : dto.postId ? { postId: dto.postId } : { text }),
            ...(byPerson ? { byPerson: true } : {}),
            ...(dto.replyToId ? { replyToId: dto.replyToId } : {}),
            ...(mentions.length ? { mentions } : {}),
            createdAt: now,
          },
        },
        { upsert: true },
      )
      .catch((error: { code?: number }) => {
        if (error.code === 11000) return { upsertedCount: 0 };
        throw error;
      });
    const stored = await this.messages.findOne(filter).lean();
    if (!stored) throw new NotFoundException('Message not found.');
    if (media) await this.mediaFiles.claim(userId, dto.requestId, `msg:${String(stored._id)}`);
    if (result.upsertedCount) {
      // Sending means the sender has read everything before it.
      await this.conversations.updateOne(
        { _id: id, 'members.userId': userId },
        { $set: { 'members.$.lastReadAt': now, 'members.$.viewingAt': now } },
      );
      // Live: the other members, and the sender's other devices, read it now.
      this.live?.publish([...otherIds, userId], { type: 'chat', conversationId: id });
      const actor = await this.social.own(userId);
      // Spec 057: in a group, blocked people do not hear from each other.
      const blocked = row.kind === 'group' ? new Set(await this.graph.blockedUserIds(userId)) : new Set<string>();
      // Not awaited: a failing push service never fails the send.
      for (const otherId of otherIds.filter((other) => !blocked.has(other))) {
        void this.unreadForNotification(row, otherId)
          .catch(() => ({}))
          .then((unread) =>
            this.notifications.notify({
              type: 'message',
              recipientId: otherId,
              actorId: userId,
              actorName: actor.displayName,
              targetId: id,
              messageKind: stored.kind === 'event' || stored.kind === 'challenge' ? 'text' : stored.kind,
              messageVideo: hasVideo(stored.media),
              ...(stored.text ? { messageText: mentionsAsNames(stored.text, tagged) } : {}),
              ...(mentions.some((who) => who.userId === otherId) ? { tagged: true } : {}),
              ...(row.kind === 'group' && row.title ? { groupTitle: row.title } : {}),
              ...unread,
            }),
          );
      }
    }
    return this.dto(stored, userId);
  }

  /**
   * LP-85: a message forwarded into another conversation. Text and posts are sent again (a post's
   * card is re-checked for the new reader); photos and videos are copied, so either message can
   * be unsent without touching the other. Only from a conversation the person is in, never an
   * unsent message, and only where they may write.
   */
  async forward(userId: string, fromId: string, messageId: string, toId: string, requestId: string): Promise<ChatMessage> {
    await this.mine(userId, fromId);
    const retried = await this.messages.findOne({ conversationId: toId, senderId: userId, requestId }).lean();
    if (retried) return this.dto(retried, userId);
    const source = isValidObjectId(messageId) ? await this.messages.findOne({ _id: messageId, conversationId: fromId }).lean() : null;
    if (!source || source.unsentAt) throw new NotFoundException('Message not found.');
    if (source.kind === 'post' && source.postId) return this.send(userId, toId, { requestId, postId: source.postId });
    if (source.kind === 'media' && source.media?.length) {
      await this.mayWrite(userId, toId);
      const copies = await this.mediaFiles.copyForMessage(userId, requestId, source.media);
      return this.send(userId, toId, { requestId, ...(source.text ? { text: source.text } : {}) }, { preparedMedia: copies, untagged: true });
    }
    return this.send(userId, toId, { requestId, text: source.text ?? '' }, { untagged: true });
  }

  /**
   * LP-85: one of the person's meal scans sent into a chat: a copy of its photo (while kept) with
   * what the AI saw as the caption. The scan itself stays the person's own.
   */
  async shareScan(userId: string, toId: string, scanId: string, requestId: string): Promise<ChatMessage> {
    const retried = await this.messages.findOne({ conversationId: toId, senderId: userId, requestId }).lean();
    if (retried) return this.dto(retried, userId);
    await this.mayWrite(userId, toId);
    const scan = await this.scans.forSharing(userId, scanId);
    const copies = scan.photo
      ? await this.mediaFiles.copyForMessage(userId, requestId, [{ kind: 'image', key: scan.photo.key, contentType: 'image/jpeg', width: scan.photo.width, height: scan.photo.height }])
      : undefined;
    return this.send(userId, toId, { requestId, text: scan.caption }, copies ? { preparedMedia: copies } : {});
  }

  /** Copies are made only where the message could be sent anyway. */
  private async mayWrite(userId: string, conversationId: string) {
    const row = await this.mine(userId, conversationId);
    const reason = await this.cannotSendIn(userId, row);
    if (reason) throw new ForbiddenException(CANNOT_SEND[reason]);
  }

  /** Erases the content for both members; only the sender can (spec FR-006). */
  async unsend(userId: string, id: string, messageId: string) {
    await this.mine(userId, id);
    if (!isValidObjectId(messageId)) throw new NotFoundException('Message not found.');
    const result = await this.messages.updateOne(
      { _id: messageId, conversationId: id, senderId: userId },
      { $set: { unsentAt: this.now() }, $unset: { text: '', mentions: '', postId: '', media: '' } },
    );
    if (!result.matchedCount) throw new NotFoundException('Message not found.');
    // LP-84: an unsent photo is gone for both: its files too.
    await this.mediaFiles.removeForPost(`msg:${messageId}`);
    const row = await this.mine(userId, id);
    // LP-196: the newest message unsent: its notification goes from the other phone too. (An older
    // one was replaced on the phone by a newer message's notification already.)
    const newest = await this.messages.findOne({ conversationId: id }).sort({ createdAt: -1, _id: -1 }).select('_id').lean();
    if (newest && String(newest._id) === messageId) for (const otherId of this.others(row, userId)) void this.notifications.retract({ type: 'message', recipientId: otherId, actorId: userId, targetId: id });
    this.live?.publish(row.memberIds ?? [userId, this.other(row, userId)], { type: 'chat', conversationId: id });
    return { success: true };
  }

  // ------------------------------------------------------------------ delivered (LP-266)

  private deliveredChecked = new Map<string, number>();
  private readonly logger = new Logger('MessagesService');

  /**
   * LP-266: the person's phone has their chats (their app read the inbox or the unread count, or a
   * notification reached it): each conversation with something newer from someone else is marked
   * delivered to them, and the senders hear it, so "Sent" turns into "Delivered". At most every
   * 10 s per person from the app's reads; a push always counts. Never throws.
   */
  async markDelivered(userId: string, conversationId?: string, force = false): Promise<void> {
    try {
      const now = this.now();
      if (!force && !conversationId) {
        const last = this.deliveredChecked.get(userId) ?? 0;
        if (now.getTime() - last < 10_000) return;
        this.deliveredChecked.set(userId, now.getTime());
        if (this.deliveredChecked.size > 5000) this.deliveredChecked.clear();
      }
      const rows = conversationId ? await this.conversations.find({ memberIds: userId, _id: conversationId }).limit(500).lean() : await this.ofMember(userId);
      const newest = await this.newestFor(userId, rows, !conversationId);
      const fresh = rows.filter((row) => {
        const at = newest.get(String(row._id))?.any;
        return !!at && at > (this.member(row, userId)?.deliveredAt ?? new Date(0));
      });
      if (!fresh.length) return;
      await this.conversations.updateMany({ _id: { $in: fresh.map((row) => row._id) }, 'members.userId': userId }, { $set: { 'members.$.deliveredAt': now } });
      for (const row of fresh) {
        this.live?.publish(this.others(row, userId), { type: 'chat', conversationId: String(row._id) });
      }
    } catch (error) {
      this.logger.warn(`Could not mark messages delivered: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /**
   * LP-266: what a double tap sends in this chat; either member changes it for both. A change leaves
   * a line saying who changed it and to what (LP-539), so only someone who may write here makes one.
   */
  async setQuickReaction(userId: string, id: string, emoji: string): Promise<{ quickReaction: string }> {
    const row = await this.mine(userId, id);
    const clean = emoji.trim();
    if (!isReactionEmoji(clean)) throw new BadRequestException('A quick reaction is one emoji.');
    if (clean === (row.quickReaction ?? DEFAULT_QUICK_REACTION)) return { quickReaction: clean };
    const reason = await this.cannotSendIn(userId, row);
    if (reason) throw new ForbiddenException(CANNOT_SEND[reason]);
    await this.conversations.updateOne({ _id: id }, { $set: { quickReaction: clean } });
    await this.event(row, userId, { type: 'quickReaction', emoji: clean });
    return { quickReaction: clean };
  }

  /**
   * LP-266: the photos, videos and posts shared in a chat, newest first, for its "Shared" sheet:
   * the same messages as in the chat, read the same way (links signed per read, posts re-checked).
   */
  async shared(userId: string, id: string, before?: string): Promise<MessagesPage> {
    const conversation = await this.mine(userId, id);
    const rows = await this.messages
      .find({ conversationId: id, kind: { $in: ['media', 'post'] }, unsentAt: { $exists: false }, ...(before && isValidObjectId(before) ? { _id: { $lt: before } } : {}) })
      .sort({ _id: -1 })
      .limit(SHARED_PAGE + 1)
      .lean();
    const page = rows.slice(0, SHARED_PAGE);
    const { people, shown } = await this.forGroup(conversation, userId, page);
    return {
      messages: await Promise.all(shown.map((row) => this.dto(row, userId, people))),
      ...(rows.length > SHARED_PAGE ? { nextBefore: String(page[page.length - 1]._id) } : {}),
    };
  }

  /**
   * LP-264: a reaction to a message, one per person (a new one replaces it). Any member may react
   * to anything a person wrote that is still there; the writer hears of it like a like.
   */
  async react(userId: string, id: string, messageId: string, emoji: string): Promise<ChatMessage> {
    const row = await this.mine(userId, id);
    if (!isValidObjectId(messageId)) throw new NotFoundException('Message not found.');
    const clean = emoji.trim();
    if (!isReactionEmoji(clean)) throw new BadRequestException('A reaction is one emoji.');
    const message = await this.messages.findOne({ _id: messageId, conversationId: id, unsentAt: { $exists: false }, kind: { $in: ['text', 'post', 'media'] } }).lean();
    if (!message) throw new NotFoundException('Message not found.');
    const before = message.reactions?.find((r) => r.userId === userId)?.emoji;
    const now = this.now();
    await this.messages.updateOne({ _id: messageId }, { $pull: { reactions: { userId } } });
    const updated = await this.messages.findOneAndUpdate(
      { _id: messageId },
      { $push: { reactions: { userId, emoji: clean } }, $set: { reactedAt: now } },
      { returnDocument: 'after' },
    ).lean();
    this.live?.publish(row.memberIds, { type: 'chat', conversationId: id });
    if (message.senderId !== userId && before !== clean && row.memberIds.includes(message.senderId)) {
      const actor = await this.social.own(userId);
      void this.notifications.notify({
        type: 'messageReaction',
        recipientId: message.senderId,
        actorId: userId,
        actorName: actor.displayName,
        targetId: id,
        reaction: clean,
        ...(message.kind === 'text' && message.text ? { messageText: message.text } : {}),
        ...(row.kind === 'group' && row.title ? { groupTitle: row.title } : {}),
      });
    }
    return this.dto(updated ?? message, userId);
  }

  /** LP-264: takes your reaction off a message. Taking one that is not there succeeds. */
  async unreact(userId: string, id: string, messageId: string): Promise<{ success: true }> {
    const row = await this.mine(userId, id);
    if (!isValidObjectId(messageId)) throw new NotFoundException('Message not found.');
    const message = await this.messages.findOneAndUpdate(
      { _id: messageId, conversationId: id, 'reactions.userId': userId },
      { $pull: { reactions: { userId } }, $set: { reactedAt: this.now() } },
    ).select('senderId').lean();
    if (message) {
      this.live?.publish(row.memberIds, { type: 'chat', conversationId: id });
      if (message.senderId !== userId) void this.notifications.retract({ type: 'messageReaction', recipientId: message.senderId, actorId: userId, targetId: id }).catch(() => undefined);
    }
    return { success: true };
  }

  // ------------------------------------------------------------------ presence

  /** The people this account has a conversation with (two-member conversations). */
  private async partners(userId: string): Promise<string[]> {
    // Direct chats only: a group (spec 057) does not make its members see each other online.
    const rows = (await this.ofMember(userId)).filter((row) => row.kind === 'direct');
    return [...new Set(rows.flatMap((row) => row.memberIds).filter((id) => id !== userId))];
  }

  /**
   * Who of the people this person chats with is online now. Only between two people who both show
   * it: someone who hides it is never shown and sees no one (owner, 2026-12-03). Never pages.
   */
  async presence(userId: string): Promise<{ show: boolean; showTyping: boolean; online: string[] }> {
    const { online: show, typing: showTyping } = await this.social.showing(userId);
    if (!show || !this.live) return { show, showTyping, online: [] };
    const live = this.live;
    const candidates = (await this.partners(userId)).filter((id) => live.isOnline(id));
    const visible = await this.social.showingOnline(candidates);
    return { show, showTyping, online: candidates.filter((id) => visible.has(id)) };
  }

  /** "Show when I'm typing", separate from online (owner, 2026-12-03); off shows and sees none. */
  async setShowTyping(userId: string, show: boolean) {
    await this.social.setHideTyping(userId, !show);
    return this.presence(userId);
  }

  async setShowOnline(userId: string, show: boolean) {
    const before = (await this.social.showingOnline([userId])).has(userId);
    await this.social.setHideOnline(userId, !show);
    // Hiding is at once: they stop showing as online for everyone; showing again, the reverse.
    if (before !== show && this.live?.isOnline(userId)) await this.announce(userId, show, true);
    return this.presence(userId);
  }

  private async announce(userId: string, online: boolean, force = false) {
    const live = this.live;
    if (!live) return;
    if (!force && !(await this.social.showingOnline([userId])).has(userId)) return;
    const partners = await this.partners(userId);
    // LP-397: one whose app is opening right now is not connected yet, and reads again if this is newer.
    live.note(partners);
    const listening = partners.filter((id) => live.isOnline(id));
    const visible = await this.social.showingOnline(listening);
    const to = listening.filter((id) => visible.has(id));
    if (to.length) live.publish(to, { type: 'presence', userId, online });
  }

  /** When each person last said they were typing in each conversation, to pass on one in 2 s. */
  private readonly typingAt = new Map<string, number>();

  private async typing(userId: string, conversationId: string) {
    if (!this.live || !isValidObjectId(conversationId)) return;
    const key = `${userId}:${conversationId}`;
    const now = Date.now();
    if (now - (this.typingAt.get(key) ?? 0) < 2000) return;
    if (this.typingAt.size > 10_000) this.typingAt.clear();
    this.typingAt.set(key, now);
    const row = await this.conversations.findOne({ _id: conversationId, memberIds: userId }).select('memberIds').lean<{ memberIds: string[] }>();
    const others = row?.memberIds.filter((id) => id !== userId) ?? [];
    if (!others.length) return;
    // Typing is its own setting, and both must show it.
    const visible = await this.social.showingTyping([userId, ...others]);
    if (!visible.has(userId)) return;
    const to = others.filter((id) => visible.has(id));
    if (to.length) this.live.publish(to, { type: 'typing', conversationId, userId });
  }

  // ------------------------------------------------------------------ groups (spec 057)

  /** A group's name, emoji, admin and members, as anyone in it sees them. */
  private async groupInfo(row: ConversationRow): Promise<GroupInfo> {
    const people = await this.people(row.memberIds);
    return {
      title: row.title ?? 'Group',
      emoji: row.emoji ?? '👥',
      adminId: row.adminId ?? row.memberIds[0] ?? '',
      open: row.open === true,
      members: row.memberIds.map((memberId) => this.person(people, memberId)),
      ...(row.giftWishId ? { giftWishId: row.giftWishId } : {}),
    };
  }

  /** When each other member last read a group, for "Seen by 3". */
  private otherReads(row: ConversationRow, userId: string): string[] {
    return row.members.filter((member) => member.userId !== userId && member.lastReadAt).map((member) => member.lastReadAt!.toISOString());
  }

  /**
   * In a group: who wrote each message (and whom its event names), and the messages without
   * those from people this viewer has blocked or is blocked by. A direct chat passes through.
   */
  private async forGroup(row: ConversationRow, viewerId: string, rows: MessageRow[]): Promise<{ people?: Map<string, ChatPerson>; shown: MessageRow[] }> {
    if (row.kind !== 'group') return { shown: rows };
    const blocked = new Set(await this.graph.blockedUserIds(viewerId));
    const shown = rows
      .filter((message) => message.kind === 'event' || !blocked.has(message.senderId))
      .map((message) => (message.mentions?.some((who) => blocked.has(who.userId)) ? { ...message, mentions: message.mentions.filter((who) => !blocked.has(who.userId)) } : message));
    const people = await this.people([...new Set(shown.flatMap((message) => [message.senderId, ...(message.event?.targetIds ?? []), ...(message.mentions ?? []).map((who) => who.userId)]))]);
    return { people, shown };
  }

  /** Someone `userId` may put in a group: an accepted friend, no block, with messages and groups on. */
  private async mayAdd(userId: string, friendId: string): Promise<boolean> {
    if (friendId === userId || !isValidObjectId(friendId)) return false;
    const [connection, access, pages] = await Promise.all([this.graph.between(userId, friendId), this.accessFor(friendId), this.social.pagesAmong([friendId])]);
    return connection?.state === 'accepted' && !connection.blockedBy.length && !pages.size && !!access?.messages && !!access.groups;
  }

  private async groupOf(userId: string, id: string): Promise<ConversationRow> {
    const row = await this.mine(userId, id);
    if (row.kind !== 'group') throw new NotFoundException('Group not found.');
    return row;
  }

  /** A line in the chat ("Ana added Beka"), from `actorId`, told to the others like a message. */
  private async event(row: ConversationRow, actorId: string, event: GroupEvent, notifyIds: string[] = []): Promise<void> {
    const id = String(row._id);
    // Stored like any message (an upsert, so the database gives the id), which keeps the order
    // of ids the order of messages.
    const requestId = randomUUID();
    await this.messages.updateOne(
      { conversationId: id, senderId: actorId, requestId },
      { $setOnInsert: { conversationId: id, senderId: actorId, requestId, kind: 'event', event, createdAt: this.now() } },
      { upsert: true },
    );
    const members = (await this.conversations.findById(id).select('memberIds').lean<{ memberIds: string[] }>())?.memberIds ?? [];
    this.live?.publish([...new Set([...members, ...(event.targetIds ?? [])])], { type: 'chat', conversationId: id });
    if (!notifyIds.length) return;
    const actor = await this.social.own(actorId);
    for (const recipientId of notifyIds) {
      void this.notifications.notify({
        type: 'message',
        recipientId,
        actorId,
        actorName: actor.displayName,
        targetId: id,
        messageKind: 'event',
        messageText: event.type === 'created' || event.type === 'added' ? `added you to ${row.title ?? 'a group'}` : 'changed the group',
        groupTitle: row.title ?? 'Group',
      });
    }
  }

  /** Spec 057: a group of the creator and some of their friends. */
  async createGroup(userId: string, input: { title: string; emoji?: string; memberIds: string[]; open?: boolean }): Promise<{ id: string }> {
    const access = await this.accessFor(userId);
    if (!access?.messages || !access.groups) throw new ForbiddenException(CANNOT_SEND.feature);
    if ((await this.social.pagesAmong([userId])).size) throw new ForbiddenException('A page can’t make a group.');
    const title = input.title.replace(/\s+/g, ' ').trim().slice(0, GROUP_LIMITS.title);
    if (!title) throw new BadRequestException('Give the group a name.');
    const wanted = [...new Set(input.memberIds)].filter((memberId) => memberId !== userId);
    if (!wanted.length) throw new BadRequestException('Choose at least one friend.');
    if (wanted.length + 1 > GROUP_LIMITS.members) throw new BadRequestException(`A group has at most ${GROUP_LIMITS.members} people.`);
    const allowed = await Promise.all(wanted.map((memberId) => this.mayAdd(userId, memberId)));
    if (allowed.some((ok) => !ok)) throw new ForbiddenException('You can only add friends who use messages.');
    const memberIds = [userId, ...wanted];
    const now = this.now();
    const created = await this.conversations.create({
      kind: 'group',
      title,
      emoji: cleanEmoji(input.emoji),
      adminId: userId,
      ...(input.open ? { open: true } : {}),
      memberIds,
      members: memberIds.map((memberId) => ({ userId: memberId, ...(memberId === userId ? { lastReadAt: now } : {}) })),
    });
    const row = created.toObject() as ConversationRow;
    await this.event(row, userId, { type: 'created', title }, wanted);
    return { id: String(row._id) };
  }

  /** The admin renames the group, changes its emoji, or opens or closes it. */
  async updateGroup(userId: string, id: string, input: { title?: string; emoji?: string; open?: boolean }): Promise<ConversationView> {
    const row = await this.groupOf(userId, id);
    if (row.adminId !== userId) throw new ForbiddenException('Only the group’s admin can change it.');
    if (row.giftWishId && input.open !== undefined) throw new ForbiddenException(GIFT_CHAT);
    const title = input.title !== undefined ? input.title.replace(/\s+/g, ' ').trim().slice(0, GROUP_LIMITS.title) : undefined;
    if (title === '') throw new BadRequestException('Give the group a name.');
    await this.conversations.updateOne({ _id: id }, { $set: { ...(title ? { title } : {}), ...(input.emoji !== undefined ? { emoji: cleanEmoji(input.emoji) } : {}), ...(input.open !== undefined ? { open: input.open } : {}) } });
    if (title && title !== row.title) await this.event({ ...row, title }, userId, { type: 'renamed', title });
    return this.view(userId, id);
  }

  /** In an open group any member adds their own friends; in a closed one, the admin. */
  async addMembers(userId: string, id: string, memberIds: string[]): Promise<ConversationView> {
    const row = await this.groupOf(userId, id);
    if (row.giftWishId) throw new ForbiddenException(GIFT_CHAT);
    if (!row.open && row.adminId !== userId) throw new ForbiddenException('Only the group’s admin can add people to this group.');
    const wanted = [...new Set(memberIds)].filter((memberId) => !row.memberIds.includes(memberId));
    if (!wanted.length) return this.view(userId, id);
    if (row.memberIds.length + wanted.length > GROUP_LIMITS.members) throw new BadRequestException(`A group has at most ${GROUP_LIMITS.members} people.`);
    const allowed = await Promise.all(wanted.map((memberId) => this.mayAdd(userId, memberId)));
    if (allowed.some((ok) => !ok)) throw new ForbiddenException('You can only add your friends who use messages.');
    await this.conversations.updateOne(
      { _id: id, memberIds: { $nin: wanted } },
      { $push: { memberIds: { $each: wanted }, members: { $each: wanted.map((memberId) => ({ userId: memberId })) } } },
    );
    await this.event(row, userId, { type: 'added', targetIds: wanted }, wanted);
    return this.view(userId, id);
  }

  /**
   * The admin removes someone, or anyone leaves (`memberId` is themselves). An admin who leaves
   * hands the group to the longest-standing member; the last one out deletes it.
   */
  async removeMember(userId: string, id: string, memberId: string): Promise<{ left: true } | ConversationView> {
    const row = await this.groupOf(userId, id);
    if (row.giftWishId) throw new ForbiddenException(GIFT_CHAT);
    const leaving = memberId === userId;
    // Anyone leaves. In an open group anyone removes others (never the admin); in a closed one, the admin.
    if (!leaving && row.adminId !== userId && (!row.open || memberId === row.adminId)) throw new ForbiddenException('Only the group’s admin can remove people.');
    if (!row.memberIds.includes(memberId)) throw new NotFoundException('Not in this group.');
    const rest = row.memberIds.filter((other) => other !== memberId);
    if (!rest.length) {
      await this.deleteGroup(id);
      return { left: true };
    }
    await this.conversations.updateOne(
      { _id: id },
      { $pull: { memberIds: memberId, members: { userId: memberId } }, ...(row.adminId === memberId ? { $set: { adminId: rest[0] } } : {}) },
    );
    await this.event(row, userId, leaving ? { type: 'left' } : { type: 'removed', targetIds: [memberId] });
    this.live?.publish([memberId], { type: 'chat', conversationId: id });
    return leaving ? { left: true } : this.view(userId, id);
  }

  // ------------------------------------------------------------------ group gifts (LP-468)

  /**
   * LP-468: a group gift's chat, started by one of its members. Its people are the gift's members
   * (who may not be friends with each other), and only the wishlist changes them.
   */
  async createGiftChat(starterId: string, wishId: string, title: string, memberIds: string[]): Promise<string> {
    const name = title.replace(/\s+/g, ' ').trim().slice(0, GROUP_LIMITS.title) || 'Group gift';
    const people = [...new Set([starterId, ...memberIds])];
    const now = this.now();
    const created = await this.conversations.create({
      kind: 'group',
      title: name,
      emoji: '🎁',
      adminId: starterId,
      giftWishId: wishId,
      memberIds: people,
      members: people.map((memberId) => ({ userId: memberId, ...(memberId === starterId ? { lastReadAt: now } : {}) })),
    });
    const row = created.toObject() as ConversationRow;
    await this.event(row, starterId, { type: 'created', title: name }, people.filter((memberId) => memberId !== starterId));
    return String(row._id);
  }

  /**
   * LP-468: the chat follows its gift: someone who joined is in it with all its history, someone
   * who left is out. The first member is its admin. With nobody left it is deleted.
   */
  async syncGiftChat(conversationId: string, memberIds: string[]): Promise<void> {
    if (!isValidObjectId(conversationId)) return;
    const row = await this.conversations.findOne({ _id: conversationId, giftWishId: { $exists: true } }).lean<ConversationRow>();
    if (!row) return;
    const wanted = [...new Set(memberIds)];
    if (!wanted.length) return this.deleteGroup(conversationId);
    const joined = wanted.filter((memberId) => !row.memberIds.includes(memberId));
    const gone = row.memberIds.filter((memberId) => !wanted.includes(memberId));
    if (joined.length)
      await this.conversations.updateOne(
        { _id: conversationId, memberIds: { $nin: joined } },
        { $push: { memberIds: { $each: joined }, members: { $each: joined.map((memberId) => ({ userId: memberId })) } } },
      );
    for (const memberId of gone) await this.conversations.updateOne({ _id: conversationId }, { $pull: { memberIds: memberId, members: { userId: memberId } } });
    if (!wanted.includes(row.adminId ?? '')) await this.conversations.updateOne({ _id: conversationId }, { $set: { adminId: wanted[0] } });
    for (const memberId of joined) await this.event(row, memberId, { type: 'joined' });
    for (const memberId of gone) {
      await this.event(row, memberId, { type: 'left' });
      this.live?.publish([memberId], { type: 'chat', conversationId });
    }
  }

  /** A group with no one left: its messages and their photos go with it. */
  private async deleteGroup(id: string): Promise<void> {
    const withMedia = await this.messages.find({ conversationId: id, media: { $exists: true } }).select('_id').lean();
    for (const message of withMedia) await this.mediaFiles.removeForPost(`msg:${String(message._id)}`);
    await this.messages.deleteMany({ conversationId: id });
    await this.conversations.deleteOne({ _id: id, kind: 'group' });
    await this.groupGone?.(id).catch(() => undefined);
  }

  // ------------------------------------------------------------------ inbox

  /**
   * Owner, 2026-12-06: what a message notification can list: the recipient's unread messages in
   * this chat (since they last read it), newest `UNREAD_LINES`, oldest first, as short lines. A
   * photo or video is only "Photo"/"Video", a shared post "Shared a post"; in a group each line
   * names its sender, and people the recipient blocked are left out.
   */
  private async unreadForNotification(row: ConversationRow, recipientId: string): Promise<{ unreadLines?: string[]; unreadCount?: number }> {
    const conversationId = String(row._id);
    const filter = { ...this.unreadFilter(conversationId, recipientId, this.member(row, recipientId)?.lastReadAt), kind: { $in: ['text', 'media', 'post'] as ('text' | 'media' | 'post')[] } };
    const blocked = row.kind === 'group' ? new Set(await this.graph.blockedUserIds(recipientId)) : new Set<string>();
    const recent = (await this.messages.find(filter).sort({ createdAt: -1 }).limit(UNREAD_LINES + blocked.size).lean())
      .filter((message) => !blocked.has(message.senderId))
      .slice(0, UNREAD_LINES)
      .reverse();
    if (!recent.length) return {};
    const unreadCount = await this.messages.countDocuments(blocked.size ? { ...filter, senderId: { $nin: [recipientId, ...blocked] } } : filter);
    const people = row.kind === 'group' ? await this.people([...new Set(recent.map((message) => message.senderId))]) : undefined;
    const unreadLines = recent.map((message) => {
      const text =
        message.kind === 'post'
          ? 'Shared a post'
          : message.kind === 'media'
            ? hasVideo(message.media) ? 'Video' : 'Photo'
            : (message.text ?? '');
      const sender = people?.get(message.senderId)?.displayName;
      return sender ? `${sender}: ${text}` : text;
    });
    return { unreadLines, unreadCount };
  }

  private unreadFilter(conversationId: string, userId: string, since?: Date) {
    return {
      conversationId,
      senderId: { $ne: userId },
      unsentAt: { $exists: false },
      ...(since ? { createdAt: { $gt: since } } : {}),
    };
  }

  /**
   * The messages of a conversation after `at`. An id carries its time, so the index starts there
   * instead of at the conversation's first message; a minute's margin covers clocks that disagree.
   */
  private after(row: ConversationRow, at?: Date): Record<string, unknown> {
    return {
      conversationId: String(row._id),
      ...(at ? { _id: { $gt: Types.ObjectId.createFromTime(Math.floor(at.getTime() / 1000) - 60) }, createdAt: { $gt: at } } : {}),
    };
  }

  /**
   * How many messages from others are newer than each conversation's own `since`, in one query
   * however many conversations there are (LP-376); those with none are left out.
   */
  private async newFor(userId: string, rows: ConversationRow[], since: (member?: ConversationMember) => Date | undefined, extra: Record<string, unknown> = {}): Promise<Map<string, number>> {
    if (!rows.length) return new Map();
    const counts = await this.messages.aggregate<{ _id: string; n: number }>([
      {
        $match: {
          $or: rows.map((row) => this.after(row, since(this.member(row, userId)))),
          senderId: { $ne: userId },
          ...extra,
        },
      },
      { $group: { _id: '$conversationId', n: { $sum: 1 } } },
    ]);
    return new Map(counts.map((row) => [row._id, row.n]));
  }

  /** LP-397: the person's conversations, read once per GET request: the unread count, presence and "delivered" each asked. Shared, so never changed. */
  private ofMember(userId: string): Promise<ConversationRow[]> {
    return perRequest(`conversations:${userId}`, async () => this.conversations.find({ memberIds: userId }).limit(500).lean());
  }

  /**
   * LP-397: when others last wrote in each conversation, looking only past what this person has
   * already read and received: `any` message, and the newest one `kept` (not unsent). Both "is
   * anything unread" and "is anything not delivered yet" are answered by it, in one query.
   */
  private newestFor(userId: string, rows: ConversationRow[], shared: boolean): Promise<Map<string, { any: Date; kept?: Date }>> {
    const read = async () => {
      if (!rows.length) return new Map<string, { any: Date; kept?: Date }>();
      const found = await this.messages.aggregate<{ _id: string; any: Date; kept?: Date | null }>([
        { $match: { $or: rows.map((row) => this.after(row, this.earlier(this.member(row, userId)))), senderId: { $ne: userId } } },
        { $group: { _id: '$conversationId', any: { $max: '$createdAt' }, kept: { $max: { $cond: [{ $eq: [{ $type: '$unsentAt' }, 'missing'] }, '$createdAt', null] } } } },
      ]);
      return new Map(found.map((row) => [row._id, { any: row.any, ...(row.kept ? { kept: row.kept } : {}) }]));
    };
    return shared ? perRequest(`newest-messages:${userId}`, read) : read();
  }

  /** The earlier of what a member has read and what has reached them; nothing when either never happened. */
  private earlier(member?: ConversationMember): Date | undefined {
    if (!member?.lastReadAt || !member.deliveredAt) return undefined;
    return member.lastReadAt < member.deliveredAt ? member.lastReadAt : member.deliveredAt;
  }

  private unread(userId: string, rows: ConversationRow[]): Promise<Map<string, number>> {
    return this.newFor(userId, rows, (member) => member?.lastReadAt, { unsentAt: { $exists: false } });
  }

  /** Newest conversations first, derived from their latest messages (research R3). */
  async inbox(userId: string): Promise<InboxEntry[]> {
    void this.markDelivered(userId);
    const rows = await this.ofMember(userId);
    if (!rows.length) return [];
    const ids = rows.map((r) => String(r._id));
    const lasts = await this.messages.aggregate<{ _id: string; last: MessageRow }>([
      { $match: { conversationId: { $in: ids } } },
      { $sort: { conversationId: 1, _id: -1 } },
      { $group: { _id: '$conversationId', last: { $first: '$$ROOT' } } },
    ]);
    const lastBy = new Map(lasts.map((l) => [l._id, l.last]));
    const entries = rows
      .flatMap((row) => {
        const last = lastBy.get(String(row._id));
        return last ? [{ row, last }] : [];
      })
      .sort((a, b) => b.last.createdAt.getTime() - a.last.createdAt.getTime())
      .slice(0, INBOX_LIMIT);
    // Nothing newer than what was read: nothing to count.
    const maybeUnread = entries.filter(({ row, last }) => !(last.createdAt <= (this.member(row, userId)?.lastReadAt ?? new Date(0)))).map(({ row }) => row);
    const [people, unreadBy] = await Promise.all([
      this.people([...new Set(entries.flatMap(({ row, last }) => (row.kind === 'group' ? [last.senderId, ...(last.event?.targetIds ?? [])] : [this.other(row, userId)])))]),
      this.unread(userId, maybeUnread),
    ]);
    return entries.map(({ row, last }) => {
        const id = String(row._id);
        const unread = Math.min(unreadBy.get(id) ?? 0, UNREAD_CAP);
        if (row.kind === 'group') {
          const title = row.title ?? 'Group';
          const fromMe = last.senderId === userId;
          const preview =
            last.kind === 'event' && last.event
              ? eventText(last.senderId, last.event, userId, people)
              : last.kind === 'challenge'
                ? `${fromMe ? 'You' : firstName(this.person(people, last.senderId).displayName)} ${last.card === 'standings' ? 'shared the standings' : 'started a challenge'}`
                : `${fromMe ? 'You' : firstName(this.person(people, last.senderId).displayName)}: ${messagePreview({ kind: last.kind as 'text' | 'post' | 'media', video: hasVideo(last.media), text: last.text, unsent: !!last.unsentAt, fromMe: false })}`;
          return {
            id,
            other: { userId: '', displayName: title, username: '' },
            group: { title, emoji: row.emoji ?? '👥', memberCount: row.memberIds.length },
            preview,
            lastMessageAt: last.createdAt.toISOString(),
            unread,
          };
        }
        return {
          id,
          other: this.person(people, this.other(row, userId)),
          preview: last.kind === 'event' && last.event ? eventText(last.senderId, last.event, userId, people) : messagePreview({
            kind: last.kind as 'text' | 'post' | 'media',
            video: hasVideo(last.media),
            text: last.text,
            unsent: !!last.unsentAt,
            fromMe: last.senderId === userId,
          }),
          lastMessageAt: last.createdAt.toISOString(),
          unread,
        };
      });
  }

  /** The app asking for its unread count: the phone has the messages, so they are delivered. */
  async unreadCount(userId: string): Promise<number> {
    void this.markDelivered(userId);
    return this.countUnread(userId);
  }

  /** Conversations with at least one unread message: the header icon and badge. Changes nothing. */
  private countUnread(userId: string): Promise<number> {
    // LP-377: the frame's answer needs it for Messages and for the app icon.
    return perRequest(`unread:${userId}`, async () => {
      const rows = await this.ofMember(userId);
      const newest = await this.newestFor(userId, rows, true);
      return rows.filter((row) => {
        const at = newest.get(String(row._id))?.kept;
        return !!at && at > (this.member(row, userId)?.lastReadAt ?? new Date(0));
      }).length;
    });
  }
}

/** A text-only post's card title: its first line, cut short. */
function clipCaption(caption: string): string {
  const line = caption.trim().split('\n')[0] ?? '';
  return line.length > 60 ? `${line.slice(0, 59)}…` : line;
}

/** "Ana Beridze" → "Ana", for a group's previews. */
function firstName(name: string): string {
  return name.split(' ')[0] || name;
}

/** An emoji for a group: one short symbol, or the default. */
function cleanEmoji(value?: string): string {
  const text = (value ?? '').trim();
  return text && text.length <= 16 && !/[A-Za-z0-9<>]/.test(text) ? text : '👥';
}

/** LP-468: why a group gift's chat cannot be changed from Messages. */
const GIFT_CHAT = 'This chat follows its group gift: people join or leave the gift itself.';

/** Spec 057: a chat's line, worded for the reader ("You added Beka and Cara"). */
export function eventText(actorId: string, event: GroupEvent, viewerId: string, people: Map<string, ChatPerson>): string {
  const name = (id: string) => (id === viewerId ? 'you' : people.get(id)?.displayName ?? 'someone');
  const actor = actorId === viewerId ? 'You' : people.get(actorId)?.displayName ?? 'Someone';
  const targets = (event.targetIds ?? []).map(name);
  const list = targets.length > 1 ? `${targets.slice(0, -1).join(', ')} and ${targets[targets.length - 1]}` : targets[0] ?? '';
  switch (event.type) {
    case 'created':
      return `${actor} made the group${event.title ? ` ${event.title}` : ''}`;
    case 'added':
      return `${actor} added ${list}`;
    case 'removed':
      return `${actor} removed ${list}`;
    case 'left':
      return `${actor} left`;
    case 'renamed':
      return `${actor} named the group ${event.title ?? ''}`.trim();
    case 'joined':
      return `${actor} joined`;
    case 'quickReaction':
      return `${actor} changed the double-tap emoji to ${event.emoji ?? DEFAULT_QUICK_REACTION}`;
  }
}

/** LP-266: shared photos and posts per page of the chat's "Shared" sheet. */
const SHARED_PAGE = 30;

/** LP-264: one emoji (with its skin tone, variation and joined parts) or one flag, nothing else. */
const ONE_EMOJI = /^(?:\p{Extended_Pictographic}(?:\u{FE0F}|\p{Emoji_Modifier})*(?:\u{200D}\p{Extended_Pictographic}(?:\u{FE0F}|\p{Emoji_Modifier})*)*|\p{Regional_Indicator}{2})$/u;
export function isReactionEmoji(text: string): boolean {
  return text.length > 0 && text.length <= 16 && ONE_EMOJI.test(text);
}

/** LP-264: a message's reactions for one reader: grouped by emoji, most given first. */
export function reactionsFor(rows: { userId: string; emoji: string }[], viewerId: string): Pick<ChatMessage, 'reactions' | 'myReaction'> {
  const byEmoji = new Map<string, string[]>();
  for (const row of rows) byEmoji.set(row.emoji, [...(byEmoji.get(row.emoji) ?? []), row.userId]);
  const reactions = [...byEmoji].map(([emoji, userIds]) => ({ emoji, userIds })).sort((a, b) => b.userIds.length - a.userIds.length);
  const mine = rows.find((row) => row.userId === viewerId)?.emoji;
  return { reactions, ...(mine ? { myReaction: mine } : {}) };
}
