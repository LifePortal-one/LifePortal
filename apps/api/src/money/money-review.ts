import { BadRequestException, ForbiddenException, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Model } from 'mongoose';
import type { MoneyReview } from '@life-portal/shared-types';
import { addDays, isSpending, needsAnswer, needsPerson } from '@life-portal/shared-domain';
import { NotificationsService } from '../notifications/notifications.service';
import { NutritionService } from '../nutrition/nutrition.service';
import { SpendSortingService } from '../spending/sorting.service';
import { SpendingService } from '../spending/spending.service';
import { PaydayPlanRow } from './money.schemas';

/** What was left unsorted this many days back is still asked about. */
const LEFT_OVER_DAYS = 2;
/** The evening reminder, on the person's own clock. The hour after is for a server that was restarting. */
const REMIND_AT = 22;

/** LP-605: the day's spending with what the AI thinks each was for, approved or changed in the evening. */
@Injectable()
export class MoneyReviewService implements OnModuleInit {
  private readonly logger = new Logger(MoneyReviewService.name);

  constructor(
    @InjectModel(PaydayPlanRow.name) private readonly plans: Model<PaydayPlanRow>,
    private readonly spending: SpendingService,
    private readonly sorter: SpendSortingService,
    private readonly nutrition: NutritionService,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit() {
    this.notifications.register({ type: 'moneyReview', requires: ['money'], windowMs: 0, personal: true, collapseKey: () => 'moneyReview', url: () => '/money/coach?review=1' });
  }

  async view(userId: string, today: string): Promise<MoneyReview> {
    // Before the payments are read: "not sorting" must never come with a list from before it finished.
    const sorting = this.sorter.isWorking(userId);
    const [payments, allowed] = await Promise.all([this.spending.list(userId, addDays(today, -LEFT_OVER_DAYS)), this.sorter.allowed(userId)]);
    const problem = this.sorter.problem(userId);
    return {
      available: this.sorter.available,
      allowed,
      sorting,
      ...(problem ? { problem } : {}),
      // A text may carry tomorrow's date for someone whose day ends after midnight.
      rows: payments.filter((payment) => isSpending(payment) && payment.day <= addDays(today, 1) && (payment.day >= today || needsPerson(payment))),
    };
  }

  /** Asks again after it could not be reached. New shops are otherwise sorted as their payments arrive. */
  async sort(userId: string, today: string): Promise<MoneyReview> {
    if (!(await this.sorter.allowed(userId))) throw new ForbiddenException({ code: 'CONSENT_NEEDED', message: 'Allow the AI to sort your payments first.' });
    await this.sorter.sortNew(userId);
    return this.view(userId, today);
  }

  /** The AI's guesses become the person's answers: for the whole shop, or this payment where it differs. */
  async approve(userId: string, today: string, ids: readonly string[]): Promise<MoneyReview> {
    const { rules } = await this.spending.sortingBook(userId);
    const shops = new Map<string, string>();
    for (const id of ids) {
      const payment = await this.spending.one(userId, id);
      // Answered meanwhile, on another device or by a second tap: theirs stays.
      if (!needsPerson(payment)) continue;
      const categoryId = payment.sorted?.parts[0]?.categoryId;
      if (!categoryId || !payment.shop) throw new BadRequestException('That payment has changed since. Look at it again.');
      if (rules.get(payment.shop)?.answer?.differs) await this.spending.setDecision(userId, id, today, { kind: 'sorted', parts: [{ categoryId }] });
      else shops.set(payment.shop, categoryId);
    }
    if (shops.size) await this.sorter.answer(userId, today, [...shops].map(([key, categoryId]) => ({ key, categoryId })));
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
        if (!payments.some((payment) => needsAnswer(payment) || (isSpending(payment) && needsPerson(payment)))) continue;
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
