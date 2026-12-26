import { CONFIG, type AppConfig } from '../config/configuration';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import {
  createHash,
  createCipheriv,
  createDecipheriv,
  randomBytes,
} from 'node:crypto';
import { isValidObjectId, Model, Types } from 'mongoose';
import type {
  FoodPost,
  PostAuthor,
  PublicPostPreview,
  PostPage,
  PostSearchFilters,
  PostPreview,
  PostReport,
  TrainingPostPreview,
  TrainingPostSelection,
  TrainingPublication,
} from '@life-portal/shared-types';
import {
  canCopyTrainingPost,
  canReadFoodPost,
  canRepost,
  canonicalPublication,
  postHasContent,
  publicationCalories,
  publicationMacros,
  postTopics,
  followingAuthors, matchesPostFilters, searchPattern, audienceAllows, effectiveWishAudience } from '@life-portal/shared-domain';
import { AccessService } from '../access/access.module';
import { NutritionPublicationService } from '../nutrition/nutrition-publication.service';
import { SocialService } from '../social/social.module';
import { SocialGraphService } from '../social-graph/social-graph.module';
import { FollowsService } from '../follows/follows.module';
import { MediaService } from '../media/media.service';
import { TrainingPublicationService } from '../training/training-publication.service';
import {
  FeedFeedbackRecord,
  FoodPostRecord,
  PostReportRecord,
  type FeedFeedbackKind,
} from './posts.schemas';
import type {
  CreatePostDto,
  ForYouDto,
  ImportPostDto,
  PostListDto,
  PreviewPostDto,
  ReportPostDto,
  TrainingCopyDto,
  UpdatePostDto,
} from './posts.dto';
import { PostModerationService } from './post-moderation.service';
import { WishlistService } from '../wishlist/wishlist.data';
import { SettingsService } from '../settings/settings.module';

/** Matches posts, not reposts. A repost row is never addressable by its own id. */
const ORIGINAL = { repostOf: { $exists: false } };
const repostRequest = (postId: string) => `repost:${postId}`;
type PostRow = FoodPostRecord & { _id: Types.ObjectId };
/** LP-156: one request's author facts for `readableAuthor()`, by author id. Never kept across requests. */
type AuthorFacts = [Awaited<ReturnType<SocialGraphService['between']>> | null, boolean, PostAuthor | null];
type AuthorFactsCache = Map<string, Promise<AuthorFacts>>;
/** LP-373: what one batch of feed rows was read with (`pageFacts`). */
interface PageFacts {
  originals: Map<string, PostRow>;
  reported: Set<string>;
}
type Feed = 'wall' | 'forYou';
/** For You shows at most this many posts by one author on a page; the rest are skipped. */
export const FOR_YOU_AUTHOR_CAP = 2;
const PAGE_SIZE = 10;
const SCAN_BATCH = 25;
const SCAN_LIMIT = 100;

/**
 * A post the caller cannot read now: deleted, made private, blocked or reported. One answer for
 * all of them, so it never tells one from another. `POST_GONE` lets a device drop a like or a
 * repost queued offline for it (spec 031).
 */
export const postGone = () => new NotFoundException({ code: 'POST_GONE', message: 'Post not found.' });

/** A link-only post's key: 16 random bytes, base64url. */
const LINK_KEY = /^[A-Za-z0-9_-]{16,64}$/;
/** The most people one link-only post is opened to. */
export const LINK_VIEWERS_MAX = 200;

/** LP-156: posts of a list page built together at once. */
const CARD_BATCH = 12;

@Injectable()
export class PostsService {
  constructor(
    @InjectModel(FoodPostRecord.name)
    private readonly posts: Model<FoodPostRecord>,
    @InjectModel(PostReportRecord.name)
    private readonly reports: Model<PostReportRecord>,
    private readonly access: AccessService,
    private readonly nutrition: NutritionPublicationService,
    private readonly social: SocialService,
    private readonly graph: SocialGraphService,
    private readonly media: MediaService,
    @Inject(CONFIG) private readonly config: AppConfig,
    @InjectModel(FeedFeedbackRecord.name)
    private readonly feedback: Model<FeedFeedbackRecord>,
    @Optional() private readonly trainingPublications?: TrainingPublicationService,
    @Optional() private readonly moderation?: PostModerationService,
    @Optional() private readonly follows?: FollowsService,
    @Optional() private readonly wishes?: WishlistService,
    @Optional() private readonly settings?: SettingsService,
  ) {}

  /** Spec 036: Training builds and reads its own snapshots; posts only stores them. */
  private get training(): TrainingPublicationService {
    if (!this.trainingPublications) throw new BadRequestException('Training sharing is not available.');
    return this.trainingPublications;
  }
  /** Sharing and copying need Training and its sharing switch, on top of the post gate. */
  private async requireTrainingPosts(userId: string) {
    await this.requireEnabled(userId);
    await this.access.require(userId, 'training');
    await this.access.require(userId, 'trainingPosts');
  }
  private async trainingOn(userId: string): Promise<boolean> {
    try {
      const { access } = await this.access.forUser(userId);
      return !!access.training && !!access.trainingPosts;
    } catch (error) {
      if (error instanceof UnauthorizedException) return false;
      throw error;
    }
  }
  /** Spec 036: what a Training selection would publish, with the hash that publishing must match. */
  async previewTraining(userId: string, selection: TrainingPostSelection): Promise<TrainingPostPreview> {
    await this.requireTrainingPosts(userId);
    const publication = await this.training.snapshot(userId, selection);
    return { training: await this.training.attachment(publication), trainingHash: this.training.hash(publication) };
  }

