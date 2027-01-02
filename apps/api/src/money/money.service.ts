import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, type OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model } from 'mongoose';
import type {
  AccountView, Currency, Expense, FutureView, FutureWhatIf, FxContext, IncomeSource, LoanDetail, MoneyAccount as MoneyAccountDto, MoneyCard, MoneyOverview, MoneyProposal, MoneyQuestion, MoneySpending, MoneySpendingRow, PaydayView, PlanLine, PlanPart, PlanStep,
  PotMove as PotMoveDto, PotView, RepaidOption, SavingsOverview, SavingsPot as SavingsPotDto, SpendMove, SpendMoveAnswer, SpendCategory, SpendPayment, SpendProject, StockLot, SubscriptionsView,
} from '@life-portal/shared-types';
import {
  accountBalances, accountOf, ASK_DAYS, addDays, addMonths, averageLife, cameIn, categoryPath, categoryTree, canConvert, diffDays, findSubscriptions, formatCents, formatDay, forProject, fxContext, groupOf, guessMove, incomeOccurrences, isSpending, lineKind, monthlyEquivalentCents, needsAnswer, occurrencesBetween, overspentCents, chargedCents, repaidOptions, repaidShares, repaysGuess, payPeriod, perDay,
  potGoal, projectFuture, salaryFor, settledStep, spentByCategory, spentByProject, spentCents, splitPayday, startingPlan, STEP_MOVE, toDisplayCents, unknownCards, usedCategories, usualSplit, type FutureInput, type PlanDebt, type PlanPot, type ShopRule, withInside,
} from '@life-portal/shared-domain';
import { CashflowService } from '../cashflow/cashflow.service';
import { perRequest } from '../common/request-memo';
import { FxService } from '../fx/fx.module';
import { LoansService } from '../loans/loans.service';
import { SettingsService } from '../settings/settings.module';
import { SpendSortingService } from '../spending/sorting.service';
import { SpendingService } from '../spending/spending.service';
import { StocksService } from '../stocks/stocks.service';
import type { AnswerDto, CreateAccountDto, FigureDto, MovePotMoneyDto, PotDto, SetPlanDto, UpdateAccountDto, UpdatePotDto } from './money.dto';
import { MoneyAccount, PaydayPlanRow, PotMove, SavingsPot } from './money.schemas';

/** The Money screen shows this many; Payments shows them all (FR-006a). */
const ASK_AT_ONCE = 3;
/** How far the future looks for the month a pot is full or a debt is gone. */
const FUTURE_MONTHS = 120;
const POTS_MOST = 20;
/** Moved in another currency than the plan is shown in, the amount never lands on the exact figure. */
const ENOUGH = 0.99;

/** Everything about one person's money today, read once per request. Amounts in the display currency. */
interface Book {
  today: string;
  currency: Currency;
  fx: FxContext;
  show: (cents: number, from: Currency) => number;
  fxOn: (day: string, into: Currency) => FxContext;
  accounts: MoneyAccountDto[];
  views: AccountView[];
  pots: SavingsPotDto[];
  moves: PotMoveDto[];
  payments: SpendPayment[];
  incomes: IncomeSource[];
  expenses: Expense[];
  loans: LoanDetail[];
  shareDays: string[];
  investedCents: number;
  lines?: PlanLine[];
  /** Daily life a month, when the person set it. */
  lifeCents?: number;
  categories: SpendCategory[];
  projects: SpendProject[];
  rules: Map<string, ShopRule>;
  unconverted: Currency[];
}

interface Month {
  incomeCents: number;
  billsCents: number;
  lifeCents: number;
  lifeBasis: PaydayView['lifeBasis'];
  /** Daily life as it really was; absent when too little is known. */
  realLifeCents?: number;
}

@Injectable()
export class MoneyService implements OnModuleInit {
  private readonly logger = new Logger(MoneyService.name);

  constructor(
    @InjectModel(MoneyAccount.name) private readonly accounts: Model<MoneyAccount>,
    @InjectModel(SavingsPot.name) private readonly pots: Model<SavingsPot>,
    @InjectModel(PotMove.name) private readonly moves: Model<PotMove>,
    @InjectModel(PaydayPlanRow.name) private readonly plans: Model<PaydayPlanRow>,
    private readonly spending: SpendingService,
    private readonly sorting: SpendSortingService,
    private readonly cashflow: CashflowService,
    private readonly loans: LoansService,
    private readonly stocks: StocksService,
    private readonly settings: SettingsService,
    private readonly fx: FxService,
  ) {}

  onModuleInit(): void {
    this.spending.watch({
      recorded: (userId, payment) => this.settle(userId, payment),
      undone: (userId, paymentId) => this.forgetEffects(userId, paymentId),
    });
    void this.stampPlans().catch((error) => this.logger.warn(`Plans kept no currency: ${error instanceof Error ? error.message : String(error)}`));
  }

  /** Plans from before LP-604 do not say what their amounts are in: what their owner sees now. */
  private async stampPlans(): Promise<void> {
    for (const { userId } of await this.plans.find({ lines: { $exists: true }, currency: { $exists: false } }).select('userId').lean()) {
      await this.plans.updateOne({ userId, currency: { $exists: false } }, { $set: { currency: (await this.settings.get(userId)).displayCurrency } });
    }
  }

  // ---------------------------------------------------------------- reading

  private book(userId: string, today: string): Promise<Book> {
    return perRequest(`money-book:${userId}:${today}`, () => this.readBook(userId, today));
  }

  /** `into`: count in that currency rather than the one the person sees. */
  private async readBook(userId: string, today: string, into?: Currency): Promise<Book> {
    const [display, archive, accountRows, potRows, moveRows, plan, payments, incomes, expenses, loans, lots, shareDays, settings, sorting] = await Promise.all([
      into ? this.fx.context(into, today).then((fx) => ({ currency: into, fx })) : this.fx.displayFor(userId, today),
      this.fx.archive(),
      this.accounts.find({ userId }).sort({ createdAt: 1 }),
      this.pots.find({ userId }).sort({ order: 1, createdAt: 1 }),
      this.moves.find({ userId }),
      this.plans.findOne({ userId }).lean(),
      this.spending.listWithPairs(userId),
      this.cashflow.listIncomes(userId),
      this.cashflow.listExpenses(userId),
      this.loans.listWithDetail(userId, today),
      this.stocks.listLots(userId),
      this.spending.shareDays(userId),
      this.settings.get(userId),
      this.spending.sortingBook(userId),
    ]);
    const accounts = accountRows.map((row) => row.toJSON() as unknown as MoneyAccountDto);
    const { currency, fx } = display;
    const unconverted = new Set<Currency>();
    const show = (cents: number, from: Currency) => {
      if (!canConvert(from, fx)) unconverted.add(from);
      return toDisplayCents(cents, from, fx).cents;
    };
    const fxOn = (day: string, into: Currency) => fxContext(archive, day, into);
    const balances = accountBalances(accounts, payments, fxOn);
    const views = accounts.map((account): AccountView => {
      const held = (balances.get(account.id) ?? []).map((balance) => (account.role === 'investment' ? { ...balance, cents: Math.max(0, balance.cents - boughtSince(lots, balance.currency, balance.asOf ?? account.createdAt)) } : balance));
      return { ...account, balances: held, totalCents: held.reduce((sum, balance) => sum + show(balance.cents, balance.currency), 0) };
    });
    const shares = await this.stocks.summary(userId, today, { taxRate: settings.capitalGainsTaxRate, currency, fx });
    const waiting = views.filter((view) => view.role === 'investment').reduce((sum, view) => sum + view.totalCents, 0);
    return {
      today, currency, fx, show, fxOn, accounts, views, payments, incomes, expenses, shareDays, categories: sorting.categories, projects: sorting.projects, rules: sorting.rules,
      pots: potRows.map((row) => row.toJSON() as unknown as SavingsPotDto),
      moves: moveRows.map((row) => row.toJSON() as unknown as PotMoveDto),
      // One paid off this pay period still belongs to its plan.
      loans: loans.filter((detail) => detail.loan.status === 'active' || (detail.loan.status === 'paid' && detail.payments.some((payment) => payment.date >= addDays(today, -ASK_DAYS)))),
      investedCents: (shares.totalMarketValueCents ?? shares.totalCostCents) + waiting,
      ...(plan?.lines ? { lines: inCurrency(plan.lines as unknown as PlanLine[], (plan.currency as Currency | undefined) ?? currency, show) } : {}),
      ...(plan?.lifeCents ? { lifeCents: show(plan.lifeCents, (plan.lifeCurrency as Currency | undefined) ?? currency) } : {}),
      get unconverted() {
        return [...unconverted];
      },
    };
  }

