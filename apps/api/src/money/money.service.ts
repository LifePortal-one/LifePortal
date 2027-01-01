import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException, type OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Model } from 'mongoose';
import type {
  AccountView, Currency, Expense, FutureView, FutureWhatIf, FxContext, IncomeSource, LoanDetail, MoneyAccount as MoneyAccountDto, MoneyCard, MoneyOverview, MoneyProposal, MoneyQuestion, PaydayView, PlanLine, PlanPart, PlanStep,
  PotMove as PotMoveDto, PotView, SavingsOverview, SavingsPot as SavingsPotDto, SpendMove, SpendMoveAnswer, SpendPayment, SpendSortAnswer, StockLot,
} from '@life-portal/shared-types';
import {
  accountBalances, accountOf, addDays, addMonths, averageLife, cameIn, canConvert, diffDays, formatCents, formatDay, fxContext, guessMove, incomeOccurrences, isSpending, lineKind, monthlyEquivalentCents, needsAnswer, occurrencesBetween, overspentCents, payPeriod, perDay,
  potGoal, projectFuture, salaryFor, settledStep, splitPayday, startingPlan, STEP_MOVE, toDisplayCents, unknownCards, usedCategories, usualSplit, type FutureInput, type PlanDebt, type PlanPot,
} from '@life-portal/shared-domain';
import { CashflowService } from '../cashflow/cashflow.service';
import { perRequest } from '../common/request-memo';
import { FxService } from '../fx/fx.module';
import { LoansService } from '../loans/loans.service';
import { SettingsService } from '../settings/settings.module';
import { SpendingService } from '../spending/spending.service';
import { StocksService } from '../stocks/stocks.service';
import type { AnswerDto, CreateAccountDto, FigureDto, MovePotMoneyDto, PotDto, SetPlanDto, UpdateAccountDto, UpdatePotDto } from './money.dto';
import { MoneyAccount, PaydayPlanRow, PotMove, SavingsPot } from './money.schemas';

/** How far back a movement is still asked about, and a card still called new. */
const ASK_DAYS = 45;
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
  unconverted: Currency[];
}

