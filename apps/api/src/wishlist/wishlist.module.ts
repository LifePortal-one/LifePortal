import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  Module,
  NotFoundException,
  type OnModuleInit,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UnprocessableEntityException,
  UseInterceptors,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsMongoId,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { isValidObjectId } from 'mongoose';
import {
  AUDIENCES,
  RESERVATION_MODES,
  SUPPORTED_CURRENCIES,
  type Audience,
  type Currency,
  type OwnWishlist,
  type PersonWishlist,
  type ReservationMode,
  type ReservedByMe,
  type WishLinkPreview,
  type WishGroupView,
  type WishImage,
  type WishPerson,
  type WishReservationView,
  type WishView,
} from '@life-portal/shared-types';
import {
  audienceAllows,
  canLetGo,
  effectiveWishAudience,
  lapsesOf,
  onlyVisibleFor,
  readWishLink,
  reservationHolders,
  reservationHolds,
  reservationProblem,
  revealedAsGiven,
  trustedToday,
  wishState,
} from '@life-portal/shared-domain';
import { AccessService, RequireModule } from '../access/access.module';
import { CurrentUser } from '../auth/current-user.decorator';
import { resolveToday, Today } from '../common/today';
import { CONFIG, type AppConfig } from '../config/configuration';
import { FxModule, FxService } from '../fx/fx.module';
import { MessagesModule } from '../messages/messages.module';
import { MessagesService } from '../messages/messages.service';
import { NotificationsModule } from '../notifications/notifications.module';
import { NotificationsService } from '../notifications/notifications.service';
import { SettingsModule, SettingsService } from '../settings/settings.module';
import { SocialGraphService } from '../social-graph/social-graph.module';
import { SocialModule, SocialNoStore, SocialService } from '../social/social.module';
import { StorageModule } from '../storage/storage.module';
import { fetchPage, LinkRefused } from './link-fetch';
import { WishImagesService } from './wish-images';
import { WishlistDataModule, WishlistService, type WishRow } from './wishlist.data';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const URL_RULE = { protocols: ['http', 'https'], require_protocol: true };

export class CreateWishDto {
  @IsString() @MinLength(1) @MaxLength(160) title!: string;
  @IsOptional() @IsUrl(URL_RULE) @MaxLength(2000) url?: string;
  @IsOptional() @IsString() @MaxLength(2000) notes?: string;
  @IsOptional() @IsInt() @Min(0) @Max(100_000_000_00) priceCents?: number;
  @IsOptional() @IsIn(SUPPORTED_CURRENCIES) currency?: Currency;
  @IsOptional() @IsIn(AUDIENCES) audience?: Audience;
  /** LP-468: a shop's picture address (from the link preview), copied as the wish's picture. */
  @IsOptional() @IsUrl(URL_RULE) @MaxLength(2000) imageUrl?: string;
}

export class UpdateWishDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(160) title?: string;
  /** An empty string removes the link. */
  @ValidateIf((_, value: unknown) => value !== undefined && value !== '') @IsUrl(URL_RULE) @MaxLength(2000) url?: string;
  @IsOptional() @IsString() @MaxLength(2000) notes?: string;
  /** `null` removes the price. */
  @ValidateIf((_, value: unknown) => value !== undefined && value !== null) @IsInt() @Min(0) @Max(100_000_000_00) priceCents?: number | null;
  @IsOptional() @IsIn(SUPPORTED_CURRENCIES) currency?: Currency;
  /** `null`: follow the list's audience again. */
  @ValidateIf((_, value: unknown) => value !== undefined && value !== null) @IsIn(AUDIENCES) audience?: Audience | null;
  /** LP-468: a shop's picture address, copied as the wish's picture (replacing the one it had). */
  @IsOptional() @IsUrl(URL_RULE) @MaxLength(2000) imageUrl?: string;
}

/** LP-468: a photo of one's own for a wish, re-drawn on the phone, base64 JPEG. */
export class WishPhotoDto {
  @IsString() @MaxLength(1_800_000) photo!: string;
}

/** LP-468: the wisher's order, first is most wanted. */
export class WishOrderDto {
  @IsArray() @ArrayMaxSize(500) @IsMongoId({ each: true }) ids!: string[];
}

export class ReceivedDto {
  @IsBoolean() received!: boolean;
}

export class ReserveDto {
  @IsIn(RESERVATION_MODES) mode!: ReservationMode;
  @IsOptional() @Matches(DAY) giftBy?: string;
  /** LP-468: start a group gift, as its organiser. */
  @IsOptional() @IsBoolean() group?: boolean;
  /** LP-468: anyone who may see the wish joins the group without asking. */
  @IsOptional() @IsBoolean() open?: boolean;
}