  /** What a pot holds, in the display currency. With `before`, without what the bank moved since. */
  private potCents(book: Book, potId: string, before?: string): number {
    return book.moves.filter((move) => move.potId === potId && (!before || !move.paymentId || move.day < before)).reduce((sum, move) => sum + book.show(move.amountCents, move.currency), 0);
  }

  private planPots(book: Book, before?: string): PlanPot[] {
    return book.pots.map((pot) => ({ id: pot.id, name: pot.name, savedCents: this.potCents(book, pot.id, before), ...(pot.targetCents ? { targetCents: book.show(pot.targetCents, pot.currency) } : {}), ...(pot.targetMonths ? { targetMonths: pot.targetMonths } : {}), ...(pot.by ? { by: pot.by } : {}) }));
  }

  /** With `before`, as the debts stood then: what was paid since is part of the plan, not before it. */
  private planDebts(book: Book, before?: string): PlanDebt[] {
    return book.loans.map(({ loan, payments, remainingCents }) => {
      const since = before ? payments.filter((payment) => payment.date >= before).reduce((sum, payment) => sum + payment.amountCents, 0) : 0;
      const agreed = book.expenses.filter((expense) => expense.active && expense.linkedLoanId === loan.id && expense.recurrence).reduce((sum, expense) => sum + book.show(monthlyEquivalentCents(expense.amountCents, expense.recurrence as NonNullable<Expense['recurrence']>), expense.currency), 0);
      return { id: loan.id, name: loan.label || loan.lender, leftCents: book.show(remainingCents + since, loan.currency), rate: loan.interestRate, ...(agreed ? { agreedCents: agreed } : {}) };
    });
  }

  private savingsRate(book: Book): number {
    const savings = book.views.filter((view) => view.role === 'savings');
    const total = savings.reduce((sum, view) => sum + view.totalCents, 0);
    if (total <= 0) return Math.max(0, ...savings.map((view) => view.yearlyRate ?? 0));
    return savings.reduce((sum, view) => sum + view.totalCents * (view.yearlyRate ?? 0), 0) / total;
  }

  /** An ordinary month: incomes, bills and daily life, from their schedules and the real spending. */
  private month(book: Book): Month {
    const each = (rows: { amountCents: number; currency: Currency; recurrence?: Expense['recurrence'] }[]) => rows.reduce((sum, row) => sum + (row.recurrence ? book.show(monthlyEquivalentCents(row.amountCents, row.recurrence), row.currency) : 0), 0);
    const active = book.expenses.filter((expense) => expense.active);
    const budget = each(active.filter((expense) => lineKind(expense) === 'life'));
    const real = averageLife(book.payments, this.notLife(book), book.today, (day) => book.fxOn(day, book.currency));
    const [lifeCents, lifeBasis] = book.lifeCents ? [book.lifeCents, 'set' as const] : real !== undefined ? [real, 'real' as const] : [budget, 'lines' as const];
    return { incomeCents: each(book.incomes.filter((income) => income.active)), billsCents: each(active.filter((expense) => lineKind(expense) === 'bill')), lifeCents, lifeBasis, ...(real === undefined ? {} : { realLifeCents: real }) };
  }

  /** Categories that pay a bill, a debt or savings: what goes there is no daily life. */
  private notLife(book: Book): Set<string> {
    const lines = new Set(book.expenses.filter((expense) => expense.active && lineKind(expense) !== 'life').map((expense) => expense.id));
    return new Set(book.categories.filter((category) => category.lineIds?.some((id) => lines.has(id))).map((category) => category.id));
  }

  private plan(book: Book) {
    const lines = book.lines ?? startingPlan(this.planPots(book), this.planDebts(book), this.savingsRate(book));
    return { lines, currency: book.currency, ...(book.lifeCents ? { lifeCents: book.lifeCents } : {}), starting: !book.lines };
  }

  /** The main income: the largest active one. Without one there is no payday to plan. */
  private mainIncome(book: Book): IncomeSource | undefined {
    return book.incomes.filter((income) => income.active).sort((a, b) => book.show(b.amountCents, b.currency) - book.show(a.amountCents, a.currency))[0];
  }

  private readPayday(book: Book): PaydayView | null {
    const main = this.mainIncome(book);
    if (!main) return null;
    const salaries = book.payments.filter((payment) => payment.move?.to === 'salary' && payment.status === 'recorded');
    const from = (income: IncomeSource) => salaries.filter((payment) => (payment.move?.targetId ?? main.id) === income.id);
    const period = payPeriod(main, from(main).map((payment) => payment.day), book.today);
    const last = addDays(period.until ?? addMonths(period.from, 1), -1);

    const incomeCents = book.incomes.filter((income) => income.active).reduce((sum, income) => {
      const came = from(income).filter((payment) => payment.day >= period.from && payment.day <= last);
      if (came.length) return sum + came.reduce((all, payment) => all + book.show(payment.amountCents, payment.currency), 0);
      if (income.id === main.id) return sum + book.show(income.amountCents, income.currency);
      return sum + incomeOccurrences(income, period.from, last).length * book.show(income.amountCents, income.currency);
    }, 0);
    const due = (kind: 'bill' | 'life') => book.expenses.filter((expense) => expense.active && lineKind(expense) === kind).reduce((sum, expense) => sum + occurrencesOf(expense, period.from, last) * book.show(expense.amountCents, expense.currency), 0);
    const month = this.month(book);
    const days = diffDays(period.from, last) + 1;
    const billsCents = due('bill');
    // The old budget lines say it by the day; an amount for a month is divided over the period.
    const lifeCents = (month.lifeBasis === 'lines' && due('life')) || Math.round((month.lifeCents * days) / 30.44);

    const plan = this.plan(book);
    const pots = this.planPots(book, period.from);
    const debts = this.planDebts(book, period.from);
    const monthCents = month.billsCents + month.lifeCents;
    const split = splitPayday({ payday: period.from, incomeCents, billsCents, lifeCents, monthCents, lines: plan.lines, pots, debts });
    const parts = split.parts.map((part, index): PlanPart => ({ ...part, ...describe(plan.lines[index], pots, debts, monthCents, book) }));
    return {
      currency: book.currency, from: period.from, ...(period.until ? { until: period.until } : {}), arrived: period.arrived, incomeCents, billsCents, lifeCents, lifePerDayCents: perDay(lifeCents, days),
      lifeMonthCents: month.lifeCents, lifeBasis: month.lifeBasis, ...(month.realLifeCents === undefined ? {} : { realLifeCents: month.realLifeCents }),
      shortCents: split.shortCents, leftCents: split.leftCents, parts, steps: this.steps(book, parts, period.from, debts), plan,
    };
  }

  /** The plan as moves to make in the bank: one for each debt, each savings account, and stocks. */
  private steps(book: Book, parts: PlanPart[], from: string, debts: PlanDebt[]): PlanStep[] {
    const savings = book.accounts.filter((account) => account.role === 'savings');
    const steps = new Map<string, PlanStep & { names: string[] }>();
    for (const part of parts) {
      if (part.cents <= 0) continue;
      const wanted = part.to === 'pot' ? book.pots.find((pot) => pot.id === part.targetId)?.accountId : undefined;
      const account = part.to === 'pot' ? (savings.find((each) => each.id === wanted) ?? savings[0]) : undefined;
      const investment = part.to === 'stocks' ? book.accounts.find((each) => each.role === 'investment') : undefined;
      const targetId = part.to === 'debt' ? part.targetId : (account ?? investment)?.id;
      const to = part.to === 'pot' ? 'savings' : part.to;
      const id = to === 'stocks' ? 'stocks' : `${to}:${targetId ?? ''}`;
      const name = to === 'debt' ? `To ${debts.find((debt) => debt.id === targetId)?.name}` : to === 'savings' ? `To ${account?.name ?? 'your savings account'}` : `To ${investment?.name ?? 'your investment account'}`;
      const step = steps.get(id) ?? { id, to, ...(targetId ? { targetId } : {}), name, cents: 0, doneCents: 0, done: false, names: [] };
      step.cents += part.cents;
      if (to === 'savings' && !step.names.includes(part.name)) step.names.push(part.name);
      steps.set(id, step);
    }
    return [...steps.values()].map(({ names, ...step }) => {
      const doneCents = step.to === 'debt' ? (book.loans.find(({ loan }) => loan.id === step.targetId)?.payments ?? []).filter((payment) => payment.date >= from).reduce((sum, payment) => sum + book.show(payment.amountCents, payment.currency), 0)
        : book.payments.filter((payment) => payment.move?.to === STEP_MOVE[step.to] && payment.day >= from && !cameIn(payment) && (step.to === 'stocks' || !step.targetId || payment.move.targetId === step.targetId)).reduce((sum, payment) => sum + book.show(payment.amountCents, payment.currency), 0);
      return { ...step, ...(names.length ? { detail: names.join(', ') } : {}), doneCents, done: doneCents >= step.cents * ENOUGH };
    });
  }

