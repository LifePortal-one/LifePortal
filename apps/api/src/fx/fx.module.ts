import { plainRow } from '../common/mongoose';
import { perRequest } from '../common/request-memo';
import {
  Controller,
  Get,
  Inject,
  Injectable,
  Logger,
  Module,
  type OnModuleInit,
  Post,
  Query,
} from '@nestjs/common';
import { InjectModel, MongooseModule } from '@nestjs/mongoose';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Model } from 'mongoose';
import type {
  Currency,
  FxContext,
  FxRateHistory as FxRateHistoryDto,
  FxRatePoint,
} from '@life-portal/shared-types';
import {
  addDays,
  eachDay,
  fxContext,
  rateKnownOn,
  ratePointFor,
  toDay,
} from '@life-portal/shared-domain';
import { CONFIG, type AppConfig } from '../config/configuration';
import { Today } from '../common/today';
import { SettingsModule, SettingsService } from '../settings/settings.module';
import { FX_BASE_CURRENCY, NbgProvider } from './nbg.provider';
import { FxRateHistory, FxRateHistorySchema } from './fx.schemas';

@Injectable()
export class FxService {
  private readonly logger = new Logger(FxService.name);

  constructor(
    @InjectModel(FxRateHistory.name)
    private readonly history: Model<FxRateHistory>,
    private readonly nbg: NbgProvider,
    private readonly settings: SettingsService,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {}

  /** One at a time each (LP-614): the start's backfill and a payment's rates may run together, and a save must see the last. */
  private readonly last = new Map<'ask' | 'store', Promise<unknown>>();
  private inTurn<T>(what: 'ask' | 'store', work: () => Promise<T>): Promise<T> {
    const run = (this.last.get(what) ?? Promise.resolve()).catch(() => undefined).then(work);
    this.last.set(what, run);
    return run;
  }

  /** The whole archive for the base currency, or `null` before the first successful fetch. */
  async archive(): Promise<FxRateHistoryDto | null> {
    // LP-375: several cards convert in one GET; the rates are only read, so they share one copy.
    return perRequest('fx-archive', async () => {
      const found = await this.history.findOne({ base: FX_BASE_CURRENCY }).lean();
      return found ? plainRow<FxRateHistoryDto>(found, { points: [] }) : null;
    });
  }

  /** The rates to render `day` with, in a currency the caller already knows. */
  async context(displayCurrency: Currency, day: string): Promise<FxContext> {
    return fxContext(await this.archive(), day, displayCurrency);
  }

  /**
   * The currency to render in, and the rates to get there — the whole job in one call.
   *
   * Every module that returns a summary needs exactly this pair, and doing it by hand meant
   * five copies of "fetch the settings, build the context". Three of them were simply missing,
   * which is how `/stocks`, `/items` and `/personal` came to label USD amounts as GEL.
   *
   * The dependency runs one way — settings knows nothing of fx — so there is no cycle.
   */
  /** Once per GET request (LP-375): a portal's widget and its Home card show the same figures. */
  displayFor(
    userId: string,
    day: string,
  ): Promise<{ currency: Currency; fx: FxContext }> {
    return perRequest(`fx-display:${userId}:${day}`, () => this.readDisplayFor(userId, day));
  }

  private async readDisplayFor(
    userId: string,
    day: string,
  ): Promise<{ currency: Currency; fx: FxContext }> {
    const settings = await this.settings.get(userId);
    const currency = (settings.displayCurrency ?? 'GEL') as Currency;
    return { currency, fx: await this.context(currency, day) };
  }

  /**
   * Fetches the published rates and files them under the day they are *valid from*.
   *
   * Idempotent: re-running on the same day corrects that day's point rather than appending a
   * second one, the same way `stock_price_history` is grown.
   */
  async refresh(day?: string): Promise<{
    refreshed: boolean;
    date?: string;
    rates?: Record<string, number>;
  }> {
    const point = await this.nbg.fetchRates(day);
    if (!point) return { refreshed: false };
    await this.store([point]);
    return { refreshed: true, date: point.date, rates: point.rates };
  }

  /**
   * Fills the archive for a past range, one request per day.
   *
   * Needed because the archive starts empty and `ratePointFor` refuses to extrapolate
   * backwards: without a backfill, every amount recorded before the app's first run would stay
   * unconverted forever. Days already known are skipped, weekends and holidays included
   * (`until`, LP-371), so re-running is cheap: only `today` may be asked again, because its rate
   * may still be published.
   */
  async backfill(
    from: string,
    to: string,
    today = new Date().toISOString().slice(0, 10),
  ): Promise<{ added: number; failed: number }> {
    const archive = await this.archive();
    const held = new Set((archive?.points ?? []).map((p) => p.date));
    const days = eachDay(toDay(from), toDay(to)).filter(
      (day) => !rateKnownOn(archive, day),
    );

    const points = new Map<string, FxRatePoint>();
    let failed = 0;
    // Sequential on purpose: this is a courtesy to a free public endpoint, and a backfill is
    // never on a user-facing path.
    for (const day of days) {
      const point = await this.nbg.fetchRates(day);
      // Asking for a Saturday answers with Friday's rate, carrying Friday's `validFromDate`.
      // Keying by that date is what collapses a weekend into the one publication it belongs to,
      // so `added` counts rates actually filed rather than requests made. The Saturday itself is
      // remembered in `until`, once it is past: only then is the answer final.
      if (!point) failed += 1;
      else {
        const until = [point.until, points.get(point.date)?.until, day > point.date && day < today ? day : undefined].filter(Boolean).sort().at(-1);
        points.set(point.date, { ...point, ...(until ? { until } : {}) });
      }
    }
    const news = [...points.values()].filter((point) => !held.has(point.date) || point.until);
    if (news.length) await this.store(news);
    return { added: news.filter((point) => !held.has(point.date)).length, failed };
  }

  /**
   * LP-614: the rates payments need, for the days they were made on. An old payment added later, or
   * one in a currency nobody used before, has no rate in the archive yet. Only what is missing is
   * asked for, and a rate already filed never changes.
   */
  async ensureFor(needs: readonly { day: string; currency: string }[], today = new Date().toISOString().slice(0, 10)): Promise<{ asked: number; failed: number }> {
    if (this.config.disableSchedules) return { asked: 0, failed: 0 };
    return this.inTurn('ask', () => this.askFor(needs, today));
  }

  private async askFor(needs: readonly { day: string; currency: string }[], today: string): Promise<{ asked: number; failed: number }> {
    const archive = await this.archive();
    const missing = new Map<string, Set<string>>();
    for (const { day, currency } of needs) {
      if (currency === FX_BASE_CURRENCY || day > today) continue;
      // Today's own rate may not be out yet: the last one serves until the morning job.
      const known = (day === today || rateKnownOn(archive, day)) && ratePointFor(archive, day)?.rates[currency];
      if (!known) missing.set(day, (missing.get(day) ?? new Set()).add(currency));
    }
    let failed = 0;
    for (const [day, currencies] of [...missing].sort(([a], [b]) => b.localeCompare(a))) {
      const point = await this.nbg.fetchRates(day, [...currencies]);
      if (!point) {
        failed += 1;
        continue;
      }
      // Stored day by day, so a restart in the middle loses nothing.
      await this.store([{ ...point, ...(day > point.date && day < today ? { until: day } : {}) }], true);
    }
    return { asked: missing.size, failed };
  }

  /** Upserts points by date, so re-running a day corrects it rather than duplicating it. */
  private store(points: FxRatePoint[], onlyNew = false): Promise<void> {
    return this.inTurn('store', () => this.save(points, onlyNew));
  }

  private async save(points: FxRatePoint[], onlyNew: boolean): Promise<void> {
    const existing = await this.history.findOne({ base: FX_BASE_CURRENCY });
    const latest = points
      .map((p) => p.date)
      .sort()
      .at(-1) as string;

    if (!existing) {
      await this.history.create({
        base: FX_BASE_CURRENCY,
        points: [...points].sort((a, b) => (a.date < b.date ? -1 : 1)),
        fetchedAt: latest,
      });
      return;
    }

    for (const point of points) {
      const index = existing.points.findIndex((p) => p.date === point.date);
      if (index >= 0) {
        // Merged, never replaced: a currency only some days needed must survive a correction.
        const before = existing.points[index].rates;
        existing.points[index].rates = onlyNew ? { ...point.rates, ...before } : { ...before, ...point.rates };
        if (point.until && point.until > (existing.points[index].until ?? '')) existing.points[index].until = point.until;
      } else existing.points.push({ ...point });
    }
    existing.points.sort((a, b) => (a.date < b.date ? -1 : 1));
    if (latest > existing.fetchedAt) existing.fetchedAt = latest;
    await existing.save();
  }

  /**
   * Guarantees there is a rate to use `today`, asking for that day by name when there is none.
   *
   * Requesting the day explicitly is the whole point: an unparameterised call late in the
   * evening files tomorrow's rate, leaving today with none and every figure unconverted.
   */
  async ensureRatesFor(today: string): Promise<void> {
    const archive = await this.archive();
    if (ratePointFor(archive, today)) return;
    await this.refresh(today);
  }
}

/**
 * Keeps the archive current.
 *
 * Runs in the **morning**, unlike the quote refresh: the NBG publishes a rate in the evening
 * marked valid from the *following* day, so an evening job would only ever file tomorrow's
 * rate and today would forever fall back to yesterday's.
 *
 * `onModuleInit` covers the same ground for a host that sleeps the process and so may never
 * be awake at 6am — and it is what fills the archive the very first time the app boots.
 */
/** How far back the archive is filled on first boot. Long enough to cover recorded history. */
const BACKFILL_DAYS = 120;

@Injectable()
export class FxRefreshJob implements OnModuleInit {
  private readonly logger = new Logger(FxRefreshJob.name);

