import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  Get,
  HttpException,
  HttpStatus,
  Injectable,
  Module,
  NotFoundException,
  Param,
  Patch,
  Post,
  Put,
  Query,
  UnprocessableEntityException,
  UseInterceptors,
} from '@nestjs/common';
import {
  IsBoolean,
  IsIn,
  IsInt,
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
  type WishPerson,
  type WishView,
} from '@life-portal/shared-types';
import {
  audienceAllows,
  effectiveWishAudience,
  readWishLink,
  reservationHolds,
  reservationProblem,
  trustedToday,
  wishState,
} from '@life-portal/shared-domain';
import { AccessService, RequireModule } from '../access/access.module';
import { CurrentUser } from '../auth/current-user.decorator';
import { resolveToday, Today } from '../common/today';
import { FxModule, FxService } from '../fx/fx.module';
import { SettingsModule, SettingsService } from '../settings/settings.module';
import { SocialGraphService } from '../social-graph/social-graph.module';
import { SocialModule, SocialNoStore, SocialService } from '../social/social.module';
import { fetchPage, LinkRefused } from './link-fetch';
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
}

export class ReceivedDto {
  @IsBoolean() received!: boolean;
}

export class ReserveDto {
  @IsIn(RESERVATION_MODES) mode!: ReservationMode;
  @IsOptional() @Matches(DAY) giftBy?: string;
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

/**
 * LP-457: the wishlist as people see it. Every read of someone else's wishes checks, now: both
 * accounts have Social, the owner has Wishlist, no block either way, and each wish's audience
 * (its own, else the list's). Who reserved a wish anonymously is never said to anyone but them.
 */
@Injectable()
export class WishlistViewsService {
  constructor(
    private readonly data: WishlistService,
    private readonly access: AccessService,
    private readonly graph: SocialGraphService,
    private readonly settings: SettingsService,
    private readonly social: SocialService,
    private readonly fx: FxService,
  ) {}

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

