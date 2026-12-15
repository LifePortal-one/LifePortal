import { Injectable, Optional } from '@nestjs/common';
import { TrainingPortalService } from '../training/portal.service';
import { DashboardService } from '../dashboard/dashboard.service';
import type {
  FeatureAccess,
  SharedStat,
  SharedWidget,
  PortalFood,
  PortalTraining,
} from '@life-portal/shared-types';
import {
  formatCentsCompact,
  portalSize,
  selectedAvailableModules,
  sharedModuleOrder,
} from '@life-portal/shared-domain';
import { AccessService } from '../access/access.module';
import { SettingsService } from '../settings/settings.module';
import { NutritionService } from '../nutrition/nutrition.service';
import { CashflowService } from '../cashflow/cashflow.service';
import { StocksService } from '../stocks/stocks.service';
import { LoansService } from '../loans/loans.service';
import { ItemsService } from '../items/items.module';
import { PersonalService } from '../personal/personal.module';
import { BoardsService } from '../boards/boards.service';
import { FxService } from '../fx/fx.module';
import { WishlistService } from '../wishlist/wishlist.data';

const PUBLIC_FOR_MS = 60_000;
const PUBLIC_KEPT = 500;

/** Explicit shared projections: never serialise an owner dashboard or its source summaries. */
@Injectable()
export class SharedWidgetsService {
  constructor(
    private readonly access: AccessService,
    private readonly settings: SettingsService,
    private readonly nutrition: NutritionService,
    private readonly cashflow: CashflowService,
    private readonly stocks: StocksService,
    private readonly loans: LoansService,
    private readonly items: ItemsService,
    private readonly personal: PersonalService,
    private readonly boards: BoardsService,
    private readonly fx: FxService,
    @Optional() private readonly training?: TrainingPortalService,
    @Optional() private readonly dashboard?: DashboardService,
    @Optional() private readonly wishlist?: WishlistService,
  ) {}
  async forViewer(
    ownerId: string,
    viewerAccess: FeatureAccess,
    friends: boolean,
    today: string,
    limit = 8,
    signedOut = false,
  ): Promise<SharedWidget[]> {
    if (!viewerAccess.social) return [];
    const context = await this.sharingContext(
      ownerId,
      viewerAccess,
      friends,
    );
    const settings = context.settings;
    // LP-457: wishes are for people with an account; a visitor's portal has no Wishlist.
    const ids = signedOut ? context.ids.filter((id) => id !== 'wishlist') : context.ids;
    // LP-156: every permitted widget is built at once (each is several queries, and one after
    // another they took seconds), together with Home's cards for them; then they are taken in
    // display order until the preview is full, an all-private Food card using no slot.
    // LP-376: a preview of two builds two, and more only for those that turned out empty.
    const widgets: SharedWidget[] = [];
    for (let next = 0; next < ids.length && widgets.length < limit; ) {
      const some = ids.slice(next, next + limit - widgets.length);
      next += some.length;
      widgets.push(...(await this.build(some, ownerId, today, settings, friends)));
    }
    return widgets;
  }

  private async build(ids: SharedWidget['module'][], ownerId: string, today: string, settings: Awaited<ReturnType<SharedWidgetsService['sharingContext']>>['settings'], friends: boolean): Promise<SharedWidget[]> {
    // LP-441: the card waits for what Training reads for all its parts, instead of reading its own days first.
    const share = this.dashboard && this.training && ids.includes('training') ? this.training.prepare(ownerId, today) : Promise.resolve({ workouts: false, records: false });
    const [built, cards] = await Promise.all([
      Promise.all(ids.map((id) => this.widget(id, ownerId, today, settings, friends))),
      this.dashboard
        ? share.then((shares) => this.dashboard!.portalCards(ownerId, today, ids, shares)).catch(() => new Map())
        : Promise.resolve(new Map()),
    ]);
    return built.flatMap((widget) => {
      if (!widget) return [];
      const card = cards.get(widget.module);
      return [card ? { ...widget, card } : widget];
    });
  }

  /** Reads several owners' sharing choices at once, before `forViewer()` for each (LP-376). */
  prepare(ownerIds: string[]): Promise<void> {
    return this.settings.prepare(ownerIds);
  }

