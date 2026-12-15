import { perRequest, perRequestCopy } from '../common/request-memo';
import {
  Body,
  CallHandler,
  ConflictException,
  Controller,
  Inject,
  Optional,
  ServiceUnavailableException,
  UnprocessableEntityException,
  Delete,
  ExecutionContext,
  Get,
  Injectable,
  Module,
  NestInterceptor,
  NotFoundException,
  OnModuleInit,
  Param,
  Put,
  Query,
  UseInterceptors,
  UnauthorizedException,
} from '@nestjs/common';
import {
  InjectModel,
  MongooseModule,
  Prop,
  Schema,
  SchemaFactory,
} from '@nestjs/mongoose';
import { Model, isValidObjectId } from 'mongoose';
import { imageHoldCategories } from '@life-portal/shared-domain';
import { IMAGE_CHECKER, type ImageChecker } from '../moderation/image-checker';
import { KnownMatchesService } from '../moderation/known-matches';
import {
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf, IsOptional } from 'class-validator';
import { Type } from 'class-transformer';
import type { Response } from 'express';
import {
  CONNECTION_ACTIONS,
  type ConnectionAction,
  type ConnectionList,
  type PeoplePage,
  type PublicPortal,
  type SocialPerson,
  type SocialAvatarUpdate,
  PORTAL_WALLPAPERS,
  type PortalWallpaper,
  type PortalWallpaperPreset,
  type SocialProfile as ProfileDto,
  type SocialProfileUpdate,
} from '@life-portal/shared-types';
import { toDay, relationshipFor } from '@life-portal/shared-domain';
import { AccessService, RequireModule } from '../access/access.module';
import { CurrentUser } from '../auth/current-user.decorator';
import { User, UserSchema } from '../auth/schemas/user.schema';
import { baseSchemaOptions } from '../common/mongoose';
import { Today } from '../common/today';
import { FollowsService } from '../follows/follows.module';
import { SocialGraphService } from '../social-graph/social-graph.module';
import { NotificationsService } from '../notifications/notifications.service';
import { NutritionModule } from '../nutrition/nutrition.module';
import { TrainingModule } from '../training/training.module';
import { DashboardModule } from '../dashboard/dashboard.module';
import { SettingsModule } from '../settings/settings.module';
import { CashflowModule } from '../cashflow/cashflow.module';
import { StocksModule } from '../stocks/stocks.module';
import { LoansModule } from '../loans/loans.module';
import { ItemsModule } from '../items/items.module';
import { PersonalModule } from '../personal/personal.module';
import { WishlistDataModule } from '../wishlist/wishlist.data';
import { BoardsModule } from '../boards/boards.module';
import { FxModule } from '../fx/fx.module';
import { MediaService } from '../media/media.service';
import { SharedWidgetsService } from './shared-widgets.service';
import { ForPages } from '../auth/acting';
import { AiCoreService } from '../ai/ai-core';
import { AiCoreModule } from '../ai/ai-core.module';

@Schema({ ...baseSchemaOptions, collection: 'social_profiles' })
class SocialProfile {
  @Prop({ required: true, unique: true }) userId!: string;
  @Prop({ required: true, unique: true, lowercase: true, trim: true })
  username!: string;
  @Prop({ required: true, trim: true }) displayName!: string;
  @Prop({ default: '' }) bio!: string;
  @Prop({ default: false }) discoverable!: boolean;
  /** The profile photo's storage key. Never leaves the API: responses carry a signed `avatarUrl`. */
  @Prop() avatarKey?: string;
  /** Spec 048: a preset wallpaper's id, or (never both) the storage key of the person's own. */
  @Prop() wallpaper?: string;
  @Prop() wallpaperKey?: string;
  /** Spec 040: copied from the account, so naming an author needs no second lookup. */
  @Prop({ type: String, enum: ['page'] }) kind?: 'page';
  /** Spec 040: the app's own page; a copy of `users.official`, set only by the owner. */
  @Prop() official?: boolean;
  /** Spec 040: run with AI, as its manager declared; a copy of `users.aiManaged`. */
  @Prop() aiManaged?: boolean;
  /**
   * LP-90: the owner approved this person's verification, for the display name they had then.
   * Set only by `VerificationService`; removed when the display name changes. Whether the mark
   * shows is decided on read: it also needs Plus today.
   */
  @Prop() verified?: boolean;
  /**
   * Live presence: true when the person turned off "Show when I'm online". They then show neither
   * online nor typing, and see neither of anyone else (`MessagesService.presence`).
   */
  @Prop() hideOnline?: boolean;
  /** Live presence: true when "Show when I'm typing" is off: shows and sees no typing (owner, 2026-12-03). */
  @Prop() hideTyping?: boolean;
}
const ProfileSchema = SchemaFactory.createForClass(SocialProfile);
// LP-373: the pages' ids, for every For You.
ProfileSchema.index({ kind: 1, userId: 1 }, { partialFilterExpression: { kind: 'page' } });
export class ProfileUpdateDto implements SocialProfileUpdate {
  @Matches(/^[a-z0-9][a-z0-9_-]{2,29}$/, {
    message: 'Use 3–30 lowercase letters, numbers, underscores or hyphens.',
  })
  username!: string;
  @IsString() @MinLength(1) @MaxLength(80) displayName!: string;
  @IsString() @MaxLength(300) bio!: string;
  @IsBoolean() discoverable!: boolean;
}
class AvatarDto implements SocialAvatarUpdate {
  @IsString() @MaxLength(64) mediaId!: string;
}
/** Spec 048: a preset, or an upload; exactly one. */
class WallpaperDto {
  @ValidateIf((dto: WallpaperDto) => dto.mediaId === undefined)
  @IsIn(PORTAL_WALLPAPERS.map((each) => each.id))
  preset?: PortalWallpaperPreset;
  @ValidateIf((dto: WallpaperDto) => dto.preset === undefined)
  @IsString()
  @MaxLength(64)
  mediaId?: string;
}
class ConnectionDto {
  @IsIn(CONNECTION_ACTIONS) action!: ConnectionAction;
}
class DatedQuery {
  @ValidateIf((_, value: unknown) => value !== undefined)
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  today?: string;
}
class SearchDto extends DatedQuery {
  @IsString() @MaxLength(80) q = '';
  @Type(() => Number) @IsInt() @Min(0) @Max(10000) skip = 0;
}
class ListDto extends DatedQuery {
  @IsIn(['friends', 'incoming', 'outgoing', 'blocked']) kind: ConnectionList =
    'friends';
  @Type(() => Number) @IsInt() @Min(0) @Max(10000) skip = 0;
  /** LP-156: `none` for a caller that shows no widgets (they cost most of the answer). */
  @IsOptional() @IsIn(['none']) widgets?: 'none';
}
class PreviewDto extends DatedQuery {
  @IsIn(['normal', 'friend', 'stranger']) preview:
    | 'normal'
    | 'friend'
    | 'stranger' = 'normal';
  /** LP-156: `none` for a caller that shows no widgets (the tab's photo, the wallpaper). */
  @IsOptional() @IsIn(['none']) widgets?: 'none';
}
class DiaryQueryDto extends PreviewDto {
  @ValidateIf((_, value: unknown) => value !== undefined)
  @IsDateString({ strict: true })
  day?: string;
}
@Injectable()
export class SocialNoStore implements NestInterceptor {
  intercept(context: ExecutionContext, next: CallHandler) {
    context
      .switchToHttp()
      .getResponse<Response>()
      .setHeader('Cache-Control', 'private, no-store');
    return next.handle();
  }
}
const PAGE_IDS_FOR_MS = 60_000;