  /**
   * The (UTC) creation day of each original, live post, for profile badges (spec 022). Reposts and
   * removed posts do not count.
   */
  async originalPostDays(userId: string): Promise<string[]> {
    const rows = await this.posts
      .find({ userId, deleted: false, ...ORIGINAL })
      .select('createdAt')
      .lean<{ createdAt: Date }[]>();
    return rows.map((row) => row.createdAt.toISOString().slice(0, 10));
  }
  private id(id: string) {
    if (!isValidObjectId(id)) throw postGone();
    return id;
  }
  private async enabled(userId: string): Promise<boolean> {
    try {
      const { access } = await this.access.forUser(userId);
      return access.social && access.nutrition && access.foodPosts;
    } catch (error) {
      if (error instanceof UnauthorizedException) return false;
      throw error;
    }
  }
  private async requireEnabled(userId: string) {
    await Promise.all(
      ['social', 'nutrition', 'foodPosts'].map((id) =>
        this.access.require(userId, id as 'social' | 'nutrition' | 'foodPosts'),
      ),
    );
  }
  /**
   * Spec 040: a page has followers, not friends, so its posts are public or not shared. The
   * access mock in older tests answers without `page`, which reads as a person.
   */
  private async refuseFriendsAudienceForPages(userId: string, audience: string | undefined) {
    if (audience !== 'friends') return;
    const who = (await this.access.forUser(userId)) as { page?: boolean };
    if (who.page) throw new BadRequestException({ code: 'PAGE_AUDIENCE', message: 'A page posts to everyone, or keeps a post unshared.' });
  }
  async preview(userId: string, dto: PreviewPostDto): Promise<PostPreview> {
    await this.requireEnabled(userId);
    if (!dto.source) throw new BadRequestException('Choose what to share.');
    const publication = await this.nutrition.snapshot(userId, dto.source);
    return {
      publication,
      previewHash: createHash('sha256')
        .update(canonicalPublication(publication))
        .digest('hex'),
    };
  }
  /** Only ever called after the viewer has passed `readable()`: it signs the media links. */
  private async dto(
    row: FoodPostRecord & { _id: Types.ObjectId },
    author: PostAuthor,
    viewerId: string,
    teaser: boolean,
  ): Promise<FoodPost> {
    const p = row.publication;
    const base = {
      id: String(row._id),
      author,
      title: row.title,
      caption: row.caption,
      audience: row.audience,
      // Whoever can read a link-only post may pass its link on, so they get the key.
      ...(row.linkKey ? { linkOnly: true, shareKey: row.linkKey } : {}),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      version: 1 as const,
      media: await this.media.sign(row.media),
      // From the whole publication, never the feed teaser, and from published content only.
      topics: postTopics({ caption: row.caption, publication: p }),
      isOwner: row.userId === viewerId,
      ...(row.byPerson ? { byPerson: true as const } : {}),
      ...(row.pinnedAt ? { pinned: true as const } : {}),
      // Spec 039: only its author ever learns a post is held.
      ...(row.heldAt && row.userId === viewerId ? { held: row.heldReason === 'checking' ? ('checking' as const) : ('review' as const) } : {}),
      ...(await this.trainingPart(row, viewerId)),
      ...(await this.wishPart(row, viewerId)),
    };
    // A post without food: text and/or photos only.
    if (!p) return { ...base, itemCount: 0, items: [] };
    return {
      ...base,
      contentLabel: p.label,
      kind: p.kind,
      ...(p.day ? { day: p.day } : {}),
      ...(p.slot ? { slot: p.slot } : {}),
      itemCount: p.items.length,
      items: teaser ? p.items.slice(0, 3) : p.items,
      totalKcal: publicationCalories(p.items),
      totalMacros: publicationMacros(p.items),
      ...(p.kind === 'day' && p.targets ? { targets: p.targets } : {}),
      ...(p.recipe ? { recipe: p.recipe } : {}),
      ...(p.days ? { days: p.days } : {}),
      ...(p.planRules ? { planRules: p.planRules } : {}),
    };
  }
  /**
   * LP-457: a post's wish, only for a reader who may see that wish now (its own audience, else the
   * list's, and Wishlist and Social still on for its owner). Anyone else gets the post without it,
   * so they cannot tell it ever carried one. The wish is still read on its own when it is shown.
   */
  private async wishPart(row: FoodPostRecord, viewerId: string): Promise<Pick<FoodPost, 'wishId'>> {
    if (!row.wishId) return {};
    if (row.userId === viewerId) return { wishId: row.wishId };
    if (!this.wishes || !this.settings) return {};
    const [wish, owner, viewer, pair, settings] = await Promise.all([
      this.wishes.byId(row.wishId),
      this.access.forUser(row.userId).catch(() => null),
      this.access.forUser(viewerId).catch(() => null),
      this.graph.between(viewerId, row.userId),
      this.settings.get(row.userId),
    ]);
    if (!wish || wish.userId !== row.userId || !owner || !viewer) return {};
    if (!owner.access.social || !owner.access.wishlist || !viewer.access.social || pair?.blockedBy?.length) return {};
    const list = settings.moduleVisibility?.wishlist ?? 'private';
    return audienceAllows(effectiveWishAudience(wish.audience, list), pair?.state === 'accepted') ? { wishId: row.wishId } : {};
  }
  /**
   * Spec 036: the Training attachment as this viewer gets it. Left out when its author no longer
   * has Training sharing; `canCopy` is this viewer's, decided now.
   */
  private async trainingPart(row: FoodPostRecord, viewerId: string): Promise<Pick<FoodPost, 'training' | 'allowCopy' | 'canCopy'>> {
    if (!row.training || !this.trainingPublications) return {};
    const own = row.userId === viewerId;
    if (!(await this.trainingOn(row.userId))) return {};
    const allowCopy = row.allowCopy !== false;
    return {
      training: await this.training.attachment(row.training),
      ...(own ? { allowCopy } : {}),
      canCopy: canCopyTrainingPost({ own, allowCopy, viewerHasTraining: own || (await this.trainingOn(viewerId)), hasTraining: true }),
    };
  }
  /** Whether a stored post is what this create request asked for (an idempotent retry). */
  private sameRequest(
    row: FoodPostRecord,
    dto: CreatePostDto,
  ): boolean {
    return (
      !row.deleted &&
      row.previewHash === dto.previewHash &&
      row.trainingHash === dto.trainingHash &&
      (row.wishId ?? '') === (dto.wishId ?? '') &&
      (!row.training || (row.allowCopy !== false) === (dto.allowCopy !== false)) &&
      row.title === dto.title.trim() &&
      row.caption === dto.caption.trim() &&
      row.audience === dto.audience &&
      !!row.linkKey === (dto.linkOnly === true && dto.audience === 'private') &&
      (row.media ?? []).map((m) => m.id).join() === (dto.mediaIds ?? []).join()
    );
  }
  async create(userId: string, dto: CreatePostDto, options: { byHand?: boolean } = {}): Promise<FoodPost> {
    await this.requireEnabled(userId);
    await this.refuseFriendsAudienceForPages(userId, dto.audience);
    const mediaIds = dto.mediaIds ?? [];
    if (
      !postHasContent({
        title: dto.title,
        caption: dto.caption,
        mediaCount: mediaIds.length,
        hasFood: !!dto.source || !!dto.training || !!dto.wishId,
      })
    )
      throw new BadRequestException('Write something, or add a photo or food.');
    if (!dto.source && dto.previewHash)
      throw new BadRequestException('A preview needs the food it previews.');
    if (!dto.training && dto.trainingHash)
      throw new BadRequestException('A preview needs the training it previews.');
    // Spec 042: a post may carry food and training together (a recipe with the plan it goes
    // with). Each is previewed, hashed, stored, saved and copied on its own, by its own module.
    if (dto.training) await this.requireTrainingPosts(userId);
    // LP-457: only your own wish, and only with Wishlist on.
    if (dto.wishId) {
      const wish = this.wishes && (await this.access.forUser(userId)).access.wishlist ? await this.wishes.byId(dto.wishId) : null;
      if (!wish || wish.userId !== userId) throw new BadRequestException('That wish is not yours to post.');
    }
    const existing = await this.posts
      .findOne({ userId, requestId: dto.requestId })
      .lean();
    if (existing) {
      if (!this.sameRequest(existing, dto))
        throw new ConflictException('This publish request was already used.');
      return this.dto(
        existing,
        (await this.social.postAuthor(userId))!,
        userId,
        false,
      );
    }
    let preview: PostPreview | undefined;
    if (dto.source) {
      preview = await this.preview(userId, { source: dto.source });
      if (preview.previewHash !== dto.previewHash)
        throw new ConflictException(
          'Your selection changed. Preview it again before posting.',
        );
    }
    let training: TrainingPublication | undefined;
    if (dto.training) {
      const snapshot = await this.training.snapshot(userId, dto.training as TrainingPostSelection);
      if (this.training.hash(snapshot) !== dto.trainingHash)
        throw new ConflictException(
          'Your selection changed. Preview it again before posting.',
        );
      // The post's own copies of any exercise photos: all of them, or the publish fails.
      training = await this.training.withOwnPhotos(userId, snapshot);
    }
    const media = await this.media.reserve(userId, dto.requestId, mediaIds, { sizes: true });
    await this.social.own(userId);
    // Spec 045: a person writing as a page run with AI is marked, so nobody takes it for the AI.
    const byPerson = !!options.byHand && (await this.social.postAuthor(userId))?.aiManaged === true;
    try {
      await this.posts.updateOne(
        { userId, requestId: dto.requestId },
        {
          $setOnInsert: {
            userId,
            requestId: dto.requestId,
            ...(preview
              ? { previewHash: preview.previewHash, publication: preview.publication }
              : {}),
            ...(training
              ? { training, trainingHash: dto.trainingHash, allowCopy: dto.allowCopy !== false }
              : {}),
            ...(media.length ? { media } : {}),
            ...(dto.wishId ? { wishId: dto.wishId } : {}),
            title: dto.title.trim(),
            caption: dto.caption.trim(),
            audience: dto.audience,
            ...(byPerson ? { byPerson: true } : {}),
            // Link-only is a private post with a secret key; any other audience has no key.
            ...(dto.linkOnly && dto.audience === 'private' ? { linkKey: randomBytes(16).toString('base64url') } : {}),
            // Spec 039: photos others can reach are checked first; until then only the author sees the post.
            ...(this.moderation?.holdsNew({ audience: dto.audience, linkKey: dto.linkOnly && dto.audience === 'private' ? 'new' : undefined, mediaCount: media.length })
              ? { heldAt: new Date(), heldReason: 'checking' }
              : {}),
            version: 1,
          },
        },
        { upsert: true },
      );
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
    }
    const row = (await this.posts
      .findOne({ userId, requestId: dto.requestId })
      .lean())!;
    // A concurrent retry won the insert: the photo copies made here belong to no post.
    if (training && row.training?.exercises.find((e) => e.image)?.image?.key !== training.exercises.find((e) => e.image)?.image?.key)
      void this.training.removePhotos(training);
    if (!this.sameRequest(row, dto))
      throw new ConflictException('This publish request was already used.');
    if (media.length)
      await this.media.claim(userId, dto.requestId, String(row._id));
    if (row.heldReason === 'checking') void this.moderation?.check(String(row._id));
    return this.dto(
      row,
      (await this.social.postAuthor(userId))!,
      userId,
      false,
    );
  }
  private async readable(
    viewerId: string,
    row: FoodPostRecord,
    cache?: AuthorFactsCache,
    /** LP-156: the viewer's reports among a page's rows, read once for the page. */
    reportedIds?: Set<string>,
  ): Promise<PostAuthor | null> {
    const own = row.userId === viewerId;
    // A link-only post: also for the people it was sent to, or who opened its link.
    const granted = !own && !!row.linkKey && !!row.linkViewers?.includes(viewerId);
    const id = String((row as FoodPostRecord & { _id: Types.ObjectId })._id);
    const [author, reported] = await Promise.all([
      this.readableAuthor(viewerId, row, granted, cache),
      own
        ? null
        : reportedIds
          ? reportedIds.has(id)
          : this.reports.exists({
            userId: viewerId,
            postId: String(
              (row as FoodPostRecord & { _id: Types.ObjectId })._id,
            ),
          }),
    ]);
    return author && !reported ? author : null;
  }
  /**
   * LP-373: puts the facts of every author of a page in `cache` with three reads in all (what is
   * between each and the viewer, what each has switched on, who each is), instead of three per
   * author. They are the facts `readableAuthor()` would read itself, and it still decides post by
   * post; an author missing here is read there.
   */
  private primeAuthors(viewerId: string, authorIds: string[], cache: AuthorFactsCache): void {
    const ids = [...new Set(authorIds)].filter((id) => !cache.has(id));
    if (ids.length < 2) return;
    // The viewer's own posts need no look at what is between them and themselves.
    const facts = Promise.all([this.graph.betweenMany(viewerId, ids), this.access.forUsers(ids), this.social.authors(ids)]);
    for (const id of ids) {
      const one = facts.then(([connections, features, authors]): AuthorFacts => {
        const on = features.get(id);
        return [connections.get(id) ?? null, !!on?.social && !!on.nutrition && !!on.foodPosts, authors.get(id) ?? null];
      });
      // Whoever asks for it sees the failure; an author nobody asked about must not crash the API.
      one.catch(() => undefined);
      cache.set(id, one);
    }
  }
  /** The viewer's own reports among these posts, read once for a page (`readable()`). */
  async reportedAmong(viewerId: string, postIds: string[]): Promise<Set<string>> {
    if (!postIds.length) return new Set();
    const rows = await this.reports.find({ userId: viewerId, postId: { $in: postIds } }).select('postId').lean();
    return new Set(rows.map((row) => row.postId));
  }
  /** LP-373: which of these posts the viewer may read now, by the same rules as opening each. */
  async readableAmong(viewerId: string, postIds: string[]): Promise<Set<string>> {
    await this.requireEnabled(viewerId);
    const ids = [...new Set(postIds)].filter((id) => isValidObjectId(id));
    if (!ids.length) return new Set();
    const [rows, reported] = await Promise.all([
      this.posts
        .find({ _id: { $in: ids }, deleted: { $ne: true }, ...ORIGINAL })
        .select('userId audience heldAt linkKey linkViewers')
        .lean<PostRow[]>(),
      this.reportedAmong(viewerId, ids),
    ]);
    const facts: AuthorFactsCache = new Map();
    this.primeAuthors(viewerId, rows.map((row) => row.userId), facts);
    const authors = await Promise.all(rows.map((row) => this.readable(viewerId, row, facts, reported)));
    return new Set(rows.filter((_, at) => authors[at]).map((row) => String(row._id)));
  }
  /** Everything `readable()` checks except the viewer's report of this one post. */
  private async readableAuthor(
    viewerId: string,
    row: Pick<FoodPostRecord, 'userId' | 'audience' | 'heldAt'>,
    granted = false,
    cache?: AuthorFactsCache,
  ): Promise<PostAuthor | null> {
    const own = row.userId === viewerId;
    // LP-156: what the author's posts share (blocks between the two, the author's access, their
    // name and photo) is read once per author per request when a page passes a cache; each post's
    // own audience, hold and link grant are still decided below, post by post.
    const facts = () =>
      Promise.all([
        own ? Promise.resolve(null) : this.graph.between(viewerId, row.userId),
        this.enabled(row.userId),
        this.social.postAuthor(row.userId),
      ]);
    let pending = cache?.get(row.userId);
    if (!pending) {
      pending = facts();
      cache?.set(row.userId, pending);
    }
    const [connection, enabled, author] = await pending;
    return author &&
      canReadFoodPost({
        own,
        audience: row.audience,
        friends: connection?.state === 'accepted',
        blocked: !!connection?.blockedBy.length,
        enabled,
        granted,
        held: !!row.heldAt,
      })
      ? author
      : null;
  }
  /**
   * LP-156: refuses exactly as opening the post would, without building it. Answers what a like,
   * a comment or a list of likers needs to know about the post (LP-373).
   */
  /** `linkOnly` (LP-478): sent in a message, so it takes no likes or comments. */
  async assertReadable(viewerId: string, id: string): Promise<{ id: string; ownerId: string; title: string; linkOnly: boolean }> {
    const { row } = await this.read(viewerId, id);
    return { id: String(row._id), ownerId: row.userId, title: row.title || row.publication?.label || '', linkOnly: !!row.linkKey };
  }
  /**
   * LP-541: which of `asked` can open this post, as the viewer can, so tagging one never points at a
   * post they cannot see. The same rules as opening it, from three reads whatever their number.
   * `asked` gets the post's owner.
   */
  async whoCanRead(viewerId: string, id: string, asked: (ownerId: string) => Promise<string[]>): Promise<PostAuthor[]> {
    const { row } = await this.read(viewerId, id);
    const people = (await asked(row.userId)).filter((person) => person !== viewerId);
    if (!people.length) return [];
    const [connections, features, authors] = await Promise.all([this.graph.betweenMany(row.userId, people), this.access.forUsers(people), this.social.authors(people)]);
    return people
      .filter((person) => {
        const on = features.get(person);
        const connection = connections.get(person);
        return (
          !!on?.social && !!on.nutrition && !!on.foodPosts &&
          canReadFoodPost({
            own: person === row.userId,
            audience: row.audience,
            friends: connection?.state === 'accepted',
            blocked: !!connection?.blockedBy.length,
            enabled: true,
            granted: !!row.linkKey && !!row.linkViewers?.includes(person),
            held: !!row.heldAt,
          })
        );
      })
      .flatMap((person) => authors.get(person) ?? [])
      .sort((a, b) => a.displayName.localeCompare(b.displayName));
  }
  private async read(viewerId: string, id: string) {
    await this.requireEnabled(viewerId);
    this.id(id);
    const row = await this.posts
      .findOne({ _id: id, deleted: { $ne: true }, ...ORIGINAL })
      .lean();
    const author = row ? await this.readable(viewerId, row) : null;
    if (!row || !author) throw postGone();
    return { row, author };
  }
  /**
   * `key` is the secret from a link-only post's link. Presenting the right one adds the viewer
   * to the post's readers, so everything else about the post (likes, comments, copying) works
   * for them without the key. A wrong key changes nothing and the read fails like any other.
   */
  async detail(userId: string, id: string, key?: string) {
    if (key && LINK_KEY.test(key)) {
      this.id(id);
      await this.posts.updateOne(
        { _id: id, linkKey: key, userId: { $ne: userId }, deleted: { $ne: true }, [`linkViewers.${LINK_VIEWERS_MAX - 1}`]: { $exists: false } },
        { $addToSet: { linkViewers: userId } },
      );
    }
    const { row, author } = await this.read(userId, id);
    return this.dto(row, author, userId, false);
  }
  /**
   * Sending a link-only post in a message lets the recipient read it. Only someone who can
   * already read it can pass it on, the same as forwarding its link. Nothing happens for any
   * other post.
   */
  async shareWith(senderId: string, id: string, recipientId: string): Promise<void> {
    const { row } = await this.read(senderId, id);
    if (!row.linkKey || row.userId === recipientId) return;
    await this.posts.updateOne(
      { _id: id, linkKey: row.linkKey, [`linkViewers.${LINK_VIEWERS_MAX - 1}`]: { $exists: false } },
      { $addToSet: { linkViewers: recipientId } },
    );
  }
  /**
   * The link preview for anyone, signed in or not (spec 017). The same live checks a stranger
   * would get from `readable()`: public audience, not deleted, not a repost, author access on.
   * Any failure is the same 404, so a preview never tells a private post from a missing one.
   */
  async publicPreview(id: string): Promise<PublicPostPreview> {
    const missing = () => new NotFoundException('Post not found.');
    if (!isValidObjectId(id)) throw missing();
    const row = await this.posts
      .findOne({ _id: id, audience: 'public', deleted: { $ne: true }, heldAt: { $exists: false }, ...ORIGINAL })
      .lean();
    if (!row || !(await this.enabled(row.userId))) throw missing();
    const author = await this.social.postAuthor(row.userId);
    if (!author) throw missing();
    const p = row.publication;
    const macros = p ? publicationMacros(p.items) : undefined;
    const [first] = await this.media.sign(row.media?.slice(0, 1));
    const photoUrl = first ? (first.kind === 'video' ? first.posterUrl : first.url) : undefined;
    return {
      id: String(row._id),
      title: row.title || p?.label || '',
      caption: row.caption.slice(0, 200),
      authorName: author.displayName,
      ...(p ? { label: p.label } : {}),
      ...(macros ? { macros } : {}),
      ...(photoUrl ? { photoUrl } : {}),
    };
  }
  /**
   * Spec 046: an account's newest public, live, original posts in the link preview's narrow form,
   * for a visitor's view of a portal. Nothing a member-only read would add.
   */
  async latestPublicPreviews(userId: string, limit = 2): Promise<PublicPostPreview[]> {
    if (!(await this.enabled(userId))) return [];
    const rows = await this.posts
      .find({ userId, audience: 'public', deleted: { $ne: true }, heldAt: { $exists: false }, ...ORIGINAL })
      .sort({ createdAt: -1 })
      .limit(limit)
      .select('_id')
      .lean();
    const out: PublicPostPreview[] = [];
    for (const row of rows) out.push(await this.publicPreview(String(row._id)));
    return out;
  }
  /** The owner's live posts, newest first, as id → title. Used for their Activity. */
  async ownTitles(userId: string, limit = 500): Promise<Map<string, string>> {
    const rows = await this.posts
      .find({ userId, deleted: { $ne: true }, ...ORIGINAL })
      .sort({ createdAt: -1 })
      .limit(limit)
      .select('title')
      .lean();
    return new Map(rows.map((row) => [String(row._id), row.title]));
  }
  /** Each feed has its own key, so one feed's cursor is never accepted by another. */
  private cursorKey(feed: Feed) {
    return createHash('sha256')
      .update(this.config.jwtSecret)
      .update(feed === 'wall' ? 'food-post-feed-cursor' : 'for-you-feed-cursor')
      .digest();
  }
  private cursor(value?: string, feed: Feed = 'wall') {
    if (!value) return undefined;
    try {
      const bytes = Buffer.from(value, 'base64url');
      const cipher = createDecipheriv(
        'aes-256-gcm',
        this.cursorKey(feed),
        bytes.subarray(0, 12),
      );
      cipher.setAuthTag(bytes.subarray(12, 28));
      const parsed = JSON.parse(
        Buffer.concat([
          cipher.update(bytes.subarray(28)),
          cipher.final(),
        ]).toString(),
      ) as { date: string; id: string };
      if (
        !isValidObjectId(parsed.id) ||
        typeof parsed.date !== 'string' ||
        !Number.isFinite(Date.parse(parsed.date))
      )
        throw new Error();
      return { date: new Date(parsed.date), id: new Types.ObjectId(parsed.id) };
    } catch {
      throw new BadRequestException('Invalid feed cursor.');
    }
  }
  private encode(
    row: { createdAt: Date; _id: Types.ObjectId },
    feed: Feed = 'wall',
  ) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.cursorKey(feed), iv);
    const encrypted = Buffer.concat([
      cipher.update(
        JSON.stringify({
          date: row.createdAt.toISOString(),
          id: String(row._id),
        }),
      ),
      cipher.final(),
    ]);
    return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString(
      'base64url',
    );
  }
  /**
   * Spec 045: pins one of a page's own posts to the top of its profile (or unpins it). One pin per
   * page: pinning another replaces it. 403 `PAGES_ONLY` for a person, 404 for a post not its own.
   */
  async setPinned(userId: string, postId: string, pinned: boolean): Promise<{ pinned: boolean }> {
    const author = await this.social.postAuthor(userId);
    if (!author?.isPage) throw new ForbiddenException({ code: 'PAGES_ONLY', message: 'Only a page can pin a post.' });
    if (!isValidObjectId(postId)) throw new NotFoundException('Post not found.');
    const row = await this.posts.findOne({ _id: postId, userId, deleted: { $ne: true }, repostOf: { $exists: false } }).select('_id').lean();
    if (!row) throw new NotFoundException('Post not found.');
    if (pinned) {
      await this.posts.updateMany({ userId, pinnedAt: { $exists: true }, _id: { $ne: row._id } }, { $unset: { pinnedAt: '' } });
      await this.posts.updateOne({ _id: row._id }, { $set: { pinnedAt: new Date() } });
    } else await this.posts.updateOne({ _id: row._id }, { $unset: { pinnedAt: '' } });
    return { pinned };
  }

  async list(userId: string, query: PostListDto): Promise<PostPage> {
    await this.requireEnabled(userId);
    const authors = query.authorId
      ? [query.authorId]
      : followingAuthors({
          self: userId,
          friends: await this.graph.wallAuthorIds(userId),
          followedPages: (await this.follows?.followedPageIds(userId)) ?? [],
        });
    let cursor = this.cursor(query.cursor);
    let scanned = 0;
    const visible: FoodPost[] = [];
    // A post and a repost of it can both be in range; a page shows it once.
    const shown = new Set<string>();
    // LP-156: each author's facts are read once for the whole page.
    const authorFacts: AuthorFactsCache = new Map();
    // Spec 045: a page's pinned post opens its profile, and is not repeated further down.
    let pinnedId: string | undefined;
    if (query.authorId && !query.cursor) {
      const pinned = await this.posts.findOne({ userId: query.authorId, pinnedAt: { $exists: true }, deleted: { $ne: true }, linkKey: { $exists: false } }).lean();
      const card = pinned && !(query.authorId === userId && query.preview !== 'normal' && pinned.audience !== 'public') ? await this.card(userId, pinned, shown, authorFacts) : null;
      if (card) {
        visible.push(card);
        shown.add(card.id);
        pinnedId = card.id;
      }
    }
    let last: (FoodPostRecord & { _id: Types.ObjectId }) | undefined;
    let visibleCursor: (FoodPostRecord & { _id: Types.ObjectId }) | undefined;
    while (scanned < 100) {
      const rows = await this.posts
        .find({
          deleted: { $ne: true },
          userId: { $in: authors },
          // LP-276: a link-only post (a plan or post sent in a chat) is only for the people it was
          // sent to: it is seen in that chat and its shared media, never in a feed or on a portal,
          // the author's own included (owner, 2026-12-08).
          linkKey: { $exists: false },
          ...(cursor
            ? {
                $or: [
                  { createdAt: { $lt: cursor.date } },
                  { createdAt: cursor.date, _id: { $lt: cursor.id } },
                ],
              }
            : {}),
        })
        .sort({ createdAt: -1, _id: -1 })
        .limit(25)
        .lean();
      const wanted = (row: PostRow) =>
        String(row._id) !== pinnedId &&
        !(
          query.authorId === userId &&
          query.preview !== 'normal' &&
          !(
            row.audience === 'public' ||
            (row.audience === 'friends' && query.preview === 'friend')
          )
        );
      // LP-156: each card is several queries; they are built a batch at a time, together, then
      // taken in order with the same rules (one card per post, ten a page).
      const page = await this.pageFacts(userId, rows.filter(wanted), shown, authorFacts);
      for (let start = 0; start < rows.length; start += CARD_BATCH) {
        const batch = rows.slice(start, start + CARD_BATCH);
        const cards = await Promise.all(batch.map((row) => (wanted(row) ? this.card(userId, row, shown, authorFacts, page) : Promise.resolve(null))));
        for (const [at, row] of batch.entries()) {
          scanned++;
          last = row;
          const card = cards[at];
          if (!card || shown.has(card.id)) continue;
          if (visible.length === 10)
            return { posts: visible, nextCursor: this.encode(visibleCursor!) };
          visible.push(card);
          shown.add(card.id);
          visibleCursor = row;
        }
      }
      if (rows.length < 25) return { posts: visible };
      cursor = this.cursor(this.encode(last!));
    }
    return {
      posts: visible,
      ...(last ? { nextCursor: this.encode(last) } : {}),
    };
  }
  /**
   * For You (spec 018): live, original, public posts from across Life Portal, newest first.
   * Only authors who opted in to being found (`discoverable`) appear, never the viewer, anyone
   * blocked either way or anyone the viewer muted. Every row still passes `readable()`, so
   * audience, blocks, author access, reports and deletion are checked now, not when posted.
   * Reposts are left out: the original is the candidate. A page holds at most
   * FOR_YOU_AUTHOR_CAP posts per author; extras are skipped (they stay on the profile).
   */
  async forYou(userId: string, query: ForYouDto): Promise<PostPage> {
    return this.scanPublic(userId, query.cursor, { perAuthor: FOR_YOU_AUTHOR_CAP });
  }

  /**
   * LP-38: public posts found by words and filters, newest first, from the same posts as For You
   * (discoverable authors, the same exclusions, every row through `readable()`). The words are
   * matched in the title, the caption and the published food and training names; what a post holds
   * (its type, diet tags, kcal, protein) is checked on the post as this viewer receives it.
   */
  async search(userId: string, query: PostSearchFilters & { cursor?: string }): Promise<PostPage> {
    const pattern = searchPattern(query.q);
    const words = pattern ? new RegExp(pattern, 'i') : undefined;
    const match = {
      ...(words
        ? {
            $or: [
              { title: words },
              { caption: words },
              { 'publication.label': words },
              { 'publication.items.name': words },
              { 'publication.items.brand': words },
              { 'training.label': words },
              { 'training.plan.name': words },
              { 'training.workout.name': words },
              { 'training.exercises.name': words },
            ],
          }
        : {}),
      ...(query.type === 'photo' ? { 'media.0': { $exists: true } } : {}),
      ...(query.type === 'training' ? { training: { $exists: true } } : {}),
      ...(query.type === 'meal' || query.type === 'recipe' || query.type === 'mealPlan' || query.diet || query.maxKcal !== undefined || query.minProteinG !== undefined
        ? { publication: { $exists: true } }
        : {}),
    };
    return this.scanPublic(userId, query.cursor, { match, keep: (post) => matchesPostFilters(post, query) });
  }

  /**
   * For You's scan, shared by Explore and search: live, public, original posts newest first, from
   * discoverable authors not excluded, each read with `readable()`. `match` narrows the query,
   * `keep` the posts read, `perAuthor` caps each author on a page.
   */
  private async scanPublic(
    userId: string,
    cursorValue: string | undefined,
    options: { match?: Record<string, unknown>; keep?: (post: FoodPost) => boolean; perAuthor?: number } = {},
  ): Promise<PostPage> {
    await this.forYouGate(userId);
    const { excluded, notInterested } = await this.forYouFilter(userId);
    const authorFacts: AuthorFactsCache = new Map();
    let cursor = this.cursor(cursorValue, 'forYou');
    let scanned = 0;
    const visible: FoodPost[] = [];
    const perAuthor = new Map<string, number>();
    let last: PostRow | undefined;
    let visibleCursor: PostRow | undefined;
    while (scanned < SCAN_LIMIT) {
      const rows: PostRow[] = await this.posts
        .find({
          audience: 'public',
          deleted: { $ne: true },
          ...ORIGINAL,
          userId: { $nin: excluded },
          ...(options.match ?? {}),
          // The page's position; beside the words' own $or (search) it goes under $and.
          ...(cursor
            ? options.match?.['$or']
              ? { $and: [{ $or: [{ createdAt: { $lt: cursor.date } }, { createdAt: cursor.date, _id: { $lt: cursor.id } }] }] }
              : {
                  $or: [
                    { createdAt: { $lt: cursor.date } },
                    { createdAt: cursor.date, _id: { $lt: cursor.id } },
                  ],
                }
            : {}),
        })
        .sort({ createdAt: -1, _id: -1 })
        .limit(SCAN_BATCH)
        .lean();
      const [discoverable, reportedIds] = await Promise.all([
        this.social.discoverableIds([...new Set(rows.map((row) => row.userId))]),
        this.reportedAmong(userId, rows.map((row) => String(row._id))),
      ]);
      this.primeAuthors(userId, rows.filter((row) => discoverable.has(row.userId)).map((row) => row.userId), authorFacts);
      // LP-156: who may read each row is decided together, then the rows are taken in order with
      // the same rules. Author facts once per author, the viewer's reports once per batch.
      const authors = await Promise.all(
        rows.map((row) => (discoverable.has(row.userId) && !notInterested.has(String(row._id)) ? this.readable(userId, row, authorFacts, reportedIds) : Promise.resolve(null))),
      );
      for (const [at, row] of rows.entries()) {
        scanned++;
        last = row;
        const author = authors[at];
        if (!author) continue;
        const count = perAuthor.get(row.userId) ?? 0;
        if (options.perAuthor !== undefined && count >= options.perAuthor) continue;
        if (visible.length === PAGE_SIZE && visibleCursor)
          return {
            posts: visible,
            nextCursor: this.encode(visibleCursor, 'forYou'),
          };
        const post = await this.dto(row, author, userId, true);
        if (options.keep && !options.keep(post)) continue;
        visible.push(post);
        perAuthor.set(row.userId, count + 1);
        visibleCursor = row;
      }
      if (rows.length < SCAN_BATCH || !last) return { posts: visible };
      cursor = { date: last.createdAt, id: last._id };
    }
    return {
      posts: visible,
      ...(last ? { nextCursor: this.encode(last, 'forYou') } : {}),
    };
  }
  // ------------------------------------------------------------------ For You helpers (#9)
  // The ranked feed (ForYouService) reuses exactly these checks, before scoring and again when a
  // page is served, so ranking can never widen who sees what.

  /** The features both For You orders need. */
  async forYouGate(userId: string) {
    await this.requireEnabled(userId);
    await this.access.require(userId, 'forYou');
  }

  /** Authors left out of the query (self, blocked either way, muted, hidden) and Not-interested posts. */
  async forYouFilter(userId: string) {
    const [graphHidden, feedback] = await Promise.all([
      this.graph.hiddenAuthorIds(userId),
      this.feedback.find({ userId }).select('kind targetId').lean(),
    ]);
    return {
      graphHidden: new Set(graphHidden),
      notInterested: new Set(feedback.filter((f) => f.kind === 'post').map((f) => f.targetId)),
      excluded: [userId, ...graphHidden, ...feedback.filter((f) => f.kind === 'author').map((f) => f.targetId)],
    };
  }

  /** The For You query for live, public, original posts, excluding `excluded` authors. */
  forYouQuery(excluded: string[]) {
    return { audience: 'public' as const, deleted: { $ne: true }, heldAt: { $exists: false }, ...ORIGINAL, userId: { $nin: excluded } };
  }

  /**
   * The rows that may appear in this viewer's For You now, in the given order: public, live,
   * original, a discoverable author not excluded, not Not-interested, not reported by the viewer,
   * and readable by the same rule as every other read: `readableAuthor()` once per author, and the
   * viewer's reports for all rows in one query.
   */
  async forYouEligible(
    userId: string,
    rows: PostRow[],
    filter?: Awaited<ReturnType<PostsService['forYouFilter']>>,
    /** LP-397: the viewer's reports among these rows, when the caller has just read them. */
    reports?: Set<string>,
  ): Promise<PostRow[]> {
    const { excluded, notInterested } = filter ?? (await this.forYouFilter(userId));
    const out = new Set(excluded);
    const candidates = rows.filter(
      (row) =>
        row.audience === 'public' &&
        !row.deleted &&
        !row.heldAt &&
        !row.repostOf &&
        !out.has(row.userId) &&
        !notInterested.has(String(row._id)),
    );
    if (!candidates.length) return [];
    const authorIds = [...new Set(candidates.map((row) => row.userId))];
    const [discoverable, reportedIds] = await Promise.all([
      this.social.discoverableIds(authorIds),
      reports ?? this.reportedAmong(userId, candidates.map((row) => String(row._id))),
    ]);
    // One read for every author's features (spec 041): with a hundred pages in the pool, asking
    // author by author made opening For You slow. Blocks and mutes are already in `excluded`,
    // and every card still passes the full `readable()` check when it is served.
    const access = await this.access.forUsers(authorIds.filter((authorId) => discoverable.has(authorId)));
    const authorOk = (authorId: string) => {
      const features = access.get(authorId);
      return !!features && features.social && features.nutrition && features.foodPosts;
    };
    return candidates.filter((row) => authorOk(row.userId) && !reportedIds.has(String(row._id)));
  }

  /**
   * A For You card: the full `readable()` check again, then the feed teaser. LP-156: a page's
   * cards share one request's author facts (a `Map` the caller makes per request), and
   * `reportedIds` when the rows were just read through `forYouEligible()`, which left out the
   * viewer's reports.
   */
  async forYouCards(userId: string, rows: PostRow[], cache: AuthorFactsCache): Promise<Map<string, FoodPost>> {
    this.primeAuthors(userId, rows.map((row) => row.userId), cache);
    const noneReported = new Set<string>();
    const cards = await Promise.all(rows.map((row) => this.forYouCard(userId, row, cache, noneReported)));
    return new Map(cards.flatMap((card) => (card ? [[card.id, card] as const] : [])));
  }
  async forYouCard(userId: string, row: PostRow, cache?: AuthorFactsCache, reportedIds?: Set<string>): Promise<FoodPost | null> {
    const author = await this.readable(userId, row, cache, reportedIds);
    return author ? this.dto(row, author, userId, true) : null;
  }
  /**
   * LP-373: what a batch of feed rows shares: the originals of its reposts, the viewer's reports
   * among all of them, and their authors' facts. Three rounds at most, however many rows.
   */
  private async pageFacts(viewerId: string, rows: PostRow[], shown: Set<string>, cache: AuthorFactsCache): Promise<PageFacts> {
    const originalIds = [...new Set(rows.flatMap((row) => (row.repostOf && !shown.has(row.repostOf) && isValidObjectId(row.repostOf) ? [row.repostOf] : [])))];
    const [originals, reported] = await Promise.all([
      originalIds.length
        ? this.posts.find({ _id: { $in: originalIds }, deleted: { $ne: true }, ...ORIGINAL }).lean<PostRow[]>()
        : ([] as PostRow[]),
      this.reportedAmong(viewerId, [...rows.map((row) => String(row._id)), ...originalIds]),
    ]);
    this.primeAuthors(viewerId, [...rows, ...originals].map((row) => row.userId), cache);
    return { originals: new Map(originals.map((row) => [String(row._id), row])), reported };
  }
  /**
   * One feed card. A repost must pass the audience check for its reposter *and* the original for
   * its author, both now: the original's audience, blocks and deletion always win.
   */
  private async card(
    viewerId: string,
    row: PostRow,
    shown: Set<string>,
    cache?: AuthorFactsCache,
    page?: PageFacts,
  ): Promise<FoodPost | null> {
    if (!row.repostOf) {
      if (shown.has(String(row._id))) return null;
      const author = await this.readable(viewerId, row, cache, page?.reported);
      return author ? this.dto(row, author, viewerId, true) : null;
    }
    if (shown.has(row.repostOf)) return null;
    const by = await this.readable(viewerId, row, cache, page?.reported);
    if (!by) return null;
    const original = page
      ? (page.originals.get(row.repostOf) ?? null)
      : isValidObjectId(row.repostOf)
        ? await this.posts
            .findOne({ _id: row.repostOf, deleted: { $ne: true }, ...ORIGINAL })
            .lean()
        : null;
    const author = original ? await this.readable(viewerId, original, cache, page?.reported) : null;
    if (!original || !author) return null;
    return {
      ...(await this.dto(original, author, viewerId, true)),
      repost: {
        id: String(row._id),
        by,
        isMine: row.userId === viewerId,
        createdAt: row.createdAt.toISOString(),
      },
    };
  }
  /**
   * Reposts a post the member can read. Returns the original, and whether this call created the
   * repost (a repeat is a no-op, so only the first one notifies).
   */
  async repost(userId: string, id: string): Promise<{ post: FoodPost; created: boolean }> {
    const { row, author } = await this.read(userId, id);
    if (!canRepost({ own: row.userId === userId, audience: row.audience }))
      throw new BadRequestException(
        row.userId === userId
          ? 'You can’t repost your own post.'
          : 'Private posts can’t be reposted.',
      );
    await this.social.own(userId);
    let created = false;
    try {
      const result = await this.posts.updateOne(
        { userId, requestId: repostRequest(id) },
        {
          $setOnInsert: {
            userId,
            requestId: repostRequest(id),
            repostOf: id,
            title: '',
            caption: '',
            audience: row.audience,
            version: 1,
          },
        },
        { upsert: true },
      );
      created = !!result.upsertedCount;
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
    }
    return { post: await this.dto(row, author, userId, false), created };
  }
  /** Takes a repost back. A repost holds no content, likes or comments, so it is deleted. */
  async unrepost(userId: string, id: string) {
    await this.requireEnabled(userId);
    this.id(id);
    await this.posts.deleteOne({ userId, requestId: repostRequest(id) });
  }
  /** The reposts of these posts, for a count or a list that reads other collections with them (LP-397). */
  repostsOf(ids: readonly string[]): { coll: string; match: Record<string, unknown> } {
    return { coll: this.posts.collection.name, match: { repostOf: { $in: ids } } };
  }
  /** LP-536: the copies of these posts' training, for the same read; nothing without Training. */
  trainingCopiesOf(ids: readonly string[]) {
    return this.trainingPublications?.copiesOfPosts(ids);
  }
  async updateAudience(
    userId: string,
    id: string,
    audience: FoodPost['audience'],
  ) {
    await this.requireEnabled(userId);
    await this.refuseFriendsAudienceForPages(userId, audience);
    this.id(id);
    const result = await this.posts.updateOne(
      { _id: id, userId, deleted: { $ne: true }, ...ORIGINAL },
      // Choosing an audience ends link-only sharing: the link stops working for everyone.
      { $set: { audience }, $unset: { linkKey: '', linkViewers: '' } },
    );
    if (!result.matchedCount) throw new NotFoundException('Post not found.');
    await this.moderation?.onVisible(id);
    return { audience };
  }
  async update(userId: string, id: string, dto: UpdatePostDto) {
    await this.requireEnabled(userId);
    await this.refuseFriendsAudienceForPages(userId, dto.audience);
    this.id(id);
    if (!dto.title.trim() && !dto.caption.trim()) {
      const row = await this.posts
        .findOne({ _id: id, userId, deleted: { $ne: true }, ...ORIGINAL })
        .select('publication media training')
        .lean();
      if (row && !row.publication && !row.media?.length && !row.training)
        throw new BadRequestException('A post without food or photos needs some text.');
    }
    const changed = await this.posts.updateOne(
      { _id: id, userId, deleted: { $ne: true }, ...ORIGINAL },
      {
        $set: {
          title: dto.title.trim(),
          caption: dto.caption.trim(),
          audience: dto.audience,
          // Spec 036: the copy permission. Copies already made are the copiers' own and stay.
          ...(dto.allowCopy !== undefined ? { allowCopy: dto.allowCopy } : {}),
        },
        // A link-only post stays one only while it stays private.
        ...(dto.audience !== 'private' ? { $unset: { linkKey: '', linkViewers: '' } } : {}),
      },
    );
    if (!changed.matchedCount) throw new NotFoundException('Post not found.');
    await this.moderation?.onVisible(id);
    return this.detail(userId, id);
  }
  async remove(userId: string, id: string) {
    await this.requireEnabled(userId);
    this.id(id);
    const before = await this.posts.findOne({ _id: id, userId, ...ORIGINAL }).lean();
    if (
      !(
        await this.posts.updateOne(
          { _id: id, userId, ...ORIGINAL },
          {
            $set: { deleted: true, title: 'Removed post', caption: '' },
            $unset: { publication: '', media: '', training: '', trainingHash: '', allowCopy: '' },
          },
        )
      ).matchedCount
    )
      throw new NotFoundException('Post not found.');
    void this.media.removeForPost(id);
    if (before?.training) void this.trainingPublications?.removePhotos(before.training);
    return { success: true };
  }
  async importPreview(userId: string, id: string) {
    const { row } = await this.read(userId, id);
    if (row.userId === userId)
      throw new BadRequestException('These foods are already yours.');
    if (!row.publication)
      throw new BadRequestException('This post has no foods to save.');
    return this.nutrition.importPreview(userId, id, row.publication);
  }
  async import(userId: string, id: string, dto: ImportPostDto) {
    const { row, author } = await this.read(userId, id);
    if (row.userId === userId)
      throw new BadRequestException('These foods are already yours.');
    if (!row.publication)
      throw new BadRequestException('This post has no foods to save.');
    return this.nutrition.import(
      userId,
      id,
      author.displayName,
      row.publication,
      dto.itemKeys,
      dto.duplicatePolicy,
      dto.saveAsMeal,
      dto.mealName?.trim() || row.title || row.publication.label,
      dto.savePlan === true,
      row.userId,
    );
  }
  /**
   * Spec 036: the checks every copy passes, at the time of the copy. The viewer can read the post
   * now (`read()`: audience, friendship, blocks, reports, deletion); it is not their own; it still
   * carries a Training attachment its author may share; copying is allowed; and the viewer has
   * Training. A refusal creates nothing.
   */
  private async copyable(userId: string, id: string) {
    const { row, author } = await this.read(userId, id);
    if (row.userId === userId)
      throw new BadRequestException('This is already yours.');
    if (!row.training || !(await this.trainingOn(row.userId)))
      throw new BadRequestException('This post has nothing from Training to copy.');
    if (row.allowCopy === false)
      throw new ForbiddenException({ code: 'COPY_OFF', message: 'The author turned copying off for this post.' });
    await this.requireTrainingPosts(userId);
    return { row, author, training: row.training };
  }
  async trainingCopyPreview(userId: string, id: string) {
    const { row, training } = await this.copyable(userId, id);
    return this.training.copyPreview(userId, id, row.userId, training);
  }
  async trainingCopy(userId: string, id: string, dto: TrainingCopyDto) {
    const { row, author, training } = await this.copyable(userId, id);
    return this.training.copy(userId, { id, authorId: row.userId, authorName: author.displayName }, training, dto);
  }
  /**
   * "Not interested" (`post`) or "Hide this author from For You" (`author`), and their undo.
   * Only for another member's post the viewer can read now; it never changes who can read what,
   * only what For You offers. Repeats are no-ops; undo deletes the row.
   */
  async feedFeedback(
    userId: string,
    id: string,
    kind: FeedFeedbackKind,
    on: boolean,
  ): Promise<{ success: true }> {
    await this.access.require(userId, 'forYou');
    const { row } = await this.read(userId, id);
    if (row.userId === userId)
      throw new BadRequestException('This is your own post.');
    const targetId = kind === 'post' ? id : row.userId;
    if (!on) {
      await this.feedback.deleteOne({ userId, kind, targetId });
      return { success: true };
    }
    try {
      await this.feedback.updateOne(
        { userId, kind, targetId },
        { $setOnInsert: { userId, kind, targetId } },
        { upsert: true },
      );
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
    }
    return { success: true };
  }
  async report(userId: string, id: string, dto: ReportPostDto) {
    await this.requireEnabled(userId);
    this.id(id);
    if (await this.reports.exists({ userId, postId: id }))
      return { success: true };
    let authorId: string;
    try {
      authorId = (await this.read(userId, id)).row.userId;
    } catch (error) {
      // Another identical report may have hidden the post between exists() and read().
      if (
        error instanceof NotFoundException &&
        (await this.reports.exists({ userId, postId: id }))
      )
        return { success: true };
      throw error;
    }
    if (authorId === userId)
      throw new BadRequestException('You can edit or delete your own post.');
    try {
      await this.reports.updateOne(
        { userId, postId: id },
        { $setOnInsert: { userId, postId: id, reason: dto.reason } },
        { upsert: true },
      );
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
    }
    await this.moderation?.onReport(id);
    return { success: true };
  }
  async reportQueue(userId: string): Promise<PostReport[]> {
    this.access.requireDeveloper(userId);
    const rows = await this.reports
      .find({ resolvedAt: { $exists: false } })
      .sort({ createdAt: -1 })
      .limit(100)
      .lean();
    return rows.map((r) => ({
      id: String(r._id),
      postId: r.postId,
      reporterId: r.userId,
      reason: r.reason,
      createdAt: r.createdAt.toISOString(),
    }));
  }
  async moderate(userId: string, reportId: string) {
    this.access.requireDeveloper(userId);
    this.id(reportId);
    const report = await this.reports.findById(reportId).lean();
    if (!report) throw new NotFoundException('Report not found.');
    const before = await this.posts.findOne({ _id: report.postId }).lean();
    await this.posts.updateOne(
      { _id: report.postId },
      {
        $set: { deleted: true, title: 'Removed post', caption: '' },
        $unset: { publication: '', media: '', training: '', trainingHash: '', allowCopy: '' },
      },
    );
    void this.media.removeForPost(report.postId);
    if (before?.training) void this.trainingPublications?.removePhotos(before.training);
    await this.reports.updateMany(
      { postId: report.postId },
      { $set: { resolvedAt: new Date() } },
    );
    return { success: true };
  }
}