export class GroupOpenDto {
  @IsBoolean() open!: boolean;
}

export class AnswerRequestDto {
  @IsBoolean() approve!: boolean;
}

export class InviteDto {
  @IsMongoId() userId!: string;
}

export class PledgeDto {
  /** `null`: nothing said. */
  @ValidateIf((_, value: unknown) => value !== null) @IsInt() @Min(0) @Max(100_000_000_00) cents!: number | null;
}

export class WishLinkDto {
  @IsString() @MaxLength(2000) url!: string;
}

/** What a viewer is to a wishlist's owner, once allowed to look at all. */
interface Sight {
  ownerId: string;
  owner: boolean;
  friends: boolean;
  list: Audience;
}

/** Everything one read needs besides the rows: names, pictures and whom the viewer is blocked with. */
interface Context {
  viewerId: string;
  today: string;
  names: Map<string, WishPerson>;
  images: Map<string, WishImage>;
  blocked: Set<string>;
  preview: boolean;
}

/**
 * LP-457: the wishlist as people see it. Every read of someone else's wishes checks, now: both
 * accounts have Social, the owner has Wishlist, no block either way, and each wish's audience
 * (its own, else the list's). Who reserved a wish anonymously is never said to anyone but them.
 *
 * LP-468: a group gift is shown to its members in full; to others who may see the wish, its size
 * (and its people when it gives in its own name) and whether they can join; to the wisher, nothing
 * that says it can be joined. Someone in a block with any member neither sees nor joins it.
 */