  /**
   * What anyone at all may see (spec 046), kept for a minute (LP-375): without an account anybody
   * can ask for it, as often as they like, and building it is dozens of queries. A hundred
   * visitors cost one build, the one still being made included.
   *
   * What is shared is read again every time, and a copy made under other choices is never used, so
   * a module switched to private is gone for the next visitor; only the figures are up to a minute
   * old. The caller has checked that the account is on and may be found by strangers.
   */
  async forPublic(ownerId: string, ownerAccess: FeatureAccess, today: string): Promise<SharedWidget[]> {
    const { ids, settings } = await this.sharingContext(ownerId, ownerAccess, false);
    if (!ids.length) return [];
    const [food, training] = await Promise.all([
      ids.includes('nutrition') ? this.nutrition.profile(ownerId) : undefined,
      ids.includes('training') ? this.training?.sharing(ownerId) : undefined,
    ]);
    const choices = JSON.stringify([
      ids,
      ids.map((id) => [settings.moduleVisibility?.[id], settings.portalSizes?.[id]]),
      food && Object.entries(food).filter(([key]) => key.startsWith('share')).sort(([a], [b]) => a.localeCompare(b)),
      training,
    ]);
    const key = `${ownerId}:${today}`;
    const kept = this.publicWidgets.get(key);
    if (kept && kept.choices === choices && Date.now() - kept.at < PUBLIC_FOR_MS) return kept.widgets;
    const entry = { at: Date.now(), choices, widgets: this.forViewer(ownerId, ownerAccess, false, today, 8, true) };
    this.publicWidgets.delete(key);
    this.publicWidgets.set(key, entry);
    // The oldest goes first: a Map keeps the order things were added in.
    if (this.publicWidgets.size > PUBLIC_KEPT) this.publicWidgets.delete(this.publicWidgets.keys().next().value as string);
    entry.widgets.catch(() => {
      if (this.publicWidgets.get(key) === entry) this.publicWidgets.delete(key);
    });
    return entry.widgets;
  }
  private readonly publicWidgets = new Map<string, { at: number; choices: string; widgets: Promise<SharedWidget[]> }>();

