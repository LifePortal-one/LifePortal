import type { Currency, ModuleId } from '@life-portal/shared-types';
import { AccessService } from '../access/access.module';
import { selectedAvailableModules } from '@life-portal/shared-domain';
import { Injectable, Logger, Optional } from '@nestjs/common';
import type {
  BoardSummary,
  DashboardResponse,
  WidgetCard,
  WidgetStat,
  WidgetTone,
} from '@life-portal/shared-types';
import {
  arrangeWidgets,
  sizeWidgets,
  diffDays,
  formatCentsCompact,
  formatDay,
  formatPct,
  formatRecordValue,
  nextWorkoutDue,
  relativeDays,
} from '@life-portal/shared-domain';
import { BoardsService } from '../boards/boards.service';
import { CashflowService } from '../cashflow/cashflow.service';
import { ItemsService } from '../items/items.module';
import { LoansService } from '../loans/loans.service';
import { NutritionService } from '../nutrition/nutrition.service';
import { PersonalService } from '../personal/personal.module';
import { ErrorsService } from '../errors/errors.module';
import { FxService } from '../fx/fx.module';
import { SettingsService } from '../settings/settings.module';
import { SpendingService } from '../spending/spending.service';
import { StocksService } from '../stocks/stocks.service';
import { TrainingSummaryService } from '../training/summary.service';
import { WishlistService } from '../wishlist/wishlist.data';

/** Salary landing within this many days is worth a nudge on the dashboard. */
const SALARY_SOON_DAYS = 5;

type FailableCard = Extract<ModuleId, 'loans' | 'money' | 'items' | 'stocks' | 'projects' | 'epam' | 'personal' | 'nutrition' | 'training' | 'wishlist'>;

/** What is fixed about each card: enough to draw it, where the person put it, without its numbers. */
const CARD_FACE: Record<FailableCard, Pick<WidgetCard, 'key' | 'id' | 'title' | 'href' | 'icon' | 'accent' | 'order'>> = {
  loans: { key: 'loans', id: 'loans', title: 'Debts', href: '/loans', icon: 'hand-coins', accent: 'rose', order: 1 },
  money: { key: 'cashflow', id: 'cashflow', title: 'Money', href: '/cashflow', icon: 'wallet', accent: 'emerald', order: 2 },
  items: { key: 'items', id: 'items', title: 'Items to sell', href: '/items', icon: 'tag', accent: 'amber', order: 3 },
  stocks: { key: 'stocks', id: 'stocks', title: 'Stocks', href: '/stocks', icon: 'trending-up', accent: 'sky', order: 4 },
  projects: { key: 'projects', id: 'projects', title: 'Projects', href: '/projects', icon: 'folder', accent: 'violet', order: 10 },
  epam: { key: 'board', id: 'board:epam', title: 'EPAM', href: '/boards/epam', icon: 'users', accent: 'sky', order: 10 },
  personal: { key: 'personal', id: 'personal', title: 'Personal life', href: '/personal', icon: 'heart', accent: 'fuchsia', order: 20 },
  nutrition: { key: 'nutrition', id: 'nutrition', title: 'Food', href: '/nutrition', icon: 'utensils', accent: 'lime', order: 25 },
  training: { key: 'training', id: 'training', title: 'Training', href: '/training', icon: 'dumbbell', accent: 'orange', order: 30 },
  wishlist: { key: 'wishlist', id: 'wishlist', title: 'Wishlist', href: '/wishlist', icon: 'gift', accent: 'rose', order: 35 },
};

/** The subtitle is for app versions from before `failed`: they show it above no figures. */
const failedCard = (module: FailableCard): WidgetCard => ({ ...CARD_FACE[module], tone: 'neutral', stats: [], subtitle: 'Could not load', failed: true });

@Injectable()
export class DashboardService {
  private readonly logger = new Logger(DashboardService.name);

  constructor(
    private readonly access: AccessService,
    private readonly loans: LoansService,
    private readonly cashflow: CashflowService,
    private readonly items: ItemsService,
    private readonly stocks: StocksService,
    private readonly boards: BoardsService,
    private readonly personal: PersonalService,
    private readonly nutrition: NutritionService,
    private readonly settings: SettingsService,
    private readonly fx: FxService,
    private readonly spending: SpendingService,
    private readonly training: TrainingSummaryService,
    @Optional() private readonly wishlist?: WishlistService,
    @Optional() private readonly errors?: ErrorsService,
  ) {}