@Injectable()
export class WishlistViewsService implements OnModuleInit {
  constructor(
    private readonly data: WishlistService,
    private readonly access: AccessService,
    private readonly graph: SocialGraphService,
    private readonly settings: SettingsService,
    private readonly social: SocialService,
    private readonly fx: FxService,
    private readonly images: WishImagesService,
    private readonly messages: MessagesService,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit() {
    const url = (event: { targetId: string }) => `/wishlist?wish=${event.targetId.split(':')[0]}`;
    this.notifications.register({ type: 'wishReminder', requires: ['wishlist'], windowMs: 0, personal: true, collapseKey: (event) => event.targetId, url });
    for (const type of ['wishGroupRequest', 'wishGroupInvite', 'wishGroupJoined'] as const)
      this.notifications.register({ type, requires: ['wishlist'], windowMs: 0, collapseKey: (event) => `${event.targetId}:${event.actorId}`, url });
  }

  async listAudience(ownerId: string): Promise<Audience> {
    return (await this.settings.get(ownerId)).moduleVisibility?.wishlist ?? 'private';
  }

  /** How `viewerId` sees `ownerId`'s wishlist; 404 when they may not look at all. */
  async sight(viewerId: string, ownerId: string, preview?: 'friend' | 'stranger'): Promise<Sight> {
    if (viewerId === ownerId) {
      const list = await this.listAudience(ownerId);
      return preview ? { ownerId, owner: false, friends: preview === 'friend', list } : { ownerId, owner: true, friends: true, list };
    }
    const hidden = () => new NotFoundException('This wishlist is not available.');
    if (!isValidObjectId(ownerId)) throw hidden();
    const [owner, viewer, pair] = await Promise.all([
      this.access.forUser(ownerId).catch(() => null),
      this.access.forUser(viewerId),
      this.graph.between(viewerId, ownerId),
    ]);
    if (!owner || owner.page || !owner.access.social || !owner.access.wishlist || !viewer.access.social) throw hidden();
    if (pair?.blockedBy?.length) throw hidden();
    return { ownerId, owner: false, friends: pair?.state === 'accepted', list: await this.listAudience(ownerId) };
  }

  private visible(row: WishRow, sight: Sight): boolean {
    return sight.owner || audienceAllows(effectiveWishAudience(row.audience, sight.list), sight.friends);
  }

  /** Whether `userId` may see this wish now (a person invited to a group gift must). */
  private async canSee(userId: string, row: WishRow): Promise<boolean> {
    const sight = await this.sight(userId, row.userId).catch(() => null);
    return !!sight && !sight.owner && this.visible(row, sight);
  }

  private async people(ids: string[]): Promise<Map<string, WishPerson>> {
    if (!ids.length) return new Map();
    const found = await this.social.authors(ids);
    return new Map(
      [...found].map(([id, person]) => [
        id,
        { userId: person.userId, displayName: person.displayName, username: person.username, ...(person.avatarUrl ? { avatarUrl: person.avatarUrl } : {}) },
      ]),
    );
  }

  /** Names, pictures and blocks for these rows. Reading a name is not showing it: `view` decides. */
  private async context(rows: WishRow[], viewerId: string, today: string, preview = false): Promise<Context> {
    const ids = new Set<string>();
    for (const row of rows) {
      for (const id of reservationHolders(row.reservation)) ids.add(id);
      for (const request of row.reservation?.group?.requests ?? []) ids.add(request.userId);
      for (const lapse of lapsesOf(row, today)) lapse.userIds.forEach((id) => ids.add(id));
    }
    const [names, images, blocked] = await Promise.all([this.people([...ids]), this.images.signAll(rows), this.graph.blockedUserIds(viewerId)]);
    return { viewerId, today, names, images, blocked: new Set(blocked), preview };
  }

  private named(ids: string[], context: Context): WishPerson[] {
    return ids.flatMap((id) => {
      const person = context.blocked.has(id) ? undefined : context.names.get(id);
      return person ? [person] : [];
    });
  }

  /** The group as this viewer may see it, or nothing. */
  private groupView(row: WishRow, sight: Sight, context: Context, holds: boolean): WishGroupView | undefined {
    const r = row.reservation;
    const group = r?.group;
    if (!r || !group || !holds) return undefined;
    const memberIds = group.members.map((member) => member.userId);
    const wisher = sight.owner && !context.preview;
    if (wisher) {
      // The wisher learns who only when the group gives in its own name, or once its gift is revealed.
      return r.mode === 'visible' || revealedAsGiven(row, context.today) ? { size: memberIds.length, open: false, members: this.named(memberIds, context) } : undefined;
    }
    const isMember = !context.preview && memberIds.includes(context.viewerId);
    if (isMember) {
      const organiser = r.userId === context.viewerId;
      const pledged = group.members.reduce((sum, member) => sum + (member.pledgeCents ?? 0), 0);
      return {
        size: memberIds.length,
        open: group.open === true,
        member: true,
        ...(organiser ? { organiser: true as const } : {}),
        members: group.members.flatMap((member) => {
          const person = context.names.get(member.userId);
          return person
            ? [{ ...person, ...(member.userId === r.userId ? { organiser: true as const } : {}), ...(member.pledgeCents !== undefined ? { pledgeCents: member.pledgeCents } : {}) }]
            : [];
        }),
        ...(organiser ? { requests: this.named((group.requests ?? []).map((request) => request.userId), context) } : {}),
        ...(pledged ? { pledgedCents: pledged } : {}),
        ...(group.conversationId ? { conversationId: group.conversationId } : {}),
      };
    }
    if (memberIds.some((id) => context.blocked.has(id))) return undefined;
    const requested = !context.preview && (group.requests ?? []).some((request) => request.userId === context.viewerId);
    const invited = !context.preview && (group.invites ?? []).some((invite) => invite.userId === context.viewerId);
    return {
      size: memberIds.length,
      open: group.open === true,
      ...(requested ? { requested: true as const } : {}),
      ...(invited ? { invited: true as const } : {}),
      ...(!context.preview && !r.giftedAt && !requested ? { canJoin: true as const } : {}),
      ...(r.mode === 'visible' ? { members: this.named(memberIds, context) } : {}),
    };
  }

  private view(row: WishRow, sight: Sight, context: Context, mostWanted = false): WishView {
    const { today, viewerId, preview } = context;
    const state = wishState(row, today);
    const r = row.reservation;
    const holds = !!r && (!!r.giftedAt || reservationHolds(r, today));
    const holders = reservationHolders(r);
    const mine = !preview && !!r && holders.includes(viewerId);
    const wisher = sight.owner && !preview;
    const revealed = wisher && holds && revealedAsGiven(row, today);
    const shownBy = r && holds && (r.mode === 'visible' || revealed || mine) ? this.named([r.userId], context)[0] : undefined;
    const group = this.groupView(row, sight, context, holds);
    const reservation: WishReservationView | undefined =
      holds && r
        ? {
            mode: r.mode,
            ...(shownBy ? { by: shownBy } : {}),
            ...(mine ? { mine: true as const } : {}),
            // LP-468 (owner, 2026-12-16): the wisher sees the day, never who picked it.
            ...((mine || wisher) && r.giftBy ? { giftBy: r.giftBy } : {}),
            ...(r.giftedAt ? { giftedAt: r.giftedAt } : {}),
            ...(mine && canLetGo(r, today) ? { canLetGo: true as const } : {}),
            ...(revealed ? { revealed: 'given' as const } : {}),
            ...(group ? { group } : {}),
          }
        : undefined;
    const lapses = wisher ? lapsesOf(row, today).map((lapse) => ({ by: this.named(lapse.userIds, context), giftBy: lapse.giftBy })).filter((lapse) => lapse.by.length) : [];
    const canReserve = !sight.owner && !preview && state === 'open';
    const image = context.images.get(String(row._id));
    return {
      id: String(row._id),
      ownerId: row.userId,
      title: row.title,
      ...(row.url ? { url: row.url } : {}),
      ...(row.notes ? { notes: row.notes } : {}),
      ...(row.priceCents !== undefined && row.priceCents !== null ? { priceCents: row.priceCents } : {}),
      currency: row.currency,
      ...(image ? { image } : {}),
      state,
      ...(reservation ? { reservation } : {}),
      ...(mostWanted ? { mostWanted: true as const } : {}),
      ...(lapses.length ? { lapses } : {}),
      ...(row.receivedAt ? { receivedAt: row.receivedAt } : {}),
      createdAt: new Date(row.createdAt).toISOString(),
      ...(sight.owner
        ? { ...(row.audience ? { audience: row.audience } : {}), effectiveAudience: effectiveWishAudience(row.audience, sight.list) }
        : {}),
      ...(canReserve ? { canReserve: true as const } : {}),
      ...(canReserve && onlyVisibleFor(row, viewerId, today) ? { onlyVisible: true as const } : {}),
    };
  }

  /** A list in the wisher's order; the first still wished for is "most wanted" when there are two or more. */
  private list(rows: WishRow[], sight: Sight, context: Context): WishView[] {
    const open = rows.filter((row) => wishState(row, context.today) === 'open');
    const top = open.length > 1 ? String(open[0]._id) : undefined;
    return rows.map((row) => this.view(row, sight, context, String(row._id) === top));
  }

  async own(userId: string, today: string): Promise<OwnWishlist> {
    const [rows, list, display] = await Promise.all([this.data.own(userId), this.listAudience(userId), this.fx.displayFor(userId, today)]);
    const sight: Sight = { ownerId: userId, owner: true, friends: true, list };
    return {
      audience: list,
      wishes: this.list(rows, sight, await this.context(rows, userId, today)),
      summary: await this.data.summary(userId, today, display.fx),
    };
  }

  async person(viewerId: string, ownerId: string, today: string, preview?: 'friend' | 'stranger'): Promise<PersonWishlist> {
    const sight = await this.sight(viewerId, ownerId, preview);
    const rows = (await this.data.own(ownerId)).filter((row) => this.visible(row, sight));
    const [context, owners] = await Promise.all([this.context(rows, viewerId, today, !!preview), this.people([ownerId])]);
    const owner = owners.get(ownerId);
    if (!owner) throw new NotFoundException('This wishlist is not available.');
    return { owner, wishes: this.list(rows, sight, context) };
  }

  /** One wish, for whoever may see it now; 404 otherwise. */
  private async readable(viewerId: string, id: string): Promise<{ row: WishRow; sight: Sight }> {
    const row = await this.data.byId(id);
    if (!row) throw new NotFoundException('This wish is not available.');
    const sight = await this.sight(viewerId, row.userId);
    if (!this.visible(row, sight)) throw new NotFoundException('This wish is not available.');
    return { row, sight };
  }

  async one(viewerId: string, id: string, today: string): Promise<WishView & { owner: WishPerson }> {
    const { row, sight } = await this.readable(viewerId, id);
    const [context, owners] = await Promise.all([this.context([row], viewerId, today), this.people([row.userId])]);
    const owner = owners.get(row.userId);
    if (!owner) throw new NotFoundException('This wish is not available.');
    return { ...this.view(row, sight, context), owner };
  }

  async reserve(viewerId: string, id: string, dto: ReserveDto, today: string) {
    const { row, sight } = await this.readable(viewerId, id);
    if (sight.owner) throw new BadRequestException('This is your own wish.');
    if (reservationHolders(row.reservation).includes(viewerId) && reservationHolds(row.reservation, today))
      throw new ConflictException('You already have this one. A reservation’s day can’t be changed.');
    const problem = reservationProblem(dto.mode, dto.giftBy, today, onlyVisibleFor(row, viewerId, today));
    if (problem) throw new UnprocessableEntityException(problem);
    const taken = await this.data.reserve(row, viewerId, dto.mode, dto.giftBy, today, dto.group ? { open: dto.open === true } : undefined);
    if (!taken) throw new ConflictException(row.receivedAt ? 'They already have this one.' : 'Someone has already reserved this.');
    return this.one(viewerId, id, today);
  }

  async release(viewerId: string, id: string, today: string) {
    const row = await this.data.byId(id);
    const r = row?.reservation;
    if (!row || !r || r.userId !== viewerId) throw new NotFoundException('You have no reservation on this wish.');
    if ((r.group?.members.length ?? 0) > 1) throw new ConflictException('Others are giving it with you: leave the group instead.');
    if (!canLetGo(r, today)) throw new ConflictException('It is too close to the day you picked to let it go now. Mark it given once you have given it.');
    if (!(await this.data.release(row, viewerId, today))) throw new ConflictException('That changed just now. Look again.');
    if (r.group?.conversationId) await this.messages.syncGiftChat(r.group.conversationId, []);
    return { ok: true };
  }

  async given(viewerId: string, id: string, today: string) {
    if (!(await this.data.markGiven(id, viewerId, today))) throw new NotFoundException('You have no reservation on this wish.');
    return { ok: true };
  }

  /** What you reserved for other people and may still see: open reservations and given gifts. */
  async reserved(viewerId: string, today: string): Promise<ReservedByMe> {
    const rows = (await this.data.reservedBy(viewerId)).filter((row) => row.reservation?.giftedAt || reservationHolds(row.reservation, today));
    const sights = new Map<string, Sight | null>();
    for (const ownerId of new Set(rows.map((row) => row.userId)))
      sights.set(ownerId, await this.sight(viewerId, ownerId).catch(() => null));
    const shown = rows.filter((row) => {
      const sight = sights.get(row.userId);
      return !!sight && this.visible(row, sight);
    });
    const [context, owners] = await Promise.all([this.context(shown, viewerId, today), this.people([...new Set(shown.map((row) => row.userId))])]);
    return {
      wishes: shown.flatMap((row) => {
        const owner = owners.get(row.userId);
        return owner ? [{ ...this.view(row, sights.get(row.userId)!, context), owner }] : [];
      }),
    };
  }

  // ------------------------------------------------------------ group gifts (LP-468)

  /** A group gift the viewer may act on: they may see the wish, and are not its wisher. */
  private async groupWish(viewerId: string, id: string, today: string): Promise<WishRow> {
    const { row, sight } = await this.readable(viewerId, id);
    if (sight.owner) throw new NotFoundException('This group gift is not available.');
    if (!row.reservation?.group || !reservationHolds(row.reservation, today)) throw new NotFoundException('This wish has no group gift.');
    return row;
  }

  /** Whether `userId` is in a block with anyone in the group (they then neither join nor are invited). */
  private async blockedWithGroup(userId: string, row: WishRow): Promise<boolean> {
    const blocked = new Set(await this.graph.blockedUserIds(userId));
    return reservationHolders(row.reservation).some((id) => blocked.has(id));
  }

  private async notifyFrom(actorId: string, recipientId: string, type: 'wishGroupRequest' | 'wishGroupInvite' | 'wishGroupJoined', wishId: string) {
    const actor = (await this.people([actorId])).get(actorId);
    void this.notifications.notify({ type, recipientId, actorId, actorName: actor?.displayName ?? 'Someone', targetId: wishId });
  }

  private async syncChat(id: string) {
    const row = await this.data.byId(id);
    const conversationId = row?.reservation?.group?.conversationId;
    if (conversationId) await this.messages.syncGiftChat(conversationId, reservationHolders(row?.reservation));
  }

  /** The holder of a reservation turns it into a group gift. */
  async startGroup(viewerId: string, id: string, open: boolean, today: string) {
    const { row } = await this.readable(viewerId, id);
    if (row.reservation?.userId !== viewerId || !reservationHolds(row.reservation, today)) throw new NotFoundException('You have no reservation on this wish.');
    if (row.reservation.group) return this.one(viewerId, id, today);
    if (!(await this.data.startGroup(row, viewerId, open))) throw new ConflictException('That changed just now. Look again.');
    return this.one(viewerId, id, today);
  }

  async setOpen(viewerId: string, id: string, open: boolean, today: string) {
    const row = await this.groupWish(viewerId, id, today);
    if (row.reservation?.userId !== viewerId) throw new ForbiddenException('Only the organiser can change who may join.');
    await this.data.setGroupOpen(row, viewerId, open);
    return this.one(viewerId, id, today);
  }

  async join(viewerId: string, id: string, today: string) {
    const row = await this.groupWish(viewerId, id, today);
    if (row.reservation?.giftedAt) throw new ConflictException('This gift has been given already.');
    // Someone in a block with a member is answered as if there were no group to join.
    if (await this.blockedWithGroup(viewerId, row)) throw new NotFoundException('This wish has no group gift.');
    const change = await this.data.join(row, viewerId);
    if (!change) throw new ConflictException('The group is full, or it changed just now.');
    if (change.kind === 'requested') await this.notifyFrom(viewerId, row.reservation!.userId, 'wishGroupRequest', id);
    if (change.kind === 'joined') await this.syncChat(id);
    return this.one(viewerId, id, today);
  }

  async cancelRequest(viewerId: string, id: string, today: string) {
    await this.data.cancelRequest(id, viewerId);
    return this.one(viewerId, id, today);
  }

  async answer(viewerId: string, id: string, userId: string, approve: boolean, today: string) {
    const row = await this.groupWish(viewerId, id, today);
    if (row.reservation?.userId !== viewerId) throw new ForbiddenException('Only the organiser lets people in.');
    if (approve && (!(await this.canSee(userId, row)) || (await this.blockedWithGroup(userId, row)))) {
      await this.data.answerRequest(row, viewerId, userId, false);
      throw new ConflictException('They can no longer join this gift.');
    }
    if (!(await this.data.answerRequest(row, viewerId, userId, approve))) throw new ConflictException('That changed just now. Look again.');
    if (approve) {
      await this.syncChat(id);
      await this.notifyFrom(viewerId, userId, 'wishGroupJoined', id);
    }
    return this.one(viewerId, id, today);
  }

  async invite(viewerId: string, id: string, userId: string, today: string) {
    const row = await this.groupWish(viewerId, id, today);
    const group = row.reservation!.group!;
    if (!group.members.some((member) => member.userId === viewerId)) throw new ForbiddenException('Only people in the group can invite.');
    if (!group.open && row.reservation!.userId !== viewerId) throw new ForbiddenException('Only the organiser invites people to this group.');
    if (userId === row.userId || !(await this.canSee(userId, row)) || (await this.blockedWithGroup(userId, row)))
      throw new UnprocessableEntityException('They can’t see this wish, so they can’t be invited.');
    if (await this.data.invite(row, viewerId, userId)) await this.notifyFrom(viewerId, userId, 'wishGroupInvite', id);
    return this.one(viewerId, id, today);
  }

  async leave(viewerId: string, id: string, today: string) {
    const row = await this.groupWish(viewerId, id, today);
    if (!reservationHolders(row.reservation).includes(viewerId)) throw new NotFoundException('You are not in this group.');
    if (!canLetGo(row.reservation, today)) throw new ConflictException('It is too close to the day the group picked to leave now.');
    const conversationId = row.reservation?.group?.conversationId;
    const result = await this.data.leave(row, viewerId, today);
    if (!result.left) throw new ConflictException('That changed just now. Look again.');
    if (conversationId) await this.messages.syncGiftChat(conversationId, result.members);
    return { ok: true };
  }

  async pledge(viewerId: string, id: string, cents: number | null, today: string) {
    await this.groupWish(viewerId, id, today);
    if (!(await this.data.pledge(id, viewerId, cents))) throw new NotFoundException('You are not in this group.');
    return this.one(viewerId, id, today);
  }

  /** Opens the group's chat, starting it the first time; every member is in it, and only they. */
  async chat(viewerId: string, id: string, today: string): Promise<{ conversationId: string }> {
    const row = await this.groupWish(viewerId, id, today);
    const group = row.reservation!.group!;
    if (!group.members.some((member) => member.userId === viewerId)) throw new ForbiddenException('Only people in the group can open its chat.');
    if (group.conversationId) return { conversationId: group.conversationId };
    const created = await this.messages.createGiftChat(viewerId, id, row.title, reservationHolders(row.reservation));
    const kept = await this.data.setConversation(id, created);
    if (kept && kept !== created) await this.messages.syncGiftChat(created, []);
    return { conversationId: kept ?? created };
  }

  // ------------------------------------------------------------ pictures (LP-468)

  /** Copies a shop's picture as the wish's; a picture that cannot be read leaves the wish as it was. */
  async importImage(userId: string, id: string, url: string): Promise<void> {
    if (!this.images.available) return;
    const image = await this.images.fromShop(url);
    if (!image) return;
    const file = await this.images.store(userId, id, image);
    await this.images.delete(await this.data.setImage(userId, id, file));
  }

  async uploadImage(userId: string, id: string, photo: string, today: string) {
    const file = await this.images.store(userId, id, this.images.fromUpload(photo));
    try {
      await this.images.delete(await this.data.setImage(userId, id, file));
    } catch (error) {
      await this.images.delete(file);
      throw error;
    }
    return this.one(userId, id, today);
  }

  async removeImage(userId: string, id: string, today: string) {
    await this.images.delete(await this.data.setImage(userId, id, null));
    return this.one(userId, id, today);
  }

  async remove(userId: string, id: string) {
    const row = await this.data.remove(userId, id);
    await this.images.delete(row.image);
    if (row.reservation?.group?.conversationId) await this.messages.syncGiftChat(row.reservation.group.conversationId, []);
  }

  // ------------------------------------------------------------ reading a shop's link

  private readonly linkReads = new Map<string, number[]>();

  async link(userId: string, raw: string): Promise<WishLinkPreview> {
    // 30 pages in 10 minutes per person: enough to paste links all evening, not to crawl with.
    const now = Date.now();
    const recent = (this.linkReads.get(userId) ?? []).filter((at) => now - at < 600_000);
    if (recent.length >= 30) throw new HttpException('Too many links at once. Try again in a few minutes.', HttpStatus.TOO_MANY_REQUESTS);
    this.linkReads.set(userId, [...recent, now]);
    if (this.linkReads.size > 5000) this.linkReads.delete(this.linkReads.keys().next().value as string);
    try {
      const page = await fetchPage(raw.trim());
      const read = readWishLink(page.html, page.url);
      const imagePreview = read.imageUrl && this.images.available ? await this.images.preview(read.imageUrl) : undefined;
      return { ...read, ...(imagePreview ? { imagePreview } : {}) };
    } catch (error) {
      if (error instanceof LinkRefused) throw new UnprocessableEntityException(error.message);
      throw error;
    }
  }
}

/**
 * LP-468: reminders to whoever holds a dated reservation (alone or in a group): the last day to let
 * it go, the day itself, and the day after a day that passed without it. Each goes once; the text
 * on the lock screen names no wish and no wisher. Off with `DISABLE_SCHEDULES`.
 */
@Injectable()
export class WishRemindersJob {
  private readonly logger = new Logger(WishRemindersJob.name);