@Injectable()
export class SocialService implements OnModuleInit {
  constructor(
    @InjectModel(SocialProfile.name)
    private readonly profiles: Model<SocialProfile>,
    @InjectModel(User.name) private readonly users: Model<User>,
    private readonly graph: SocialGraphService,
    private readonly access: AccessService,
    private readonly shared: SharedWidgetsService,
    private readonly notifications: NotificationsService,
    private readonly media: MediaService,
    @Optional() @Inject(IMAGE_CHECKER) private readonly imageChecker: ImageChecker | null = null,
    @Optional() private readonly knownMatches: KnownMatchesService | null = null,
    @Optional() private readonly follows?: FollowsService,
    @Optional() private readonly ai?: AiCoreService,
  ) {}
  /** Friend notifications and their Activity rows (docs/modules/notifications.md). */
  onModuleInit() {
    this.notifications.register({
      type: 'friendRequest',
      requires: ['social'],
      windowMs: 0,
      collapseKey: (event) => event.actorId,
      url: () => '/friends',
    });
    this.notifications.register({
      type: 'friendAccepted',
      requires: ['social'],
      windowMs: 0,
      collapseKey: (event) => event.actorId,
      url: (event) => `/people/${event.actorId}`,
    });
    this.notifications.registerActivitySource({
      rows: async (userId, since, before, limit, named = true) => {
        const events = await this.graph.activity(userId, since, before, limit);
        const names = named ? await this.displayNames(events.map((e) => e.otherId)) : new Map<string, string>();
        return events.map((e) => ({
          type: e.kind === 'incoming' ? ('friendRequest' as const) : ('friendAccepted' as const),
          actorId: e.otherId,
          actorName: names.get(e.otherId) ?? 'Former member',
          targetId: e.otherId,
          url: e.kind === 'incoming' ? '/friends' : `/people/${e.otherId}`,
          createdAt: e.at,
        }));
      },
    });
  }
  /**
   * LP-397: the public facts of these members' profiles, each read once per GET request: For You
   * asked who can be found, then who wrote each post; the frame whose request it is. Members
   * without a profile are left out. Shared, so never changed.
   */
  private async cards(userIds: string[]): Promise<SocialProfile[]> {
    const kept = await perRequest('profile-cards', async () => new Map<string, Promise<SocialProfile | undefined>>());
    const ids = [...new Set(userIds)];
    const missing = ids.filter((id) => !kept.has(id));
    if (missing.length) {
      const read = this.profiles
        .find({ userId: { $in: missing } })
        .select('userId displayName username avatarKey kind official aiManaged verified discoverable')
        .lean()
        .then((rows) => new Map(rows.map((row) => [row.userId, row as unknown as SocialProfile])));
      for (const id of missing) kept.set(id, read.then((rows) => rows.get(id)));
      read.catch(() => missing.forEach((id) => kept.delete(id)));
    }
    return (await Promise.all(ids.map((id) => kept.get(id)))).filter((row) => row !== undefined);
  }
  /** Public identity for several members at once (Messages). Missing members are left out. */
  async authors(
    userIds: string[],
  ): Promise<
    Map<string, { userId: string; displayName: string; username: string; avatarUrl?: string }>
  > {
    if (!userIds.length) return new Map();
    const rows = await this.cards(userIds);
    return new Map(
      await Promise.all(
        rows.map(async (row) => [row.userId, await this.identity(row)] as const),
      ),
    );
  }
  /**
   * Who someone is, for anything that names them: post authors, comments, chat headers. A profile
   * photo is shown wherever the name is, so it is signed here, after the caller's own check.
   */
  private async identity(profile: SocialProfile) {
    const avatarUrl = await this.avatarUrl(profile);
    return {
      userId: profile.userId,
      displayName: profile.displayName,
      username: profile.username,
      ...(avatarUrl ? { avatarUrl } : {}),
      ...(profile.kind === 'page' ? { isPage: true as const } : {}),
      ...(profile.kind === 'page' && profile.official ? { official: true as const } : {}),
      ...(profile.kind === 'page' && profile.aiManaged ? { aiManaged: true as const } : {}),
      ...((await this.showsVerified(profile)) ? { verified: true as const } : {}),
    };
  }
  /** LP-90: the mark shows for an approved person while they are on Plus; never stored as such. */
  private async showsVerified(profile: SocialProfile): Promise<boolean> {
    if (!profile.verified || profile.kind === 'page' || !this.ai) return false;
    return (await this.ai.tierOf(profile.userId, new Date().toISOString().slice(0, 10))) === 'plus';
  }
  /** LP-90: the owner's decision on a person's verification. Only `VerificationService` calls this. */
  async setVerified(userId: string, verified: boolean): Promise<void> {
    await this.profiles.updateOne({ userId, kind: { $ne: 'page' } }, verified ? { $set: { verified: true } } : { $unset: { verified: '' } });
  }
  /** LP-90: the stored approval and the name it would vouch for, for the verification screens. */
  async verificationFacts(userIds: string[]): Promise<Map<string, { displayName: string; username: string; verified: boolean }>> {
    if (!userIds.length) return new Map();
    const rows = await this.profiles.find({ userId: { $in: userIds } }).select('userId displayName username verified').lean();
    return new Map(rows.map((row) => [row.userId, { displayName: row.displayName, username: row.username, verified: row.verified === true }]));
  }
  /**
   * Spec 040: a page's profile, made with the page. The username comes from the same pool as
   * people's. A page exists to be found, so it is discoverable from the start.
   */
  async createPageProfile(pageId: string, input: { displayName: string; username: string; bio: string }): Promise<void> {
    try {
      await this.profiles.create({ userId: pageId, kind: 'page', discoverable: true, ...input });
    } catch (error) {
      if ((error as { code?: number }).code === 11000) throw usernameTaken();
      throw error;
    }
  }
  /** Spec 040: a page's manager says it is run with AI; shown wherever the page is named. */
  async setAiManaged(pageId: string, aiManaged: boolean): Promise<void> {
    await this.profiles.updateOne({ userId: pageId, kind: 'page' }, aiManaged ? { $set: { aiManaged: true } } : { $unset: { aiManaged: '' } });
  }
  /** Spec 040: the owner marks a page as the app's own. */
  async setOfficial(pageId: string, official: boolean): Promise<void> {
    await this.profiles.updateOne({ userId: pageId, kind: 'page' }, official ? { $set: { official: true } } : { $unset: { official: '' } });
  }
  /** Pages as a card to follow: name, bio, photo and the official mark. */
  async pageCards(pageIds: string[]): Promise<Map<string, { userId: string; displayName: string; username: string; bio: string; avatarUrl?: string; official?: true }>> {
    if (!pageIds.length) return new Map();
    const rows = await this.profiles.find({ userId: { $in: pageIds }, kind: 'page' }).lean();
    const out = new Map<string, { userId: string; displayName: string; username: string; bio: string; avatarUrl?: string; official?: true }>();
    for (const row of rows) {
      const { isPage: _isPage, ...identity } = await this.identity(row);
      out.set(row.userId, { ...identity, bio: row.bio });
    }
    return out;
  }
  /** Accounts whose username starts with this, for the owner's People screen. */
  async idsByUsernamePrefix(prefix: string): Promise<string[]> {
    if (!/^[a-z0-9_-]{1,30}$/.test(prefix)) return [];
    const rows = await this.profiles.find({ username: { $regex: `^${prefix}` } }).select('userId').limit(200).lean();
    return rows.map((row) => row.userId);
  }
  /**
   * Every page's id. Pages are few (hundreds) and their ids are public, so the list is kept for a
   * minute (LP-373): it only tells pages' posts from people's in For You.
   */
  async allPageIds(): Promise<string[]> {
    if (!this.keptPageIds || Date.now() - this.keptPageIds.at > PAGE_IDS_FOR_MS) {
      const kept = { at: Date.now(), ids: this.profiles.find({ kind: 'page' }).select('userId').limit(5000).lean().then((rows) => rows.map((row) => row.userId)) };
      this.keptPageIds = kept;
      kept.ids.catch(() => {
        if (this.keptPageIds === kept) this.keptPageIds = undefined;
      });
    }
    return this.keptPageIds.ids;
  }
  private keptPageIds?: { at: number; ids: Promise<string[]> };
  /** Live presence: of these people (never pages), those who show when they are online. */
  async showingOnline(userIds: string[]): Promise<Set<string>> {
    if (!userIds.length) return new Set();
    const rows = await this.profiles
      .find({ userId: { $in: userIds }, hideOnline: { $ne: true }, kind: { $ne: 'page' } })
      .select('userId')
      .lean();
    return new Set(rows.map((row) => row.userId));
  }
  /** What this person shows of themselves (never a page), in one read. */
  async showing(userId: string): Promise<{ online: boolean; typing: boolean }> {
    const profile = await this.own(userId);
    const person = profile.kind !== 'page';
    return { online: person && !profile.hideOnline, typing: person && !profile.hideTyping };
  }
  /** Of these people (never pages), those who show when they are typing. */
  async showingTyping(userIds: string[]): Promise<Set<string>> {
    if (!userIds.length) return new Set();
    const rows = await this.profiles
      .find({ userId: { $in: userIds }, hideTyping: { $ne: true }, kind: { $ne: 'page' } })
      .select('userId')
      .lean();
    return new Set(rows.map((row) => row.userId));
  }
  async setHideTyping(userId: string, hide: boolean): Promise<void> {
    await this.own(userId);
    await this.profiles.updateOne({ userId }, hide ? { $set: { hideTyping: true } } : { $unset: { hideTyping: 1 } });
  }
  async setHideOnline(userId: string, hide: boolean): Promise<void> {
    await this.own(userId);
    await this.profiles.updateOne({ userId }, hide ? { $set: { hideOnline: true } } : { $unset: { hideOnline: 1 } });
  }
  /** Which of these accounts are pages. */
  async pagesAmong(userIds: string[]): Promise<Set<string>> {
    const rows = await this.profiles.find({ userId: { $in: userIds }, kind: 'page' }).select('userId').lean();
    return new Set(rows.map((row) => row.userId));
  }
  /** Spec 045: a person (never a page) by their exact username, for a page's invitation. */
  async personIdByUsername(username: string): Promise<string | null> {
    const row = await this.profiles.findOne({ username: username.trim().toLowerCase().replace(/^@/, ''), kind: { $ne: 'page' } }).select('userId').lean();
    return row?.userId ?? null;
  }
  /** Whether a username is free, for a page being created. */
  async usernameFree(username: string): Promise<boolean> {
    return !(await this.profiles.exists({ username: username.toLowerCase() }));
  }
  /** Profiles of these accounts, as their managers see them. */
  async summaries(userIds: string[]): Promise<Map<string, { displayName: string; username: string; bio: string; avatarUrl?: string }>> {
    if (!userIds.length) return new Map();
    const rows = await this.profiles.find({ userId: { $in: userIds } }).lean();
    const out = new Map<string, { displayName: string; username: string; bio: string; avatarUrl?: string }>();
    for (const row of rows) {
      const avatarUrl = await this.avatarUrl(row);
      out.set(row.userId, { displayName: row.displayName, username: row.username, bio: row.bio, ...(avatarUrl ? { avatarUrl } : {}) });
    }
    return out;
  }
  private async avatarUrl(profile: SocialProfile) {
    return profile.avatarKey ? this.media.signKey(profile.avatarKey) : undefined;
  }
  /** Display names for Activity and notification text. */
  async displayNames(userIds: string[]): Promise<Map<string, string>> {
    if (!userIds.length) return new Map();
    return new Map((await this.cards(userIds)).map((row) => [row.userId, row.displayName]));
  }
  private async enabled(userId: string) {
    try {
      return (await this.access.forUser(userId)).access.social;
    } catch (error) {
      if (error instanceof UnauthorizedException) return false;
      throw error;
    }
  }
  private oid(id: string) {
    if (!isValidObjectId(id)) throw new NotFoundException('Profile not found.');
    return id;
  }
  /** LP-377: once per GET request; the frame's parts each ask for it. */
  own(userId: string) {
    return perRequestCopy(`own-profile:${userId}`, () => this.readOwn(userId));
  }
  private async readOwn(userId: string) {
    const existing = await this.profiles.findOne({ userId }).lean();
    if (existing) return existing;
    const user = await this.users.findById(userId).select('name').lean();
    if (!user) throw new NotFoundException('Account not found.');
    try {
      await this.profiles.updateOne(
        { userId },
        {
          $setOnInsert: {
            userId,
            username: `user-${userId}`,
            displayName: user.name,
            bio: '',
            discoverable: false,
          },
        },
        { upsert: true },
      );
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
    }
    return (await this.profiles.findOne({ userId }).lean())!;
  }
  /** Which of these people opted in to being found by strangers (search and For You). */
  async discoverableIds(userIds: string[]): Promise<Set<string>> {
    if (!userIds.length) return new Set();
    return new Set((await this.cards(userIds)).filter((row) => row.discoverable === true).map((row) => row.userId));
  }
  async postAuthor(userId: string) {
    const profile = await this.profiles.findOne({ userId }).lean();
    return profile ? this.identity(profile) : null;
  }
  /**
   * Spec 046: the visitor's view of a portal, by username: identity and the modules shared with
   * everyone. A person shows only if findable by strangers (`discoverable`); a page always. A
   * suspended, deleted or social-off account is not found. Posts are added by the caller.
   */
  async publicPortal(username: string, today: string): Promise<Omit<PublicPortal, 'posts'> & { userId: string }> {
    const missing = () => new NotFoundException({ code: 'PORTAL_PRIVATE', message: 'This portal is private.' });
    const profile = await this.profiles.findOne({ username: username.trim().toLowerCase().replace(/^@/, '') }).lean();
    if (!profile || (profile.kind !== 'page' && !profile.discoverable) || !(await this.enabled(profile.userId))) throw missing();
    // A visitor is treated as a member with every feature the owner has, who is not a friend:
    // exactly what is set to "public" passes.
    const owner = await this.access.forUser(profile.userId);
    const identity = await this.identity(profile);
    return {
      userId: profile.userId,
      username: identity.username,
      displayName: identity.displayName,
      bio: profile.bio,
      ...(identity.avatarUrl ? { avatarUrl: identity.avatarUrl } : {}),
      ...(identity.isPage ? { isPage: true as const } : {}),
      ...(identity.official ? { official: true as const } : {}),
      ...(identity.aiManaged ? { aiManaged: true as const } : {}),
      ...(await this.wallpaperOf(profile).then((wallpaper) => (wallpaper ? { wallpaper } : {}))),
      widgets: profile.kind === 'page' ? [] : await this.shared.forPublic(profile.userId, owner.access, today),
    };
  }