  /**
   * Builds every dashboard card in one pass.
   *
   * Each widget contributes its own card from its own summary; nothing here reaches into
   * another widget's internals (constitution principle I). Adding a widget means adding one
   * `build*Card` method and listing it below.
   *
   * The order the cards come back in is the user's, not the list below: `arrangeWidgets`
   * applies `settings.widgetOrder` — what they dragged the cards into — and falls back to each
   * widget's own `order` for anything they have not arranged.
   */
  /**
   * Spec 046: Home's own cards for a portal, so a widget there shows what it shows its owner on
   * Home, minus what the owner does not share. Only the modules asked for (already cleared for
   * this viewer by the caller); never a quick action or an alert line. Training's card needs
   * workouts shared, and carries its record only with records shared too. Food is drawn from its
   * own shared parts by the caller, so it has no card here.
   */
  async portalCards(ownerId: string, today: string, modules: readonly ModuleId[], training: { workouts: boolean; records: boolean }): Promise<Map<ModuleId, WidgetCard>> {
    const out = new Map<ModuleId, WidgetCard>();
    // LP-375: only what is asked for is read. Training has its own summary, for other people's eyes.
    // LP-457: the Wishlist card counts private wishes too, so a portal draws its own from what the viewer may see.
    const others = modules.filter((id) => id !== 'nutrition' && id !== 'epam' && id !== 'training' && id !== 'wishlist');
    const [dashboard, summary] = await Promise.all([
      others.length ? this.build(ownerId, today, others) : undefined,
      // LP-303: other people never see imported workouts in the week's count, minutes and last
      // workout; the streak is the person's own, imports included (LP-291, owner 2026-12-12).
      modules.includes('training') && training.workouts ? this.training.summary(ownerId, today, { withoutImports: true }) : undefined,
    ]);
    const cardId: Partial<Record<ModuleId, string>> = { money: 'cashflow' };
    for (const module of modules) {
      if (module === 'nutrition' || module === 'epam' || module === 'wishlist') continue;
      let card: WidgetCard | undefined;
      if (module === 'training') {
        if (summary)
          card = this.trainingCard({
            ...summary,
            latestRecord: training.records ? summary.latestRecord : undefined,
            openSessionId: undefined,
          });
      } else card = dashboard?.cards.find((row) => row.id === (cardId[module] ?? module));
      // A card that failed is left out: that it failed is nobody else's to know.
      if (!card || card.failed) continue;
      const { quickAction: _action, alert: _alert, size: _size, ...shown } = card;
      out.set(module, shown);
    }
    return out;
  }