  constructor(
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly data: WishlistService,
    private readonly notifications: NotificationsService,
  ) {}

  // 07:00 UTC: morning in Europe, before the day in the Americas is half over.
  @Cron('0 7 * * *', { name: 'wish-reminders' })
  async daily(): Promise<void> {
    if (this.config.disableSchedules) return;
    await this.run(resolveToday()).catch((error) => this.logger.warn(`Wish reminders failed: ${error instanceof Error ? error.message : 'error'}`));
  }

  /** Exposed for tests: everything the daily job does on `today`. */
  async run(today: string): Promise<number> {
    let sent = 0;
    for (const { row, kind } of await this.data.claimReminders(today)) {
      for (const recipientId of reservationHolders(row.reservation)) {
        void this.notifications.remind({ type: 'wishReminder', recipientId, targetId: `${String(row._id)}:${kind}` });
        sent += 1;
      }
    }
    return sent;
  }
}

/** The browser's day, trusted only within a day of the server's (reservations lapse by date). */
const dayOf = (asked: string) => trustedToday(asked, resolveToday());

@RequireModule('wishlist')
@UseInterceptors(SocialNoStore)
@Controller('wishlist')
export class WishlistController {
  constructor(
    private readonly data: WishlistService,
    private readonly views: WishlistViewsService,
    private readonly settings: SettingsService,
  ) {}

