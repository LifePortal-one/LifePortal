import { Controller, Get, Header, Inject, Injectable, Module, Query } from '@nestjs/common';
import { Matches } from 'class-validator';
import { addDays, analyticsReport, type AnalyticsReport, type FunnelCounts } from '@life-portal/shared-domain';
import type { SiteCount, UsageKind } from '@life-portal/shared-types';
import { AccessService } from '../access/access.module';
import { AsPerson } from '../auth/acting';
import { CurrentUser } from '../auth/current-user.decorator';
import { BillingModule, BillingService } from '../billing/billing';
import { SubscriptionEventsService } from '../billing/subscription-events';
import { SiteCountsService, USAGE_SOURCES, USAGE_STORE, UsageModule, type UsageStore } from '../usage/usage.module';
import { KeptReports } from '../usage/kept-reports';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** The longest window one report covers. */
const MAX_DAYS = 400;
/** Retention follows a sign-up for this long, so activity is read from this far before `from`. */
const LOOK_BACK = 37;

export class AnalyticsQueryDto {
  @Matches(DAY) from!: string;
  @Matches(DAY) to!: string;
  /** The developer's own calendar day; the server's day is not theirs. */
  @Matches(DAY) today!: string;
}

export interface AnalyticsResponse extends AnalyticsReport {
  /** The same funnel for the window of the same length just before. */
  previous: FunnelCounts;
}

/**
 * Spec 059 (LP-252): the analytics in Menu → Numbers, developer only. Reads only counts and
 * who-and-which-day facts (the usage store, `UsageService`'s exception in CLAUDE.md), the
 * subscription events (no person) and the subscriptions paying now (no ids); the pure
 * `analyticsReport()` does the rest. Nothing returned names a person.
 */
@Injectable()
export class AnalyticsService {
  constructor(
    private readonly access: AccessService,
    @Inject(USAGE_STORE) private readonly store: UsageStore,
    private readonly counts: SiteCountsService,
    private readonly events: SubscriptionEventsService,
    private readonly billing: BillingService,
  ) {}

  private readonly reports = new KeptReports<AnalyticsResponse>();

  async report(userId: string, query: AnalyticsQueryDto): Promise<AnalyticsResponse> {
    this.access.requireDeveloper(userId);
    return this.reports.get(`${query.from}|${query.to}|${query.today}`, () => this.work(query));
  }

  private async work(query: AnalyticsQueryDto): Promise<AnalyticsResponse> {
    let { from, to } = query;
    if (from > to) [from, to] = [to, from];
    if (addDays(from, MAX_DAYS) < to) from = addDays(to, -MAX_DAYS);
    const length = Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
    const prevTo = addDays(from, -1);
    const prevFrom = addDays(prevTo, -(length - 1));
    const since = addDays(prevFrom, -LOOK_BACK);
    const kinds = USAGE_SOURCES.map((source) => source.kind);
    const [accounts, counts, events, paidNow, ...perSource] = await Promise.all([
      this.store.arrivals(since),
      this.counts.since(since),
      this.events.between(prevFrom, to),
      this.billing.paidNow(query.today),
      ...USAGE_SOURCES.map((source) => this.store.pairs(source, since, to)),
      ...USAGE_SOURCES.map((source) => this.store.rowsPerDay(source, prevFrom, to)),
    ]);
    const pairs = perSource.slice(0, USAGE_SOURCES.length) as { userId: string; day: string }[][];
    const rowCounts = perSource.slice(USAGE_SOURCES.length) as { day: string; count: number }[][];
    const activity = pairs.flatMap((rows, index) => rows.map((row) => ({ ...row, kind: kinds[index] as UsageKind })));
    const rows = rowCounts.flatMap((list, index) => list.map((row) => ({ ...row, kind: kinds[index] as UsageKind })));
    const input = { accounts, activity, counts: counts as SiteCount[], events: events as never, paidNow, rows, today: query.today };
    const current = analyticsReport({ ...input, from, to });
    const previous = analyticsReport({ ...input, from: prevFrom, to: prevTo }).funnel;
    return { ...current, previous };
  }
}

@AsPerson()
@Controller('usage/analytics')
export class AnalyticsController {
  constructor(private readonly analytics: AnalyticsService) {}
  @Get()
  @Header('Cache-Control', 'no-store')
  report(@CurrentUser('userId') userId: string, @Query() query: AnalyticsQueryDto) {
    return this.analytics.report(userId, query);
  }
}

@Module({
  imports: [UsageModule, BillingModule],
  controllers: [AnalyticsController],
  providers: [AnalyticsService],
})
export class AnalyticsModule {}