  /** `only`: just these modules, of those the person selected and may use (a portal's cards). */
  async build(userId: string, today: string, only?: readonly ModuleId[]): Promise<DashboardResponse> {
    const [settings, identity] = await Promise.all([this.settings.get(userId), this.access.forUser(userId)]);
    const selected = selectedAvailableModules(
      settings.selectedModules,
      identity.access,
    ).filter((id) => !only || only.includes(id));
    const has = (id: ModuleId) => selected.includes(id);
    const finance = ['money', 'stocks', 'loans', 'items', 'personal'].some(
      (id) => selected.includes(id as ModuleId),
    );
    // Read once, and awaited inside each card that converts money: without rates those cards fail.
    // They are never drawn with sums that add dollars to lari.
    const inOwnCurrency = {
      currency: settings.displayCurrency as Currency,
      fx: { displayCurrency: settings.displayCurrency as Currency, rates: {} },
    };
    const money = finance ? this.fx.displayFor(userId, today) : Promise.resolve(inOwnCurrency);
    // Handled at once, so a rates read that fails before any card awaits it is never an
    // unhandled rejection (which can end the process); each card still sees the failure.
    money.catch(() => undefined);

    const cards: WidgetCard[] = [];
    /**
     * LP-512: one card, on its own. When its numbers cannot be read or drawn, the card says so and
     * the others are not touched (an empty time zone in Food once took all of Home down). Such a
     * failure answers 200, so it is logged and counted here, or nobody would hear of it.
     */
    const card = async <T>(module: FailableCard, read: () => Promise<T>, draw: (summary: T) => WidgetCard | Promise<WidgetCard>): Promise<T | undefined> => {
      if (!has(module)) return undefined;
      try {
        const summary = await read();
        cards.push(await draw(summary));
        return summary;
      } catch (error) {
        this.report(module, error);
        cards.push(failedCard(module));
        return undefined;
      }
    };
    // The two board cards share one read.
    const boards = has('projects') || has('epam') ? this.boards.summaries(userId, today) : undefined;

    const [loans, cashflow, items, stocks, projects, epam, personal, nutrition, training, wishlist] = await Promise.all([
      card('loans', () => this.loans.summary(userId, today), async (loans) => this.loansCard(loans, (await money).currency)),
      card(
        'money',
        () => Promise.all([this.cashflow.summary(userId, today), this.spending.summary(userId, today)]),
        async ([cashflow, spending]) => {
          const balance = this.cashflowCard(cashflow, today, (await money).currency);
          const daily = this.spendingCard(spending);
          return {
            ...balance,
            title: 'Money',
            subtitle: 'Balance, budget and spending',
            stats: [balance.stats[0], balance.stats[1], daily.stats[0]],
            alert: balance.alert ?? daily.alert,
          };
        },
      ).then((both) => both?.[0]),
      card(
        'items',
        async () => {
          const { currency, fx } = await money;
          return this.items.summary(userId, currency, fx);
        },
        async (items) => this.itemsCard(items, (await money).currency),
      ),
      card(
        'stocks',
        async () => {
          const { currency, fx } = await money;
          return this.stocks.summary(userId, today, { taxRate: settings.capitalGainsTaxRate, currency, fx });
        },
        async (stocks) => this.stocksCard(stocks, (await money).currency),
      ),
      card('projects', async () => ((await boards) ?? []).filter((board) => board.key !== 'epam'), (projects) => this.projectsCard(projects)),
      this.epamBoards(has('epam') ? boards : undefined, cards),
      card(
        'personal',
        async () => {
          const { currency, fx } = await money;
          return this.personal.summary(userId, today, currency, fx);
        },
        async (personal) => this.personalCard(personal, (await money).currency),
      ),
      card('nutrition', () => this.nutrition.summary(userId, today), (nutrition) => this.nutritionCard(nutrition)),
      card('training', () => this.training.summary(userId, today), async (training) => {
        // LP-477: the day the next workout is likely, for the card's third line (own Home only).
        const due = training.nextPlanWorkout ? nextWorkoutDue(await this.training.workoutDays(userId, today), today, training.nextPlanWorkout.trainingDays) : undefined;
        return this.trainingCard(training, { today, due });
      }),
      this.wishlist
        ? card('wishlist', async () => this.wishlist!.summary(userId, today, (await money).fx), (wishlist) => this.wishlistCard(wishlist))
        : undefined,
    ]);
    const boardSummaries = [...(epam ?? []), ...(projects ?? [])];
    // Each card carries its own currency; only the figure for all of it is left to label.
    const { currency } = await money.catch(() => inOwnCurrency);
    const netPositionCents =
      cashflow && items && stocks && loans
        ? cashflow.currentBalanceCents +
          items.expectedProceedsCents +
          (stocks.totalMarketValueCents ?? stocks.totalCostCents) -
          loans.totalRemainingCents
        : undefined;
    return {
      generatedAt: new Date().toISOString(),
      today,
      cards: sizeWidgets(arrangeWidgets(cards, settings.widgetOrder), settings.widgetSizes),
      netPositionCents,
      displayCurrency: currency,
      summaries: {
        loans,
        cashflow,
        items,
        stocks,
        boards: boardSummaries,
        personal,
        nutrition,
        training,
        wishlist,
      },
      attention: this.attention({
        loans,
        cashflow,
        stocks,
        boardSummaries,
        personal,
        today,
      }),
    };
  }

  /** The developer's EPAM board has a card of its own, beside Projects. */
  private async epamBoards(boards: Promise<BoardSummary[]> | undefined, cards: WidgetCard[]): Promise<BoardSummary[] | undefined> {
    if (!boards) return undefined;
    try {
      const epam = (await boards).filter((board) => board.key === 'epam');
      cards.push(...epam.map((board) => this.boardCard(board, 0)));
      return epam;
    } catch (error) {
      this.report('epam', error);
      cards.push(failedCard('epam'));
      return undefined;
    }
  }

  /** The error itself, never whose Home it was. */
  private report(module: FailableCard, error: unknown): void {
    const { name, message, stack } = error instanceof Error ? error : new Error(String(error));
    this.logger.error(`Home's ${module} card failed: ${name}: ${message}`, stack);
    this.errors?.record({ source: 'api', name, message, where: `Home card: ${module}`, status: 500, stack });
  }

  // ---------------------------------------------------------------- cards