  constructor(
    private readonly fx: FxService,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {}

  onModuleInit(): void {
    if (this.config.disableSchedules) return;
    const today = new Date().toISOString().slice(0, 10);
    // Detached, both: starting never waits for an outside service. Today's rate first, so an empty
    // archive is useful at once; then one request per day still unknown. An amount older than the
    // archive stays unconverted until that lands.
    void this.fx
      .ensureRatesFor(today)
      .catch((error) =>
        this.logger.warn(`Initial FX top-up failed: ${String(error)}`),
      )
      .then(() => this.fx.backfill(addDays(today, -BACKFILL_DAYS), today, today))
      .then(({ added, failed }) => {
        if (added || failed)
          this.logger.log(
            `FX backfill: ${added} day(s) added, ${failed} failed`,
          );
      })
      .catch((error) =>
        this.logger.warn(`FX backfill failed: ${String(error)}`),
      );
  }

  @Cron(CronExpression.EVERY_DAY_AT_6AM, { name: 'refresh-fx-rates' })
  async handle(): Promise<void> {
    if (this.config.disableSchedules) return;
    const today = new Date().toISOString().slice(0, 10);
    const result = await this.fx.refresh(today);
    this.logger.log(
      result.refreshed
        ? `FX rates updated for ${result.date}`
        : 'FX refresh returned nothing',
    );
  }
}

@Controller('fx')
export class FxController {
  constructor(private readonly fx: FxService) {}

  /** The archive plus the rates in force today, for the settings screen. */
  @Get()
  async current(@Today() today: string) {
    const archive = await this.fx.archive();
    return {
      today,
      base: FX_BASE_CURRENCY,
      inForce: ratePointFor(archive, today) ?? null,
      fetchedAt: archive?.fetchedAt ?? null,
      pointCount: archive?.points.length ?? 0,
    };
  }

  /**
   * Manual refresh. Present for the same reason `POST /stocks/refresh` is: a free host that
   * sleeps the process cannot be relied on to run a cron.
   */
  @Post('refresh')
  refresh(@Today() today: string) {
    return this.fx.refresh(today);
  }

  /** Fills a past range. `?from=` defaults to 120 days back, `?to=` to today. */
  @Post('backfill')
  backfill(
    @Today() today: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.fx.backfill(from ?? addDays(today, -120), to ?? today);
  }
}

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: FxRateHistory.name, schema: FxRateHistorySchema },
    ]),
    SettingsModule,
  ],
  controllers: [FxController],
  providers: [FxService, NbgProvider, FxRefreshJob],
  exports: [FxService],
})
export class FxModule {}