  @Get()
  own(@CurrentUser('userId') userId: string, @Today() today: string) {
    return this.views.own(userId, dayOf(today));
  }

  @Post()
  async create(@CurrentUser('userId') userId: string, @Body() dto: CreateWishDto, @Today() today: string) {
    const { imageUrl, ...fields } = dto;
    const currency = fields.currency ?? (((await this.settings.get(userId)).displayCurrency ?? 'GEL') as Currency);
    const row = await this.data.create(userId, { ...fields, title: fields.title.trim(), currency });
    if (imageUrl) await this.views.importImage(userId, String(row._id), imageUrl);
    return this.views.one(userId, String(row._id), dayOf(today));
  }

  /** Reads a shop's page for its title, price and picture, to prefill a wish. */
  @Post('link')
  link(@CurrentUser('userId') userId: string, @Body() dto: WishLinkDto) {
    return this.views.link(userId, dto.url);
  }

  /** LP-468: the wisher's order. */
  @Put('order')
  async order(@CurrentUser('userId') userId: string, @Body() dto: WishOrderDto) {
    await this.data.order(userId, dto.ids);
    return { ok: true };
  }

  @Get('reserved')
  reserved(@CurrentUser('userId') userId: string, @Today() today: string) {
    return this.views.reserved(userId, dayOf(today));
  }