  private projectsCard(projects: BoardSummary[]): WidgetCard {
    return {
      key: 'projects',
      id: 'projects',
      title: 'Projects',
      href: '/projects',
      icon: 'folder',
      accent: 'violet',
      tone: 'neutral',
      order: 10,
      stats: [
        { label: 'Projects', value: String(projects.length) },
        { label: 'Open tasks', value: String(projects.reduce((n, p) => n + p.openTaskCount, 0)) },
        { label: 'Overdue', value: String(projects.reduce((n, p) => n + p.overdueTaskCount, 0)) },
      ],
    };
  }

  private loansCard(
    loans: NonNullable<DashboardResponse['summaries']['loans']>,
    currency: string,
  ): WidgetCard {
    const focus = loans.focus;
    const stats: WidgetStat[] = [
      {
        label: focus ? `Owed to ${focus.lender}` : 'Total owed',
        value: formatCentsCompact(
          focus?.remainingCents ?? loans.totalRemainingCents,
          currency,
        ),
        raw: focus?.remainingCents ?? loans.totalRemainingCents,
        tone: loans.totalRemainingCents > 0 ? 'warn' : 'good',
      },
      {
        label: 'Repaid',
        value: `${Math.round((focus?.progressRatio ?? 0) * 100)}%`,
        raw: focus?.progressRatio ?? 0,
        tone: 'good',
      },
      // LP-298: nothing owed is not a warning, and the text stays short enough for a third of the
      // card (figures there never wrap, so "not scheduled" was cut on a desktop).
      focus?.worstCasePayoffDate
        ? {
            label: 'Clear by',
            value: formatDay(focus.worstCasePayoffDate),
            tone: 'neutral',
            estimated: true,
          }
        : focus
          ? { label: 'Clear by', value: 'No plan', tone: 'warn' }
          : { label: 'Clear by', value: '—', tone: 'neutral' },
    ];

    return {
      key: 'loans',
      id: 'loans',
      title: 'Debts',
      subtitle:
        loans.activeCount > 1
          ? `${loans.activeCount} active loans`
          : focus?.lender,
      href: '/loans',
      icon: 'hand-coins',
      accent: 'rose',
      tone: loans.totalRemainingCents > 0 ? 'warn' : 'good',
      stats,
      progress: focus?.progressRatio,
      alert:
        focus && !focus.worstCasePayoffDate
          ? 'No guaranteed repayment plan — add one'
          : undefined,
      order: 1,
    };
  }

  private cashflowCard(
    cashflow: DashboardResponse['summaries']['cashflow'],
    today: string,
    currency: string,
  ): WidgetCard {
    const nextIncomeDate = cashflow.nextIncomeDate;
    const daysToIncome = nextIncomeDate
      ? diffDays(today, nextIncomeDate)
      : undefined;
    const tone: WidgetTone =
      cashflow.freeTodayCents < 0
        ? 'bad'
        : cashflow.freeTodayCents < 20_000
          ? 'warn'
          : 'good';

    return {
      key: 'cashflow',
      id: 'cashflow',
      title: 'Free money',
      subtitle: `Reconciled ${formatDay(cashflow.balanceAsOf)}`,
      href: '/cashflow',
      icon: 'wallet',
      accent: 'emerald',
      tone,
      stats: [
        {
          label: 'On hand',
          value: formatCentsCompact(cashflow.currentBalanceCents, currency),
          raw: cashflow.currentBalanceCents,
        },
        {
          label: 'Free to spend',
          value: formatCentsCompact(cashflow.freeTodayCents, currency),
          raw: cashflow.freeTodayCents,
          tone,
          estimated: true,
        },
        {
          label: 'Salary',
          value: nextIncomeDate
            ? relativeDays(today, nextIncomeDate)
            : 'not set',
          raw: daysToIncome,
          tone:
            daysToIncome != null && daysToIncome <= SALARY_SOON_DAYS
              ? 'good'
              : 'neutral',
        },
      ],
      alert:
        cashflow.freeTodayCents < 0
          ? 'Committed spending exceeds your balance before payday'
          : undefined,
      order: 2,
    };
  }

