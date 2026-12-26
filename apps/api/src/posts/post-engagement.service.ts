import {
  BadRequestException,
  Injectable,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { InjectModel, Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Model, type PipelineStage, isValidObjectId } from 'mongoose';
import {
  COMMENTS_MORE,
  COMMENTS_PAGE_MAX,
  REPLIES_FIRST,
  REPLIES_MORE,
  type FoodPost,
  type PostComment,
  type PostCommentsPage,
  type PostEngagement,
  type PostLikers,
  type PostPage,
} from '@life-portal/shared-types';
import { isNameTag, MENTIONS_MAX, mentionedUsernames, mentionsAsNames, withoutPlaced, type PlacedTag, type ActivityRow } from '@life-portal/shared-domain';
import type { PostAuthor } from '@life-portal/shared-types';
import { NotificationsService } from '../notifications/notifications.service';
import { PostsService } from './posts.service';
import { assertFreeId, withId } from '../common/client-id';
import { SocialService } from '../social/social.module';
import { SocialGraphService } from '../social-graph/social-graph.module';

/** LP-40: likers per page of the list. */
const LIKERS_PAGE = 50;
/** LP-544: the most recent commenters a page may choose from. */
const PAGE_TAGGABLE_MAX = 200;

@Schema({ collection: 'post_likes', timestamps: true })
export class PostLikeRecord {
  @Prop({ required: true }) postId!: string;
  @Prop({ required: true }) userId!: string;
  createdAt!: Date;
}
export const PostLikeSchema = SchemaFactory.createForClass(PostLikeRecord);
PostLikeSchema.index({ postId: 1, userId: 1 }, { unique: true });
// A viewer's own recent likes, for For You affinity (#9).
PostLikeSchema.index({ userId: 1, createdAt: -1 });

@Schema({ collection: 'post_comments', timestamps: true })
export class PostCommentRecord {
  @Prop({ required: true }) postId!: string;
  @Prop({ required: true }) userId!: string;
  @Prop({ required: true }) requestId!: string;
  @Prop({ required: true, maxlength: 1000 }) text!: string;
  @Prop({ default: false }) deleted!: boolean;
  /**
   * A reply: the top-level comment it answers, and the author of the comment that was answered
   * (so "replies to me" is one query). Replies are one level deep: a reply to a reply is stored
   * under the same top-level comment.
   */
  @Prop() parentId?: string;
  @Prop() parentUserId?: string;
  /** Spec 045: written by a person on a page run with AI, not by its assistant. */
  @Prop() byPerson?: boolean;
  /**
   * LP-541: who the text tags: at `start`, `length` long, by name (LP-544), or by the username written.
   * Checked by the server when it is posted.
   */
  @Prop({ type: [{ _id: false, userId: { type: String, required: true }, username: { type: String, required: true }, start: Number, length: Number }], default: undefined })
  mentions?: { userId: string; username: string; start?: number; length?: number }[];
  createdAt!: Date;
}
export const PostCommentSchema =
  SchemaFactory.createForClass(PostCommentRecord);
PostCommentSchema.index(
  { postId: 1, userId: 1, requestId: 1 },
  { unique: true },
);
PostCommentSchema.index({ postId: 1, deleted: 1, _id: -1 });
// A viewer's own recent comments, for For You affinity (#9).
PostCommentSchema.index({ userId: 1, createdAt: -1 });
// Replies to someone's comments, for their Activity.
PostCommentSchema.index({ parentUserId: 1, createdAt: -1 }, { sparse: true });
// Comments that tag someone, for their Activity.
PostCommentSchema.index({ 'mentions.userId': 1, createdAt: -1 }, { partialFilterExpression: { 'mentions.userId': { $exists: true } } });

/**
 * A like on a comment or reply. Counted on read like a post's likes; the comment's author is told
 * (grouped per comment). Never listed: nobody sees who liked a comment, only how many.
 */
@Schema({ collection: 'post_comment_likes', timestamps: true })
export class PostCommentLikeRecord {
  @Prop({ required: true }) commentId!: string;
  @Prop({ required: true }) postId!: string;
  @Prop({ required: true }) userId!: string;
  createdAt!: Date;
}
export const PostCommentLikeSchema = SchemaFactory.createForClass(PostCommentLikeRecord);
PostCommentLikeSchema.index({ commentId: 1, userId: 1 }, { unique: true });
PostCommentLikeSchema.index({ postId: 1 });
PostCommentLikeSchema.index({ userId: 1 });

const LIKE_WINDOW_MS = 15 * 60_000;
const COMMENT_WINDOW_MS = 2 * 60_000;

/** One thing somebody did that Activity shows, as `activity()` reads it. */
interface Happened {
  kind: 'postLike' | 'postComment' | 'commentReply' | 'postRepost' | 'commentLike' | 'commentMention';
  userId: string;
  postId: string;
  commentId?: string;
  createdAt: Date;
}

@Injectable()
export class PostEngagementService implements OnModuleInit {
  constructor(
    @InjectModel(PostLikeRecord.name)
    private readonly likes: Model<PostLikeRecord>,
    @InjectModel(PostCommentRecord.name)
    private readonly comments: Model<PostCommentRecord>,
    @InjectModel(PostCommentLikeRecord.name)
    private readonly commentLikes: Model<PostCommentLikeRecord>,
    private readonly posts: PostsService,
    private readonly social: SocialService,
    private readonly graph: SocialGraphService,
    private readonly notifications: NotificationsService,
  ) {}
  /** Like and comment notifications, and their Activity rows (docs/modules/notifications.md). */
  onModuleInit() {
    const common = {
      requires: ['social' as const, 'foodPosts' as const],
      collapseKey: (event: { targetId: string }) => event.targetId,
      // A comment or reply opens the post on that comment.
      url: (event: { targetId: string; commentId?: string }) => `/posts/${event.targetId}${event.commentId ? `?comment=${event.commentId}` : ''}`,
    };
    this.notifications.register({ type: 'postLike', windowMs: LIKE_WINDOW_MS, ...common });
    this.notifications.register({
      type: 'postComment',
      windowMs: COMMENT_WINDOW_MS,
      ...common,
    });
    this.notifications.register({ type: 'commentReply', windowMs: COMMENT_WINDOW_MS, ...common });
    this.notifications.register({ type: 'commentMention', windowMs: COMMENT_WINDOW_MS, ...common });
    this.notifications.register({ type: 'postRepost', windowMs: LIKE_WINDOW_MS, ...common });
    // Grouped per comment: a burst of likes on one comment is one notification.
    this.notifications.register({ type: 'commentLike', windowMs: LIKE_WINDOW_MS, ...common, collapseKey: (event: { targetId: string; commentId?: string }) => event.commentId ?? event.targetId });
    this.notifications.registerActivitySource({
      rows: (userId, since, before, limit, named) => this.activity(userId, since, before, limit, named),
    });
  }
  /** Likes, live comments and reposts by others on the owner's posts. Blocks are filtered by the caller. */
  async activity(
    userId: string,
    since: Date,
    before: Date | undefined,
    limit: number,
    named = true,
  ): Promise<ActivityRow[]> {
    // LP-397: their posts and comments, then everything others did to them in one read (it was
    // seven, and two more for the names). Each kind keeps its own limit, newest first.
    const [titles, own] = await Promise.all([
      this.posts.ownTitles(userId),
      this.comments.find({ userId, deleted: false }).sort({ _id: -1 }).limit(1000).select('_id postId').lean(),
    ]);
    const postOf = new Map(own.map((row) => [String(row._id), row.postId]));
    const mine = [...titles.keys()];
    const when = { $gte: since, ...(before ? { $lt: before } : {}) };
    const others = { userId: { $ne: userId }, createdAt: when };
    const part = (kind: Happened['kind'], match: Record<string, unknown>, fields: Record<string, unknown>): PipelineStage.FacetPipelineStage[] => [
      { $match: match },
      { $sort: { createdAt: -1 } },
      { $limit: limit },
      { $project: { _id: 0, kind: { $literal: kind }, userId: 1, createdAt: 1, ...fields } },
    ];
    const reposts = this.posts.repostsOf(mine);
    const rows = await this.likes.aggregate<Happened>([
      ...part('postLike', { postId: { $in: mine }, ...others }, { postId: 1 }),
      {
        $unionWith: {
          coll: this.comments.collection.name,
          pipeline: part('postComment', { postId: { $in: mine }, deleted: false, ...others }, { postId: 1, commentId: { $toString: '$_id' } }),
        },
      },
      {
        $unionWith: {
          coll: this.comments.collection.name,
          pipeline: part('commentReply', { parentUserId: userId, deleted: false, ...others }, { postId: 1, commentId: { $toString: '$_id' } }),
        },
      },
      {
        $unionWith: {
          coll: this.comments.collection.name,
          // Not where the comment is already there as one on their post, or as an answer to them.
          pipeline: part('commentMention', { 'mentions.userId': userId, postId: { $nin: mine }, parentUserId: { $ne: userId }, deleted: false, ...others }, { postId: 1, commentId: { $toString: '$_id' } }),
        },
      },
      { $unionWith: { coll: reposts.coll, pipeline: part('postRepost', { ...reposts.match, ...others }, { postId: '$repostOf' }) } },
      {
        $unionWith: {
          coll: this.commentLikes.collection.name,
          pipeline: part('commentLike', { commentId: { $in: [...postOf.keys()] }, ...others }, { postId: 1, commentId: 1 }),
        },
      },
    ]);
    const names = named && rows.length ? await this.social.displayNames(rows.map((row) => row.userId)) : new Map<string, string>();
    return rows.flatMap((row): ActivityRow[] => {
      // A reply under my own post is already there as a comment; these are replies elsewhere.
      if (row.kind === 'commentReply' && titles.has(row.postId)) return [];
      const common = { type: row.kind, actorId: row.userId, actorName: names.get(row.userId) ?? 'Former member', createdAt: row.createdAt };
      // Likes group per comment, so that row's target is the comment; it carries no post title (the
      // post may be someone else's).
      if (row.kind === 'commentLike')
        return [{ ...common, targetId: row.commentId!, url: `/posts/${postOf.get(row.commentId!) ?? row.postId}?comment=${row.commentId}` }];
      return [
        { ...common, targetId: row.postId, url: row.commentId ? `/posts/${row.postId}?comment=${row.commentId}` : `/posts/${row.postId}`, postTitle: titles.get(row.postId) },
      ];
    });
  }

  /** Tells the post's owner. Not awaited by callers, and never throws. */
  private notifyOwner(
    post: { id: string; ownerId: string; title: string },
    userId: string,
    actorName: string,
    extra:
      | { type: 'postLike' }
      | { type: 'postRepost' }
      | { type: 'postComment'; commentText: string; commentId?: string },
  ) {
    void this.notifications.notify({
      ...extra,
      recipientId: post.ownerId,
      actorId: userId,
      actorName,
      targetId: post.id,
      ...(post.title ? { postTitle: post.title } : {}),
    });
  }
  private async counts(userId: string, postId: string): Promise<PostEngagement> {
    return (await this.countsOf(userId, [postId])).get(postId)!;
  }
  /**
   * LP-156: every card on a feed page asked for its own counts (about 20 queries each, a dozen at
   * once at app start). The page now carries them, counted together in one query (LP-397). Only for posts
   * the page already let this viewer read.
   */
  async attach(userId: string, page: PostPage): Promise<PostPage> {
    const ids = [...new Set(page.posts.map((post) => post.id))];
    if (!ids.length) return page;
    const counts = await this.countsOf(userId, ids);
    return { ...page, posts: page.posts.map((post) => ({ ...post, engagement: counts.get(post.id) })) };
  }
  private async countsOf(userId: string, ids: string[]): Promise<Map<string, PostEngagement>> {
    if (!ids.length) return new Map();
    type Count = { of: 'likes' | 'comments' | 'reposts' | 'copies'; postId: string; n: number; mine: boolean };
    const count = (of: Count['of'], match: Record<string, unknown>, post: string): PipelineStage.FacetPipelineStage[] => [
      { $match: match },
      { $group: { _id: post, n: { $sum: 1 }, mine: { $max: { $eq: ['$userId', userId] } } } },
      { $project: { _id: 0, of: { $literal: of }, postId: '$_id', n: 1, mine: 1 } },
    ];
    const reposts = this.posts.repostsOf(ids);
    const copies = this.posts.trainingCopiesOf(ids);
    const rows = await this.likes.aggregate<Count>([
      ...count('likes', { postId: { $in: ids } }, '$postId'),
      { $unionWith: { coll: this.comments.collection.name, pipeline: count('comments', { postId: { $in: ids }, deleted: false }, '$postId') } },
      { $unionWith: { coll: reposts.coll, pipeline: count('reposts', reposts.match, '$repostOf') } },
      ...(copies ? [{ $unionWith: { coll: copies.coll, pipeline: [...copies.pipeline, { $set: { of: 'copies' } }] } }] : []),
    ]);
    const found = new Map(rows.map((row) => [`${row.of}:${row.postId}`, row]));
    return new Map(
      ids.map((id) => {
        const likes = found.get(`likes:${id}`);
        const reposted = found.get(`reposts:${id}`);
        const copied = found.get(`copies:${id}`)?.n;
        return [
          id,
          {
            likeCount: likes?.n ?? 0,
            commentCount: found.get(`comments:${id}`)?.n ?? 0,
            liked: !!likes?.mine,
            repostCount: reposted?.n ?? 0,
            reposted: !!reposted?.mine,
            ...(copied ? { copyCount: copied } : {}),
          },
        ];
      }),
    );
  }
  /**
   * LP-373: the counts of several posts at once, for the cards on screen: only for those the
   * viewer may read now; the others are left out, as if each had been refused.
   */
  async statsOf(userId: string, postIds: string[]): Promise<{ posts: Record<string, PostEngagement> }> {
    const readable = await this.posts.readableAmong(userId, postIds);
    return { posts: Object.fromEntries(await this.countsOf(userId, [...readable])) };
  }
  async stats(userId: string, postId: string) {
    // LP-156: only whether the viewer may read it (the same check as opening it), not the whole
    // post with its signed photos; then the counts, together.
    await this.posts.assertReadable(userId, postId);
    return this.counts(userId, postId);
  }
  /** LP-40: who liked a post, as this viewer may see them (`PostLikers`). */
  async likers(viewerId: string, postId: string, before?: string): Promise<PostLikers> {
    const post = await this.posts.assertReadable(viewerId, postId);
    if (before && !isValidObjectId(before)) throw new BadRequestException('Invalid cursor.');
    const [rows, total] = await Promise.all([
      this.likes
        .find({ postId, ...(before ? { _id: { $lt: before } } : {}) })
        .sort({ _id: -1 })
        .limit(LIKERS_PAGE + 1)
        .lean<(PostLikeRecord & { _id: unknown })[]>(),
      this.likes.countDocuments({ postId }),
    ]);
    const page = rows.slice(0, LIKERS_PAGE);
    const ids = page.map((row) => row.userId);
    const [connections, discoverable, pages, cards] = await Promise.all([
      this.graph.betweenMany(viewerId, ids),
      this.social.discoverableIds(ids),
      this.social.pagesAmong(ids),
      this.social.authors(ids),
    ]);
    const people: PostLikers['people'] = [];
    let hidden = 0;
    page.forEach((row) => {
      const connection = connections.get(row.userId);
      const card = cards.get(row.userId);
      const friend = connection?.state === 'accepted';
      // Blocked either way, or gone: never named, whoever asks.
      const shown =
        card &&
        !connection?.blockedBy.length &&
        (post.ownerId === viewerId || row.userId === viewerId || friend || discoverable.has(row.userId) || pages.has(row.userId));
      if (shown) people.push({ ...card, ...(friend ? { friend: true as const } : {}) });
      else hidden += 1;
    });
    return { total, people, hidden, ...(rows.length > LIKERS_PAGE ? { nextCursor: String(page[page.length - 1]._id) } : {}) };
  }

  async setLike(userId: string, postId: string, liked: boolean) {
    const post = await this.posts.assertReadable(userId, postId);
    if (liked) refuseOnMessagePost(post);
    if (liked) {
      try {
        const result = await this.likes.updateOne(
          { postId, userId },
          { $setOnInsert: { postId, userId } },
          { upsert: true },
        );
        // Only a new like notifies; repeating a like is a no-op.
        if (result.upsertedCount) {
          const actor = await this.social.postAuthor(userId);
          if (actor) this.notifyOwner(post, userId, actor.displayName, { type: 'postLike' });
        }
      } catch (error) {
        if ((error as { code?: number }).code !== 11000) throw error;
      }
    } else {
      const removed = await this.likes.deleteOne({ postId, userId });
      // LP-196: the like's notification goes from the owner's phone too.
      if (removed?.deletedCount) void this.notifications.retract({ type: 'postLike', recipientId: post.ownerId, actorId: userId, targetId: post.id });
    }
    return this.counts(userId, postId);
  }
  async setRepost(userId: string, postId: string, reposted: boolean) {
    if (reposted) {
      const { post, created } = await this.posts.repost(userId, postId);
      if (created) {
        const actor = await this.social.postAuthor(userId);
        if (actor) this.notifyOwner({ id: post.id, ownerId: post.author.userId, title: post.title || post.contentLabel || '' }, userId, actor.displayName, { type: 'postRepost' });
      }
    } else {
      await this.posts.unrepost(userId, postId);
      const post = await this.posts.assertReadable(userId, postId).catch(() => null);
      if (post) void this.notifications.retract({ type: 'postRepost', recipientId: post.ownerId, actorId: userId, targetId: post.id });
    }
    return this.counts(userId, postId);
  }
  private async commentDto(
    row: PostCommentRecord & { _id: unknown },
    viewerId: string,
    owner: boolean,
  ): Promise<PostComment> {
    const people = await this.social.authors([...new Set([row.userId, ...(row.mentions ?? []).map((who) => who.userId)])]);
    return this.commentOf(row, people, viewerId, owner);
  }
  private commentOf(row: PostCommentRecord & { _id: unknown }, people: Map<string, PostAuthor>, viewerId: string, owner: boolean, hidden?: Set<string>): PostComment {
    // A tag shows the person's name as it is now; of someone blocked either way it stays as words.
    const mentions = (row.mentions ?? []).flatMap(({ userId, username, start, length }) => {
      const who = hidden?.has(userId) ? undefined : people.get(userId);
      return who ? [{ userId, username, displayName: who.displayName, ...(start !== undefined && length ? { start, length } : {}) }] : [];
    });
    return {
      id: String(row._id),
      text: row.text,
      createdAt: row.createdAt.toISOString(),
      author: people.get(row.userId) ?? {
        userId: '',
        displayName: 'Former member',
        username: '',
      },
      canDelete: owner || row.userId === viewerId,
      ...(row.parentId ? { parentId: row.parentId } : {}),
      ...(row.byPerson ? { byPerson: true } : {}),
      ...(mentions.length ? { mentions } : {}),
    };
  }
  /**
   * Comments the viewer may see: not from someone blocked either way. Five reads for any number of
   * comments (LP-373); `blocked` when the caller has already asked who is.
   */
  private async visibleTo(all: (PostCommentRecord & { _id: unknown })[], viewerId: string, owner: boolean, blocked?: string[]): Promise<PostComment[]> {
    if (!all.length) return [];
    const hidden = new Set(blocked ?? (await this.graph.blockedUserIds(viewerId)));
    const rows = all.filter((row) => row.userId === viewerId || !hidden.has(row.userId));
    const ids = rows.map((row) => String(row._id));
    const [counts, mine, authors] = ids.length
      ? await Promise.all([
          this.commentLikes.aggregate<{ _id: string; n: number }>([{ $match: { commentId: { $in: ids } } }, { $group: { _id: '$commentId', n: { $sum: 1 } } }]),
          this.commentLikes.find({ commentId: { $in: ids }, userId: viewerId }).select('commentId').lean(),
          this.social.authors([...new Set(rows.flatMap((row) => [row.userId, ...(row.mentions ?? []).map((who) => who.userId)]))]),
        ])
      : [[], [], new Map<string, PostAuthor>()];
    const countOf = new Map(counts.map((row) => [row._id, row.n]));
    const liked = new Set(mine.map((row) => row.commentId));
    return rows.map((row) => {
      const id = String(row._id);
      return { ...this.commentOf(row, authors, viewerId, owner, hidden), likeCount: countOf.get(id) ?? 0, liked: liked.has(id) };
    });
  }

  /**
   * A post's top-level comments, newest first, `limit` at a time. Each carries how many replies
   * it has and its newest ones, so a thread can be shown without asking for every reply.
   */
  async list(userId: string, postId: string, before?: string, limit = COMMENTS_MORE): Promise<PostCommentsPage> {
    const isOwner = (await this.posts.assertReadable(userId, postId)).ownerId === userId;
    if (before && !isValidObjectId(before)) throw new BadRequestException('Invalid comment cursor.');
    const size = Math.min(Math.max(1, Math.floor(limit) || COMMENTS_MORE), COMMENTS_PAGE_MAX);
    const rows = await this.comments
      .find({ postId, deleted: false, parentId: { $exists: false }, ...(before ? { _id: { $lt: before } } : {}) })
      .sort({ _id: -1 })
      .limit(size + 1)
      .lean();
    const page = rows.slice(0, size);
    const ids = page.map((row) => String(row._id));
    // LP-235: a reply from someone blocked either way is hidden, so it is not counted either.
    const blocked = ids.length ? await this.graph.blockedUserIds(userId) : [];
    const [counts, newest] = await Promise.all([
      this.comments.aggregate<{ _id: string; n: number }>([
        { $match: { postId, deleted: false, parentId: { $in: ids }, ...(blocked.length ? { userId: { $nin: blocked } } : {}) } },
        { $group: { _id: '$parentId', n: { $sum: 1 } } },
      ]),
      // The newest replies of each, in one read.
      ids.length
        ? this.comments.aggregate<{ _id: string; rows: (PostCommentRecord & { _id: unknown })[] }>([
            { $match: { postId, deleted: false, parentId: { $in: ids } } },
            { $sort: { _id: -1 } },
            { $group: { _id: '$parentId', rows: { $firstN: { input: '$$ROOT', n: REPLIES_FIRST } } } },
          ])
        : [],
    ]);
    const countOf = new Map(counts.map((row) => [row._id, row.n]));
    const repliesOf = new Map(newest.map((group) => [group._id, group.rows] as const));
    // Comments and their replies together, so the authors and likes are read once for all.
    const shown = new Map((await this.visibleTo([...page, ...newest.flatMap((group) => group.rows)], userId, isOwner, blocked)).map((row) => [row.id, row]));
    const comments = page.flatMap((row) => shown.get(String(row._id)) ?? []);
    for (const comment of comments) {
      comment.replyCount = countOf.get(comment.id) ?? 0;
      comment.replies = (repliesOf.get(comment.id) ?? []).flatMap((row) => shown.get(String(row._id)) ?? []).reverse();
    }
    return { comments, ...(rows.length > size ? { nextCursor: String(page[page.length - 1]._id) } : {}) };
  }

  /** The replies under one comment, newest first, `limit` at a time. */
  async replies(userId: string, postId: string, commentId: string, before?: string, limit = REPLIES_MORE): Promise<PostCommentsPage> {
    const isOwner = (await this.posts.assertReadable(userId, postId)).ownerId === userId;
    if (!isValidObjectId(commentId) || (before && !isValidObjectId(before))) throw new BadRequestException('Invalid comment cursor.');
    const size = Math.min(Math.max(1, Math.floor(limit) || REPLIES_MORE), COMMENTS_PAGE_MAX);
    const rows = await this.comments
      .find({ postId, deleted: false, parentId: commentId, ...(before ? { _id: { $lt: before } } : {}) })
      .sort({ _id: -1 })
      .limit(size + 1)
      .lean();
    const page = rows.slice(0, size);
    return {
      comments: await this.visibleTo(page, userId, isOwner),
      ...(rows.length > size ? { nextCursor: String(page[page.length - 1]._id) } : {}),
    };
  }
  async add(userId: string, postId: string, text: string, requestId: string, id?: string, parentId?: string, options: { byHand?: boolean; tags?: PlacedTag[] } = {}) {
    const post = await this.posts.assertReadable(userId, postId);
    refuseOnMessagePost(post);
    const isOwner = post.ownerId === userId;
    // A reply answers a comment on this post that is still there. Answering a reply lands under
    // the same top-level comment: one level, never a tree.
    let parent: { id: string; userId: string } | undefined;
    if (parentId) {
      const gone = () => new NotFoundException({ code: 'COMMENT_GONE', message: 'That comment is no longer there.' });
      const target = isValidObjectId(parentId) ? await this.comments.findOne({ _id: parentId, postId, deleted: false }).lean() : null;
      if (!target) throw gone();
      const top = target.parentId ? await this.comments.findOne({ _id: target.parentId, postId, deleted: false }).lean() : target;
      if (!top) throw gone();
      if (target.userId !== userId && (await this.graph.between(userId, target.userId))?.blockedBy.length) throw gone();
      // The person answered is the one whose comment was tapped, even under someone else's thread.
      parent = { id: String(top._id), userId: target.userId };
    }
    const value = text.trim();
    if (!value || value.length > 1000)
      throw new BadRequestException('Write a comment of 1–1,000 characters.');
    const actor = await this.social.own(userId);
    // Spec 045: a person writing as a page run with AI is marked as such.
    const byPerson = !!options.byHand && (await this.social.postAuthor(userId))?.aiManaged === true;
    // LP-541: a tag counts only for someone the writer may tag here; any other stays words.
    const placed = options.tags ?? [];
    const allowed = placed.length || mentionedUsernames(value).length ? await this.taggable(userId, postId) : [];
    const byPlace = new Map<number, PostAuthor & { start: number; length: number }>();
    let from = 0;
    for (const { userId: id, start, length } of [...placed].sort((a, b) => a.start - b.start)) {
      const who = start >= from ? allowed.find((each) => each.userId === id) : undefined;
      // The words there must be their name, so a tag never says one person and leads to another.
      if (!who || !isNameTag(value.slice(start, start + length), who.displayName)) continue;
      byPlace.set(start, { ...who, start, length });
      from = start + length;
    }
    const names = new Set(mentionedUsernames(withoutPlaced(value, [...byPlace.values()])));
    const tagged: (PostAuthor & { start?: number; length?: number })[] = [...byPlace.values(), ...allowed.filter((who) => names.has(who.username.toLowerCase()))].slice(0, MENTIONS_MAX);
    const mentions = tagged.map((who) => ({ userId: who.userId, username: who.username, ...(who.start !== undefined ? { start: who.start, length: who.length } : {}) }));
    const said = mentionsAsNames(value, tagged);
    const filter = { postId, userId, requestId };
    let created = false;
    // Spec 031: a comment written offline carries the id the device gave it. A retry finds its
    // own row by `requestId`; a new one must not take an id anyone already has.
    if (id && !(await this.comments.exists(filter))) await assertFreeId(this.comments, id);
    try {
      const result = await this.comments.updateOne(
        filter,
        { $setOnInsert: { ...filter, ...withId(id), text: value, deleted: false, ...(byPerson ? { byPerson: true } : {}), ...(mentions.length ? { mentions } : {}), ...(parent ? { parentId: parent.id, parentUserId: parent.userId } : {}) } },
        { upsert: true },
      );
      // A retried requestId returns the original comment and must not notify again.
      // A retried requestId returns the original comment and must not notify again.
      created = !!result.upsertedCount;
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
    }
    const row = await this.comments.findOne(filter).lean();
    if (!row || row.deleted)
      throw new NotFoundException('Comment no longer available.');
    if (created) {
      const commentId = String(row._id);
      this.notifyOwner(post, userId, actor.displayName, { type: 'postComment', commentText: said, commentId });
      // The person answered hears about it too, unless they are the post's owner (told above).
      if (parent && parent.userId !== userId && parent.userId !== post.ownerId)
        void this.notifications.notify({
          type: 'commentReply',
          recipientId: parent.userId,
          actorId: userId,
          actorName: actor.displayName,
          targetId: post.id,
          commentText: said,
          commentId,
        });
      // Whoever is tagged, unless this very comment already told them above.
      for (const who of new Map(mentions.map((each) => [each.userId, each])).values()) {
        if (who.userId === post.ownerId || who.userId === parent?.userId) continue;
        void this.notifications.notify({
          type: 'commentMention',
          recipientId: who.userId,
          actorId: userId,
          actorName: actor.displayName,
          targetId: post.id,
          commentText: said,
          commentId,
        });
      }
    }
    return this.commentDto(row, userId, isOwner);
  }

  /**
   * LP-541: who `userId` may tag in a comment on this post, if they can open it too. A person: their
   * friends. A page (LP-544), which has none: whoever is already here, its author and who commented.
   */
  taggable(userId: string, postId: string): Promise<PostAuthor[]> {
    return this.posts.whoCanRead(userId, postId, async (ownerId) => {
      if (!(await this.social.pagesAmong([userId])).size) return this.graph.friendIds(userId);
      const [rows, blocked] = await Promise.all([
        this.comments.aggregate<{ _id: string }>([
          { $match: { postId, deleted: false } },
          { $group: { _id: '$userId', last: { $max: '$_id' } } },
          { $sort: { last: -1 } },
          { $limit: PAGE_TAGGABLE_MAX },
        ]),
        this.graph.blockedUserIds(userId),
      ]);
      const hidden = new Set(blocked);
      return [...new Set([ownerId, ...rows.map((row) => row._id)])].filter((id) => !hidden.has(id));
    });
  }

  /**
   * The thread one comment sits in, for a link that points at it: its top-level comment with the
   * reply count, and the reply itself when the link is to a reply. 404 when it is gone or hidden.
   */
  async thread(userId: string, postId: string, commentId: string): Promise<PostComment> {
    const isOwner = (await this.posts.assertReadable(userId, postId)).ownerId === userId;
    const gone = () => new NotFoundException({ code: 'COMMENT_GONE', message: 'That comment is no longer there.' });
    const target = isValidObjectId(commentId) ? await this.comments.findOne({ _id: commentId, postId, deleted: false }).lean() : null;
    if (!target) throw gone();
    const top = target.parentId ? await this.comments.findOne({ _id: target.parentId, postId, deleted: false }).lean() : target;
    if (!top) throw gone();
    const blocked = await this.graph.blockedUserIds(userId);
    const [thread] = await this.visibleTo([top], userId, isOwner, blocked);
    if (!thread) throw gone();
    const replies = target.parentId
      ? [target]
      : await this.comments.find({ postId, deleted: false, parentId: String(top._id) }).sort({ _id: -1 }).limit(REPLIES_FIRST).lean();
    thread.replyCount = await this.comments.countDocuments({
      postId,
      deleted: false,
      parentId: String(top._id),
      ...(blocked.length ? { userId: { $nin: blocked } } : {}),
    });
    thread.replies = (await this.visibleTo(replies, userId, isOwner, blocked)).reverse();
    if (target.parentId && !thread.replies.length) throw gone();
    return thread;
  }
  /**
   * Likes or unlikes a comment or reply the viewer can see. Repeating either is a no-op; only a
   * new like tells the comment's author, never their own like. 404 COMMENT_GONE when the comment
   * is removed or either side blocked the other.
   */
  async setCommentLike(userId: string, postId: string, commentId: string, liked: boolean): Promise<{ likeCount: number; liked: boolean }> {
    const post = await this.posts.assertReadable(userId, postId);
    if (liked) refuseOnMessagePost(post);
    const gone = () => new NotFoundException({ code: 'COMMENT_GONE', message: 'That comment is no longer there.' });
    const comment = isValidObjectId(commentId) ? await this.comments.findOne({ _id: commentId, postId, deleted: false }).lean() : null;
    if (!comment) {
      // Unliking what is gone is done (a retry from the device, or the comment was removed).
      if (!liked) return { likeCount: 0, liked: false };
      throw gone();
    }
    if (comment.userId !== userId && (await this.graph.between(userId, comment.userId))?.blockedBy.length) throw gone();
    if (liked) {
      try {
        const result = await this.commentLikes.updateOne({ commentId, userId }, { $setOnInsert: { commentId, postId, userId } }, { upsert: true });
        if (result.upsertedCount && comment.userId !== userId) {
          const actor = await this.social.postAuthor(userId);
          if (actor)
            void this.notifications.notify({
              type: 'commentLike',
              recipientId: comment.userId,
              actorId: userId,
              actorName: actor.displayName,
              targetId: post.id,
              commentText: comment.text,
              commentId,
            });
        }
      } catch (error) {
        if ((error as { code?: number }).code !== 11000) throw error;
      }
    } else {
      const removed = await this.commentLikes.deleteOne({ commentId, userId });
      if (removed?.deletedCount) void this.notifications.retract({ type: 'commentLike', recipientId: comment.userId, actorId: userId, targetId: post.id, commentId });
    }
    const [likeCount, mine] = await Promise.all([this.commentLikes.countDocuments({ commentId }), this.commentLikes.exists({ commentId, userId })]);
    return { likeCount, liked: !!mine };
  }

  async remove(userId: string, postId: string, commentId: string) {
    const post = await this.posts.assertReadable(userId, postId);
    const isOwner = post.ownerId === userId;
    if (!isValidObjectId(commentId))
      throw new NotFoundException('Comment not found.');
    const removing = await this.comments.findOne({ _id: commentId, postId, deleted: false, ...(!isOwner ? { userId } : {}) }).lean();
    const result = await this.comments.updateOne(
      {
        _id: commentId,
        postId,
        deleted: false,
        ...(!isOwner ? { userId } : {}),
      },
      { $set: { deleted: true, text: '' } },
    );
    if (result.matchedCount && removing) void this.retractComment(post.ownerId, post.id, removing);
    // A removed comment takes its replies with it.
    if (result.matchedCount) await this.comments.updateMany({ postId, parentId: commentId, deleted: false }, { $set: { deleted: true, text: '' } });
    if (!result.matchedCount) {
      // Spec 031: removing a comment already removed (a retry, or another device) is done.
      const gone = await this.comments.exists({
        _id: commentId,
        postId,
        deleted: true,
        ...(!isOwner ? { userId } : {}),
      });
      if (!gone) throw new NotFoundException('Comment not found.');
    }
    return { success: true };
  }

  /** LP-196: a removed comment's notification, and a reply's to the comment it answered. */
  private async retractComment(ownerId: string, postId: string, row: PostCommentRecord & { _id: unknown }) {
    const commentId = String(row._id);
    void this.notifications.retract({ type: 'postComment', recipientId: ownerId, actorId: row.userId, targetId: postId, commentId });
    for (const who of row.mentions ?? []) void this.notifications.retract({ type: 'commentMention', recipientId: who.userId, actorId: row.userId, targetId: postId, commentId });
    if (row.parentId) {
      const parent = await this.comments.findOne({ _id: row.parentId }).select('userId').lean();
      if (parent) void this.notifications.retract({ type: 'commentReply', recipientId: parent.userId, actorId: row.userId, targetId: postId, commentId });
    }
  }
}

/**
 * LP-478: a link-only post is what someone sent in a message, shown as that: it takes no likes or
 * comments (a repost is already refused, being private). Taking one back still works.
 */
function refuseOnMessagePost(post: { linkOnly: boolean }): void {
  if (post.linkOnly) throw new BadRequestException({ code: 'MESSAGE_POST', message: 'This was sent in a message: reply in the chat instead.' });
}