  /** Spec 046: the account behind a portal address, for a signed-in viewer. Blocked reads as missing. */
  async idByUsername(viewerId: string, username: string): Promise<{ userId: string }> {
    const profile = await this.profiles.findOne({ username: username.trim().toLowerCase().replace(/^@/, '') }).select('userId').lean();
    const missing = () => new NotFoundException('Profile not found.');
    if (!profile || !(await this.enabled(profile.userId))) throw missing();
    if (profile.userId !== viewerId && (await this.graph.between(viewerId, profile.userId))?.blockedBy.length) throw missing();
    return { userId: profile.userId };
  }

  private async person(
    profile: SocialProfile,
    relationship: SocialPerson['relationship'],
    muted = false,
  ): Promise<SocialPerson> {
    return {
      ...(await this.identity(profile)),
      bio: profile.bio,
      relationship,
      muted,
    };
  }
  /** Replaces the profile photo with a copy of an upload, then deletes the old file. */
  async setAvatar(userId: string, dto: AvatarDto) {
    const previous = (await this.own(userId)).avatarKey;
    const { key } = await this.media.copyForAvatar(userId, dto.mediaId);
    // Spec 039: a profile photo is shown to everyone, so it is checked before it is used.
    const refusal = await this.avatarRefusal(userId, 'profilePhoto', key);
    if (refusal) {
      // LP-262: a known-image match keeps its file: it is the evidence.
      if (!refusal.evidence) await this.media.deleteKey(key);
      throw refusal.error;
    }
    await this.profiles.updateOne({ userId }, { $set: { avatarKey: key } });
    if (previous) await this.media.deleteKey(previous);
    return { avatarUrl: await this.media.signKey(key) };
  }
  /**
   * Spec 048: sets the portal's wallpaper to a preset or a copy of an upload, then deletes the
   * previous file. A page has one too, behind its profile (its managers, or its assistant).
   */
  async setWallpaper(userId: string, dto: { preset?: PortalWallpaperPreset; mediaId?: string }): Promise<{ wallpaper: PortalWallpaper }> {
    const profile = await this.own(userId);
    if (dto.preset) {
      await this.profiles.updateOne({ userId }, { $set: { wallpaper: dto.preset }, $unset: { wallpaperKey: 1 } });
      if (profile.wallpaperKey) await this.media.deleteKey(profile.wallpaperKey);
      return { wallpaper: { preset: dto.preset } };
    }
    const { key } = await this.media.copyForWallpaper(userId, dto.mediaId as string);
    // Spec 039: shown to everyone who opens the portal, so it is checked before it is used.
    const refusal = await this.avatarRefusal(userId, 'wallpaper', key, 'That photo can’t be used as a wallpaper. Choose another one.');
    if (refusal) {
      if (!refusal.evidence) await this.media.deleteKey(key);
      throw refusal.error;
    }
    await this.profiles.updateOne({ userId }, { $set: { wallpaperKey: key }, $unset: { wallpaper: 1 } });
    if (profile.wallpaperKey) await this.media.deleteKey(profile.wallpaperKey);
    const url = await this.media.signKey(key);
    return { wallpaper: url ? { url } : { preset: PORTAL_WALLPAPERS[0].id } };
  }
  async removeWallpaper(userId: string) {
    const profile = await this.own(userId);
    await this.profiles.updateOne({ userId }, { $unset: { wallpaper: 1, wallpaperKey: 1 } });
    if (profile.wallpaperKey) await this.media.deleteKey(profile.wallpaperKey);
    return { success: true };
  }
  /** Spec 048: which of these accounts have a wallpaper (a preset or their own). */
  async withWallpaper(userIds: string[]): Promise<Set<string>> {
    if (!userIds.length) return new Set();
    const rows = await this.profiles
      .find({ userId: { $in: userIds }, $or: [{ wallpaper: { $exists: true } }, { wallpaperKey: { $exists: true } }] })
      .select('userId')
      .lean();
    return new Set(rows.map((row) => row.userId));
  }
  /** The wallpaper as a viewer gets it: a preset's id, or a fresh signed link to the photo. */
  private async wallpaperOf(profile: SocialProfile): Promise<PortalWallpaper | undefined> {
    if (profile.wallpaperKey) {
      const url = await this.media.signKey(profile.wallpaperKey);
      return url ? { url } : undefined;
    }
    const preset = PORTAL_WALLPAPERS.find((each) => each.id === profile.wallpaper);
    return preset ? { preset: preset.id } : undefined;
  }
  /** Why this stored image may not be a profile photo, or nothing when it may (or no check is set up). */
  private async avatarRefusal(
    userId: string,
    where: 'profilePhoto' | 'wallpaper',
    key: string,
    message = 'That photo can’t be used as a profile photo. Choose another one.',
  ): Promise<{ error: Error; evidence?: boolean } | undefined> {
    if (!this.imageChecker) return undefined;
    const url = await this.media.signKey(key);
    if (!url) return undefined;
    let verdict: Awaited<ReturnType<ImageChecker['check']>>;
    try {
      verdict = await this.imageChecker.check([url]);
    } catch {
      return { error: new ServiceUnavailableException({ code: 'PHOTO_CHECK_DOWN', message: 'Photos can’t be checked right now. Try again in a minute.' }) };
    }
    const refused = new UnprocessableEntityException({ code: 'PHOTO_REFUSED', message });
    if (verdict.known?.length) {
      // LP-262: known abuse material. Refused like any photo (the person is told nothing more),
      // the file kept as evidence, the account suspended; docs/runbooks/csam-reporting.md.
      await this.knownMatches?.found({ userId, where, keys: [key], matches: verdict.known, developerEmail: () => this.access.developerEmail() });
      return { error: refused, evidence: true };
    }
    return imageHoldCategories(verdict.flagged).length ? { error: refused } : undefined;
  }
  async removeAvatar(userId: string) {
    const previous = (await this.own(userId)).avatarKey;
    if (!previous) return { success: true };
    await this.profiles.updateOne({ userId }, { $unset: { avatarKey: 1 } });
    await this.media.deleteKey(previous);
    return { success: true };
  }
  async update(userId: string, dto: ProfileUpdateDto) {
    if (
      /^user-[0-9a-f]{24}$/.test(dto.username) &&
      dto.username !== `user-${userId}`
    )
      throw new ConflictException('Choose another username.');
    if (!dto.displayName.trim())
      throw new ConflictException('Choose a display name.');
    await this.own(userId);
    // LP-90: a verified mark vouches for a name; under another name it would vouch for nothing.
    const before = await this.profiles.findOne({ userId }).select('displayName verified').lean();
    const renamed = !!before?.verified && before.displayName !== dto.displayName.trim();
    try {
      await this.profiles.updateOne(
        { userId },
        {
          $set: {
            ...dto,
            displayName: dto.displayName.trim(),
            bio: dto.bio.trim(),
          },
          ...(renamed ? { $unset: { verified: '' } } : {}),
        },
      );
    } catch (error) {
      if ((error as { code?: number }).code === 11000)
        throw new ConflictException('That username is already taken.');
      throw error;
    }
    return { success: true };
  }
  async profile(
    viewerId: string,
    targetId: string,
    today: string,
    preview: PreviewDto['preview'] = 'normal',
    withWidgets = true,
  ): Promise<ProfileDto> {
    this.oid(targetId);
    const self = viewerId === targetId;
    const row = self ? null : await this.graph.between(viewerId, targetId);
    if (row?.blockedBy.length)
      throw new NotFoundException('Profile not found.');
    const profile = self
      ? await this.own(viewerId)
      : await this.profiles.findOne({ userId: targetId }).lean();
    if (!profile || !(await this.enabled(targetId)))
      throw new NotFoundException('Profile not found.');
    const viewer = await this.access.forUser(viewerId);
    const friends = self ? preview !== 'stranger' : row?.state === 'accepted';
    // LP-441: the person and what their portal shows are read at the same time.
    const [person, wallpaper, friendCount, widgets] = await Promise.all([
      this.person(profile, self ? 'self' : relationshipFor(row, viewerId, targetId), row?.mutedBy.includes(viewerId)),
      this.wallpaperOf(profile),
      self ? this.graph.friendCount(viewerId) : 0,
      withWidgets ? this.shared.forViewer(targetId, viewer.access, friends, today) : [],
    ]);
    return {
      ...person,
      ...(wallpaper ? { wallpaper } : {}),
      ...(self ? { discoverable: profile.discoverable, friendCount } : {}),
      // Spec 040: a page shows how many follow it, and whether you do.
      ...(profile.kind === 'page' && this.follows
        ? {
            followerCount: await this.follows.followerCount(targetId),
            ...(self ? {} : { following: await this.follows.isFollowing(viewerId, targetId) }),
          }
        : {}),
      // A page looking at a person sees whether it follows them. A person's follower count is
      // never shown to anyone.
      ...(profile.kind !== 'page' && !self && this.follows && (await this.profiles.exists({ userId: viewerId, kind: 'page' }))
        ? { following: await this.follows.isFollowing(viewerId, targetId) }
        : {}),
      widgets,
    };
  }
  async foodDiary(
    viewerId: string,
    targetId: string,
    today: string,
    query: DiaryQueryDto,
  ) {
    this.oid(targetId);
    const day = toDay(query.day ?? today);
    if (day > today) throw new NotFoundException('Diary not available.');
    const self = viewerId === targetId;
    const connection = self
      ? null
      : await this.graph.between(viewerId, targetId);
    if (connection?.blockedBy.length || !(await this.enabled(targetId)))
      throw new NotFoundException('Diary not available.');
    const viewer = await this.access.forUser(viewerId);
    const friends = self
      ? query.preview !== 'stranger'
      : connection?.state === 'accepted';
    const diary = await this.shared.diaryForViewer(
      targetId,
      viewer.access,
      friends,
      day,
      today,
    );
    if (!diary) throw new NotFoundException('Diary not available.');
    return diary;
  }
  async search(userId: string, query: SearchDto): Promise<PeoplePage> {
    const q = query.q.trim();
    if (q.length < 2)
      return { people: [], hasMore: false, nextSkip: query.skip };
    const blocked = await this.graph.blockedUserIds(userId);
    const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const rows = await this.profiles
      .find({
        discoverable: true,
        userId: { $nin: [userId, ...blocked] },
        $or: [
          { displayName: new RegExp(escaped, 'i') },
          { username: new RegExp(escaped, 'i') },
        ],
      })
      .sort({ displayName: 1, _id: 1 })
      .skip(query.skip)
      .limit(21)
      .lean();
    const ids = rows.slice(0, 20).map((row) => row.userId);
    const [features, connections] = await Promise.all([this.access.forUsers(ids), this.graph.betweenMany(userId, ids)]);
    const people = await Promise.all(
      rows.slice(0, 20).map(async (p) => {
        const connection = connections.get(p.userId) ?? null;
        if (!features.get(p.userId)?.social || connection?.blockedBy.length) return null;
        return await this.person(p, relationshipFor(connection, userId, p.userId));
      }),
    );
    const found = people.filter((p): p is SocialPerson => !!p);
    // Spec 040: a page follows rather than befriends, so its results say whom it follows.
    if (this.follows && (await this.profiles.exists({ userId, kind: 'page' }))) {
      const followed = await this.follows.followingAmong(userId, found.map((p) => p.userId));
      for (const person of found) person.following = followed.has(person.userId);
    }
    return {
      people: found,
      hasMore: rows.length > 20,
      nextSkip: query.skip + 20,
    };
  }
  async connections(
    userId: string,
    query: ListDto,
    today: string,
  ): Promise<PeoplePage> {
    // Spec 040: a page has no friends or requests; its one list is who it blocked.
    if (query.kind !== 'blocked' && (await this.profiles.exists({ userId, kind: 'page' })))
      return { people: [], hasMore: false, nextSkip: 0 };
    const rows = await this.graph.list(userId, query.kind, query.skip);
    if (!rows.length) return { people: [], hasMore: false, nextSkip: query.skip + 20 };
    const viewer = await this.access.forUser(userId);
    // LP-376: the page's people are read together; every rule below is still asked per person.
    const targets = rows.slice(0, 20).map((row) => (row.lowId === userId ? row.highId : row.lowId));
    const withWidgets = query.kind === 'friends' && query.widgets !== 'none';
    const [profiles] = await Promise.all([
      this.profiles.find({ userId: { $in: targets } }).lean(),
      this.access.prepare(targets),
      withWidgets ? this.shared.prepare(targets) : undefined,
    ]);
    const profileOf = new Map(profiles.map((profile) => [profile.userId, profile]));
    const people = await Promise.all(
      rows.slice(0, 20).map(async (row) => {
        const targetId = row.lowId === userId ? row.highId : row.lowId;
        const profile = profileOf.get(targetId);
        // Someone blocked before they ever made a profile is still listed, by their account
        // name, so the block can be lifted.
        if (!profile && query.kind === 'blocked') {
          const user = await this.users.findById(targetId).select('name').lean();
          return user
            ? { userId: targetId, displayName: user.name, username: '', bio: '', relationship: relationshipFor(row, userId, targetId), muted: false }
            : null;
        }
        if (
          !profile ||
          (query.kind !== 'blocked' && !(await this.enabled(targetId)))
        )
          return null;
        return {
          ...(await this.person(
            profile,
            relationshipFor(row, userId, targetId),
            row.mutedBy.includes(userId),
          )),
          ...(withWidgets
            ? {
                widgets: await this.shared.forViewer(
                  targetId,
                  viewer.access,
                  true,
                  today,
                  2,
                ),
              }
            : {}),
        };
      }),
    );
    return {
      people: people.filter((p) => p !== null),
      hasMore: rows.length > 20,
      nextSkip: query.skip + 20,
    };
  }
  /** The badge on friend requests: how many of the first twenty can be shown (LP-376: no cards built). */
  async requestCount(userId: string): Promise<{ count: number; more: boolean }> {
    const rows = await this.graph.incoming(userId);
    if (!rows.length) return { count: 0, more: false };
    const ids = rows.slice(0, 20).map((row) => (row.lowId === userId ? row.highId : row.lowId));
    const [profiles, access] = await Promise.all([
      this.cards([...ids, userId]),
      this.access.forUsers(ids),
    ]);
    // Spec 040: a page has no friends or requests.
    if (profiles.some((profile) => profile.userId === userId && profile.kind === 'page')) return { count: 0, more: false };
    const known = new Set(profiles.map((profile) => profile.userId));
    return { count: ids.filter((id) => known.has(id) && access.get(id)?.social).length, more: rows.length > 20 };
  }
  async act(userId: string, targetId: string, dto: ConnectionDto) {
    this.oid(targetId);
    if (userId === targetId)
      throw new ConflictException('Choose another person.');
    // Spec 040: a page can block and unblock, and nothing else here.
    if (dto.action !== 'block' && dto.action !== 'unblock' && (await this.profiles.exists({ userId, kind: 'page' })))
      throw new ConflictException({ code: 'NOT_A_PERSON', message: 'A page has followers, not friends.' });
    // Unblock always remains possible from the private blocked list, even if the other
    // account has disabled social access. No action trusts a client-supplied actor ID.
    if (dto.action !== 'unblock') {
      const target = await this.profiles.findOne({ userId: targetId }).lean();
      // A block needs no profile on the other side: someone who follows or writes to a page
      // may never have opened their own profile, and must still be blockable.
      const blockable = dto.action === 'block' && !target && !!(await this.users.exists({ _id: targetId }));
      if (!blockable && (!target || !(await this.enabled(targetId))))
        throw new NotFoundException('Profile not found.');
      // Spec 040: a page has followers, not friends.
      if (target?.kind === 'page' && dto.action !== 'block')
        throw new ConflictException({ code: 'NOT_A_PERSON', message: 'A page cannot be a friend. You can follow it.' });
      if (
        dto.action !== 'block' &&
        (await this.graph.isBlocked(userId, targetId))
      )
        throw new NotFoundException('Profile not found.');
    }
    const actor = await this.own(userId);
    const changed = await this.graph.act(userId, targetId, dto.action);
    // Spec 040: a block ends any follow between the two, in either direction.
    if (dto.action === 'block') await this.follows?.endBetween(userId, targetId);
    // Not awaited: a failing push service must never fail the request itself.
    if (changed && (dto.action === 'request' || dto.action === 'accept'))
      void this.notifications.notify({
        type: dto.action === 'request' ? 'friendRequest' : 'friendAccepted',
        recipientId: targetId,
        actorId: userId,
        actorName: actor.displayName,
        targetId: userId,
      });
    return { success: true };
  }
}
@RequireModule('social')
@UseInterceptors(SocialNoStore)
@ForPages()
@Controller('social')
export class SocialController {
  constructor(private readonly social: SocialService) {}
  @Get('me') me(
    @CurrentUser('userId') userId: string,
    @Today() today: string,
    @Query() query: PreviewDto,
  ) {
    return this.social.profile(userId, userId, today, query.preview, query.widgets !== 'none');
  }
  @Put('me') update(
    @CurrentUser('userId') userId: string,
    @Body() dto: ProfileUpdateDto,
  ) {
    return this.social.update(userId, dto);
  }
  @Put('me/avatar') setAvatar(
    @CurrentUser('userId') userId: string,
    @Body() dto: AvatarDto,
  ) {
    return this.social.setAvatar(userId, dto);
  }
  @Delete('me/avatar') removeAvatar(@CurrentUser('userId') userId: string) {
    return this.social.removeAvatar(userId);
  }
  @Put('me/wallpaper') setWallpaper(
    @CurrentUser('userId') userId: string,
    @Body() dto: WallpaperDto,
  ) {
    return this.social.setWallpaper(userId, dto);
  }
  @Delete('me/wallpaper') removeWallpaper(@CurrentUser('userId') userId: string) {
    return this.social.removeWallpaper(userId);
  }
  @Get('search') search(
    @CurrentUser('userId') userId: string,
    @Query() query: SearchDto,
  ) {
    return this.social.search(userId, query);
  }
  @Get('requests/count') requestCount(@CurrentUser('userId') userId: string) {
    return this.social.requestCount(userId);
  }
  @Get('connections') connections(
    @CurrentUser('userId') userId: string,
    @Query() query: ListDto,
    @Today() today: string,
  ) {
    return this.social.connections(userId, query, today);
  }
  /** Spec 046: a portal address (`/@username`) to the account, for a signed-in viewer. */
  @Get('usernames/:username') byUsername(@CurrentUser('userId') userId: string, @Param('username') username: string) {
    return this.social.idByUsername(userId, username);
  }
  @Get('profiles/:id') profile(
    @CurrentUser('userId') userId: string,
    @Param('id') id: string,
    @Today() today: string,
  ) {
    return this.social.profile(userId, id, today);
  }
  @Get('profiles/:id/food') foodDiary(
    @CurrentUser('userId') userId: string,
    @Param('id') id: string,
    @Today() today: string,
    @Query() query: DiaryQueryDto,
  ) {
    return this.social.foodDiary(userId, id, today, query);
  }
  @Put('connections/:id') act(
    @CurrentUser('userId') userId: string,
    @Param('id') id: string,
    @Body() dto: ConnectionDto,
  ) {
    return this.social.act(userId, id, dto);
  }
}
@Module({
  imports: [
    MongooseModule.forFeature([
      { name: SocialProfile.name, schema: ProfileSchema },
      { name: User.name, schema: UserSchema },
    ]),
    SettingsModule,
    NutritionModule,
    CashflowModule,
    StocksModule,
    LoansModule,
    ItemsModule,
    PersonalModule,
    WishlistDataModule,
    BoardsModule,
    FxModule,
    TrainingModule,
    DashboardModule,
    AiCoreModule,
  ],
  controllers: [SocialController],
  providers: [SocialService, SharedWidgetsService, SocialNoStore],
  exports: [SocialService, SocialNoStore],
})
export class SocialModule {}

/** The one answer for a username someone else has, whether a person or a page. */
export function usernameTaken(): ConflictException {
  return new ConflictException({ code: 'USERNAME_TAKEN', message: 'That username is already taken.' });
}