  private futureInput(book: Book, payday: PaydayView | null, months: number): FutureInput {
    const month = this.month(book);
    const of = (role: string) => book.views.filter((view) => view.role === role).reduce((sum, view) => sum + view.totalCents, 0);
    return {
      today: book.today, payday: payday?.until ?? addMonths(book.today, 1), months,
      incomeCents: month.incomeCents, billsCents: month.billsCents, lifeCents: month.lifeCents,
      cashCents: of('spending'), savingsCents: of('savings'), savingsRate: this.savingsRate(book), stocksCents: book.investedCents,
      lines: this.plan(book).lines, pots: this.planPots(book), debts: this.planDebts(book),
    };
  }

  async payday(userId: string, today: string): Promise<PaydayView | null> {
    return this.readPayday(await this.book(userId, today));
  }

  async overview(userId: string, today: string): Promise<MoneyOverview> {
    const book = await this.book(userId, today);
    const payday = this.readPayday(book);
    const spendable = book.views.filter((view) => view.role === 'spending');
    const of = (role: string) => book.views.filter((view) => view.role === role).reduce((sum, view) => sum + view.totalCents, 0);
    const spendCents = of('spending');
    const byCurrency = new Map<Currency, number>();
    for (const balance of spendable.flatMap((view) => view.balances)) byCurrency.set(balance.currency, (byCurrency.get(balance.currency) ?? 0) + balance.cents);

    // Without a salary on record the month's end stands in for payday.
    const until = payday?.until ?? `${addMonths(today, 1).slice(0, 7)}-01`;
    const daysLeft = Math.max(1, diffDays(today, until));
    const billsLeftCents = this.billsLeft(book, payday?.from ?? today, until);
    // Daily life comes before putting away: a plan must not say there is nothing left to eat on.
    const lifeLeft = payday ? payday.lifePerDayCents * daysLeft : 0;
    const open = (payday?.steps ?? []).reduce((sum, step) => sum + Math.max(0, step.cents - step.doneCents), 0);
    const toPutAwayCents = Math.min(open, Math.max(0, spendCents - billsLeftCents - lifeLeft));
    const freeCents = spendCents - billsLeftCents - toPutAwayCents;

    const input = this.futureInput(book, payday, FUTURE_MONTHS);
    const future = projectFuture(input);
    const given = (to: string) => (payday?.parts ?? []).filter((part) => part.to === to).reduce((sum, part) => sum + part.cents, 0);
    const questions = this.questions(book, payday);
    const periodFrom = payday?.from ?? `${today.slice(0, 7)}-01`;
    // A text may carry tomorrow's date for someone whose day ends after midnight.
    const overspent = overspentCents(book.payments, periodFrom, addDays(today, 1), (day) => book.fxOn(day, book.currency));
    return {
      today, currency: book.currency, ...(book.fx.rateDate ? { rateDate: book.fx.rateDate } : {}),
      spendCents, about: spendable.some((view) => view.balances.some((balance) => balance.about)),
      spendByCurrency: [...byCurrency].map(([currency, cents]) => ({ currency, cents })),
      billsLeftCents, toPutAwayCents, freeCents, perDayCents: perDay(freeCents, daysLeft), daysLeft, ...(payday?.until ? { nextSalary: payday.until } : {}),
      savedCents: of('savings'), savedPerPaydayCents: given('pot'),
      investedCents: book.investedCents, investedPerPaydayCents: given('stocks'),
      owedCents: input.debts.reduce((sum, debt) => sum + debt.leftCents, 0), ...(future.debtFree ? { debtFree: future.debtFree } : {}),
      worthCents: future.points[0], worthInYearCents: future.points[12],
      debts: input.debts.map(({ id, name }) => ({ id, name })), pots: book.pots.map(({ id, name }) => ({ id, name })),
      accounts: book.views, unknownCards: unknownCards(book.accounts, book.payments, addDays(today, -ASK_DAYS)),
      questions: questions.slice(0, ASK_AT_ONCE), waiting: questions.length, unread: book.payments.filter((payment) => payment.status === 'unparsed').length, unconverted: book.unconverted,
      ...(overspent > 0 ? { overspent: { cents: overspent, from: periodFrom } } : {}), categories: usedCategories(book.payments),
    };
  }

  /** What bills still take before the next salary. What its category was paid in this period counts as paid. */
  private billsLeft(book: Book, from: string, until: string): number {
    const last = addDays(until, -1);
    return book.expenses.filter((expense) => expense.active && lineKind(expense) === 'bill').reduce((sum, expense) => {
      const all = occurrencesOf(expense, from, last) * book.show(expense.amountCents, expense.currency);
      const ahead = occurrencesOf(expense, book.today, last) * book.show(expense.amountCents, expense.currency);
      const categories = new Set(book.categories.filter((category) => category.lineIds?.includes(expense.id)).map((category) => category.id));
      // One category can pay several bills: each counts its own share of them.
      const shares = Math.max(1, ...book.categories.filter((category) => categories.has(category.id)).map((category) => category.lineIds?.length ?? 1));
      const paid = book.payments.filter((payment) => payment.day >= from && isSpending(payment)).reduce((total, payment) => total + (payment.sorted?.parts ?? []).filter((part) => categories.has(part.categoryId)).reduce((cents, part) => cents + book.show(part.cents, payment.currency), 0), 0) / shares;
      return sum + Math.max(0, Math.min(ahead, Math.round(all - paid)));
    }, 0);
  }

  /** Movements nobody explained, the newest first, with the app's guess. */
  private questions(book: Book, payday: PaydayView | null): MoneyQuestion[] {
    const since = addDays(book.today, -ASK_DAYS);
    const context = {
      steps: payday?.steps ?? [], currency: book.currency, accounts: book.accounts, answered: book.payments.filter((payment) => payment.move), shareDays: book.shareDays,
      debts: this.planDebts(book).map((debt) => ({ id: debt.id, name: debt.name, ...(debt.agreedCents ? { agreedCents: debt.agreedCents } : {}) })),
    };
    return book.payments
      .filter((payment) => payment.day >= since && payment.day <= addDays(book.today, 1) && needsAnswer(payment))
      .map((payment) => {
        const salary = salaryFor(payment, book.incomes, (into) => book.fxOn(payment.day, into));
        const guess = salary ? { to: 'salary' as const, targetId: salary.id, why: `About what ${salary.label} brings, on its day` } : guessMove(payment, context);
        const repays = guess ? undefined : repaysGuess(payment, book.payments, book.fxOn);
        return { payment, ...(guess ? { guess } : {}), ...(repays ? { repays } : {}), ...(payment.kind !== 'own' && accountOf(payment, book.accounts).ask ? { askAccount: true as const } : {}) };
      });
  }

  async allQuestions(userId: string, today: string): Promise<MoneyQuestion[]> {
    const book = await this.book(userId, today);
    return this.questions(book, this.readPayday(book));
  }

  async savings(userId: string, today: string): Promise<SavingsOverview> {
    const book = await this.book(userId, today);
    const payday = this.readPayday(book);
    const input = this.futureInput(book, payday, FUTURE_MONTHS);
    const future = projectFuture(input);
    const monthCents = input.billsCents + input.lifeCents;
    const pots = book.pots.map((pot): PotView => {
      const plan = input.pots.find((each) => each.id === pot.id) as PlanPot;
      const goalCents = potGoal(plan, monthCents);
      const fullIn = future.pots.find((each) => each.potId === pot.id)?.fullIn;
      return {
        ...pot, savedCents: plan.savedCents, ...(goalCents === undefined ? {} : { goalCents }), ...(fullIn ? { fullIn } : {}),
        perPaydayCents: (payday?.parts ?? []).filter((part) => part.targetId === pot.id).reduce((sum, part) => sum + part.cents, 0),
        ...(pot.by && goalCents !== undefined && plan.savedCents < goalCents && (!fullIn || fullIn > pot.by.slice(0, 7)) ? { late: true } : {}),
      };
    });
    const accounts = book.views.filter((view) => view.role === 'savings');
    const totalCents = accounts.reduce((sum, view) => sum + view.totalCents, 0);
    const given = new Set(book.moves.map((move) => move.paymentId));
    return {
      currency: book.currency, totalCents, looseCents: totalCents - pots.reduce((sum, pot) => sum + pot.savedCents, 0), accounts, pots,
      questions: book.pots.length ? book.payments.filter((payment) => payment.move?.to === 'savings' && payment.day >= addDays(today, -ASK_DAYS) && !given.has(payment.id) && !payment.move.noPot) : [],
    };
  }

