import { Injectable, Logger } from '@nestjs/common';
import { InjectModel, Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import { PLUS_PRICE_DEFAULT, type SubscriptionEventKind, type SubscriptionProvider } from '@life-portal/shared-types';
import { addDays, campaignKey, subscriptionEvents, type SubscriptionSnapshot } from '@life-portal/shared-domain';
import { User } from '../auth/schemas/user.schema';
import { usageDay } from '../usage/usage.module';

/**
 * Spec 059: one thing that happened to a subscription, counted for Menu → Numbers. Holds no
 * person: the day, what happened, where it is paid, the plan, an estimated amount, and the
 * arrival group, campaign and sign-up week of the account it happened to, so results can be read
 * per campaign and per cohort. Kept when the account is deleted (`ACCOUNT_PLAN`: kept).
 */
@Schema({ collection: 'subscription_events', timestamps: { createdAt: true, updatedAt: false }, versionKey: false })
export class SubscriptionEventRow {
  @Prop({ required: true, index: true }) day!: string;
  @Prop({ required: true }) kind!: string;
  @Prop({ required: true }) provider!: string;
  @Prop() interval?: string;
  @Prop() currency?: string;
  /** The plan's list price in `currency`: an estimate of the gross (stores price per country). */
  @Prop() amountCents?: number;
  @Prop() group?: string;
  @Prop() campaign?: string;
  /** The Monday of the week the account was made. */
  @Prop() signupWeek?: string;
}
export const SubscriptionEventSchema = SchemaFactory.createForClass(SubscriptionEventRow);

/** The Monday of a calendar day's week. */
export function weekOf(day: string): string {
  const weekday = (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
  return addDays(day, -weekday);
}

@Injectable()
export class SubscriptionEventsService {
  private readonly logger = new Logger(SubscriptionEventsService.name);
  constructor(
    @InjectModel(SubscriptionEventRow.name) private readonly rows: Model<SubscriptionEventRow>,
    @InjectModel(User.name) private readonly users: Model<User>,
  ) {}

  /**
   * Counts what changed between two readings of a person's subscription. Never throws: a count
   * must never break a payment. Sandbox purchases are never counted (the caller says so).
   */
  async changed(
    userId: string,
    provider: SubscriptionProvider,
    before: SubscriptionSnapshot | undefined,
    after: SubscriptionSnapshot,
    plan: { interval?: string; currency?: string; sandbox?: boolean } = {},
  ): Promise<void> {
    if (plan.sandbox) return;
    const kinds = subscriptionEvents(before, after);
    if (kinds.length) await this.record(userId, provider, kinds, plan);
  }

  async record(userId: string, provider: SubscriptionProvider, kinds: SubscriptionEventKind[], plan: { interval?: string; currency?: string } = {}, now = new Date()): Promise<void> {
    try {
      const user = await this.users.findById(userId).select('arrival createdAt').lean<{ arrival?: { group: string; source?: string; campaign?: string }; createdAt?: Date }>();
      // LP-391: the day sign-ups and visits are counted in, or a night's payment falls on the day before its sign-up.
      const day = usageDay(now);
      const currency = plan.currency ?? 'usd';
      const prices = plan.interval === 'year' ? PLUS_PRICE_DEFAULT.year : plan.interval === 'month' ? PLUS_PRICE_DEFAULT.month : undefined;
      const price = prices ? (prices as Record<string, number>)[currency] : undefined;
      await this.rows.insertMany(
        kinds.map((kind) => ({
          day,
          kind,
          provider,
          ...(plan.interval ? { interval: plan.interval } : {}),
          currency,
          ...((kind === 'paid' || kind === 'renewal') && price ? { amountCents: price } : {}),
          ...(user?.arrival ? { group: user.arrival.group, ...(user.arrival.source || user.arrival.campaign ? { campaign: campaignKey(user.arrival) } : {}) } : {}),
          ...(user?.createdAt ? { signupWeek: weekOf(usageDay(user.createdAt)) } : {}),
        })),
      );
    } catch (error) {
      this.logger.warn(`could not count a subscription event: ${(error as Error).message}`);
    }
  }

  /** The events between two days, for the report. */
  async between(from: string, to: string) {
    return this.rows.find({ day: { $gte: from, $lte: to } }).select('-_id day kind provider interval currency amountCents group campaign signupWeek').lean();
  }
}