  /** One widget's preview, or null when it has nothing to show yet. */
  private async widget(id: SharedWidget['module'], ownerId: string, today: string, settings: Awaited<ReturnType<SharedWidgetsService['sharingContext']>>['settings'], friends: boolean): Promise<SharedWidget | null> {
    {
      let title = '';
      let stats: SharedStat[] = [];
      let hasDiary = false;
      let food: PortalFood | undefined;
      if (id === 'nutrition') {
        title = 'Food';
        const profile = await this.nutrition.profile(ownerId);
        hasDiary = profile.shareDiary === true;
        // `portalFood` first: it reads the week, and today's meals are taken from that (LP-441).
        [food, stats] = await Promise.all([this.nutrition.portalFood(ownerId, today, profile), this.nutrition.sharedStats(ownerId, today, profile)]);
      }
      let training: PortalTraining | undefined;
      if (id === 'training' && this.training) {
        title = 'Training';
        training = await this.training.portal(ownerId, today);
        if (training?.workouts)
          stats.push(
            { label: 'Workouts this week', value: String(training.workouts.thisWeek) },
            // LP-273: days trained in the streak (alive while every week has a workout).
            { label: 'Training streak', value: `${training.workouts.streakDays} ${training.workouts.streakDays === 1 ? 'day' : 'days'}` },
          );
        if (training?.level) stats.push({ label: 'Level', value: String(training.level.level) });
        if (training?.records?.[0]) stats.push({ label: `PR · ${training.records[0].exerciseName}`, value: training.records[0].value });
        if (training?.ranks?.length) stats.push({ label: 'Ranked lifts', value: String(training.ranks.length) });
      }
      if (id === 'money') {
        title = 'Money';
        const s = await this.cashflow.summary(ownerId, today);
        stats = [
          {
            label: 'Balance',
            value: formatCentsCompact(s.currentBalanceCents, s.currency),
          },
          {
            label: 'Free today',
            value: formatCentsCompact(s.freeTodayCents, s.currency),
            estimated: true,
          },
          ...(s.nextIncomeAmountCents === undefined
            ? []
            : [
                {
                  label: 'Next income',
                  value: formatCentsCompact(
                    s.nextIncomeAmountCents,
                    s.currency,
                  ),
                },
              ]),
        ];
      }
      if (id === 'loans') {
        title = 'Debts';
        const s = await this.loans.summary(ownerId, today);
        stats = [
          {
            label: 'Remaining',
            value: formatCentsCompact(s.totalRemainingCents, s.currency),
          },
          {
            label: 'Repaid',
            value: formatCentsCompact(s.totalPaidCents, s.currency),
          },
          { label: 'Active loans', value: String(s.activeCount) },
        ];
      }
      if (id === 'stocks' || id === 'items' || id === 'personal') {
        const { currency, fx } = await this.fx.displayFor(ownerId, today);
        if (id === 'stocks') {
          title = 'Stocks';
          const s = await this.stocks.summary(ownerId, today, {
            currency,
            fx,
            taxRate: settings.capitalGainsTaxRate,
          });
          stats = [
            { label: 'Holdings', value: String(s.positionCount) },
            {
              label: 'Cost',
              value: formatCentsCompact(s.totalCostCents, currency),
            },
            ...(s.totalMarketValueCents === undefined
              ? []
              : [
                  {
                    label: 'Market value',
                    value: formatCentsCompact(
                      s.totalMarketValueCents,
                      currency,
                    ),
                    estimated: s.quotesStale,
                  },
                ]),
          ];
        }
        if (id === 'items') {
          title = 'Items to sell';
          const s = await this.items.summary(ownerId, currency, fx);
          stats = [
            { label: 'For sale', value: String(s.openCount) },
            {
              label: 'Expected proceeds',
              value: formatCentsCompact(s.expectedProceedsCents, currency),
              estimated: true,
            },
            { label: 'Sold', value: String(s.soldCount) },
          ];
        }
        if (id === 'personal') {
          title = 'Personal life';
          const s = await this.personal.summary(ownerId, today, currency, fx);
          stats = [
            { label: 'Ideas', value: String(s.ideaCount) },
            { label: 'Planned', value: String(s.plannedCount) },
            { label: 'Done', value: String(s.doneCount) },
          ];
        }
      }
      if (id === 'projects') {
        title = 'Projects';
        const projects = (await this.boards.summaries(ownerId, today)).filter(
          (p) => p.key !== 'epam',
        );
        stats = [
          { label: 'Projects', value: String(projects.length) },
          {
            label: 'Open tasks',
            value: String(projects.reduce((n, p) => n + p.openTaskCount, 0)),
          },
          {
            label: 'Overdue',
            value: String(projects.reduce((n, p) => n + p.overdueTaskCount, 0)),
          },
        ];
      }
      if (id === 'wishlist' && this.wishlist) {
        title = 'Wishlist';
        // LP-457: only the wishes this viewer may see, each by its own audience.
        const counts = await this.wishlist.sharedCounts(ownerId, settings.moduleVisibility?.wishlist, friends, today);
        if (counts)
          stats = [
            { label: 'Wishes', value: String(counts.open) },
            { label: 'Reserved', value: String(counts.reserved) },
            { label: 'Received', value: String(counts.gifted) },
          ];
      }
      // Food and Training show their own parts even before there is a figure to put in a stat.
      if (!(stats.length || hasDiary || food || training)) return null;
      return {
        module: id,
        title,
        audience: settings.moduleVisibility![id]!,
        stats,
        ...(hasDiary ? { hasDiary: true } : {}),
        size: portalSize(settings.portalSizes?.[id], id).size,
        ...(food ? { food } : {}),
        ...(training ? { training } : {}),
      };
    }
  }
  private async sharingContext(
    ownerId: string,
    viewerAccess: FeatureAccess,
    friends: boolean,
  ) {
    const [identity, settings] = await Promise.all([
      this.access.forUser(ownerId),
      this.settings.get(ownerId),
    ]);
    const ids =
      !identity.access.social || !viewerAccess.social
        ? []
        : sharedModuleOrder({
            selected: selectedAvailableModules(
              settings.selectedModules,
              identity.access,
            ),
            ownerAccess: identity.access,
            viewerAccess,
            visibility: settings.moduleVisibility ?? {},
            // Spec 046: the portal's own arrangement, else Home's.
            order: settings.portalOrder?.length ? settings.portalOrder : settings.widgetOrder,
            friends,
          });
    return { ids, settings };
  }
  async diaryForViewer(
    ownerId: string,
    viewerAccess: FeatureAccess,
    friends: boolean,
    day: string,
    today: string,
  ) {
    if (!viewerAccess.social || !viewerAccess.nutrition) return null;
    const { ids } = await this.sharingContext(ownerId, viewerAccess, friends);
    return ids.includes('nutrition')
      ? this.nutrition.sharedDiary(ownerId, day, today)
      : null;
  }
}