  /**
   * Today's remaining allowance, and whether anything needs attention.
   *
   * One quick action only (principle I): adding a payment by hand, which is the thing that
   * happens often and would otherwise start with a navigation.
   */
  private spendingCard(
    spending: Awaited<ReturnType<SpendingService['summary']>>,
  ): WidgetCard {
    const { remainingTodayCents, dailyBudgetCents, currency } = spending;
    const ratioLeft =
      dailyBudgetCents > 0 ? remainingTodayCents / dailyBudgetCents : 1;
    const tone: WidgetTone =
      remainingTodayCents <= 0 ? 'bad' : ratioLeft < 0.25 ? 'warn' : 'good';

    // A message the app could not read is money not counted.
    const needsAttention = spending.unparsedCount;

    return {
      key: 'spending',
      id: 'spending',
      title: 'Spending',
      subtitle: needsAttention
        ? `${needsAttention} to look at`
        : `${formatCentsCompact(spending.spentTodayCents, currency)} today`,
      // The spending view lives inside the Free money page — the owner merged the two, since
      // both answer one question. The module keeps its own API namespace; only the route merged.
      href: '/cashflow',
      icon: 'wallet',
      accent: 'sky',
      tone,
      stats: [
        {
          label: 'Left today',
          value: formatCentsCompact(remainingTodayCents, currency),
          raw: remainingTodayCents,
          tone,
          // Captured payments are a lower bound, so this is a best case (principle VI).
          estimated: true,
        },
        {
          label: 'Spent today',
          value: formatCentsCompact(spending.spentTodayCents, currency),
          raw: spending.spentTodayCents,
          estimated: true,
        },
        {
          label: 'Unplanned',
          value: formatCentsCompact(spending.extraThisMonthCents, currency),
          raw: spending.extraThisMonthCents,
          tone: spending.extraThisMonthCents > 0 ? 'warn' : 'neutral',
        },
      ],
      // One short line with the count, so it fits the card on a phone (LP-584): the merged Money
      // card drops this card's subtitle, and "Spent today" is already marked as an estimate.
      alert: needsAttention
        ? `${needsAttention} bank ${needsAttention === 1 ? 'message' : 'messages'} to sort`
        : undefined,
      order: 3,
    };
  }

  private itemsCard(
    items: NonNullable<DashboardResponse['summaries']['items']>,
    currency: string,
  ): WidgetCard {
    return {
      key: 'items',
      id: 'items',
      title: 'Items to sell',
      subtitle: items.openCount
        ? `${items.openCount} still to go`
        : 'nothing listed',
      href: '/items',
      icon: 'tag',
      accent: 'amber',
      tone: items.nearlySoldCount > 0 ? 'good' : 'neutral',
      stats: [
        {
          label: 'Expected',
          value: formatCentsCompact(items.expectedProceedsCents, currency),
          raw: items.expectedProceedsCents,
          estimated: true,
        },
        { label: 'Open', value: String(items.openCount), raw: items.openCount },
        {
          label: 'Sold',
          value: formatCentsCompact(items.realisedProceedsCents, currency),
          raw: items.realisedProceedsCents,
          tone: 'good',
        },
      ],
      alert: items.nearlySoldCount
        ? `${items.nearlySoldCount} with a buyer waiting`
        : undefined,
      order: 3,
    };
  }

  private stocksCard(
    stocks: DashboardResponse['summaries']['stocks'],
    currency: string,
  ): WidgetCard {
    const pnl = stocks.totalUnrealisedPnlPct;
    const tone: WidgetTone =
      pnl == null ? 'neutral' : pnl >= 0 ? 'good' : 'bad';

    return {
      key: 'stocks',
      id: 'stocks',
      title: 'Stocks',
      subtitle: stocks.positionCount
        ? `${stocks.positionCount} positions`
        : 'no holdings',
      href: '/stocks',
      icon: 'trending-up',
      accent: 'sky',
      tone: stocks.quotesStale ? 'warn' : tone,
      stats: [
        {
          label: 'Market value',
          value:
            stocks.totalMarketValueCents != null
              ? formatCentsCompact(stocks.totalMarketValueCents, currency)
              : 'no prices',
          raw: stocks.totalMarketValueCents,
          tone,
        },
        {
          label: 'Gain',
          value: pnl != null ? formatPct(pnl) : '—',
          raw: pnl,
          tone,
        },
        {
          label: 'At target',
          value: formatCentsCompact(stocks.totalValueAtTargetCents, currency),
          raw: stocks.totalValueAtTargetCents,
          estimated: true,
        },
      ],
      alert: stocks.quotesStale
        ? 'Prices are stale — refresh or enter them manually'
        : stocks.nextEsppDate
          ? `Next ESPP purchase ${formatDay(stocks.nextEsppDate)}`
          : undefined,
      order: 4,
    };
  }