  async future(userId: string, today: string, whatIf: FutureWhatIf = {}, years = 3, lines?: PlanLine[], lifeCents?: number | null): Promise<FutureView> {
    const book = await this.book(userId, today);
    const changed = withLife(book, lifeCents);
    const input = this.futureInput(book, this.readPayday(book), Math.max(12, Math.min(FUTURE_MONTHS, years * 12)));
    const month = this.month(book);
    const now = { currency: book.currency, ...projectFuture(input) };
    return {
      currency: book.currency, now, then: { currency: book.currency, ...projectFuture({ ...input, ...(lines ? { lines } : {}), lifeCents: this.month(changed).lifeCents }, whatIf) },
      lifeCents: input.lifeCents, incomeCents: input.incomeCents, billsCents: input.billsCents,
      basis: `An estimate from your salary, your bills and ${month.lifeBasis === 'set' ? 'what you set for daily life' : month.lifeBasis === 'real' ? 'what you really spent on daily life over the last three months' : 'your earlier budget for daily life (there are too few payments yet to know what you really spend)'}. Exchange rates and share prices are kept as they are today.`,
    };
  }

  // ---------------------------------------------------------------- accounts

  async createAccount(userId: string, dto: CreateAccountDto): Promise<MoneyAccountDto> {
    await this.assertCardsFree(userId, dto.cards);
    const at = new Date().toISOString();
    const created = await this.accounts.create({ ...dto, cards: [...new Set(dto.cards ?? [])], figures: (dto.figures ?? []).map((figure) => ({ ...figure, at })), userId });
    return created.toJSON() as unknown as MoneyAccountDto;
  }

  async updateAccount(userId: string, id: string, dto: UpdateAccountDto): Promise<MoneyAccountDto> {
    await this.assertCardsFree(userId, dto.cards, id);
    return saved<MoneyAccountDto>(await this.accounts.findOneAndUpdate({ _id: known(id, 'Account'), userId }, { $set: dto }, { new: true, runValidators: true }), 'Account');
  }

  /** What the person says it holds now. One figure a currency is enough: an older one never counts again. */
  async setFigure(userId: string, id: string, dto: FigureDto): Promise<MoneyAccountDto> {
    const filter = { _id: known(id, 'Account'), userId };
    const figure = { currency: dto.currency, amountCents: dto.amountCents, at: new Date().toISOString() };
    const updated = await this.accounts.findOneAndUpdate(filter, [{ $set: { figures: { $concatArrays: [{ $filter: { input: '$figures', cond: { $ne: ['$$this.currency', dto.currency] } } }, [figure]] } } }], { new: true, updatePipeline: true });
    return saved<MoneyAccountDto>(updated, 'Account');
  }

  async removeAccount(userId: string, id: string): Promise<{ deleted: true }> {
    const { deletedCount } = await this.accounts.deleteOne({ _id: known(id, 'Account'), userId });
    if (!deletedCount) throw new NotFoundException('Account not found');
    await this.pots.updateMany({ userId, accountId: id }, { $unset: { accountId: '' } });
    return { deleted: true };
  }

  private async assertCardsFree(userId: string, cards: string[] | undefined, mine?: string): Promise<void> {
    if (!cards?.length) return;
    const taken = await this.accounts.findOne({ userId, cards: { $in: cards }, ...(mine ? { _id: { $ne: known(mine, 'Account') } } : {}) });
    if (taken) throw new ConflictException(`That card is already on ${taken.name}`);
  }

  // ---------------------------------------------------------------- pots

  async createPot(userId: string, today: string, dto: PotDto): Promise<SavingsPotDto> {
    const count = await this.pots.countDocuments({ userId });
    if (count >= POTS_MOST) throw new BadRequestException(`${POTS_MOST} pots is the most`);
    const { startCents, ...fields } = withoutNulls(dto);
    if (fields.accountId) await this.accountOfMine(userId, fields.accountId, 'savings');
    const currency = fields.currency ?? (await this.fx.displayFor(userId, today)).currency;
    const created = await this.pots.create({ ...fields, currency, userId, order: count });
    const pot = created.toJSON() as unknown as SavingsPotDto;
    if (startCents) await this.moves.create({ userId, potId: pot.id, amountCents: startCents, currency, day: today });
    return pot;
  }

  async updatePot(userId: string, id: string, dto: UpdatePotDto): Promise<SavingsPotDto> {
    const { startCents: _ignored, currency: _kept, ...fields } = dto;
    if (fields.accountId) await this.accountOfMine(userId, fields.accountId, 'savings');
    const cleared = Object.fromEntries(Object.entries(fields).filter(([, value]) => value === null).map(([key]) => [key, '']));
    return saved<SavingsPotDto>(await this.pots.findOneAndUpdate({ _id: known(id, 'Pot'), userId }, { $set: withoutNulls(fields), ...(Object.keys(cleared).length ? { $unset: cleared } : {}) }, { new: true, runValidators: true }), 'Pot');
  }

  /** Its money stays in the savings account, in no pot. */
  async removePot(userId: string, id: string): Promise<{ deleted: true }> {
    const { deletedCount } = await this.pots.deleteOne({ _id: known(id, 'Pot'), userId });
    if (!deletedCount) throw new NotFoundException('Pot not found');
    await Promise.all([this.moves.deleteMany({ userId, potId: id }), this.plans.updateOne({ userId }, { $pull: { lines: { targetId: id } } })]);
    return { deleted: true };
  }

  async movePotMoney(userId: string, today: string, dto: MovePotMoneyDto): Promise<{ moved: true }> {
    if (!dto.fromPotId === !dto.toPotId && (!dto.fromPotId || dto.fromPotId === dto.toPotId)) throw new BadRequestException('Choose two different pots, or one');
    for (const id of [dto.fromPotId, dto.toPotId]) if (id && !(await this.pots.exists({ _id: known(id, 'Pot'), userId }))) throw new NotFoundException('Pot not found');
    if (dto.fromPotId) {
      const book = await this.readBook(userId, today);
      // A tetri of rounding between currencies is no reason to refuse "all of it".
      if (book.show(dto.amountCents, dto.currency as Currency) > this.potCents(book, dto.fromPotId) + 1) throw new BadRequestException('There is not that much in the pot');
    }
    const row = { userId, currency: dto.currency, day: today };
    await this.moves.insertMany([...(dto.fromPotId ? [{ ...row, potId: dto.fromPotId, amountCents: -dto.amountCents }] : []), ...(dto.toPotId ? [{ ...row, potId: dto.toPotId, amountCents: dto.amountCents }] : [])]);
    return { moved: true };
  }

  // ---------------------------------------------------------------- the plan

  async setPlan(userId: string, today: string, dto: SetPlanDto): Promise<PaydayView | null> {
    const lines = dto.lines.map((line): PlanLine => ({
      id: line.id, to: line.to as PlanLine['to'], give: line.give as PlanLine['give'], ...(line.to !== 'stocks' && line.targetId ? { targetId: line.targetId } : {}),
      ...(line.give === 'fixed' ? { cents: line.cents } : {}), ...(line.give === 'percent' ? { pct: line.pct } : {}), ...(line.to === 'pot' && line.upToMonths ? { upToMonths: line.upToMonths } : {}),
    }));
    if (new Set(lines.map((line) => line.id)).size !== lines.length) throw new BadRequestException('Two lines share an id');
    if (lines.some((line) => (line.give === 'agreed' && line.to !== 'debt') || (line.give === 'byDate' && line.to !== 'pot'))) throw new BadRequestException('That line cannot be filled that way');
    const [pots, loans] = await Promise.all([this.pots.find({ userId }).select('_id').lean(), this.loans.list(userId)]);
    const mine = new Set([...pots.map((pot) => String(pot._id)), ...loans.map((loan) => loan.id)]);
    if (lines.some((line) => line.targetId && !mine.has(line.targetId))) throw new NotFoundException('That pot or debt is not there any more');
    const currency = dto.currency ?? (await this.settings.get(userId)).displayCurrency;
    await this.plans.updateOne({ userId }, { $set: { lines, currency } }, { upsert: true });
    return this.readPayday(await this.readBook(userId, today));
  }

  /** Daily life a month; null goes back to the real average. */
  async setLife(userId: string, today: string, cents: number | null): Promise<PaydayView | null> {
    const currency = (await this.settings.get(userId)).displayCurrency;
    await this.plans.updateOne({ userId }, cents ? { $set: { lifeCents: cents, lifeCurrency: currency } } : { $unset: { lifeCents: '', lifeCurrency: '' } }, { upsert: !!cents });
    return this.readPayday(await this.readBook(userId, today));
  }

  async resetPlan(userId: string, today: string): Promise<PaydayView | null> {
    await this.plans.updateOne({ userId }, { $unset: { lines: '', currency: '', lifeCents: '', lifeCurrency: '' } });
    return this.readPayday(await this.readBook(userId, today));
  }

  // ---------------------------------------------------------------- what a movement was