  @Get('people/:userId')
  person(
    @CurrentUser('userId') viewerId: string,
    @Param('userId') ownerId: string,
    @Today() today: string,
    @Query('preview') preview?: string,
  ) {
    // A preview is only of your own list, as a friend or a stranger would see it.
    const as = viewerId === ownerId && (preview === 'friend' || preview === 'stranger') ? preview : undefined;
    return this.views.person(viewerId, ownerId, dayOf(today), as);
  }

  @Get('wishes/:id')
  one(@CurrentUser('userId') userId: string, @Param('id') id: string, @Today() today: string) {
    return this.views.one(userId, id, dayOf(today));
  }

  @Put('wishes/:id/reservation')
  reserve(@CurrentUser('userId') userId: string, @Param('id') id: string, @Body() dto: ReserveDto, @Today() today: string) {
    return this.views.reserve(userId, id, dto, dayOf(today));
  }

  @Delete('wishes/:id/reservation')
  release(@CurrentUser('userId') userId: string, @Param('id') id: string, @Today() today: string) {
    return this.views.release(userId, id, dayOf(today));
  }

  @Post('wishes/:id/given')
  given(@CurrentUser('userId') userId: string, @Param('id') id: string, @Today() today: string) {
    return this.views.given(userId, id, dayOf(today));
  }

