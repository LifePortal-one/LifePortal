import { CONFIG, type AppConfig } from '../config/configuration';
import { BadRequestException, Inject, Injectable, Optional } from '@nestjs/common';
import { SocialService } from '../social/social.module';
import { InjectModel } from '@nestjs/mongoose';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { Model, type PipelineStage, Types } from 'mongoose';
import type { FeedPreferences, FoodPost, ForYouReason, PostPage } from '@life-portal/shared-types';
import {
  FOR_YOU_CONFIG,
  forYouReasonText,
  unseenFirst,
  interestForTopic,
  interestTopicIds,
  interestsProblem,
  knownInterests,
  postTopics,
  rankForYou,
  signalSince,
  type RankCandidate,
  type RankedEntry,
  type ViewerInteraction,
} from '@life-portal/shared-domain';
import { AccessService } from '../access/access.module';
import { PostCommentRecord, PostLikeRecord } from './post-engagement.service';
import { KeptPool } from './kept-pool';
import { PostsService } from './posts.service';
import { FeedPreferencesRecord, FoodPostRecord, ForYouSessionRecord } from './posts.schemas';
import type { ForYouDto } from './posts.dto';

type PostRow = FoodPostRecord & { _id: Types.ObjectId };
const ORIGINAL = { repostOf: { $exists: false } };
/** A ranked session lasts this long; its rows are deleted by Mongo's TTL monitor after. */
export const FOR_YOU_SESSION_MS = 30 * 60_000;
/** Newest eligible posts read for one session, before the 300 the ranking keeps. */
const POOL_SCAN = 400;
/** How many served posts are remembered per viewer, to keep them out of the lead on a refresh. */
const SEEN_KEPT = 600;
/** People's posts from the last week that are always candidates, however many pages posted since. */
const PEOPLE_SCAN = 100;
/** LP-373: all that eligibility, topics and ranking read of a post: not its photos, items or plan. */
const RANKING_FIELDS =
  'userId audience deleted heldAt repostOf createdAt caption publication.kind publication.items.amount publication.items.unit '
  + ['energyKcal', 'proteinMg', 'carbMg', 'fatMg', 'sugarMg', 'fibreMg'].map((fact) => `publication.items.${fact}Per100`).join(' ');
/**
 * How many more the pool kept for everyone has, for the authors one viewer leaves out of it. Past
 * it that viewer's own rows are read.
 */
const POOL_MARGIN = 200;
const PEOPLE_MARGIN = 100;
/** At most this many of each kind of the viewer's own interactions are read. */
const SIGNAL_LIMIT = 500;

/** A post For You can rank, with its topics worked out once. */
type PoolRow = PostRow & { topicIds: string[] };

const withTopics = (row: PostRow): PoolRow => ({ ...row, topicIds: postTopics({ caption: row.caption, publication: row.publication }).map((topic) => topic.id) });

/** From #10: chosen interests as post topics, and the "Reset recommendations" time. */
export interface ForYouPreferences {
  interestTopicIds?: string[];
  resetAt?: string;
}

/**
 * Ranked For You (#9), behind `forYouRanking`. Without the flag, `GET /posts/for-you` is the
 * unchanged newest-first feed in `PostsService.forYou`.
 *
 * A first page builds a session: the newest eligible public posts (the same exclusions as the
 * plain feed, applied before scoring), the viewer's own likes, comments and reposts from the last
 * 90 days, and each candidate's engaged-member count, ranked by the pure `rankForYou`. Only the
 * order and reason codes are stored (`for_you_sessions`, 30 minutes). Later pages walk that order
 * and re-check every post now, so a post deleted, made private, blocked, reported or marked Not
 * interested mid-session simply drops out, and nothing repeats or is skipped.
 */
@Injectable()
export class ForYouService {
  constructor(
    @InjectModel(FoodPostRecord.name) private readonly posts: Model<FoodPostRecord>,
    @InjectModel(PostLikeRecord.name) private readonly likes: Model<PostLikeRecord>,
    @InjectModel(PostCommentRecord.name) private readonly comments: Model<PostCommentRecord>,
    @InjectModel(ForYouSessionRecord.name) private readonly sessions: Model<ForYouSessionRecord>,
    @InjectModel(FeedPreferencesRecord.name) private readonly prefs: Model<FeedPreferencesRecord>,
    private readonly feed: PostsService,
    private readonly access: AccessService,
    @Inject(CONFIG) private readonly config: AppConfig,
    @Optional() private readonly social?: SocialService,
  ) {}