  private boardCard(
    board: NonNullable<DashboardResponse['summaries']['boards']>[number],
    index: number,
  ): WidgetCard {
    const stats: WidgetStat[] = [
      {
        label: 'Open',
        value: String(board.openTaskCount),
        raw: board.openTaskCount,
      },
      {
        label: 'Urgent',
        value: String(board.urgentTaskCount),
        raw: board.urgentTaskCount,
        tone: board.urgentTaskCount > 0 ? 'warn' : 'neutral',
      },
    ];

    // People and contribution stats only appear on boards that opted into those features.
    if (board.needsAttentionCount != null) {
      stats.push({
        label: 'Need me',
        value: `${board.needsAttentionCount}/${board.peopleCount ?? 0}`,
        raw: board.needsAttentionCount,
        tone: board.needsAttentionCount > 0 ? 'warn' : 'good',
      });
    } else if (board.contributionPointsLast6Months != null) {
      stats.push({
        label: 'Points (6m)',
        value: String(board.contributionPointsLast6Months),
        raw: board.contributionPointsLast6Months,
        tone: 'good',
      });
    } else {
      stats.push({
        label: 'Overdue',
        value: String(board.overdueTaskCount),
        raw: board.overdueTaskCount,
        tone: board.overdueTaskCount > 0 ? 'bad' : 'neutral',
      });
    }

    const alerts: string[] = [];
    if (board.needsAttentionCount)
      alerts.push(`${board.needsAttentionCount} need attention`);
    if (board.overdueOneOnOneCount)
      alerts.push(`${board.overdueOneOnOneCount} 1:1s overdue`);
    if (board.overdueTaskCount)
      alerts.push(`${board.overdueTaskCount} overdue`);

    return {
      key: 'board',
      id: `board:${board.key}`,
      title: board.name,
      subtitle: board.kind === 'employer' ? 'Talent Partner' : undefined,
      href: `/boards/${board.key}`,
      icon:
        board.kind === 'employer'
          ? 'users'
          : board.kind === 'client_project'
            ? 'briefcase'
            : 'rocket',
      accent: board.accent,
      tone: alerts.length ? 'warn' : 'neutral',
      stats,
      alert: alerts.join(' · ') || undefined,
      order: 10 + index,
    };
  }

  private personalCard(
    personal: DashboardResponse['summaries']['personal'],
    currency: string,
  ): WidgetCard {
    return {
      key: 'personal',
      id: 'personal',
      title: 'Personal life',
      subtitle: personal.next ? personal.next.title : 'nothing planned',
      href: '/personal',
      icon: 'heart',
      accent: 'fuchsia',
      tone: personal.next ? 'good' : 'neutral',
      stats: [
        {
          label: 'Next up',
          value: personal.next ? `${personal.next.daysUntil}d` : '—',
          raw: personal.next?.daysUntil,
          tone:
            personal.next && personal.next.daysUntil <= 7 ? 'good' : 'neutral',
        },
        {
          label: 'Ideas',
          value: String(personal.ideaCount),
          raw: personal.ideaCount,
        },
        {
          label: 'Committed',
          value: formatCentsCompact(personal.upcomingCommittedCents, currency),
          raw: personal.upcomingCommittedCents,
        },
      ],
      alert:
        personal.plannedCount === 0
          ? 'Nothing booked — plan something'
          : undefined,
      order: 20,
    };
  }

  /** LP-457: your wishes on Home. Counts only; who reserved what is on the Wishlist page. */
  private wishlistCard(wishlist: NonNullable<DashboardResponse['summaries']['wishlist']>): WidgetCard {
    const total = wishlist.openCount + wishlist.reservedCount;
    return {
      key: 'wishlist',
      id: 'wishlist',
      title: 'Wishlist',
      subtitle: total ? `${total} ${total === 1 ? 'wish' : 'wishes'} on your list` : 'Nothing on it yet',
      href: '/wishlist',
      icon: 'gift',
      accent: 'rose',
      tone: 'neutral',
      stats: [
        { label: 'Open', value: String(wishlist.openCount), raw: wishlist.openCount },
        { label: 'Reserved', value: String(wishlist.reservedCount), raw: wishlist.reservedCount },
        { label: 'Received', value: String(wishlist.giftedCount), raw: wishlist.giftedCount },
      ],
      // LP-487: a wish occurs to you anywhere, like a meal; adding one should not start with a navigation.
      quickAction: { kind: 'add-wish', label: 'Add a wish' },
      order: 35,
    };
  }

  // ---------------------------------------------------------------- attention

