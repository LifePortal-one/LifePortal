import { BadRequestException, ForbiddenException, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Model } from 'mongoose';
import type { MoneyReview, SpendPayment, SpendSortAnswer, SpendSortModel } from '@life-portal/shared-types';
import { addDays, fittingSuggestion, isSpending, needsAnswer } from '@life-portal/shared-domain';
import { AnthropicChat } from '../ai/chat-providers';
import { CashflowService } from '../cashflow/cashflow.service';
import { NotificationsService } from '../notifications/notifications.service';
import { NutritionService } from '../nutrition/nutrition.service';
import { inWords, SpendSortService } from '../spending/spend-sort';
import { SpendingService } from '../spending/spending.service';
import { PaydayPlanRow } from './money.schemas';

/** Sorting is a small job done every day: the quick model (owner, 2027-01-01). */
const SORTS_WITH: SpendSortModel = 'claude-haiku-5-5';
/** What was left unsorted this many days back is still asked about. */
const LEFT_OVER_DAYS = 2;
/** The evening reminder, on the person's own clock. The hour after is for a server that was restarting. */
const REMIND_AT = 22;

/** LP-605: the day's spending with what the AI thinks each was for, approved or changed in the evening. */
@Injectable()
export class MoneyReviewService implements OnModuleInit {
  private readonly logger = new Logger(MoneyReviewService.name);
  /** Who is being sorted for now, and what went wrong last. In memory: a restart only means asking again. */
  private readonly sorting = new Set<string>();
  private readonly problems = new Map<string, string>();

  constructor(
    @InjectModel(PaydayPlanRow.name) private readonly plans: Model<PaydayPlanRow>,
    private readonly spending: SpendingService,
    private readonly sorter: SpendSortService,
    private readonly cashflow: CashflowService,
    private readonly nutrition: NutritionService,
    private readonly notifications: NotificationsService,
    private readonly claude: AnthropicChat,
  ) {}

  onModuleInit() {
    this.notifications.register({ type: 'moneyReview', requires: ['money'], windowMs: 0, personal: true, collapseKey: () => 'moneyReview', url: () => '/money/coach?review=1' });
  }

  async view(userId: string, today: string): Promise<MoneyReview> {
    // Before the payments are read: "not sorting" must never come with a list from before it finished.
    const sorting = this.sorting.has(userId);
    const [payments, expenses, plan] = await Promise.all([this.spending.list(userId, addDays(today, -LEFT_OVER_DAYS)), this.cashflow.listExpenses(userId), this.plans.findOne({ userId }).select('sortConsentAt').lean()]);
    const labels = new Map(expenses.map((expense) => [expense.id, expense.label]));
    const known = new Set(labels.keys());
    const words = (answer: SpendSortAnswer, payment: SpendPayment) => {
      const parts = answer.allocations ?? [];
      if (answer.kind === 'custom') return answer.purpose ?? '';
      const plain = parts.length === 1 && (parts[0].forDay ?? payment.day) === payment.day && (parts[0].throughDay ?? payment.day) === payment.day;
      return plain ? (labels.get(parts[0].expenseId) ?? 'A removed line') : inWords(answer, payment, labels);
    };
    const problem = this.problems.get(userId);
    return {
      available: this.claude.available,
      allowed: !!plan?.sortConsentAt,
      sorting,
      ...(problem ? { problem } : {}),
      rows: payments
        // A text may carry tomorrow's date for someone whose day ends after midnight.
        .filter((payment) => isSpending(payment) && payment.day <= addDays(today, 1) && (payment.day >= today || !payment.decision))
        .map((payment) => {
          const guess = payment.decision ? undefined : fittingSuggestion(payment, known);
          return { payment, ...(payment.decision ? { said: words(payment.decision, payment) } : {}), ...(guess ? { guess: { what: words(guess, payment), confidence: guess.confidence } } : {}) };
        }),
    };
  }

  /** Their yes to payments being sent when they open the review. */
  async allow(userId: string, given: boolean): Promise<void> {
    await this.plans.updateOne({ userId }, given ? { $set: { sortConsentAt: new Date().toISOString() } } : { $unset: { sortConsentAt: '' } }, { upsert: given });
  }

  /** Has the AI sort what nobody has. Answers at once; the work goes on. */
  async sort(userId: string, today: string): Promise<MoneyReview> {
    const view = await this.view(userId, today);
    if (!view.allowed) throw new ForbiddenException({ code: 'CONSENT_NEEDED', message: 'Allow the AI to sort your payments first.' });
    const ids = view.rows.filter((row) => !row.said && !row.guess).map((row) => row.payment.id);
    if (!ids.length || this.sorting.has(userId)) return view;
    this.sorting.add(userId);
    this.problems.delete(userId);
    void this.sorter.suggest(userId, today, SORTS_WITH, ids)
      .catch((error) => {
        this.logger.warn(`Sorting the day failed: ${error instanceof Error ? error.message : String(error)}`);
        this.problems.set(userId, error instanceof ForbiddenException ? error.message : 'The AI could not sort these just now.');
      })
      .finally(() => this.sorting.delete(userId));
    return { ...view, sorting: true, problem: undefined };
  }

  /** The AI's estimates become the person's answers. */
  async approve(userId: string, today: string, ids: readonly string[]): Promise<MoneyReview> {
    const known = new Set((await this.cashflow.listExpenses(userId)).map((expense) => expense.id));
    for (const id of ids) {
      const payment = await this.spending.one(userId, id);
      // Answered meanwhile, on another device or by a second tap: theirs stays.
      if (payment.decision || payment.move) continue;
      const guess = fittingSuggestion(payment, known);
      if (!guess) throw new BadRequestException('That payment has changed since. Look at it again.');
      await this.spending.setDecision(userId, id, today, guess.kind === 'custom' ? { kind: 'custom', purpose: guess.purpose } : { kind: 'confirmed', allocations: guess.allocations });
    }
    return this.view(userId, today);
  }

  /** Every hour: whoever it is ten in the evening for, with a payment of today nobody has explained. Once a day. */
  @Cron(CronExpression.EVERY_HOUR, { name: 'money-evening' })
  async remind(now = new Date()): Promise<number> {
    const people = await this.spending.withUnsorted(addDays(now.toISOString().slice(0, 10), -1));
    const zones = await this.nutrition.timeZonesOf(people);
    let sent = 0;
    for (const userId of people) {
      try {
        const { day, hour } = clock(now, zones.get(userId) ?? 'UTC');
        if (hour < REMIND_AT) continue;
        const payments = (await this.spending.listWithPairs(userId)).filter((payment) => payment.day === day);
        if (!payments.some((payment) => needsAnswer(payment) || (isSpending(payment) && !payment.decision))) continue;
        // Claimed first, so a restart or a second server never sends two.
        await this.plans.updateOne({ userId }, { $setOnInsert: { userId } }, { upsert: true });
        const claimed = await this.plans.updateOne({ userId, remindedDay: { $ne: day } }, { $set: { remindedDay: day } });
        if (!claimed.modifiedCount) continue;
        void this.notifications.remind({ type: 'moneyReview', recipientId: userId, targetId: day });
        sent += 1;
      } catch (error) {
        this.logger.warn(`Evening reminder skipped: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    return sent;
  }
}

function clock(now: Date, timeZone: string): { day: string; hour: number } {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-GB', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }).formatToParts(now).map((part) => [part.type, part.value]));
  return { day: `${parts['year']}-${parts['month']}-${parts['day']}`, hour: Number(parts['hour']) };
}