  async page(userId: string, query: ForYouDto, now = new Date()): Promise<PostPage> {
    const { access } = await this.access.forUser(userId);
    if (!access.forYouRanking) return this.feed.forYou(userId, query);
    await this.feed.forYouGate(userId);
    if (!query.cursor) {
      const { session, ...known } = await this.build(userId, now);
      const { page, served } = await this.serve(userId, session, 0, known);
      // LP-397: saved once, with how far the first page got, where it was saved and then changed.
      await this.save({ ...session, served });
      return page;
    }
    const cursor = this.decode(query.cursor);
    const session = await this.sessions.findOne({ userId, seed: cursor.seed }).lean();
    if (!session || session.expiresAt.getTime() <= now.getTime()) return { posts: [], expired: true };
    const { page, served } = await this.serve(userId, session, cursor.offset);
    // Remember how far they got, for the next refresh.
    await this.sessions.updateOne({ userId, seed: session.seed }, { $max: { served } });
    return page;
  }

  /** Chosen interests (#10) as post topics, and the reset time, for ranking. */
  async preferences(userId: string): Promise<ForYouPreferences & { interests: string[] }> {
    const row = await this.prefs.findOne({ userId }).lean();
    const interests = knownInterests(row?.interests);
    return {
      interests,
      interestTopicIds: interestTopicIds(interests),
      ...(row?.recommendationsResetAt ? { resetAt: row.recommendationsResetAt.toISOString() } : {}),
    };
  }

  // ------------------------------------------------------------------ preferences API (#10)

  async getPreferences(userId: string): Promise<FeedPreferences> {
    await this.feed.forYouGate(userId);
    return this.toPreferences(await this.prefs.findOne({ userId }).lean());
  }

  /** Replaces the chosen interests; `[]` clears them. Unknown ids are refused, not dropped. */
  async setInterests(userId: string, interests: string[]): Promise<FeedPreferences> {
    await this.feed.forYouGate(userId);
    const problem = interestsProblem(interests);
    if (problem) throw new BadRequestException(problem);
    await this.prefs.updateOne({ userId }, { $set: { interests: knownInterests(interests) } }, { upsert: true });
    return this.toPreferences(await this.prefs.findOne({ userId }).lean());
  }

  /** "Reset recommendations": For You ignores the viewer's earlier likes, comments and reposts. */
  async resetRecommendations(userId: string, now = new Date()): Promise<FeedPreferences> {
    await this.feed.forYouGate(userId);
    await this.prefs.updateOne({ userId }, { $set: { recommendationsResetAt: now } }, { upsert: true });
    // The current order was built from what was just reset; the next first page starts fresh.
    await this.sessions.deleteMany({ userId });
    return this.toPreferences(await this.prefs.findOne({ userId }).lean());
  }

  private toPreferences(row: { interests?: string[]; recommendationsResetAt?: Date } | null): FeedPreferences {
    return {
      interests: knownInterests(row?.interests),
      ...(row?.recommendationsResetAt ? { recommendationsResetAt: row.recommendationsResetAt.toISOString() } : {}),
    };
  }