  /** Cross-widget nudges. These are the only place one widget may comment on another. */
  /**
   * The food card: eaten, left, protein left — and the one quick action the amended principle I
   * allows, because logging happens several times a day and should not start with a navigation.
   *
   * Readable before the profile exists: with no targets there is still a calorie count and an
   * invitation to fill the profile in, rather than three dashes or a misleading zero.
   */
  /**
   * Spec 020 US4: two figures for the week, then the newest record within 14 days or how long
   * since the last workout. One action: resume the open workout, else start one.
   */
  private trainingCard(
    training: NonNullable<DashboardResponse['summaries']['training']>,
    upNext?: { today: string; due?: string },
  ): WidgetCard {
    return trainingCard(training, upNext);
  }

  private nutritionCard(
    nutrition: NonNullable<DashboardResponse['summaries']['nutrition']>,
  ): WidgetCard {
    const { targetKcal, leftKcal, proteinLeftG } = nutrition;
    const overBy = leftKcal != null && leftKcal < 0 ? -leftKcal : 0;
    const tone: WidgetTone = !nutrition.targetsAvailable
      ? 'neutral'
      : overBy > 0
        ? 'bad'
        : leftKcal != null && targetKcal != null && leftKcal < targetKcal * 0.1
          ? 'warn'
          : 'good';

    const cheatNote =
      nutrition.daysUntilCheat === 0
        ? 'cheat day — enjoy it'
        : nutrition.daysUntilCheat != null
          ? `cheat day in ${nutrition.daysUntilCheat}d`
          : undefined;

    return {
      key: 'nutrition',
      id: 'nutrition',
      title: 'Food',
      subtitle:
        cheatNote ??
        (nutrition.entryCount > 0
          ? `${nutrition.entryCount} logged today`
          : 'nothing logged yet'),
      href: '/nutrition',
      icon: 'utensils',
      accent: 'lime',
      tone,
      stats: nutrition.targetsAvailable
        ? [
            {
              label: 'Eaten',
              value: `${nutrition.eatenKcal.toLocaleString('en-GB')} kcal`,
              raw: nutrition.eatenKcal,
            },
            {
              label: overBy > 0 ? 'Over by' : 'Left today',
              value: leftKcal == null ? '—' : `${Math.abs(leftKcal).toLocaleString('en-GB')} kcal`,
              raw: leftKcal,
              tone,
              estimated: nutrition.targetsAvailable,
            },
            {
              label: 'Protein left',
              value:
                proteinLeftG == null ? '—' : `${Math.max(0, proteinLeftG)} g`,
              raw: proteinLeftG,
              tone:
                proteinLeftG != null && proteinLeftG <= 0 ? 'good' : 'neutral',
              estimated: nutrition.targetsAvailable,
            },
          ]
        : [
            {
              label: 'Eaten',
              value: `${nutrition.eatenKcal.toLocaleString('en-GB')} kcal`,
              raw: nutrition.eatenKcal,
            },
            {
              label: 'Protein',
              value: `${nutrition.proteinEatenG} g`,
              raw: nutrition.proteinEatenG,
            },
            {
              label: 'Logged foods',
              value: String(nutrition.entryCount),
              raw: nutrition.entryCount,
            },
          ],
      progress:
        targetKcal && targetKcal > 0
          ? Math.min(1, nutrition.eatenKcal / targetKcal)
          : undefined,
      alert: nutrition.targetsAvailable
        ? undefined
        : 'Log meals now; set nutrition goals whenever you’re ready',
      quickAction: { kind: 'log-food', label: 'Log food' },
      order: 25,
    };
  }

  private attention(input: {
    loans: DashboardResponse['summaries']['loans'];
    cashflow: DashboardResponse['summaries']['cashflow'];
    stocks: DashboardResponse['summaries']['stocks'];
    boardSummaries: NonNullable<DashboardResponse['summaries']['boards']>;
    personal: DashboardResponse['summaries']['personal'];
    today: string;
  }): DashboardResponse['attention'] {
    const out: DashboardResponse['attention'] = [];

    if (input.cashflow?.nextIncomeDate) {
      const days = diffDays(input.today, input.cashflow?.nextIncomeDate);
      if (days >= 0 && days <= SALARY_SOON_DAYS) {
        out.push({
          tone: 'good',
          message: `Salary lands ${relativeDays(input.today, input.cashflow?.nextIncomeDate)} — review the plan before it does.`,
          href: '/cashflow',
        });
      }
    }

    if (input.cashflow && input.cashflow.freeTodayCents < 0) {
      out.push({
        tone: 'bad',
        message:
          'Committed spending exceeds your balance before the next salary.',
        href: '/cashflow',
      });
    }

    if (
      input.loans?.focus &&
      !input.loans.focus.worstCasePayoffDate &&
      input.loans.totalRemainingCents > 0
    ) {
      out.push({
        tone: 'warn',
        message: `No guaranteed repayment plan for ${input.loans.focus.lender} — the debt has no end date.`,
        href: `/loans`,
      });
    }

    if (
      input.stocks &&
      input.stocks.positionCount > 0 &&
      input.stocks.quotesStale
    ) {
      out.push({
        tone: 'warn',
        message:
          'Share prices are stale. Refresh them so the target figures mean something.',
        href: '/stocks',
      });
    }

    for (const board of input.boardSummaries) {
      if (board.needsAttentionCount) {
        out.push({
          tone: 'warn',
          message: `${board.needsAttentionCount} on ${board.name} need attention.`,
          href: `/boards/${board.key}`,
        });
      }
      if (board.overdueOneOnOneCount) {
        out.push({
          tone: 'warn',
          message: `${board.overdueOneOnOneCount} overdue 1:1${board.overdueOneOnOneCount === 1 ? '' : 's'} on ${board.name}.`,
          href: `/boards/${board.key}`,
        });
      }
    }

    if (input.personal?.next && input.personal.next.daysUntil <= 7) {
      out.push({
        tone: 'good',
        message: `${input.personal.next.title} is ${relativeDays(input.today, input.personal.next.date)}.`,
        href: '/personal',
      });
    }

    return out;
  }
}