  private async names(rows: WishRow[]): Promise<Map<string, WishPerson>> {
    const ids = [...new Set(rows.flatMap((row) => (row.reservation?.mode === 'visible' ? [row.reservation.userId] : [])))];
    return this.people(ids);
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

  private view(row: WishRow, sight: Sight, viewerId: string, today: string, names: Map<string, WishPerson>, preview = false): WishView {
    const state = wishState(row, today);
    const r = row.reservation;
    const showReservation = !!r && (!!r.giftedAt || reservationHolds(r, today));
    const mine = !preview && r?.userId === viewerId;
    const by = r?.mode === 'visible' ? names.get(r.userId) : undefined;
    return {
      id: String(row._id),
      ownerId: row.userId,
      title: row.title,
      ...(row.url ? { url: row.url } : {}),
      ...(row.notes ? { notes: row.notes } : {}),
      ...(row.priceCents !== undefined && row.priceCents !== null ? { priceCents: row.priceCents } : {}),
      currency: row.currency,
      state,
      ...(showReservation && r
        ? {
            reservation: {
              mode: r.mode,
              ...(by ? { by } : {}),
              ...(mine ? { mine: true as const } : {}),
              ...(mine && r.giftBy ? { giftBy: r.giftBy } : {}),
              ...(r.giftedAt ? { giftedAt: r.giftedAt } : {}),
            },
          }
        : {}),
      ...(row.receivedAt ? { receivedAt: row.receivedAt } : {}),
      createdAt: new Date(row.createdAt).toISOString(),
      ...(sight.owner
        ? { ...(row.audience ? { audience: row.audience } : {}), effectiveAudience: effectiveWishAudience(row.audience, sight.list) }
        : {}),
      ...(!sight.owner && !preview && state === 'open' ? { canReserve: true as const } : {}),
    };
  }

  async own(userId: string, today: string): Promise<OwnWishlist> {
    const [rows, list, display] = await Promise.all([this.data.own(userId), this.listAudience(userId), this.fx.displayFor(userId, today)]);
    const sight: Sight = { ownerId: userId, owner: true, friends: true, list };
    const names = await this.names(rows);
    return {
      audience: list,
      wishes: rows.map((row) => this.view(row, sight, userId, today, names)),
      summary: await this.data.summary(userId, today, display.fx),
    };
  }

  async person(viewerId: string, ownerId: string, today: string, preview?: 'friend' | 'stranger'): Promise<PersonWishlist> {
    const sight = await this.sight(viewerId, ownerId, preview);
    const rows = (await this.data.own(ownerId)).filter((row) => this.visible(row, sight));
    const [names, owners] = await Promise.all([this.names(rows), this.people([ownerId])]);
    const owner = owners.get(ownerId);
    if (!owner) throw new NotFoundException('This wishlist is not available.');
    return { owner, wishes: rows.map((row) => this.view(row, sight, viewerId, today, names, !!preview)) };
  }

  async one(viewerId: string, id: string, today: string): Promise<WishView & { owner: WishPerson }> {
    const row = await this.data.byId(id);
    if (!row) throw new NotFoundException('This wish is not available.');
    const sight = await this.sight(viewerId, row.userId);
    if (!this.visible(row, sight)) throw new NotFoundException('This wish is not available.');
    const [names, owners] = await Promise.all([this.names([row]), this.people([row.userId])]);
    const owner = owners.get(row.userId);
    if (!owner) throw new NotFoundException('This wish is not available.');
    return { ...this.view(row, sight, viewerId, today, names), owner };
  }

  async reserve(viewerId: string, id: string, dto: ReserveDto, today: string) {
    const row = await this.data.byId(id);
    if (!row) throw new NotFoundException('This wish is not available.');
    if (row.userId === viewerId) throw new BadRequestException('This is your own wish.');
    const sight = await this.sight(viewerId, row.userId);
    if (!this.visible(row, sight)) throw new NotFoundException('This wish is not available.');
    const problem = reservationProblem(dto.mode, dto.giftBy, today);
    if (problem) throw new UnprocessableEntityException(problem);
    const taken = await this.data.reserve(id, viewerId, dto.mode, dto.giftBy, today);
    if (!taken) throw new ConflictException(row.receivedAt ? 'They already have this one.' : 'Someone has already reserved this.');
    return this.one(viewerId, id, today);
  }

  async release(viewerId: string, id: string) {
    if (!(await this.data.release(id, viewerId))) throw new NotFoundException('You have no reservation on this wish.');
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
    const [names, owners] = await Promise.all([this.names(shown), this.people([...new Set(shown.map((row) => row.userId))])]);
    return {
      wishes: shown.flatMap((row) => {
        const owner = owners.get(row.userId);
        return owner ? [{ ...this.view(row, sights.get(row.userId)!, viewerId, today, names), owner }] : [];
      }),
    };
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
      return readWishLink(page.html, page.url);
    } catch (error) {
      if (error instanceof LinkRefused) throw new UnprocessableEntityException(error.message);
      throw error;
    }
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
    const currency = dto.currency ?? (((await this.settings.get(userId)).displayCurrency ?? 'GEL') as Currency);
    const row = await this.data.create(userId, { ...dto, title: dto.title.trim(), currency });
    return this.views.one(userId, String(row._id), dayOf(today));
  }

  /** Reads a shop's page for its title and price, to prefill a wish. */
  @Post('link')
  link(@CurrentUser('userId') userId: string, @Body() dto: WishLinkDto) {
    return this.views.link(userId, dto.url);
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
  release(@CurrentUser('userId') userId: string, @Param('id') id: string) {
    return this.views.release(userId, id);
  }

  @Post('wishes/:id/given')
  given(@CurrentUser('userId') userId: string, @Param('id') id: string, @Today() today: string) {
    return this.views.given(userId, id, dayOf(today));
  }

  @Patch(':id')
  async update(@CurrentUser('userId') userId: string, @Param('id') id: string, @Body() dto: UpdateWishDto, @Today() today: string) {
    await this.data.update(userId, id, { ...dto, ...(dto.title ? { title: dto.title.trim() } : {}) });
    return this.views.one(userId, id, dayOf(today));
  }

  @Put(':id/received')
  async received(@CurrentUser('userId') userId: string, @Param('id') id: string, @Body() dto: ReceivedDto, @Today() today: string) {
    await this.data.setReceived(userId, id, dto.received, dayOf(today));
    return this.views.one(userId, id, dayOf(today));
  }

  @Delete(':id')
  async remove(@CurrentUser('userId') userId: string, @Param('id') id: string) {
    await this.data.remove(userId, id);
    return { id, deleted: true };
  }
}

@Module({
  imports: [WishlistDataModule, SettingsModule, FxModule, SocialModule],
  controllers: [WishlistController],
  providers: [WishlistViewsService],
})
export class WishlistModule {}