interface Month {
  incomeCents: number;
  billsCents: number;
  lifeCents: number;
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
    const [display, archive, accountRows, potRows, moveRows, plan, payments, incomes, expenses, loans, lots, shareDays, settings] = await Promise.all([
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
      today, currency, fx, show, fxOn, accounts, views, payments, incomes, expenses, shareDays,
      pots: potRows.map((row) => row.toJSON() as unknown as SavingsPotDto),
      moves: moveRows.map((row) => row.toJSON() as unknown as PotMoveDto),
      // One paid off this pay period still belongs to its plan.
      loans: loans.filter((detail) => detail.loan.status === 'active' || (detail.loan.status === 'paid' && detail.payments.some((payment) => payment.date >= addDays(today, -ASK_DAYS)))),
      investedCents: (shares.totalMarketValueCents ?? shares.totalCostCents) + waiting,
      ...(plan?.lines ? { lines: inCurrency(plan.lines as unknown as PlanLine[], (plan.currency as Currency | undefined) ?? currency, show) } : {}),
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
    const notLife = new Set(book.expenses.filter((expense) => lineKind(expense) !== 'life').map((expense) => expense.id));
    const real = averageLife(book.payments, notLife, book.today, (day) => book.fxOn(day, book.currency));
    return { incomeCents: each(book.incomes.filter((income) => income.active)), billsCents: each(active.filter((expense) => lineKind(expense) === 'bill')), lifeCents: budget || (real ?? 0), ...(real === undefined ? {} : { realLifeCents: real }) };
  }

  private plan(book: Book) {
    const lines = book.lines ?? startingPlan(this.planPots(book), this.planDebts(book), this.savingsRate(book));
    return { lines, currency: book.currency, starting: !book.lines };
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
    const lifeCents = due('life') || Math.round((month.lifeCents * days) / 30.44);

    const plan = this.plan(book);
    const pots = this.planPots(book, period.from);
    const debts = this.planDebts(book, period.from);
    const monthCents = month.billsCents + month.lifeCents;
    const split = splitPayday({ payday: period.from, incomeCents, billsCents, lifeCents, monthCents, lines: plan.lines, pots, debts });
    const parts = split.parts.map((part, index): PlanPart => ({ ...part, ...describe(plan.lines[index], pots, debts, monthCents, book) }));
    return {
      currency: book.currency, from: period.from, ...(period.until ? { until: period.until } : {}), arrived: period.arrived, incomeCents, billsCents, lifeCents, lifePerDayCents: perDay(lifeCents, days),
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
      incomeCents: month.incomeCents, billsCents: month.billsCents, lifeCents: month.realLifeCents ?? month.lifeCents,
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
      questions: questions.slice(0, ASK_AT_ONCE), waiting: questions.length, unconverted: book.unconverted,
      ...(overspent > 0 ? { overspent: { cents: overspent, from: periodFrom } } : {}), categories: usedCategories(book.payments),
    };
  }

  /** What bills still take before the next salary. One already confirmed in this period is paid. */
  private billsLeft(book: Book, from: string, until: string): number {
    const last = addDays(until, -1);
    return book.expenses.filter((expense) => expense.active && lineKind(expense) === 'bill').reduce((sum, expense) => {
      const all = occurrencesOf(expense, from, last) * expense.amountCents;
      const ahead = occurrencesOf(expense, book.today, last) * expense.amountCents;
      const paid = book.payments.filter((payment) => payment.day >= from).flatMap((payment) => payment.decision?.allocations ?? []).filter((part) => part.expenseId === expense.id).reduce((total, part) => total + part.amountCents, 0);
      return sum + book.show(Math.max(0, Math.min(ahead, all - paid)), expense.currency);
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
        return { payment, ...(guess ? { guess } : {}), ...(payment.kind !== 'own' && accountOf(payment, book.accounts).ask ? { askAccount: true as const } : {}) };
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

  async future(userId: string, today: string, whatIf: FutureWhatIf = {}, years = 3, lines?: PlanLine[]): Promise<FutureView> {
    const book = await this.book(userId, today);
    const input = this.futureInput(book, this.readPayday(book), Math.max(12, Math.min(FUTURE_MONTHS, years * 12)));
    const month = this.month(book);
    const now = { currency: book.currency, ...projectFuture(input) };
    return {
      currency: book.currency, now, then: { currency: book.currency, ...projectFuture(lines ? { ...input, lines } : input, whatIf) },
      lifeCents: input.lifeCents, incomeCents: input.incomeCents, billsCents: input.billsCents,
      basis: `An estimate from your salary, your bills and ${month.realLifeCents === undefined ? 'your budget for daily life (there are too few payments yet to know what you really spend)' : 'what you really spent on daily life over the last three months'}. Exchange rates and share prices are kept as they are today.`,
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

  async resetPlan(userId: string, today: string): Promise<PaydayView | null> {
    await this.plans.updateOne({ userId }, { $unset: { lines: '', currency: '' } });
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
    const allowed: string[] = payment.direction === 'in' ? ['salary', 'income', 'own', 'savings', 'investment', 'none'] : ['savings', 'investment', 'debt', 'own', 'none'];
    if (!allowed.includes(to)) throw new BadRequestException('That does not fit which way the money went');
    if (payment.direction === 'out' && !payment.kind && to !== 'none') throw new BadRequestException('That was a purchase: say what it was for in Payments');
    if (payment.status !== 'recorded') throw new BadRequestException('Finish reading this message first');

    if (dto.back && (payment.kind !== 'own' || payment.direction === 'in' || (to !== 'savings' && to !== 'investment'))) throw new BadRequestException('Only a move between your own accounts can have come back');
    const incoming = payment.direction === 'in' || !!dto.back;
    if (dto.short && !(to === 'savings' && incoming)) throw new BadRequestException('Only money taken from savings can mean it ran out');
    const label = to === 'own' || to === 'income' ? dto.label?.trim() : undefined;

    let targetId = dto.targetId;
    if (to === 'savings' || to === 'investment') targetId = (targetId ? await this.accountOfMine(userId, targetId, to) : await this.firstAccount(userId, to, payment.bank)).id;
    if (to === 'debt' && (!targetId || !(await this.loans.list(userId)).some((loan) => loan.id === targetId))) throw new BadRequestException('Which debt was it?');
    if (to === 'salary' && targetId && !(await this.cashflow.listIncomes(userId)).some((income) => income.id === targetId)) throw new NotFoundException('That income is not there any more');
    if (dto.pot && dto.pot.length === 24 && !(await this.pots.exists({ _id: dto.pot, userId }))) throw new NotFoundException('Pot not found');

    // The split is read before the move counts, so the plan is the one the money was moved by.
    const sign = incoming ? -1 : 1;
    const shares = to !== 'savings' || dto.pot === 'none' ? [] : dto.pot && dto.pot !== 'usual' ? [{ potId: dto.pot, cents: payment.amountCents }] : sign > 0 ? await this.split(userId, payment) : [];
    // A debt that cannot be paid refuses the answer before anything changes (LP-596).
    const debtPayment = to === 'debt' && targetId ? await this.debtPayment(userId, targetId, payment) : undefined;
    await this.forgetEffects(userId, paymentId);
    const updated = await this.spending.setMove(userId, paymentId, {
      move: to === 'none' ? null : { to, by, ...(targetId && to !== 'own' && to !== 'income' ? { targetId } : {}), ...(to === 'savings' && dto.pot === 'none' ? { noPot: true as const } : {}), ...(dto.back ? { back: true as const } : {}), ...(dto.short ? { short: true as const } : {}), ...(label ? { label } : {}) },
      ...(dto.accountId ? { accountId: dto.accountId } : {}),
    });
    if (shares.length) await this.moves.insertMany(shares.map((share) => ({ userId, potId: share.potId, amountCents: sign * share.cents, currency: payment.currency, day: payment.day, paymentId })));
    if (debtPayment) await this.loans.addPayment(userId, debtPayment.loanId, debtPayment.body, today);
    return updated;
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
      `An ordinary month: income ${show(month.incomeCents)}, bills ${show(month.billsCents)}, daily life budgeted or averaged ${show(month.lifeCents)}, daily life as really spent ${month.realLifeCents === undefined ? 'not known yet (too few payments)' : show(month.realLifeCents)}.`,
      `Accounts:\n${list(book.views.map((view) => `${view.name} (${view.role}${view.yearlyRate ? `, pays ${Math.round(view.yearlyRate * 1000) / 10}% a year` : ''}): ${held(view)}`))}`,
      `Pots:\n${list(savings.pots.map((pot) => `${pot.name} [${pot.id}]: ${show(pot.savedCents)}${pot.goalCents === undefined ? ', no limit' : ` of ${show(pot.goalCents)}`}${pot.targetMonths ? ` (${pot.targetMonths} months of life)` : ''}${pot.by ? `, needed by ${pot.by}` : ''}${pot.fullIn ? `, full in ${pot.fullIn}` : ''}`))}\nIn savings but in no pot: ${show(savings.looseCents)}.`,
      `Debts:\n${list(debts.map((debt) => `${debt.name} [${debt.id}]: ${show(debt.leftCents)} left at ${Math.round(debt.rate * 1000) / 10}% a year${debt.agreedCents ? `, ${show(debt.agreedCents)} a month agreed` : ''}`))}`,
      `Payday plan${payday ? ` from ${payday.from}${payday.until ? ` to ${payday.until}` : ''}` : ''}, in order:\n${list((payday?.parts ?? []).map((part, place) => `${part.name}${part.targetId ? ` [${part.targetId}]` : ''} (${payday?.plan.lines[place]?.give}${payday?.plan.lines[place]?.upToMonths ? `, up to ${payday.plan.lines[place].upToMonths} months of life` : ''}): ${show(part.cents)}`))}`,
      `Budget:\n${list(book.expenses.filter((expense) => expense.active && expense.recurrence && lineKind(expense) !== 'plan').map((expense) => `${expense.label}: ${show(book.show(monthlyEquivalentCents(expense.amountCents, expense.recurrence as NonNullable<Expense['recurrence']>), expense.currency))} a month (${lineKind(expense)})`))}`,
    ].join('\n\n');
  }

  /** Spending between two days, by budget line or purpose and by shop. */
  async spentBetween(userId: string, today: string, from: string, to: string): Promise<string> {
    const book = await this.book(userId, today);
    const labels = new Map(book.expenses.map((expense) => [expense.id, expense.label]));
    const purposes = new Map<string, number>();
    const shops = new Map<string, { cents: number; times: number }>();
    let total = 0;
    for (const payment of book.payments) {
      if (!isSpending(payment) || payment.day < from || payment.day > to) continue;
      const fx = book.fxOn(payment.day, book.currency);
      const worth = (cents: number) => toDisplayCents(cents, payment.currency, fx).cents;
      const spent = worth(Math.max(0, payment.amountCents - (payment.notReallySpentCents ?? 0)));
      total += spent;
      const parts = payment.decision?.allocations?.length ? payment.decision.allocations.map((part) => [labels.get(part.expenseId) ?? 'a deleted budget line', worth(part.amountCents)] as const) : [[payment.decision?.purpose ?? 'not sorted yet', spent] as const];
      for (const [purpose, cents] of parts) purposes.set(purpose, (purposes.get(purpose) ?? 0) + cents);
      // Who a transfer was with is somebody's name, so it stays here.
      const shop = payment.kind ? 'transfers and cash' : (payment.merchant ?? 'no shop named');
      const seen = shops.get(shop) ?? { cents: 0, times: 0 };
      shops.set(shop, { cents: seen.cents + spent, times: seen.times + 1 });
    }
    if (!total) return `No spending is recorded from ${from} to ${to}.`;
    const show = (cents: number) => formatCents(Math.round(cents / 100) * 100, book.currency);
    return [
      `Spent ${show(total)} from ${from} to ${to} (${diffDays(from, to) + 1} days).`,
      `For: ${[...purposes].sort((a, b) => b[1] - a[1]).slice(0, 30).map(([name, cents]) => `${name} ${show(cents)}`).join('; ')}.`,
      `At: ${[...shops].sort((a, b) => b[1].cents - a[1].cents).slice(0, 40).map(([name, { cents, times }]) => `${name} ${show(cents)} (${times}x)`).join('; ')}.`,
    ].join('\n');
  }

  /** LP-605: single payments with their ids, and the budget lines they can go to, for the coach to sort. */
  async paymentsInWords(userId: string, today: string, from: string, to: string): Promise<string> {
    const book = await this.book(userId, today);
    const lines = new Map(book.expenses.map((expense) => [expense.id, expense.label]));
    const say = (answer: Pick<SpendSortAnswer, 'allocations' | 'purpose'>, currency: Currency) => answer.purpose ?? (answer.allocations ?? []).map((part) => `${lines.get(part.expenseId) ?? 'a deleted line'} ${formatCents(part.amountCents, currency)}`).join(' + ');
    const found = book.payments.filter((payment) => payment.status === 'recorded' && payment.direction !== 'in' && payment.day >= from && payment.day <= to && !payment.move).slice(0, 80);
    return [
      `Payments:\n${found.map((payment) => `- [${payment.id}] ${payment.day} ${payment.kind ? 'a transfer or cash' : (payment.merchant ?? 'no shop named')} ${formatCents(payment.amountCents, payment.currency)}: ${payment.decision ? `they said ${say(payment.decision, payment.currency)}` : payment.suggestion ? `not answered; the AI guessed ${say(payment.suggestion, payment.currency)}` : 'not answered'}`).join('\n') || '- none'}`,
      `Budget lines:\n${book.expenses.filter((expense) => expense.active !== false).map((expense) => `- [${expense.id}] ${expense.label}`).join('\n') || '- none'}`,
      ...(usedCategories(book.payments).spent.length ? [`Their own categories: ${usedCategories(book.payments).spent.join(', ')}`] : []),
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
      const lines = new Map(book.expenses.map((expense) => [expense.id, expense.label]));
      const rows: MoneyCard['rows'] = [];
      for (const { paymentId, answer } of proposal.answers) {
        const payment = book.payments.find((each) => each.id === paymentId);
        if (!payment || payment.status !== 'recorded' || payment.direction === 'in') return `${paymentId} is not a payment of theirs. Take the ids from list_payments.`;
        const parts = answer.allocations ?? [];
        if (parts.some((part) => !lines.has(part.expenseId))) return 'One of those budget lines does not exist.';
        const off = payment.amountCents - (payment.notReallySpentCents ?? 0) - parts.reduce((sum, part) => sum + part.amountCents, 0);
        if (parts.length && Math.abs(off) > 2) return `The parts of ${paymentId} do not add up to it.`;
        if (parts.length) parts[parts.length - 1].amountCents += off;
        const say = (given: Pick<SpendSortAnswer, 'allocations' | 'purpose'>) => given.purpose ?? (given.allocations ?? []).map((part) => `${lines.get(part.expenseId) ?? 'a deleted line'}${(given.allocations?.length ?? 0) > 1 ? ` ${formatCents(part.amountCents, payment.currency)}` : ''}${(part.throughDay ?? part.forDay ?? payment.day) !== payment.day || (part.forDay ?? payment.day) !== payment.day ? ` (${formatDay(part.forDay ?? payment.day)}${part.throughDay && part.throughDay !== part.forDay ? ` to ${formatDay(part.throughDay)}` : ''})` : ''}`).join(' + ');
        rows.push({ label: `${payment.kind ? 'Transfer' : (payment.merchant ?? 'Payment')}, ${formatCents(payment.amountCents, payment.currency)}`, value: say(answer), ...(payment.decision ? { was: say(payment.decision) } : {}) });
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
    const after = this.readPayday({ ...book, lines: proposal.lines });
    if (!before || !after) return 'There is no salary to plan yet.';
    const sums = (view: PaydayView) => view.parts.reduce((map, part) => map.set(part.name, (map.get(part.name) ?? 0) + part.cents), new Map<string, number>());
    const [was, now] = [sums(before), sums(after)];
    const { now: living, then } = await this.future(userId, today, {}, 3, proposal.lines);
    return {
      title: 'Change the payday plan',
      rows: [
        ...[...new Set([...now.keys(), ...was.keys()])].filter((name) => now.get(name) || was.get(name)).map((name) => ({ label: name, value: show(now.get(name) ?? 0), ...((now.get(name) ?? 0) !== (was.get(name) ?? 0) ? { was: show(was.get(name) ?? 0) } : {}) })),
        { label: 'In a year', value: show(then.points[12]), ...(then.points[12] !== living.points[12] ? { was: show(living.points[12]) } : {}) },
        ...(then.debtFree && then.debtFree !== living.debtFree ? [{ label: 'Debts gone', value: then.debtFree, ...(living.debtFree ? { was: living.debtFree } : {}) }] : []),
      ],
    };
  }

  async applyProposal(userId: string, today: string, proposal: MoneyProposal): Promise<void> {
    if (proposal.kind === 'pot') await this.createPot(userId, today, { name: proposal.name, currency: proposal.currency, ...(proposal.targetCents ? { targetCents: proposal.targetCents } : {}), ...(proposal.by ? { by: proposal.by } : {}) });
    else if (proposal.kind === 'sort') {
      for (const { paymentId, answer } of proposal.answers) await this.spending.setDecision(userId, paymentId, today, answer.kind === 'custom' ? { kind: 'custom', purpose: answer.purpose } : { kind: 'confirmed', allocations: answer.allocations });
    } else if (proposal.kind === 'potMove') await this.movePotMoney(userId, today, proposal);
    else await this.setPlan(userId, today, { lines: proposal.lines, ...(proposal.currency ? { currency: proposal.currency } : {}) });
  }

  // ---------------------------------------------------------------- the coach's consent

  async coachConsent(userId: string): Promise<boolean> {
    return !!(await this.plans.findOne({ userId }).select('coachConsentAt').lean())?.coachConsentAt;
  }

  async setCoachConsent(userId: string, given: boolean): Promise<void> {
    await this.plans.updateOne({ userId }, given ? { $set: { coachConsentAt: new Date().toISOString() } } : { $unset: { coachConsentAt: '', sortConsentAt: '' } }, { upsert: given });
  }
}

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