/**
 * Spec 020 US4: Home's Training card: two figures for the week, then the newest record within 14
 * days or how long since the last workout. One action: resume the open workout, else start one.
 * Also what the phone's Training widget shows (LP-143), so the two never differ.
 * LP-477: on Home (`upNext`), from the day the next workout is likely (`nextWorkoutDue`) the third
 * line is the plan's next workout instead. The widgets are sent the card without it: the small one
 * makes the same switch itself (LP-476) and the medium one has its own Next up line.
 */
export function trainingCard(training: NonNullable<DashboardResponse['summaries']['training']>, upNext?: { today: string; due?: string }): WidgetCard {
  const minutes = Math.round(training.secondsThisWeek / 60);
  const time =
    minutes >= 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes} min`;
  const record = training.latestRecord;
  const since = training.daysSinceLast;
  const next = training.nextPlanWorkout;
  const third: WidgetStat = next && !training.openSessionId && upNext?.due && upNext.today >= upNext.due
    ? { label: `Next up · ${next.planName}`, value: next.workoutName, tone: 'neutral' }
    : record
    ? { label: `PR · ${record.exerciseName}`, value: formatRecordValue(record, training.weightUnit), tone: 'good' }
    : {
        label: 'Last workout',
        value:
          since === undefined
            ? 'none yet'
            : since === 0
              ? 'today'
              : since === 1
                ? 'yesterday'
                : `${since} days ago`,
        raw: since,
        tone: since !== undefined && since > 7 ? 'warn' : 'neutral',
      };
  return {
    key: 'training',
    id: 'training',
    title: 'Training',
    // The labels fit a phone card only when short, so "this week" lives here, once.
    // LP-273: the week's time sits here, so the streak gets a figure of its own.
    subtitle: training.openSessionId ? `this week · ${time} · workout in progress` : `this week · ${time}`,
    href: '/training',
    icon: 'dumbbell',
    accent: 'orange',
    tone: training.openSessionId ? 'good' : 'neutral',
    stats: [
      // LP-153: other apps' workouts beside ours, never added to them ("2 +1").
      {
        label: training.otherWorkoutsThisWeek ? 'Workouts · +other apps' : 'Workouts',
        value: training.otherWorkoutsThisWeek ? `${training.workoutsThisWeek} +${training.otherWorkoutsThisWeek}` : String(training.workoutsThisWeek),
        raw: training.workoutsThisWeek,
      },
      training.streak
        ? { label: 'Day streak', value: String(training.streak.days), raw: training.streak.days, tone: training.streak.days > 0 ? 'good' : 'neutral' }
        : { label: 'Time', value: time, raw: training.secondsThisWeek },
      third,
    ],
    quickAction: training.openSessionId
      ? { kind: 'resume-workout', label: 'Resume workout' }
      : training.nextPlanWorkout
        ? {
            // Issue #7: Play starts the plan's next workout, prefilled; empty when there is none.
            kind: 'start-workout',
            label: `Start ${training.nextPlanWorkout.workoutName} · ${training.nextPlanWorkout.planName}`,
            plan: { planId: training.nextPlanWorkout.planId, planWorkoutId: training.nextPlanWorkout.planWorkoutId },
          }
        : { kind: 'start-workout', label: 'Start workout' },
    order: 30,
  };
}