  // ---------------------------------------------------------------- group gifts (LP-468)

  /** The holder of a reservation makes it a group gift. */
  @Post('wishes/:id/group')
  startGroup(@CurrentUser('userId') userId: string, @Param('id') id: string, @Body() dto: GroupOpenDto, @Today() today: string) {
    return this.views.startGroup(userId, id, dto.open, dayOf(today));
  }

  @Patch('wishes/:id/group')
  setOpen(@CurrentUser('userId') userId: string, @Param('id') id: string, @Body() dto: GroupOpenDto, @Today() today: string) {
    return this.views.setOpen(userId, id, dto.open, dayOf(today));
  }

  /** Join (open group, or invited), or ask to. */
  @Post('wishes/:id/group/join')
  join(@CurrentUser('userId') userId: string, @Param('id') id: string, @Today() today: string) {
    return this.views.join(userId, id, dayOf(today));
  }

  /** Take back a request to join. */
  @Delete('wishes/:id/group/join')
  cancelRequest(@CurrentUser('userId') userId: string, @Param('id') id: string, @Today() today: string) {
    return this.views.cancelRequest(userId, id, dayOf(today));
  }

  @Put('wishes/:id/group/requests/:userId')
  answer(@CurrentUser('userId') userId: string, @Param('id') id: string, @Param('userId') requesterId: string, @Body() dto: AnswerRequestDto, @Today() today: string) {
    return this.views.answer(userId, id, requesterId, dto.approve, dayOf(today));
  }