  async answer(userId: string, today: string, paymentId: string, dto: AnswerDto, by: SpendMoveAnswer['by'] = 'person'): Promise<SpendPayment> {
    const payment = await this.spending.one(userId, paymentId);
    if (dto.accountId) await this.accountOfMine(userId, dto.accountId);
    if (!dto.to) {
      if (!dto.accountId) throw new BadRequestException('Say what it was, or which account');
      return this.spending.setMove(userId, paymentId, { accountId: dto.accountId });
    }
    const to = dto.to as SpendMove | 'none';
    const allowed: string[] = payment.direction === 'in' ? ['salary', 'income', 'repaid', 'own', 'savings', 'investment', 'none'] : ['savings', 'investment', 'debt', 'own', 'none'];
    if (!allowed.includes(to)) throw new BadRequestException('That does not fit which way the money went');
    if (payment.direction === 'out' && !payment.kind && to !== 'none') throw new BadRequestException('That was a purchase: say what it was for in Payments');
    if (payment.status !== 'recorded') throw new BadRequestException('Finish reading this message first');

    if (dto.back && (payment.kind !== 'own' || payment.direction === 'in' || (to !== 'savings' && to !== 'investment'))) throw new BadRequestException('Only a move between your own accounts can have come back');
    const incoming = payment.direction === 'in' || !!dto.back;
    if (dto.short && !(to === 'savings' && incoming)) throw new BadRequestException('Only money taken from savings can mean it ran out');
    if (dto.counted && to !== 'debt') throw new BadRequestException('Only a payment to a debt can be in its figure already');
    const label = to === 'own' || to === 'income' ? dto.label?.trim() : undefined;

    let targetId = dto.targetId;
    if (to === 'savings' || to === 'investment') targetId = (targetId ? await this.accountOfMine(userId, targetId, to) : await this.firstAccount(userId, to, payment.bank)).id;
    if (to === 'debt' && (!targetId || !(await this.loans.list(userId)).some((loan) => loan.id === targetId))) throw new BadRequestException('Which debt was it?');
    if (to === 'salary' && targetId && !(await this.cashflow.listIncomes(userId)).some((income) => income.id === targetId)) throw new NotFoundException('That income is not there any more');
    if (dto.pot && dto.pot.length === 24 && !(await this.pots.exists({ _id: dto.pot, userId }))) throw new NotFoundException('Pot not found');

    const repaid = to === 'repaid' ? await this.repays(userId, payment, dto.forIds ?? []) : undefined;
    // The split is read before the move counts, so the plan is the one the money was moved by.
    const sign = incoming ? -1 : 1;
    const shares = to !== 'savings' || dto.pot === 'none' ? [] : dto.pot && dto.pot !== 'usual' ? [{ potId: dto.pot, cents: payment.amountCents }] : sign > 0 ? await this.split(userId, payment) : [];
    // A debt that cannot be paid refuses the answer before anything changes (LP-596).
    const debtPayment = to === 'debt' && targetId && !dto.counted ? await this.debtPayment(userId, targetId, payment) : undefined;
    await this.forgetEffects(userId, paymentId);
    const updated = await this.spending.setMove(userId, paymentId, {
      move: to === 'none' ? null : { to, by, ...(targetId && to !== 'own' && to !== 'income' && to !== 'repaid' ? { targetId } : {}), ...(repaid ? { for: repaid } : {}), ...(to === 'savings' && dto.pot === 'none' ? { noPot: true as const } : {}), ...(dto.back ? { back: true as const } : {}), ...(dto.short ? { short: true as const } : {}), ...(label ? { label } : {}) },
      ...(dto.accountId ? { accountId: dto.accountId } : {}),
    });
    if (shares.length) await this.moves.insertMany(shares.map((share) => ({ userId, potId: share.potId, amountCents: sign * share.cents, currency: payment.currency, day: payment.day, paymentId })));
    if (debtPayment) await this.loans.addPayment(userId, debtPayment.loanId, debtPayment.body, today);
    return updated;
  }

  /** LP-624: money in, and the payments it may be for; or the other way round. */
  async repaidOptions(userId: string, paymentId: string): Promise<RepaidOption[]> {
    const [one, payments, archive] = await Promise.all([this.spending.one(userId, paymentId), this.spending.listWithPairs(userId), this.fx.archive()]);
    return repaidOptions(one, payments, (day, into) => fxContext(archive, day, into));
  }

  private async repays(userId: string, payment: SpendPayment, ids: readonly string[]): Promise<{ paymentId: string; cents: number }[]> {
    const [payments, archive] = await Promise.all([this.spending.listWithPairs(userId), this.fx.archive()]);
    const fxOn = (day: string, into: Currency) => fxContext(archive, day, into);
    const paid = [...new Set(ids)].map((id) => payments.find((each) => each.id === id));
    if (!paid.length) throw new BadRequestException('Which payment was it for?');
    if (paid.some((each) => !each)) throw new NotFoundException('That payment is not there any more');
    const found = paid as SpendPayment[];
    if (found.some((each) => !isSpending(each))) throw new BadRequestException('Only something you spent can be paid back. Say first what that payment was for.');
    if (found.some((each) => each.currency !== payment.currency && !canConvert(each.currency, fxOn(payment.day, payment.currency)))) throw new BadRequestException('There is no exchange rate for that day');
    return repaidShares(payment, found, fxOn);
  }

  private async split(userId: string, payment: SpendPayment) {
    const payday = this.readPayday(await this.readBook(userId, payment.day));
    return usualSplit(payment.amountCents, (payday?.parts ?? []).filter((part) => part.to === 'pot').map((part) => ({ potId: part.targetId as string, cents: part.cents })));
  }

  /** The loan payment a debt answer makes, in the loan's own currency at the rate of the day it was sent; throws when there is no rate. */
  private async debtPayment(userId: string, loanId: string, payment: SpendPayment) {
    const loan = (await this.loans.list(userId)).find((each) => each.id === loanId);
    if (!loan) return undefined;
    const fx = await this.fx.context(loan.currency, payment.day);
    const sent = toDisplayCents(payment.amountCents, payment.currency, fx);
    if (payment.currency !== loan.currency && !sent.converted) throw new BadRequestException(`There is no exchange rate for ${payment.currency} that day: record it on the debt itself`);
    return { loanId, body: { amountCents: sent.cents, currency: loan.currency, date: payment.day, source: 'salary' as const, sourceRefId: payment.id } };
  }

  /** Takes back what an answer did elsewhere: its pots' money and its debt payment. */
  private async forgetEffects(userId: string, paymentId: string): Promise<void> {
    await this.moves.deleteMany({ userId, paymentId });
    for (const payment of await this.loans.listPayments(userId)) if (payment.sourceRefId === paymentId) await this.loans.removePayment(userId, payment.id);
  }