  private async build(userId: string, now: Date) {
    // LP-373: what does not depend on each other is read together, and the pool only as far as the
    // ranking looks at it: the ten posts shown are read whole when they are served.
    const [filter, pages, preferences, previous] = await Promise.all([
      this.feed.forYouFilter(userId),
      this.social?.allPageIds() ?? [],
      this.preferences(userId),
      this.sessions.findOne({ userId }).select('entries served seen').lean(),
    ]);
    // Spec 041: pages publish on a schedule and would push people's posts out of the newest
    // rows, so people's recent posts are read on their own and always belong to the pool.
    const pageIds = new Set(pages);
    const merged = await this.pool(filter.excluded, pageIds, now);
    const reported = await this.feed.reportedAmong(userId, merged.map((row) => String(row._id)));
    const eligible = new Set((await this.feed.forYouEligible(userId, merged, filter, reported)).map((row) => String(row._id)));
    const pool = merged.filter((row) => eligible.has(String(row._id))).slice(0, FOR_YOU_CONFIG.sessionSize);
    const [interactions, engaged] = await Promise.all([
      this.interactions(userId, signalSince(now.toISOString(), preferences.resetAt), merged),
      this.engagedMembers(pool, userId, filter.graphHidden),
    ]);
    const candidates: RankCandidate[] = pool.map((row) => ({
      id: String(row._id),
      authorId: row.userId,
      createdAt: row.createdAt.toISOString(),
      topicIds: row.topicIds,
      engagedMembers: engaged.get(String(row._id)) ?? 0,
      fromPerson: !pageIds.has(row.userId),
    }));
    const seed = randomBytes(12).toString('base64url');
    const ranking = rankForYou({
      viewerId: userId,
      candidates,
      interactions,
      interestTopicIds: preferences.interestTopicIds,
      resetAt: preferences.resetAt,
      now: now.toISOString(),
      seed,
    });
    // A refresh leads with what this viewer has not been shown; what they have seen follows, in
    // the same order, so the feed never runs dry.
    const seen = [
      ...(previous?.seen ?? []),
      ...(previous?.entries ?? []).slice(0, previous?.served ?? 0).map((entry) => entry.postId),
    ].slice(-SEEN_KEPT);
    const session = {
      userId,
      seed,
      mode: ranking.mode,
      entries: unseenFirst(ranking.entries, seen),
      served: 0,
      seen,
      expiresAt: new Date(now.getTime() + FOR_YOU_SESSION_MS),
    };
    return { session, filter, interests: preferences.interests, reported };
  }

  /**
   * One row per viewer: a new first page replaces the last session, in one step. Deleting and then
   * inserting let two first pages at once (the feed and a pull to refresh) both insert, and the
   * second hit the unique index: a 500 seen in production.
   */
  private async save(session: { userId: string; seed: string; entries: RankedEntry[]; served: number; [field: string]: unknown }): Promise<void> {
    const { userId } = session;
    try {
      await this.sessions.replaceOne({ userId }, session, { upsert: true });
    } catch (error) {
      // Two upserts can still race to insert; the loser replaces the winner's row instead.
      if ((error as { code?: number }).code !== 11000) throw error;
      await this.sessions.replaceOne({ userId }, session);
    }
  }

  private readonly kept = new KeptPool<{ rows: PoolRow[]; people: PoolRow[] }>();

  /**
   * The posts one viewer's session is ranked from, newest first, without the authors in
   * `excluded`: people's from the last week first, then the newest of everybody's. Taken from the
   * pool kept for everyone (`kept-pool.ts`), which has a margin for what a viewer leaves out; one
   * who leaves out more than that gets their own read, so the answer is always the same.
   */
  private async pool(excluded: string[], pageIds: ReadonlySet<string>, now: Date): Promise<PoolRow[]> {
    const shared = await this.kept.get(() => this.readPool([], pageIds, now, POOL_SCAN + POOL_MARGIN, PEOPLE_SCAN + PEOPLE_MARGIN));
    const out = new Set(excluded);
    const rows = shared.rows.filter((row) => !out.has(row.userId));
    const people = shared.people.filter((row) => !out.has(row.userId));
    const enough =
      (rows.length >= POOL_SCAN || shared.rows.length < POOL_SCAN + POOL_MARGIN) &&
      (people.length >= PEOPLE_SCAN || shared.people.length < PEOPLE_SCAN + PEOPLE_MARGIN);
    const own = enough ? { rows: rows.slice(0, POOL_SCAN), people: people.slice(0, PEOPLE_SCAN) } : await this.readPool(excluded, pageIds, now, POOL_SCAN, PEOPLE_SCAN);
    const known = new Set(own.people.map((row) => String(row._id)));
    return [...own.people, ...own.rows.filter((row) => !known.has(String(row._id)))];
  }

