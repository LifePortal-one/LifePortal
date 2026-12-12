import { Body, Controller, Get, Header, Headers, HttpCode, Inject, Injectable, Logger, Module, Post, Query } from '@nestjs/common';
import { InjectConnection, InjectModel, MongooseModule, Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';
import { Type } from 'class-transformer';
import type { Connection, Model } from 'mongoose';
import { USAGE_RANGES, USAGE_RETENTION_WINDOW_DAYS, VISIT_PAGES, type SiteCount, type SiteCountMetric, type UsageKind, type UsageRange, type UsageReport, type VisitPage, type Arrival } from '@life-portal/shared-types';
import { addDays, arrivalFrom, campaignKey, usageReport, type UsageEvent } from '@life-portal/shared-domain';
import { AccessService } from '../access/access.module';
import { CurrentUser, Public } from '../auth/current-user.decorator';
import { AsPerson } from '../auth/acting';
import { CONFIG, type AppConfig } from '../config/configuration';
import { cleanTrybeCode } from '../billing/trybe-rules';
import { KeptReports } from './kept-reports';

/** The zone a timestamp's day is read in. The app's people are in Georgia; a day string is used as it is. */
export const USAGE_TIMEZONE = 'Asia/Tbilisi';

export interface UsageSource {
  collection: string;
  kind: UsageKind;
  /** The field holding the person. */
  user: string;
  /** A stored calendar day, or (`at`) a timestamp turned into a day in `USAGE_TIMEZONE`. */
  day?: string;
  at?: string;
  match?: Record<string, unknown>;
}

/**
 * Where activity is read from: one line per kind of record. Only who and which day is read,
 * never what the record says.
 */
export const USAGE_SOURCES: UsageSource[] = [
  { collection: 'meal_entries', kind: 'food', user: 'userId', day: 'day' },
  // Spec 060: imported workouts were done elsewhere, before; they are not use of the app.
  { collection: 'workout_sessions', kind: 'training', user: 'userId', day: 'day', match: { imported: { $exists: false } } },
  { collection: 'weigh_ins', kind: 'weight', user: 'userId', day: 'day' },
  { collection: 'food_posts', kind: 'post', user: 'userId', at: 'createdAt', match: { deleted: { $ne: true }, repostOf: { $exists: false } } },
  { collection: 'post_comments', kind: 'social', user: 'userId', at: 'createdAt' },
  { collection: 'post_likes', kind: 'social', user: 'userId', at: 'createdAt' },
  { collection: 'post_comment_likes', kind: 'social', user: 'userId', at: 'createdAt' },
  { collection: 'messages', kind: 'social', user: 'senderId', at: 'createdAt' },
];

type Pair = { userId: string; day: string };

/** LP-45: counters are kept this long (a year, for comparing seasons), then Mongo deletes them. */
export const SITE_COUNT_RETENTION_DAYS = 400;

/**
 * LP-45: one daily counter: a day (in `USAGE_TIMEZONE`), a metric, a bounded key, a count, and
 * when it goes. Nothing else: no address, no cookie, no browser, no path beyond the page's name,
 * no referring address beyond its group. Like `sync_health_daily`, it cannot name anyone.
 */
@Schema({ collection: 'site_counts_daily', timestamps: false, versionKey: false })
export class SiteCountRow {
  @Prop({ required: true }) day!: string;
  @Prop({ required: true }) metric!: string;
  @Prop({ required: true }) key!: string;
  @Prop({ required: true, default: 0 }) count!: number;
  @Prop({ required: true }) expiresAt!: Date;
}
export const SiteCountSchema = SchemaFactory.createForClass(SiteCountRow);
SiteCountSchema.index({ day: 1, metric: 1, key: 1 }, { unique: true });
SiteCountSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

/**
 * LP-332: opens of a creator link (`/join?trybe=<code>`) per day and code, for Menu → Creators →
 * Performance. A day, the code and a count: no address, cookie, browser or account, so it is
 * counted whatever the cookie choice and kept (ACCOUNT_PLAN: no person). Fed by the public visit
 * beacon below; there is no route of its own.
 */
@Schema({ collection: 'trybe_link_visits', timestamps: false, versionKey: false })
export class LinkVisitRow {
  @Prop({ required: true }) day!: string;
  @Prop({ required: true }) code!: string;
  @Prop({ required: true, default: 0 }) count!: number;
  /** LP-355: of `count`, the opens that came through the creator's bio link (`via=bio`). */
  @Prop() bio?: number;
}
export const LinkVisitSchema = SchemaFactory.createForClass(LinkVisitRow);
LinkVisitSchema.index({ day: 1, code: 1 }, { unique: true });
LinkVisitSchema.index({ code: 1 });

/** Distinct link codes counted in a day; the rest of the day's made-up codes are not counted. */
export const LINK_CODES_PER_DAY = 500;

/** Today in `USAGE_TIMEZONE`, the day sign-ups are counted in too. */
export function usageDay(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: USAGE_TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

/** Crawlers and link previews are not visitors. */
const BOT = /bot|crawl|spider|slurp|preview|facebookexternalhit|whatsapp|telegram|discord|embedly|headless|lighthouse|monitor|curl|wget|python|axios|node-fetch/i;

/**
 * LP-45: the counters behind "where visitors come from and where sign-up loses them". Counting
 * is never awaited by the request it describes and never throws.
 */
@Injectable()
export class SiteCountsService {
  private readonly logger = new Logger(SiteCountsService.name);
  constructor(
    @InjectModel(SiteCountRow.name) private readonly rows: Model<SiteCountRow>,
    @InjectModel(LinkVisitRow.name) private readonly links: Model<LinkVisitRow>,
  ) {}

  /** LP-332: codes counted today, so a flood of made-up codes stops at `LINK_CODES_PER_DAY`. */
  private linkCodes = { day: '', codes: new Set<string>() };

  /**
   * LP-332: one open of `/join?trybe=<code>`. Only a code that looks like one, not from a crawler,
   * at most `LINK_CODES_PER_DAY` distinct codes a day. Never awaited, never throws.
   */
  linkVisit(code: unknown, userAgent: string | undefined, now = new Date(), via?: unknown): void {
    const clean = cleanTrybeCode(code);
    if (!clean || !userAgent || BOT.test(userAgent)) return;
    const day = usageDay(now);
    if (this.linkCodes.day !== day) this.linkCodes = { day, codes: new Set() };
    if (!this.linkCodes.codes.has(clean)) {
      if (this.linkCodes.codes.size >= LINK_CODES_PER_DAY) return;
      this.linkCodes.codes.add(clean);
    }
    // LP-355: a bio-link open counts for the video too, and separately as `bio`.
    void this.links.updateOne({ day, code: clean }, { $inc: { count: 1, ...(via === 'bio' ? { bio: 1 } : {}) } }, { upsert: true }).catch((error: unknown) => this.logger.warn(`could not count a link visit: ${(error as Error).message}`));
  }

  /** LP-332: every link code's opens, all days together (optionally only these codes). */
  async linkVisits(codes?: string[], options: { bio?: boolean } = {}): Promise<Record<string, number>> {
    const rows = await this.links.aggregate<{ _id: string; count: number }>([
      ...(codes ? [{ $match: { code: { $in: codes } } }] : []),
      { $group: { _id: '$code', count: { $sum: options.bio ? { $ifNull: ['$bio', 0] } : '$count' } } },
    ]);
    return Object.fromEntries(rows.map((row) => [row._id, row.count]));
  }

  count(entries: [SiteCountMetric, string][], now = new Date()): void {
    const day = usageDay(now);
    const expiresAt = new Date(Date.parse(`${day}T00:00:00Z`) + (SITE_COUNT_RETENTION_DAYS + 1) * DAY_MS);
    void this.rows
      .bulkWrite(
        entries.map(([metric, key]) => ({ updateOne: { filter: { day, metric, key }, update: { $inc: { count: 1 }, $setOnInsert: { expiresAt } }, upsert: true } })),
        { ordered: false },
      )
      .catch((error: unknown) => this.logger.warn(`could not count: ${(error as Error).message}`));
  }

  /** Campaign keys counted today, so a flood of made-up tags stops at `CAMPAIGNS_PER_DAY` (then "other"). */
  private campaigns = { day: '', keys: new Set<string>() };

  /**
   * A visit to a public page; the first page of a visit also counts where it came from and, when
   * its link carried campaign tags (spec 059), which campaign. Tags are cleaned to a short safe
   * form; only the group, source and campaign are kept, as counts.
   */
  visit(page: VisitPage, from: string | undefined, landing: boolean, userAgent: string | undefined, ownHosts: string[], tags: { source?: string; medium?: string; campaign?: string } = {}): void {
    if (!userAgent || BOT.test(userAgent)) return;
    const entries: [SiteCountMetric, string][] = [['visit', page]];
    if (landing) {
      const search = new URLSearchParams({ ...(tags.source ? { utm_source: tags.source } : {}), ...(tags.medium ? { utm_medium: tags.medium } : {}), ...(tags.campaign ? { utm_campaign: tags.campaign } : {}) });
      const arrival = arrivalFrom(`?${search.toString()}`, from, ownHosts);
      entries.push(['source', arrival.group]);
      if (arrival.source || arrival.campaign) {
        const day = usageDay(new Date());
        if (this.campaigns.day !== day) this.campaigns = { day, keys: new Set() };
        let key = campaignKey(arrival);
        if (!this.campaigns.keys.has(key) && this.campaigns.keys.size >= CAMPAIGNS_PER_DAY) key = 'other|other';
        else this.campaigns.keys.add(key);
        entries.push(['campaign', key]);
      }
    }
    this.count(entries);
  }

  /** LP-45: a sign-up code went to a new address. */
  codeSent(): void {
    this.count([['codeSent', 'all']]);
  }

  async since(sinceDay: string): Promise<SiteCount[]> {
    const rows = await this.rows.find({ day: { $gte: sinceDay } }).select('day metric key count').lean();
    return rows.map((row) => ({ day: row.day, metric: row.metric as SiteCountMetric, key: row.key, count: row.count }));
  }
}

/** The database calls behind the report, so a test can stand in for Mongo. */
export interface UsageStore {
  /** Distinct (person, day) pairs of one source since a day. */
  pairs(source: UsageSource, sinceDay: string, today: string): Promise<Pair[]>;
  signups(sinceDay: string): Promise<Pair[]>;
  accounts(): Promise<number>;
  /** Spec 059: accounts made since a day, with their arrival; never the team's. */
  arrivals(sinceDay: string): Promise<{ userId: string; day: string; arrival?: Arrival }[]>;
  /** Spec 059: rows of one source written per day since a day (meals, workouts, …): counts only. */
  rowsPerDay(source: UsageSource, sinceDay: string, today: string): Promise<{ day: string; count: number }[]>;
}
export const USAGE_STORE = 'USAGE_STORE';

const DAY_MS = 24 * 60 * 60 * 1000;
/** A day before the day starts in UTC, so no zone's day is cut short; days are filtered after. */
const startOf = (day: string) => new Date(new Date(day + 'T00:00:00Z').getTime() - DAY_MS);
const field = (name: string) => '$' + name;
const dayOf = (name: string) => ({ $dateToString: { format: '%Y-%m-%d', date: field(name), timezone: USAGE_TIMEZONE } });

@Injectable()
export class MongoUsageStore implements UsageStore {
  constructor(@InjectConnection() private readonly connection: Connection) {}

  async pairs(source: UsageSource, sinceDay: string, today: string): Promise<Pair[]> {
    const day = source.day ? field(source.day) : dayOf(source.at as string);
    const match = source.day
      ? { [source.day]: { $gte: sinceDay, $lte: today } }
      : { [source.at as string]: { $gte: startOf(sinceDay) } };
    const rows = await this.connection
      .collection(source.collection)
      .aggregate<{ _id: { u: string; d: string } }>([
        { $match: { ...match, ...source.match } },
        { $group: { _id: { u: field(source.user), d: day } } },
      ])
      .toArray();
    return rows.map((row) => ({ userId: String(row._id.u), day: String(row._id.d) }));
  }

  async signups(sinceDay: string): Promise<Pair[]> {
    const rows = await this.connection
      .collection('users')
      .aggregate<{ _id: unknown; d: string }>([
        // Spec 040: a page is not a person and is not a sign-up.
        { $match: { createdAt: { $gte: startOf(sinceDay) }, kind: { $ne: 'page' } } },
        { $project: { d: dayOf('createdAt') } },
      ])
      .toArray();
    return rows.map((row) => ({ userId: String(row._id), day: row.d }));
  }

  accounts(): Promise<number> {
    return this.connection.collection('users').countDocuments({ kind: { $ne: 'page' } });
  }

  async arrivals(sinceDay: string): Promise<{ userId: string; day: string; arrival?: Arrival }[]> {
    const rows = await this.connection
      .collection('users')
      .aggregate<{ _id: unknown; d: string; arrival?: Arrival }>([
        { $match: { createdAt: { $gte: startOf(sinceDay) }, kind: { $ne: 'page' }, cohort: { $ne: 'team' } } },
        { $project: { d: dayOf('createdAt'), arrival: 1 } },
      ])
      .toArray();
    return rows.map((row) => ({ userId: String(row._id), day: row.d, ...(row.arrival ? { arrival: row.arrival } : {}) }));
  }

  async rowsPerDay(source: UsageSource, sinceDay: string, today: string): Promise<{ day: string; count: number }[]> {
    const day = source.day ? field(source.day) : dayOf(source.at as string);
    const match = source.day ? { [source.day]: { $gte: sinceDay, $lte: today } } : { [source.at as string]: { $gte: startOf(sinceDay) } };
    const rows = await this.connection
      .collection(source.collection)
      .aggregate<{ _id: string; n: number }>([{ $match: { ...match, ...source.match } }, { $group: { _id: day, n: { $sum: 1 } } }])
      .toArray();
    return rows.map((row) => ({ day: String(row._id), count: row.n }));
  }
}

/**
 * Numbers (roadmap step 3): how many people use the app and what for, for the developer. Read
 * straight from the records, by collection name, and reduced to counts by `usageReport()`; the
 * answer never holds an id. Beside `AccountService` this is the only code that reads other
 * modules' collections by name, and it only ever reads who and when.
 */
@Injectable()
export class UsageService {
  constructor(
    @Inject(USAGE_STORE) private readonly store: UsageStore,
    private readonly access: AccessService,
    private readonly counts: SiteCountsService,
  ) {}

  private readonly reports = new KeptReports<UsageReport>();

  async report(userId: string, range: UsageRange, today: string): Promise<UsageReport> {
    this.access.requireDeveloper(userId);
    return this.reports.get(`${range}|${today}`, () => this.work(range, today));
  }

  private async work(range: UsageRange, today: string): Promise<UsageReport> {
    const since = addDays(today, -(Math.max(range, USAGE_RETENTION_WINDOW_DAYS) - 1));
    const [totalAccounts, signups, counts, ...perSource] = await Promise.all([
      this.store.accounts(),
      this.store.signups(since),
      this.counts.since(since),
      ...USAGE_SOURCES.map((source) => this.store.pairs(source, since, today)),
    ]);
    const within = (pair: Pair) => pair.day >= since && pair.day <= today;
    const events: UsageEvent[] = perSource.flatMap((pairs, index) =>
      pairs.filter(within).map((pair) => ({ ...pair, kind: USAGE_SOURCES[index].kind })),
    );
    return usageReport({ today, range, totalAccounts, signups: signups.filter(within), events, counts: counts as SiteCount[] });
  }
}

const DAY_PATTERN = new RegExp('^[0-9]{4}-[0-9]{2}-[0-9]{2}$');

export class UsageQueryDto {
  @IsOptional() @Type(() => Number) @IsIn(USAGE_RANGES) range?: UsageRange;
  /** The developer's own calendar day; the server's day is not theirs. */
  @Matches(DAY_PATTERN) today!: string;
}

@AsPerson()
@Controller('usage')
export class UsageController {
  constructor(private readonly usage: UsageService) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  report(@CurrentUser('userId') userId: string, @Query() query: UsageQueryDto): Promise<UsageReport> {
    return this.usage.report(userId, query.range ?? 30, query.today);
  }
}

/** Distinct campaigns counted in a day before the rest count as "other". */
export const CAMPAIGNS_PER_DAY = 100;

class VisitDto {
  @IsIn(VISIT_PAGES) page!: VisitPage;
  /** The referring host only (the browser sends no path or query); absent within the site. */
  @IsOptional() @IsString() @MaxLength(253) from?: string;
  /** The first page of this visit: only that one says where the visit came from. */
  @IsOptional() @IsIn([true, false]) landing?: boolean;
  /** Spec 059: the first page's campaign tags (`utm_source`, `utm_medium`, `utm_campaign`). */
  @IsOptional() @IsString() @MaxLength(100) source?: string;
  @IsOptional() @IsString() @MaxLength(100) medium?: string;
  @IsOptional() @IsString() @MaxLength(100) campaign?: string;
  /** LP-332: on `join`, the creator link's code (`?trybe=`), counted per day and code only. */
  @IsOptional() @IsString() @MaxLength(40) trybe?: string;
  /** LP-355: `bio` when `/join` was opened through a creator's bio link (`/c/<name>`). */
  @IsOptional() @IsString() @MaxLength(20) via?: string;
}

/**
 * LP-45: a visit to a public page, from the browser. Open (`@Public`), answers 204 whatever it is
 * sent, and stores only counters (`SiteCountsService`). The privacy page describes it.
 */
@Public()
@AsPerson()
@Controller('public/visit')
export class VisitController {
  constructor(
    private readonly counts: SiteCountsService,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {}

  @Post()
  @HttpCode(204)
  visit(@Body() dto: VisitDto, @Headers('user-agent') userAgent?: string): void {
    const own = [this.config.webBaseUrl, ...(this.config.corsOrigins ?? [])]
      .filter((url): url is string => typeof url === 'string' && !!url)
      .map((url) => {
        try {
          return new URL(url).hostname.replace(/^www\./, '');
        } catch {
          return '';
        }
      })
      .filter(Boolean);
    this.counts.visit(dto.page, dto.from, dto.landing === true, userAgent, own, { source: dto.source, medium: dto.medium, campaign: dto.campaign });
    if (dto.page === 'join' && dto.trybe) this.counts.linkVisit(dto.trybe, userAgent, new Date(), dto.via);
  }
}

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: SiteCountRow.name, schema: SiteCountSchema },
      { name: LinkVisitRow.name, schema: LinkVisitSchema },
    ]),
  ],
  controllers: [UsageController, VisitController],
  providers: [UsageService, SiteCountsService, { provide: USAGE_STORE, useClass: MongoUsageStore }],
  exports: [SiteCountsService, USAGE_STORE],
})
export class UsageModule {}