  /** A text just arrived: a salary, or a move of the plan, needs no question (FR-006b). */
  private async settle(userId: string, payment: SpendPayment): Promise<void> {
    if (payment.status !== 'recorded' || !payment.kind || payment.move) return;
    try {
      if (payment.direction === 'in') {
        const [incomes, archive] = await Promise.all([this.cashflow.listIncomes(userId), this.fx.archive()]);
        const income = salaryFor(payment, incomes, (into) => fxContext(archive, payment.day, into));
        if (income) await this.answer(userId, payment.day, payment.id, { to: 'salary', targetId: income.id }, 'salary');
        return;
      }
      // In the text's own currency, whichever one the person looks at (LP-604).
      const payday = this.readPayday(await this.readBook(userId, payment.day, payment.currency));
      const step = payday && settledStep(payment, payday.steps, payday.currency);
      if (step) await this.answer(userId, payment.day, payment.id, { to: STEP_MOVE[step.to], ...(step.targetId ? { targetId: step.targetId } : {}) }, 'plan');
    } catch (error) {
      // The text is stored already; the person is simply asked about it.
      this.logger.warn(`A movement was not matched: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  private async accountOfMine(userId: string, id: string, role?: string): Promise<{ id: string }> {
    const found = await this.accounts.findOne({ _id: known(id, 'Account'), userId, ...(role ? { role } : {}) }).select('_id').lean();
    if (!found) throw new NotFoundException('Account not found');
    return { id };
  }

  /** The savings or investment account to use when none was named; made on the first such move. */
  private async firstAccount(userId: string, role: 'savings' | 'investment', bank?: string): Promise<{ id: string }> {
    const found = await this.accounts.findOne({ userId, role }).sort({ createdAt: 1 }).select('_id').lean();
    if (found) return { id: String(found._id) };
    return this.createAccount(userId, { name: role === 'savings' ? 'Savings account' : 'Investment account', role, ...(bank ? { bank } : {}) });
  }

  // ---------------------------------------------------------------- what the coach sees and offers

  /**
   * The person's money in words (FR-011). Names of shops, pots, budget lines and debts are in it;
   * the person's own name, card numbers, bank texts and who a transfer was with are not.
   */
  async coachContext(userId: string, today: string): Promise<string> {
    const book = await this.book(userId, today);
    const [overview, savings] = await Promise.all([this.overview(userId, today), this.savings(userId, today)]);
    const payday = this.readPayday(book);
    const month = this.month(book);
    const show = (cents: number) => formatCents(Math.round(cents / 100) * 100, book.currency);
    const list = (rows: string[]) => (rows.length ? rows.map((row) => `- ${row}`).join('\n') : '- none');
    const held = (view: AccountView) => view.balances.map((balance) => `${balance.about ? 'about ' : ''}${formatCents(balance.cents, balance.currency)}`).join(' + ') || 'unknown';
    const debts = this.planDebts(book);
    return [
      `Today is ${today}. Figures are in ${book.currency} unless they say otherwise.`,
      `To spend now: ${show(overview.spendCents)}. Of it, bills before ${overview.nextSalary ?? 'the end of the month'}: ${show(overview.billsLeftCents)}; still to put away by the plan: ${show(overview.toPutAwayCents)}; for daily life: ${show(overview.freeCents)}, ${show(overview.perDayCents)} a day for ${overview.daysLeft} days.`,
      ...(overview.overspent ? [`Overspent since ${overview.overspent.from}: ${show(overview.overspent.cents)} was taken from savings because money ran out before payday.`] : []),
      `Saved ${show(overview.savedCents)}, stocks ${show(overview.investedCents)}, debts ${show(overview.owedCents)}. All owned minus debts: ${show(overview.worthCents)}.`,
      `An ordinary month: income ${show(month.incomeCents)}, bills ${show(month.billsCents)}, daily life ${month.lifeBasis === 'set' ? 'as they set it' : month.lifeBasis === 'real' ? 'as they really spend' : 'from an old budget'} ${show(month.lifeCents)}, daily life as really spent over three months ${month.realLifeCents === undefined ? 'not known yet (too few payments)' : show(month.realLifeCents)}.`,
      `Accounts:\n${list(book.views.map((view) => `${view.name} (${view.role}${view.yearlyRate ? `, pays ${Math.round(view.yearlyRate * 1000) / 10}% a year` : ''}): ${held(view)}`))}`,
      `Pots:\n${list(savings.pots.map((pot) => `${pot.name} [${pot.id}]: ${show(pot.savedCents)}${pot.goalCents === undefined ? ', no limit' : ` of ${show(pot.goalCents)}`}${pot.targetMonths ? ` (${pot.targetMonths} months of life)` : ''}${pot.by ? `, needed by ${pot.by}` : ''}${pot.fullIn ? `, full in ${pot.fullIn}` : ''}`))}\nIn savings but in no pot: ${show(savings.looseCents)}.`,
      `Debts:\n${list(debts.map((debt) => `${debt.name} [${debt.id}]: ${show(debt.leftCents)} left at ${Math.round(debt.rate * 1000) / 10}% a year${debt.agreedCents ? `, ${show(debt.agreedCents)} a month agreed` : ''}`))}`,
      `Payday plan${payday ? ` from ${payday.from}${payday.until ? ` to ${payday.until}` : ''}` : ''}, in order:\n${list((payday?.parts ?? []).map((part, place) => `${part.name}${part.targetId ? ` [${part.targetId}]` : ''} (${payday?.plan.lines[place]?.give}${payday?.plan.lines[place]?.upToMonths ? `, up to ${payday.plan.lines[place].upToMonths} months of life` : ''}): ${show(part.cents)}`))}`,
      `Bills:\n${list(book.expenses.filter((expense) => expense.active && expense.recurrence && lineKind(expense) === 'bill').map((expense) => `${expense.label}: ${show(book.show(monthlyEquivalentCents(expense.amountCents, expense.recurrence as NonNullable<Expense['recurrence']>), expense.currency))} a month`))}`,
      `Spending by category, newest month first (this month is not over; sorted by the AI where they have not said):\n${list(this.monthsInWords(book))}`,
    ].join('\n\n');
  }

  private monthsInWords(book: Book): string[] {
    const spent = book.payments.filter(isSpending);
    const months = [...new Set(spent.map((payment) => payment.day.slice(0, 7)))].sort().reverse().slice(0, 6);
    return months.map((month) => {
      const mine = spent.filter((payment) => payment.day.startsWith(month));
      return `${month}: ${this.byGroup(book, mine, 20).join(', ')}`;
    });
  }

  /** Spending by group, the most first, in whole money: "Car 300 (Fuel 200, Parking 100)". */
  private byGroup(book: Book, payments: readonly SpendPayment[], most: number): string[] {
    const into = (day: string) => book.fxOn(day, book.currency);
    const group = groupOf(book.categories);
    const show = ([id, { cents }]: [string, { cents: number }]) => `${nameOf(book, id)} ${formatCents(Math.round(cents / 100) * 100, book.currency)}`;
    const sorted = (found: Map<string, { cents: number }>) => [...found].sort((a, b) => b[1].cents - a[1].cents);
    const parts = sorted(spentByCategory(payments, into));
    return sorted(spentByCategory(payments, into, group)).slice(0, most).map((each) => {
      const inside = parts.filter(([id]) => id !== each[0] && group(id) === each[0]);
      return `${show(each)}${inside.length ? ` (${inside.map(show).join(', ')})` : ''}`;
    });
  }

  /** LP-615: where a month's money went, by category, beside what each usually takes. */
  async spendingOf(userId: string, today: string, { month: wanted, project, repeats }: { month?: string; project?: string; repeats?: string } = {}): Promise<MoneySpending> {
    const book = await this.book(userId, today);
    const into = (day: string) => book.fxOn(day, book.currency);
    const every = book.payments.filter(isSpending);
    // `none`: what is for no project. Another's part of a split payment is left out.
    // A group is everything in it (LP-626).
    const wantedProject = project === 'none' ? '' : project ? withInside(book.projects, project) : undefined;
    const ours = (payments: readonly SpendPayment[]) => (wantedProject === undefined ? [...payments] : payments.flatMap((payment) => forProject(payment, wantedProject) ?? []));
    const repeating = new Set(findSubscriptions(every, book.rules, today, into).flatMap((each) => each.paymentIds));
    const asked = every.filter((payment) => (repeats === 'yes' ? repeating.has(payment.id) : repeats === 'no' ? !repeating.has(payment.id) : true));
    const spent = ours(asked);
    const byMonth = new Map<string, SpendPayment[]>();
    for (const payment of spent) byMonth.set(payment.day.slice(0, 7), [...(byMonth.get(payment.day.slice(0, 7)) ?? []), payment]);
    const months = [...new Set(every.map((payment) => payment.day.slice(0, 7)))].sort().reverse();
    const month = wanted === 'all' ? 'all' : wanted && /^\d{4}-\d{2}$/.test(wanted) ? wanted : (months.find((each) => each <= today.slice(0, 7)) ?? today.slice(0, 7));
    // The first month known is seldom whole, and this one is not over.
    const first = every.reduce((least, payment) => (payment.day < least ? payment.day : least), today);
    const inMonth = (payment: SpendPayment) => month === 'all' || payment.day.startsWith(month);
    const whole = month === 'all' ? [] : months.filter((each) => each !== month && each < today.slice(0, 7) && `${each}-03` >= first);
    const bills = this.notLife(book);
    const group = groupOf(book.categories);
    const rowsOf = (as?: (id: string) => string): MoneySpendingRow[] => {
      const mine = spentByCategory(spent.filter(inMonth), into, as);
      const others = whole.map((each) => spentByCategory(byMonth.get(each) ?? [], into, as));
      const ids = new Set([...mine.keys(), ...(others.length > 1 ? others.flatMap((each) => [...each.keys()]) : [])]);
      return [...ids].map((id) => ({
        ...(id ? { categoryId: id } : {}), cents: 0, count: 0, ...mine.get(id),
        ...(others.length > 1 ? { usualCents: Math.round(others.reduce((sum, each) => sum + (each.get(id)?.cents ?? 0), 0) / others.length) } : {}),
        ...(bills.has(id) ? { bill: true as const } : {}),
      })).sort((a, b) => b.cents - a.cents || (b.usualCents ?? 0) - (a.usualCents ?? 0));
    };
    const parts = rowsOf();
    // A group is a bill only when everything in it is one.
    const rows = rowsOf(group).map(({ bill: _, ...row }): MoneySpendingRow => {
      const inside = parts.filter((part) => part.categoryId && group(part.categoryId) === row.categoryId);
      const bill = inside.length > 0 && inside.every((part) => part.bill) ? { bill: true as const } : {};
      return inside.some((part) => part.categoryId !== row.categoryId) ? { ...row, ...bill, inside } : { ...row, ...bill };
    });
    const unexplained = book.payments.filter((payment) => needsAnswer(payment) && payment.direction === 'out' && payment.kind === 'transfer' && inMonth(payment));
    const monthOf = (each: string) => spentByProject(asked.filter((payment) => payment.day.startsWith(each)), into);
    const projects = spentByProject(asked.filter(inMonth), into);
    const before = whole.map(monthOf);
    const both = new Set([...projects.keys(), ...(before.length > 1 ? before.flatMap((each) => [...each.keys()]) : [])]);
    const sumOf = (found: Map<string, { cents: number }>) => [...found.values()].reduce((sum, each) => sum + each.cents, 0);
    return {
      currency: book.currency, month, months,
      totalCents: rows.reduce((sum, row) => sum + row.cents, 0),
      rows,
      projects: [...both].map((id) => ({
        ...(id ? { projectId: id } : {}), cents: 0, count: 0, ...projects.get(id),
        ...(before.length > 1 ? { usualCents: Math.round(before.reduce((sum, each) => sum + (each.get(id)?.cents ?? 0), 0) / before.length) } : {}),
      })).sort((a, b) => b.cents - a.cents || (b.usualCents ?? 0) - (a.usualCents ?? 0)),
      repeatCents: sumOf(spentByCategory(ours(every).filter((payment) => inMonth(payment) && repeating.has(payment.id)), into)),
      repeatIds: every.filter((payment) => inMonth(payment) && repeating.has(payment.id)).map((payment) => payment.id),
      unexplained: { count: unexplained.length, cents: unexplained.reduce((sum, payment) => sum + toDisplayCents(spentCents(payment), payment.currency, into(payment.day)).cents, 0) },
    };
  }

  /** LP-618: what comes back every week, month or year, and about what it takes a month. */
  async subscriptions(userId: string, today: string): Promise<SubscriptionsView> {
    return this.repeating(await this.book(userId, today), today);
  }

  private repeating(book: Book, today: string): SubscriptionsView {
    return { currency: book.currency, rows: findSubscriptions(book.payments.filter(isSpending), book.rules, today, (day) => book.fxOn(day, book.currency)) };
  }

  /** Spending between two days, by category, by project and by shop. */
  async spentBetween(userId: string, today: string, from: string, to: string): Promise<string> {
    const book = await this.book(userId, today);
    const into = (day: string) => book.fxOn(day, book.currency);
    const spent = book.payments.filter((payment) => isSpending(payment) && payment.day >= from && payment.day <= to);
    const shops = new Map<string, { cents: number; times: number }>();
    for (const payment of spent) {
      // Who a transfer was with is somebody's name, so it stays here.
      const shop = payment.kind ? 'transfers and cash' : (payment.merchant ?? 'no shop named');
      const seen = shops.get(shop) ?? { cents: 0, times: 0 };
      shops.set(shop, { cents: seen.cents + toDisplayCents(spentCents(payment), payment.currency, into(payment.day)).cents, times: seen.times + 1 });
    }
    const total = [...spentByCategory(spent, into).values()].reduce((sum, each) => sum + each.cents, 0);
    if (!total) return `No spending is recorded from ${from} to ${to}.`;
    const show = (cents: number) => formatCents(Math.round(cents / 100) * 100, book.currency);
    const projectName = (id: string) => categoryPath(book.projects, id) ?? 'themself';
    const byProject = [...spentByProject(spent, into)].sort((a, b) => b[1].cents - a[1].cents);
    const repeating = this.repeating(book, today).rows.filter((each) => !each.stopped);
    return [
      `Spent ${show(total)} from ${from} to ${to} (${diffDays(from, to) + 1} days).`,
      `For: ${this.byGroup(book, spent, 30).join('; ')}.`,
      ...(byProject.some(([id]) => id) ? [`By who or what it was for, across categories: ${byProject.map(([id, { cents }]) => `${projectName(id)} ${show(cents)}`).join('; ')}.`] : []),
      ...(repeating.length ? [`Subscriptions now, about a month each (found from how regularly they come): ${repeating.slice(0, 40).map((each) => `${each.name} ${show(each.monthly.reduce((sum, part) => sum + part.cents, 0))}${each.monthly.some((part) => part.projectId) ? ` for ${each.monthly.map((part) => projectName(part.projectId)).join(' and ')}` : ''}`).join('; ')}.`] : []),
      `At: ${[...shops].sort((a, b) => b[1].cents - a[1].cents).slice(0, 40).map(([name, { cents, times }]) => `${name} ${show(cents)} (${times}x)`).join('; ')}.`,
    ].join('\n');
  }

  /** LP-605: single payments with their ids, and the categories there are, for the coach to sort. */
  async paymentsInWords(userId: string, today: string, from: string, to: string): Promise<string> {
    const book = await this.book(userId, today);
    const found = book.payments.filter((payment) => payment.status === 'recorded' && payment.direction !== 'in' && payment.day >= from && payment.day <= to && !payment.move).slice(0, 80);
    const was = (payment: SpendPayment) => (payment.notSpending ? 'they said it is not spending' : !payment.sorted ? 'not sorted' : `${payment.sorted.by === 'person' ? 'they said' : `the AI guessed, ${payment.sorted.confidence}% sure,`} ${inWords(book, payment)}`);
    return [
      `Payments:\n${found.map((payment) => `- [${payment.id}] ${payment.day} ${payment.kind ? 'a transfer or cash' : (payment.merchant ?? 'no shop named')} ${formatCents(payment.amountCents, payment.currency)}${payment.repaid?.length ? ` (their own part: ${formatCents(spentCents(payment), payment.currency)}, others paid the rest back)` : ''}: ${was(payment)}`).join('\n') || '- none'}`,
      `Their categories: ${categoryTree(book.categories).map(({ category, inside }) => `${category.name}${inside.length ? ` (a group, with ${inside.map((each) => each.name).join(', ')} in it)` : ''}`).join(', ') || 'none yet'}`,
    ].join('\n\n');
  }

  async futureInWords(userId: string, today: string, whatIf: FutureWhatIf): Promise<string> {
    const view = await this.future(userId, today, whatIf);
    const show = (cents: number) => formatCents(Math.round(cents / 100) * 100, view.currency);
    const say = (title: string, result: FutureView['now']) => `${title}: owned minus debts ${[12, 24, 36].map((month) => `${show(result.points[month])} in ${month / 12} ${month === 12 ? 'year' : 'years'}`).join(', ')}; ${result.debtFree ? `debts gone in ${result.debtFree}` : 'debts not gone within 3 years, or none'}; interest paid ${show(result.interestCents)}; ${result.pots.map((pot) => `${pot.name} ${pot.fullIn ? `full in ${pot.fullIn}` : 'not full within 3 years'}`).join(', ') || 'no pots with an amount'}.`;
    return [say('Living as now', view.now), ...(Object.keys(whatIf).length ? [say('With the change', view.then)] : []), view.basis].join('\n');
  }

  /** What a card says before anyone taps it, or why it cannot be offered. */
  async describeProposal(userId: string, today: string, proposal: MoneyProposal): Promise<Pick<MoneyCard, 'title' | 'rows'> | string> {
    const book = await this.book(userId, today);
    const show = (cents: number) => formatCents(Math.round(cents / 100) * 100, book.currency);
    if (proposal.kind === 'pot') {
      if (book.pots.length >= POTS_MOST) return `There are ${POTS_MOST} pots already, which is the most.`;
      return { title: `New pot: ${proposal.name}`, rows: [{ label: 'Needs', value: proposal.targetCents ? formatCents(proposal.targetCents, proposal.currency) : 'No limit' }, ...(proposal.by ? [{ label: 'By', value: formatDay(proposal.by) }] : [])] };
    }
    if (proposal.kind === 'sort') {
      const rows: MoneyCard['rows'] = [];
      for (const { paymentId, parts, every } of proposal.answers) {
        const payment = book.payments.find((each) => each.id === paymentId);
        if (!payment || payment.status !== 'recorded' || payment.direction === 'in') return `${paymentId} is not a payment of theirs. Take the ids from list_payments.`;
        if (parts.slice(1).some((part) => !part.amountCents) || parts.slice(1).reduce((sum, part) => sum + (part.amountCents ?? 0), 0) >= chargedCents(payment)) return `The parts of ${paymentId} do not fit it. Each after the first needs an amount, and together they must stay below the payment.`;
        if (every && (parts.length > 1 || !payment.shop)) return 'Only one category can be given to every payment at a shop.';
        const value = parts.map((part) => `${part.category}${parts.length > 1 && part.amountCents ? ` ${formatCents(part.amountCents, payment.currency)}` : ''}`).join(' + ');
        rows.push({ label: every ? `${payment.kind ? 'Every transfer like this' : `Everything at ${payment.merchant ?? 'this shop'}`}` : `${payment.kind ? 'Transfer' : (payment.merchant ?? 'Payment')}, ${formatCents(payment.amountCents, payment.currency)}`, value, ...(payment.sorted?.by === 'person' ? { was: inWords(book, payment) } : {}) });
      }
      return { title: rows.length === 1 ? 'What this was for' : `What these ${rows.length} were for`, rows };
    }
    if (proposal.kind === 'potMove') {
      const [from, to] = [proposal.fromPotId, proposal.toPotId].map((id) => book.pots.find((pot) => pot.id === id));
      if ((proposal.fromPotId && !from) || (proposal.toPotId && !to)) return 'One of those pots does not exist.';
      const cents = book.show(proposal.amountCents, proposal.currency);
      if (from && cents > this.potCents(book, from.id) + 1) return `${from.name} holds only ${show(this.potCents(book, from.id))}.`;
      const row = (pot: SavingsPotDto, change: number) => ({ label: pot.name, value: show(this.potCents(book, pot.id) + change), was: show(this.potCents(book, pot.id)) });
      return { title: `Move ${formatCents(proposal.amountCents, proposal.currency)} ${from ? `from ${from.name}` : ''}${from && to ? ' ' : ''}${to ? `to ${to.name}` : ''}`, rows: [...(from ? [row(from, -cents)] : []), ...(to ? [row(to, cents)] : [])] };
    }
    const wrong = proposal.lines.find((line) => (line.to === 'pot' && !book.pots.some((pot) => pot.id === line.targetId)) || (line.to === 'debt' && !book.loans.some(({ loan }) => loan.id === line.targetId)) || (line.give === 'agreed' && line.to !== 'debt') || (line.give === 'byDate' && line.to !== 'pot'));
    if (wrong) return 'A line names a pot or debt that does not exist, or fills it in a way it cannot be filled.';
    // It may be tapped after the currency shown has changed.
    proposal.currency ??= book.currency;
    const before = this.readPayday(book);
    const after = this.readPayday(withLife({ ...book, lines: proposal.lines }, proposal.lifeCents));
    if (!before || !after) return 'There is no salary to plan yet.';
    const sums = (view: PaydayView) => view.parts.reduce((map, part) => map.set(part.name, (map.get(part.name) ?? 0) + part.cents), new Map<string, number>());
    const [was, now] = [sums(before), sums(after)];
    const { now: living, then } = await this.future(userId, today, {}, 3, proposal.lines, proposal.lifeCents);
    return {
      title: 'Change the payday plan',
      rows: [
        ...(after.lifeMonthCents !== before.lifeMonthCents ? [{ label: 'Daily life a month', value: show(after.lifeMonthCents), was: show(before.lifeMonthCents) }] : []),
        ...[...new Set([...now.keys(), ...was.keys()])].filter((name) => now.get(name) || was.get(name)).map((name) => ({ label: name, value: show(now.get(name) ?? 0), ...((now.get(name) ?? 0) !== (was.get(name) ?? 0) ? { was: show(was.get(name) ?? 0) } : {}) })),
        { label: 'In a year', value: show(then.points[12]), ...(then.points[12] !== living.points[12] ? { was: show(living.points[12]) } : {}) },
        ...(then.debtFree && then.debtFree !== living.debtFree ? [{ label: 'Debts gone', value: then.debtFree, ...(living.debtFree ? { was: living.debtFree } : {}) }] : []),
      ],
    };
  }

  async applyProposal(userId: string, today: string, proposal: MoneyProposal): Promise<void> {
    if (proposal.kind === 'pot') await this.createPot(userId, today, { name: proposal.name, currency: proposal.currency, ...(proposal.targetCents ? { targetCents: proposal.targetCents } : {}), ...(proposal.by ? { by: proposal.by } : {}) });
    else if (proposal.kind === 'sort') {
      if (proposal.answers.some((each) => !each.parts)) throw new BadRequestException('That offer is from before the new categories. Ask again.');
      for (const { paymentId, parts, every } of proposal.answers) {
        const shop = every ? (await this.spending.one(userId, paymentId)).shop : undefined;
        if (shop) await this.sorting.answer(userId, today, [{ key: shop, newCategory: parts[0].category }]);
        else await this.spending.setDecision(userId, paymentId, today, { kind: 'sorted', parts: parts.map((part, index) => ({ newCategory: part.category, ...(index && part.amountCents ? { amountCents: part.amountCents } : {}) })) });
      }
    } else if (proposal.kind === 'potMove') await this.movePotMoney(userId, today, proposal);
    else {
      await this.setPlan(userId, today, { lines: proposal.lines, ...(proposal.currency ? { currency: proposal.currency } : {}) });
      if (proposal.lifeCents !== undefined) await this.plans.updateOne({ userId }, proposal.lifeCents ? { $set: { lifeCents: proposal.lifeCents, lifeCurrency: proposal.currency } } : { $unset: { lifeCents: '', lifeCurrency: '' } });
    }
  }

  // ---------------------------------------------------------------- the coach's consent

  async coachConsent(userId: string): Promise<boolean> {
    return !!(await this.plans.findOne({ userId }).select('coachConsentAt').lean())?.coachConsentAt;
  }

  async setCoachConsent(userId: string, given: boolean): Promise<void> {
    await this.plans.updateOne({ userId }, given ? { $set: { coachConsentAt: new Date().toISOString() } } : { $unset: { coachConsentAt: '' } }, { upsert: given });
  }
}

const nameOf = (book: Book, categoryId: string): string => book.categories.find((category) => category.id === categoryId)?.name ?? 'not sorted yet';

/** What a payment was for; amounts only when there are several parts. */
const inWords = (book: Book, payment: SpendPayment): string => (payment.sorted?.parts ?? []).map((part, _, all) => `${nameOf(book, part.categoryId)}${all.length > 1 ? ` ${formatCents(part.cents, payment.currency)}` : ''}`).join(' + ');

/** The same money with another amount for daily life: null is the real average, undefined changes nothing. */
const withLife = (book: Book, lifeCents: number | null | undefined): Book => (lifeCents === undefined ? book : { ...book, lifeCents: lifeCents ?? undefined });

/** Why a line stands where it does, in words. */
function describe(line: PlanLine, pots: PlanPot[], debts: PlanDebt[], monthCents: number, book: Book): { name: string; why: string } {
  if (line.to === 'stocks') return { name: 'Stocks', why: line.give === 'percent' ? `${line.pct}% of what is left after bills and daily life` : 'Every payday' };
  if (line.to === 'debt') {
    const debt = debts.find((each) => each.id === line.targetId);
    return { name: debt?.name ?? 'A debt already paid', why: line.give === 'agreed' ? 'What you agreed to pay each month' : debt?.rate ? `Because it costs you ${Math.round(debt.rate * 1000) / 10}% a year` : 'Until it is paid' };
  }
  const pot = pots.find((each) => each.id === line.targetId);
  const goal = pot && potGoal(pot, monthCents);
  const stop = line.upToMonths;
  return {
    name: pot?.name ?? 'A pot you deleted',
    why: stop ? `Until it covers ${stop === 1 ? 'one month' : `${stop} months`} of bills and daily life`
      : line.give === 'byDate' ? (pot?.by ? `You need it by ${formatDay(pot.by)}` : 'Give it a date first')
      : pot?.targetMonths ? `Until it covers ${pot.targetMonths} months of bills and daily life`
      : line.give === 'rest' && goal === undefined ? 'Gets whatever is left' : line.give === 'percent' ? `${line.pct}% of what is left after bills and daily life` : book.currency && goal !== undefined ? 'Until it is full' : 'Every payday',
  };
}

const occurrencesOf = (expense: Expense, from: string, to: string): number => {
  if (from > to) return 0;
  if (expense.kind === 'one_off') return expense.date && expense.date >= from && expense.date <= to ? 1 : 0;
  return expense.recurrence ? occurrencesBetween(expense.recurrence, from, to).length : 0;
};

/** The plan's fixed amounts in the currency everything else is counted in. */
const inCurrency = (lines: PlanLine[], from: Currency, show: Book['show']): PlanLine[] => lines.map((line) => (line.cents ? { ...line, cents: show(line.cents, from) } : line));

/** Shares bought since a figure was true were paid for out of it. */
const boughtSince = (lots: StockLot[], currency: Currency, since: string): number =>
  lots.filter((lot) => lot.source === 'purchase' && lot.currency === currency && lot.purchaseDate >= since.slice(0, 10)).reduce((sum, lot) => sum + Math.round(lot.quantity * lot.pricePerShareCents) + (lot.feesCents ?? 0), 0);

function known(id: string, what: string): string {
  if (!isValidObjectId(id)) throw new NotFoundException(`${what} not found`);
  return id;
}

function saved<T>(row: { toJSON(): unknown } | null, what: string): T {
  if (!row) throw new NotFoundException(`${what} not found`);
  return row.toJSON() as T;
}

const withoutNulls = <T extends object>(dto: T) => Object.fromEntries(Object.entries(dto).filter(([, value]) => value !== null && value !== undefined)) as { [K in keyof T]: Exclude<T[K], null> };