  private async readPool(excluded: string[], pageIds: ReadonlySet<string>, now: Date, limit: number, peopleLimit: number) {
    const newest = (query: Record<string, unknown>, count: number) =>
      this.posts.find(query).sort({ createdAt: -1, _id: -1 }).limit(count).batchSize(count).select(RANKING_FIELDS).lean<PostRow[]>();
    const [rows, people] = await Promise.all([
      newest(this.feed.forYouQuery(excluded), limit),
      pageIds.size
        ? newest(
            {
              ...this.feed.forYouQuery([...excluded, ...pageIds]),
              createdAt: { $gte: new Date(now.getTime() - FOR_YOU_CONFIG.peopleFirstHours * 60 * 60 * 1000) },
            },
            peopleLimit,
          )
        : ([] as PostRow[]),
    ]);
    return { rows: rows.map(withTopics), people: people.map(withTopics) };
  }

  /**
   * The viewer's own likes, comments and reposts since `since`, each with the post's author and
   * topics. Interactions with posts now deleted are dropped. Never imports, food logs or health.
   * `known`: posts already read for ranking, so only the others are looked up (LP-397).
   */
  async interactions(userId: string, since: string, known: readonly PoolRow[] = []): Promise<ViewerInteraction[]> {
    const after = { $gte: new Date(since) };
    const part = (kind: ViewerInteraction['kind'], match: Record<string, unknown>, postId: string): PipelineStage.FacetPipelineStage[] => [
      { $match: match },
      { $sort: { createdAt: -1 } },
      { $limit: SIGNAL_LIMIT },
      { $project: { _id: 0, kind: { $literal: kind }, postId, at: '$createdAt' } },
    ];
    const raw = await this.likes.aggregate<{ postId: string; at: Date; kind: ViewerInteraction['kind'] }>([
      ...part('like', { userId, createdAt: after }, '$postId'),
      { $unionWith: { coll: this.comments.collection.name, pipeline: part('comment', { userId, deleted: { $ne: true }, createdAt: after }, '$postId') } },
      {
        $unionWith: {
          coll: this.posts.collection.name,
          pipeline: part('repost', { userId, repostOf: { $exists: true }, deleted: { $ne: true }, createdAt: after }, '$repostOf'),
        },
      },
    ]);
    const byId = new Map(known.map((row) => [String(row._id), { authorId: row.userId, topicIds: row.topicIds }]));
    const ids = [...new Set(raw.map((item) => item.postId))].filter((id) => !byId.has(id) && Types.ObjectId.isValid(id));
    const targets: PostRow[] = ids.length
      ? await this.posts
          .find({ _id: { $in: ids }, deleted: { $ne: true }, ...ORIGINAL })
          .select(RANKING_FIELDS)
          .lean<PostRow[]>()
      : [];
    for (const row of targets) byId.set(String(row._id), { authorId: row.userId, topicIds: withTopics(row).topicIds });
    return raw.flatMap((item) => {
      const target = byId.get(item.postId);
      return target ? [{ postId: item.postId, kind: item.kind, at: item.at.toISOString(), ...target }] : [];
    });
  }

  /**
   * Distinct members other than the author and the viewer who liked, commented on or reposted
   * each post; members the viewer blocked or muted don't count. Each member counts once per post.
   */
  async engagedMembers(rows: PostRow[], viewerId: string, hidden: ReadonlySet<string>): Promise<Map<string, number>> {
    const ids = rows.map((row) => String(row._id));
    if (!ids.length) return new Map();
    // LP-373: counted in the database. Reading every like on every candidate grew with both. The
    // author is taken out here, since each post has its own.
    const someone = { $nin: [viewerId, ...hidden] };
    const authors = [...new Set(rows.map((row) => row.userId))];
    const authorOf = new Map(rows.map((row) => [String(row._id), row.userId]));
    const counted = await this.likes.aggregate<{ _id: string; members: number; authors: string[] }>([
      { $match: { postId: { $in: ids }, userId: someone } },
      { $project: { _id: 0, postId: 1, userId: 1 } },
      {
        $unionWith: {
          coll: this.comments.collection.name,
          pipeline: [{ $match: { postId: { $in: ids }, deleted: { $ne: true }, userId: someone } }, { $project: { _id: 0, postId: 1, userId: 1 } }],
        },
      },
      {
        $unionWith: {
          coll: this.posts.collection.name,
          pipeline: [
            { $match: { repostOf: { $in: ids }, deleted: { $ne: true }, userId: someone } },
            { $project: { _id: 0, postId: '$repostOf', userId: 1 } },
          ],
        },
      },
      { $group: { _id: { postId: '$postId', userId: '$userId' } } },
      {
        $group: {
          _id: '$_id.postId',
          members: { $sum: 1 },
          authors: { $push: { $cond: [{ $in: ['$_id.userId', authors] }, '$_id.userId', '$$REMOVE'] } },
        },
      },
    ]);
    return new Map(counted.map((row) => [row._id, row.members - (row.authors.includes(authorOf.get(row._id) ?? '') ? 1 : 0)]));
  }