  @Post('wishes/:id/group/invites')
  invite(@CurrentUser('userId') userId: string, @Param('id') id: string, @Body() dto: InviteDto, @Today() today: string) {
    return this.views.invite(userId, id, dto.userId, dayOf(today));
  }

  @Delete('wishes/:id/group/members/me')
  leave(@CurrentUser('userId') userId: string, @Param('id') id: string, @Today() today: string) {
    return this.views.leave(userId, id, dayOf(today));
  }

  @Put('wishes/:id/group/pledge')
  pledge(@CurrentUser('userId') userId: string, @Param('id') id: string, @Body() dto: PledgeDto, @Today() today: string) {
    return this.views.pledge(userId, id, dto.cents, dayOf(today));
  }

  @Post('wishes/:id/group/chat')
  chat(@CurrentUser('userId') userId: string, @Param('id') id: string, @Today() today: string) {
    return this.views.chat(userId, id, dayOf(today));
  }

  // ---------------------------------------------------------------- the wisher's own wish

  @Patch(':id')
  async update(@CurrentUser('userId') userId: string, @Param('id') id: string, @Body() dto: UpdateWishDto, @Today() today: string) {
    const { imageUrl, ...fields } = dto;
    await this.data.update(userId, id, { ...fields, ...(fields.title ? { title: fields.title.trim() } : {}) });
    if (imageUrl) await this.views.importImage(userId, id, imageUrl);
    return this.views.one(userId, id, dayOf(today));
  }

  /** LP-468: a photo of one's own as the wish's picture. */
  @Put(':id/image')
  uploadImage(@CurrentUser('userId') userId: string, @Param('id') id: string, @Body() dto: WishPhotoDto, @Today() today: string) {
    return this.views.uploadImage(userId, id, dto.photo, dayOf(today));
  }

  @Delete(':id/image')
  removeImage(@CurrentUser('userId') userId: string, @Param('id') id: string, @Today() today: string) {
    return this.views.removeImage(userId, id, dayOf(today));
  }

  @Put(':id/received')
  async received(@CurrentUser('userId') userId: string, @Param('id') id: string, @Body() dto: ReceivedDto, @Today() today: string) {
    await this.data.setReceived(userId, id, dto.received, dayOf(today));
    return this.views.one(userId, id, dayOf(today));
  }

  @Delete(':id')
  async remove(@CurrentUser('userId') userId: string, @Param('id') id: string) {
    await this.views.remove(userId, id);
    return { id, deleted: true };
  }
}

@Module({
  imports: [WishlistDataModule, SettingsModule, FxModule, SocialModule, StorageModule, MessagesModule, NotificationsModule],
  controllers: [WishlistController],
  providers: [WishlistViewsService, WishImagesService, WishRemindersJob],
})
export class WishlistModule {}