  private async serve(
    userId: string,
    session: { seed: string; entries: RankedEntry[] },
    offset: number,
    /** LP-373: what building the session just read, so a first page does not read it again. */
    known?: { filter: Awaited<ReturnType<PostsService['forYouFilter']>>; interests: string[]; reported: Set<string> },
  ): Promise<{ page: PostPage; served: number }> {
    const pageSize = FOR_YOU_CONFIG.pageSize;
    const posts: FoodPost[] = [];
    const [filter, interests] = known
      ? [known.filter, known.interests]
      : await Promise.all([this.feed.forYouFilter(userId), this.preferences(userId).then((found) => found.interests)]);
    let index = offset;
    // LP-156: one read of each author's facts for the whole page.
    const authorFacts: NonNullable<Parameters<PostsService['forYouCard']>[2]> = new Map();
    while (posts.length < pageSize && index < session.entries.length) {
      const chunk = session.entries.slice(index, index + pageSize * 2);
      const rows: PostRow[] = await this.posts
        .find({ _id: { $in: chunk.map((entry) => entry.postId) }, deleted: { $ne: true }, ...ORIGINAL })
        .lean();
      const eligible = await this.feed.forYouEligible(userId, rows, filter, known?.reported);
      // LP-156: built together, then taken in the ranked order. `forYouEligible` just left out the
      // viewer's reports: no second query per card.
      const cards = await this.feed.forYouCards(userId, eligible, authorFacts);
      for (const entry of chunk) {
        index += 1;
        const card = cards.get(entry.postId);
        if (!card) continue;
        posts.push({ ...card, reasons: this.reasons(entry, card, interests) });
        if (posts.length === pageSize) break;
      }
    }
    return {
      page: { posts, ...(index < session.entries.length ? { nextCursor: this.encode({ seed: session.seed, offset: index }) } : {}) },
      served: index,
    };
  }

  private reasons(entry: RankedEntry, card: FoodPost, interests: string[]): ForYouReason[] {
    return entry.reasons.flatMap((reason) => {
      // An interest reason names the interest ("Baking"), not the hashtag that matched it.
      const interest = reason.code === 'interest' && reason.topicId ? interestForTopic(interests, reason.topicId) : undefined;
      const text = forYouReasonText(reason, {
        topicLabel: interest?.label ?? card.topics.find((topic) => topic.id === reason.topicId)?.label,
        authorName: card.author.displayName,
      });
      return text ? [{ code: reason.code, ...(reason.topicId ? { topicId: reason.topicId } : {}), text }] : [];
    });
  }

  private key() {
    return createHash('sha256').update(this.config.jwtSecret).update('for-you-ranked-cursor').digest();
  }

  private encode(cursor: { seed: string; offset: number }) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.key(), iv);
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(cursor)), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64url');
  }

  private decode(value: string): { seed: string; offset: number } {
    try {
      const bytes = Buffer.from(value, 'base64url');
      const decipher = createDecipheriv('aes-256-gcm', this.key(), bytes.subarray(0, 12));
      decipher.setAuthTag(bytes.subarray(12, 28));
      const parsed = JSON.parse(
        Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString(),
      ) as { seed: unknown; offset: unknown };
      if (typeof parsed.seed !== 'string' || !Number.isInteger(parsed.offset) || (parsed.offset as number) < 0) {
        throw new Error();
      }
      return { seed: parsed.seed, offset: parsed.offset as number };
    } catch {
      throw new BadRequestException('Invalid feed cursor.');
    }
  }
}
