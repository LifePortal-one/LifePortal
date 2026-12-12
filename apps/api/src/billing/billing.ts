import { timingSafeEqual } from 'node:crypto';
import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Headers, HttpCode, Inject, Injectable, Logger, Module, NotFoundException, Post, Req, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { InjectModel, MongooseModule, Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { IsBoolean, IsIn, IsOptional, IsString, Matches } from 'class-validator';
import { isValidObjectId, type Model } from 'mongoose';
import type Stripe from 'stripe';
import { BILLING_CURRENCIES, BILLING_INTERVALS, PLUS_PRICE_DEFAULT, type BillingCheckout, type BillingCurrency, type BillingEnvironment, type BillingInterval, type BillingStatus, type StoreSubscription, type StoreSubscriptionStatus } from '@life-portal/shared-types';
import { alreadySubscribed, billingEnvironment, noSubscription, notEnding, PaddleGateway, paddlePrice, plusUntil, taggedAccount, taggedCreditOrder, trialUsed, type PaddleEvent, type PaddleSubscription } from './paddle';
import { RevenueCatGateway, storeCreditPurchases, storeState, type RevenueCatSubscriber } from './revenuecat';
import { AccessService } from '../access/access.module';
import { AsPerson } from '../auth/acting';
import { CurrentUser, TokenAuth } from '../auth/current-user.decorator';
import { User, UserSchema } from '../auth/schemas/user.schema';
import { SubscriptionEventRow, SubscriptionEventSchema, SubscriptionEventsService } from './subscription-events';
import { CodePaymentRow, CodePaymentSchema, TrybeGateway, TrybeOrderRow, TrybeOrderSchema, TrybeService } from './trybe';
import { paddlePayment, paddleRefund, revenueCatPayment, revenueCatRefund, type PaddleAdjustmentData, type PaddleTransactionData, type RevenueCatPurchaseEvent } from './trybe-rules';
import type { PaidNow, SubscriptionSnapshot } from '@life-portal/shared-domain';

/** Spec 059: a store subscription row as a snapshot, for counting what changed. */
function storeSnapshot(row: { status: string; until?: string; endsAtPeriodEnd: boolean }, now: Date): SubscriptionSnapshot {
  const today = now.toISOString().slice(0, 10);
  return { paid: row.status !== 'expired' && (!row.until || row.until >= today), trial: row.status === 'trialing', ...(row.until ? { until: row.until } : {}), endsAtPeriodEnd: row.endsAtPeriodEnd };
}
/** Spec 059: a web (Paddle or Stripe) subscription row as a snapshot. */
function webSnapshot(row: { status?: string; until?: string; endsAtPeriodEnd?: boolean }): SubscriptionSnapshot {
  return { paid: !!row.status && PAID_STATUSES.has(row.status), trial: row.status === 'trialing', ...(row.until ? { until: row.until } : {}), endsAtPeriodEnd: !!row.endsAtPeriodEnd };
}
import { CONFIG, type AppConfig } from '../config/configuration';
import { Today } from '../common/today';
import { AiCoreModule } from '../ai/ai-core.module';
import { AiCoreService } from '../ai/ai-core';

/**
 * LP-69: Plus on the web through Stripe Checkout and the customer portal. Stripe holds the card
 * and the subscription; we keep only which Stripe customer and subscription belong to a person,
 * and turn Plus on or off from Stripe's own word (the signed webhook), never from the browser.
 */

@Schema({ collection: 'billing_customers', timestamps: true, versionKey: false })
export class BillingCustomerRow {
  @Prop({ required: true, unique: true }) userId!: string;
  @Prop({ required: true, unique: true }) customerId!: string;
  @Prop() subscriptionId?: string;
  @Prop() status?: string;
  @Prop() until?: string;
  @Prop() endsAtPeriodEnd?: boolean;
  @Prop({ type: String }) currency?: BillingCurrency;
  /** Which Paddle account the customer and subscription live in (LP-94); absent on rows from before it. */
  @Prop({ type: String }) environment?: BillingEnvironment;
  /** Billed monthly or yearly (LP-91); absent on rows from before the yearly plan. */
  @Prop({ type: String }) interval?: BillingInterval;
  /** Whose customer and subscription these are; absent on rows from before Paddle (Stripe). */
  @Prop({ type: String }) provider?: 'stripe' | 'paddle';
}
export const BillingCustomerSchema = SchemaFactory.createForClass(BillingCustomerRow);
// LP-373: every payment webhook finds its row by the subscription.
BillingCustomerSchema.index({ subscriptionId: 1 }, { sparse: true });

/** Plus while Stripe says one of these; `past_due` keeps it while Stripe retries the card. */
const PAID_STATUSES = new Set(['active', 'trialing', 'past_due']);

const dayOf = (seconds: number | undefined) => (seconds ? new Date(seconds * 1000).toISOString().slice(0, 10) : undefined);

/** LP-379: read when first needed. Stripe is off, and it took part of every start. */
const stripeSdk = (): typeof Stripe => require('stripe');

/** Everything we ask of Stripe, in one place, so tests can replace it. */
@Injectable()
export class StripeGateway {
  private client?: Stripe;
  constructor(@Inject(CONFIG) private readonly config: AppConfig) {}

  get configured(): boolean {
    return !!this.config.stripe;
  }

  private stripe(): Stripe {
    if (!this.config.stripe) throw new ServiceUnavailableException({ code: 'BILLING_OFF', message: 'Paying for Plus is not open yet.' });
    this.client ??= new (stripeSdk())(this.config.stripe.secretKey, { maxNetworkRetries: 2, timeout: 20_000 });
    return this.client;
  }

  async createCustomer(userId: string, email: string, name: string): Promise<string> {
    // The account id travels as metadata, so a webhook can always be traced back to one person.
    return (await this.stripe().customers.create({ email, name, metadata: { userId } })).id;
  }

  async checkout(params: Stripe.Checkout.SessionCreateParams): Promise<string> {
    const session = await this.stripe().checkout.sessions.create(params);
    if (!session.url) throw new ServiceUnavailableException('Stripe did not return a checkout page.');
    return session.url;
  }

  async portal(customerId: string, returnUrl: string): Promise<string> {
    return (await this.stripe().billingPortal.sessions.create({ customer: customerId, return_url: returnUrl })).url;
  }

  subscription(id: string): Promise<Stripe.Subscription> {
    return this.stripe().subscriptions.retrieve(id);
  }

  async cancel(id: string): Promise<void> {
    await this.stripe().subscriptions.cancel(id);
  }

  /** Take back a cancellation that has not happened yet. */
  keep(id: string): Promise<Stripe.Subscription> {
    return this.stripe().subscriptions.update(id, { cancel_at_period_end: false });
  }

  event(raw: Buffer, signature: string): Stripe.Event {
    return this.stripe().webhooks.constructEvent(raw, signature, this.config.stripe!.webhookSecret);
  }
}

/**
 * LP-71: Plus bought in the iPhone and Android apps (App Store, Google Play) through RevenueCat.
 * The apps identify the person to RevenueCat by their account id (`app_user_id`). A webhook or the
 * app only says "look again": the state always comes from RevenueCat's own read of the store
 * (`RevenueCatGateway.subscriber`), so an event that is forged, late or repeated changes nothing.
 */
@Schema({ collection: 'store_subscriptions', timestamps: true, versionKey: false })
export class StoreSubscriptionRow {
  @Prop({ required: true, unique: true }) userId!: string;
  @Prop({ required: true, type: String }) store!: 'apple' | 'google';
  @Prop({ required: true }) productId!: string;
  @Prop({ required: true, type: String }) status!: StoreSubscriptionStatus;
  @Prop() until?: string;
  @Prop({ required: true }) endsAtPeriodEnd!: boolean;
  @Prop({ required: true, type: String }) interval!: BillingInterval;
  /** Bought in the store's sandbox (TestFlight, App Review, Play's licence testers). */
  @Prop({ required: true }) sandbox!: boolean;
}
export const StoreSubscriptionSchema = SchemaFactory.createForClass(StoreSubscriptionRow);

/**
 * RevenueCat's webhook events that are about other people: the ids to read again. The purchase
 * fields (LP-287) are what a payment is reported to Trybe with.
 */
export interface RevenueCatEvent extends RevenueCatPurchaseEvent {
  type?: string;
  store?: string;
  entitlement_ids?: string[] | null;
  app_user_id?: string;
  original_app_user_id?: string;
  aliases?: string[];
  transferred_from?: string[];
  transferred_to?: string[];
}

@Injectable()
export class StoreBillingService {
  private readonly logger = new Logger(StoreBillingService.name);
  constructor(
    @InjectModel(StoreSubscriptionRow.name) private readonly rows: Model<StoreSubscriptionRow>,
    @InjectModel(BillingCustomerRow.name) private readonly customers: Model<BillingCustomerRow>,
    @InjectModel(User.name) private readonly users: Model<User>,
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly gateway: RevenueCatGateway,
    private readonly ai: AiCoreService,
    private readonly events: SubscriptionEventsService,
    private readonly trybe: TrybeService,
  ) {}

  /** The public SDK keys for the apps, where set. */
  keys(): BillingStatus['store'] {
    const config = this.config.revenueCat;
    if (!config || (!config.appleKey && !config.googleKey)) return undefined;
    return { ...(config.appleKey ? { apple: config.appleKey } : {}), ...(config.googleKey ? { google: config.googleKey } : {}) };
  }

  /**
   * LP-332: which of these accounts pay yearly (their web or store subscription's plan), so a
   * yearly customer counts as still paying in months 2 and 3. Ids in, ids out; read only for the
   * creators' performance counts, never returned.
   */
  async yearlyAmong(userIds: string[]): Promise<Set<string>> {
    if (!userIds.length) return new Set();
    const [web, store] = await Promise.all([
      this.customers.find({ userId: { $in: userIds }, interval: 'year' }).select('userId').lean(),
      this.rows.find({ userId: { $in: userIds }, interval: 'year', sandbox: { $ne: true } }).select('userId').lean(),
    ]);
    return new Set([...web, ...store].map((row) => row.userId));
  }

  /** Spec 059: store subscriptions paying or in a trial now, not the sandbox's. */
  paying(today: string) {
    return this.rows.find({ status: { $ne: 'expired' }, sandbox: { $ne: true }, $or: [{ until: { $exists: false } }, { until: { $gte: today } }] }).select('userId store status interval').lean();
  }

  async subscription(userId: string): Promise<StoreSubscription | undefined> {
    const row = await this.rows.findOne({ userId }).lean();
    if (!row) return undefined;
    return { store: row.store, status: row.status, ...(row.until ? { until: row.until } : {}), endsAtPeriodEnd: row.endsAtPeriodEnd, interval: row.interval };
  }

  async webhook(authorization: string | undefined, body: { event?: RevenueCatEvent }): Promise<{ received: true }> {
    const secret = this.config.revenueCat?.webhookAuth;
    if (!secret) throw new NotFoundException();
    const given = Buffer.from(authorization ?? '');
    const expected = Buffer.from(secret);
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new UnauthorizedException('Bad authorization.');
    const event = body.event ?? {};
    // A transfer (a restore under another account) changes two people: read every id it names.
    const ids = new Set([event.app_user_id, event.original_app_user_id, ...(event.aliases ?? []), ...(event.transferred_from ?? []), ...(event.transferred_to ?? [])].filter((id): id is string => typeof id === 'string' && isValidObjectId(id)));
    for (const id of ids) {
      if (!(await this.users.exists({ _id: id }))) continue;
      // A failure is RevenueCat's to retry: it resends until it gets a 2xx.
      await this.sync(id);
    }
    await this.reportToTrybe(event);
    return { received: true };
  }

  /**
   * LP-287: a store payment or refund, reported to Trybe for an account that came through a
   * creator's link (`TrybeService` decides, and queues; it never throws). Only App Store and Play
   * subscriptions carrying the Plus entitlement; a top-up is never reported.
   */
  private async reportToTrybe(event: RevenueCatEvent, now = new Date()): Promise<void> {
    const store = ({ APP_STORE: 'apple', MAC_APP_STORE: 'apple', PLAY_STORE: 'google' } as const)[event.store ?? ''];
    const userId = event.app_user_id;
    if (!store || !userId || !isValidObjectId(userId)) return;
    const payment = revenueCatPayment(event, store, now);
    if (payment) {
      const entitled = !event.entitlement_ids || event.entitlement_ids.includes(this.config.revenueCat?.entitlement ?? 'plus');
      await this.trybe.queueOrder(userId, { ...payment, plus: payment.plus && entitled });
      return;
    }
    if (event.type === 'CANCELLATION' && event.transaction_id) {
      const refund = revenueCatRefund(event, (await this.trybe.order(String(event.transaction_id)).catch(() => null)) ?? undefined);
      if (refund) await this.trybe.queueRefund(refund);
    }
  }

  /**
   * Reads the person's subscriber from RevenueCat and makes Plus follow it. The app calls it after
   * a purchase or a restore (`POST /billing/store/sync`), so Plus is on before the webhook comes.
   */
  async sync(userId: string, now = new Date()): Promise<StoreSubscription | undefined> {
    const config = this.config.revenueCat;
    if (!config) throw new ServiceUnavailableException({ code: 'BILLING_OFF', message: 'In-app purchases are not set up.' });
    const subscriber = await this.gateway.subscriber(userId);
    await this.syncCredits(userId, subscriber, now);
    const state = storeState(subscriber, config.entitlement, now);
    const before = await this.rows.findOne({ userId }).lean();
    if (!state) {
      // Nothing from a store any more (a refund RevenueCat removed): Plus from it ends.
      if (before) {
        await this.ai.setPaidPlus(userId, before.store, false, before.until);
        await this.rows.deleteOne({ userId });
        await this.events.changed(userId, before.store, storeSnapshot(before, now), { paid: false, trial: false }, { interval: before.interval, sandbox: before.sandbox });
        await this.reconcile(userId, now);
      }
      return undefined;
    }
    await this.rows.updateOne(
      { userId },
      {
        $set: { store: state.store, productId: state.productId, status: state.status, endsAtPeriodEnd: state.endsAtPeriodEnd, interval: state.interval, sandbox: state.sandbox, ...(state.until ? { until: state.until } : {}) },
        ...(state.until ? {} : { $unset: { until: '' } }),
      },
      { upsert: true },
    );
    if (before && before.store !== state.store) await this.ai.setPaidPlus(userId, before.store, false, before.until);
    await this.ai.setPaidPlus(userId, state.store, state.paid, state.until);
    // Spec 059: a trial, a payment, a renewal, a cancellation or an end, counted (no person).
    await this.events.changed(
      userId,
      state.store,
      before && before.store === state.store ? storeSnapshot(before, now) : undefined,
      { paid: state.paid, trial: state.status === 'trialing', ...(state.until ? { until: state.until } : {}), endsAtPeriodEnd: state.endsAtPeriodEnd },
      { interval: state.interval, sandbox: state.sandbox },
    );
    if (state.trialStartedOn) await this.ai.markTrialUsed(userId, state.trialStartedOn);
    if (state.sandbox && state.paid) this.logger.log(`Plus from a ${state.store} sandbox purchase (${state.status}).`);
    if (!state.paid) await this.reconcile(userId, now);
    return this.subscription(userId);
  }

  /**
   * Spec 058: top-ups bought in the iPhone app. Each purchase RevenueCat lists grants its pack's
   * credits once; one that is refunded, or gone from the list, loses what is left of it.
   */
  private async syncCredits(userId: string, subscriber: RevenueCatSubscriber, now: Date): Promise<void> {
    const packs = (await this.ai.settings()).topUpPacks;
    const purchases = storeCreditPurchases(subscriber, packs, now);
    const today = now.toISOString().slice(0, 10);
    for (const purchase of purchases) {
      if (purchase.refunded) await this.ai.refundLot('apple', purchase.purchaseId, today);
      else await this.ai.grantLot({ userId, provider: 'apple', purchaseId: purchase.purchaseId, packId: purchase.packId, credits: purchase.credits, boughtOn: purchase.boughtOn, sandbox: purchase.sandbox });
    }
    const listed = new Set(purchases.map((purchase) => purchase.purchaseId));
    for (const id of await this.ai.lotIds(userId, 'apple')) if (!listed.has(id)) await this.ai.refundLot('apple', id, today);
  }

  /**
   * LP-246: Plus is one record with one source, so a purchase in one place takes it over, and when
   * that ends Plus went off even though another subscription still paid (a web subscription to
   * the end of its year, after a store subscription expired). Called after any source ends, and
   * when billing is read, it turns Plus back on from whichever subscription still pays: the web's
   * (Paddle or Stripe) first, then the store's. A gift (`comp`) is never touched by an ending.
   */
  async reconcile(userId: string, now = new Date()): Promise<void> {
    const today = now.toISOString().slice(0, 10);
    if ((await this.ai.tierOf(userId, today)) === 'plus') return;
    const [web, store] = await Promise.all([this.customers.findOne({ userId }).lean(), this.rows.findOne({ userId }).lean()]);
    const running = (until?: string) => !until || until >= today;
    if (web?.subscriptionId && web.status && PAID_STATUSES.has(web.status) && running(web.until)) {
      await this.ai.setPaidPlus(userId, web.provider ?? 'stripe', true, web.until);
      this.logger.log('Plus restored from a web subscription that still pays.');
      return;
    }
    if (store && store.status !== 'expired' && running(store.until)) {
      await this.ai.setPaidPlus(userId, store.store, true, store.until);
      this.logger.log('Plus restored from a store subscription that still pays.');
    }
  }

  /** Deleting an account: RevenueCat forgets the person. Best effort; the store subscription is the person's to cancel. */
  async forget(userId: string): Promise<void> {
    if (!this.config.revenueCat) return;
    await this.gateway.forget(userId).catch((error: unknown) => this.logger.warn(`RevenueCat could not forget an account: ${error instanceof Error ? error.message : String(error)}`));
  }
}

@Injectable()
export class BillingService {
  private readonly logger = new Logger(BillingService.name);

  constructor(
    @InjectModel(BillingCustomerRow.name) private readonly customers: Model<BillingCustomerRow>,
    @InjectModel(User.name) private readonly users: Model<User>,
    @Inject(CONFIG) private readonly config: AppConfig,
    private readonly gateway: StripeGateway,
    private readonly paddle: PaddleGateway,
    private readonly ai: AiCoreService,
    private readonly access: AccessService,
    private readonly events: SubscriptionEventsService,
    private readonly store: StoreBillingService,
    private readonly trybe: TrybeService,
  ) {}

  /**
   * Which Paddle account this person pays through (LP-94), or none (then Stripe, if set up).
   * Everyone pays for real; the developer and the team use the sandbox unless they chose
   * otherwise. Decided here, on the server, for every call: the browser never picks.
   */
  private async environmentFor(userId: string): Promise<BillingEnvironment | undefined> {
    const sandbox = !!this.config.paddleSandbox;
    const tester = sandbox && (await this.access.isTeam(userId));
    const prefersLive = tester && isValidObjectId(userId) ? (await this.users.findById(userId).select('billingLive').lean())?.billingLive === true : false;
    return billingEnvironment({ live: !!this.config.paddle, sandbox, tester, prefersLive });
  }

  /** Which account a stored subscription lives in. Rows from before LP-94 were all made in the sandbox, where there was one. */
  private rowEnvironment(row: { environment?: BillingEnvironment }): BillingEnvironment {
    return row.environment ?? (this.config.paddleSandbox ? 'sandbox' : 'live');
  }

  async status(userId: string): Promise<BillingStatus> {
    // LP-246: an account whose Plus was ended by one source while another still pays is put right.
    await this.store.reconcile(userId);
    const env = await this.environmentFor(userId);
    const paddle = env ? this.paddle.settings(env) : undefined;
    const prices = (paddle ? paddle.prices : this.config.stripe?.prices) ?? {};
    const settings = await this.ai.settings();
    const row = await this.customers.findOne({ userId }).lean();
    const yearly = paddle?.yearPrices ?? {};
    const yearPrice = settings.plusYearPriceCents ?? PLUS_PRICE_DEFAULT.year;
    // With Paddle the figure shown is the one Paddle charges (LP-93); AI settings are the fallback
    // when Paddle cannot be asked, and what Stripe's display uses.
    const shown = async (ids: Partial<Record<BillingCurrency, string>>, fallback: Record<BillingCurrency, number>, only: (currency: BillingCurrency) => boolean) =>
      Object.fromEntries(
        await Promise.all(
          BILLING_CURRENCIES.filter((currency) => ids[currency] && only(currency)).map(async (currency) => [currency, (paddle && env ? await this.paddle.priceCents(ids[currency]!, env) : undefined) ?? fallback[currency]] as const),
        ),
      ) as Partial<Record<BillingCurrency, number>>;
    // Paddle Retain wants the person's Paddle customer, from the account this checkout uses.
    const customerId = row?.provider === 'paddle' && env && this.rowEnvironment(row) === env ? row.customerId : undefined;
    const tester = !!this.config.paddleSandbox && (await this.access.isTeam(userId));
    return {
      available: !!paddle || this.gateway.configured,
      ...(paddle
        ? { provider: 'paddle' as const, paddle: { clientToken: paddle.clientToken, sandbox: paddle.sandbox, ...(customerId ? { customerId } : {}) } }
        : this.gateway.configured
          ? { provider: 'stripe' as const }
          : {}),
      ...(tester && env ? { tester: { environment: env, canSwitch: !!this.config.paddle } } : {}),
      prices: await shown(prices, settings.plusPriceCents, () => true),
      yearPrices: await shown(yearly, yearPrice, (currency) => !!prices[currency]),
      ...(this.store.keys() ? { store: this.store.keys() } : {}),
      creditPacks: settings.topUpPacks.map((pack) => ({ id: pack.id, credits: pack.credits, priceCents: pack.priceCents, ...(pack.appleProductId ? { appleProductId: pack.appleProductId } : {}) })),
      ...(await this.store.subscription(userId).then((storeSubscription) => (storeSubscription ? { storeSubscription } : {}))),
      ...(row?.subscriptionId && row.status
        ? { subscription: { status: row.status, ...(row.until ? { until: row.until } : {}), endsAtPeriodEnd: !!row.endsAtPeriodEnd, ...(row.currency ? { currency: row.currency } : {}), ...(row.interval ? { interval: row.interval } : {}) } }
        : {}),
    };
  }

  /** The developer or a team member chooses real payments for themselves, or goes back to the sandbox (LP-94). */
  async setEnvironment(userId: string, live: boolean): Promise<BillingStatus> {
    if (!this.config.paddleSandbox || !(await this.access.isTeam(userId))) throw new ForbiddenException('Only the team can choose test payments.');
    await this.users.updateOne({ _id: userId }, live ? { $set: { billingLive: true } } : { $unset: { billingLive: '' } });
    return this.status(userId);
  }

  /**
   * "Get Plus": with Paddle, a transaction the browser opens in Paddle's checkout (the account id
   * set here, never by the browser); with Stripe, a Checkout page. With `trial`, the free week
   * comes first (owner, 2026-12-01): the card is taken now and charged when the week ends unless
   * the person cancels. Once per account; without `trial` the first month is charged at once.
   */
  async checkout(userId: string, currency: BillingCurrency, trial = false, interval: BillingInterval = 'month'): Promise<BillingCheckout> {
    const row = await this.customers.findOne({ userId }).lean();
    if (row?.status && PAID_STATUSES.has(row.status)) throw alreadySubscribed();
    if (trial && !(await this.ai.trialUnused(userId))) throw trialUsed();
    const trialDays = trial ? (await this.ai.settings()).trialDays : undefined;
    const env = await this.environmentFor(userId);
    if (env) {
      const price = paddlePrice(this.config, currency, interval, env);
      // A customer belongs to one Paddle account: the stored one is reused only in the same account.
      const customerId = row?.provider === 'paddle' && this.rowEnvironment(row) === env ? row.customerId : undefined;
      return { transactionId: await this.paddle.createTransaction(price, userId, customerId, trialDays, env) };
    }
    if (interval === 'year') throw new BadRequestException({ code: 'BILLING_OFF', message: 'Plus cannot be paid yearly yet.' });
    return this.stripeCheckout(userId, currency, trialDays);
  }

  /** A Stripe Checkout page for Plus, monthly, in the chosen currency. */
  private async stripeCheckout(userId: string, currency: BillingCurrency, trialDays?: number): Promise<{ url: string }> {
    const stripe = this.config.stripe;
    const price = stripe?.prices[currency];
    if (!stripe || !price) throw new BadRequestException({ code: 'BILLING_OFF', message: 'Plus cannot be bought in that currency yet.' });
    const row = await this.customers.findOne({ userId }).lean();
    if (row?.status && PAID_STATUSES.has(row.status)) {
      throw new ConflictException({ code: 'ALREADY_SUBSCRIBED', message: 'You already have Plus. Manage it from the same place.' });
    }
    const customerId = row?.customerId ?? (await this.newCustomer(userId));
    const web = this.config.webBaseUrl;
    const url = await this.gateway.checkout({
      mode: 'subscription',
      customer: customerId,
      client_reference_id: userId,
      line_items: [{ price, quantity: 1 }],
      subscription_data: { metadata: { userId }, ...(trialDays ? { trial_period_days: trialDays } : {}) },
      success_url: `${web}/settings/ai-usage?checkout=done`,
      cancel_url: `${web}/settings/ai-usage`,
      allow_promotion_codes: true,
      ...(stripe.automaticTax ? { automatic_tax: { enabled: true }, customer_update: { address: 'auto' as const, name: 'auto' as const } } : {}),
    });
    return { url };
  }

  /** Stripe's own page to change the card, see invoices or cancel. */
  async portal(userId: string): Promise<{ url: string }> {
    const row = await this.customers.findOne({ userId }).lean();
    if (!row) throw noSubscription();
    if (row.provider === 'paddle') return { url: await this.paddle.portal(row.customerId, row.subscriptionId, this.rowEnvironment(row)) };
    return { url: await this.gateway.portal(row.customerId, `${this.config.webBaseUrl}/settings/ai-usage`) };
  }

  /**
   * "Keep Plus" (LP-92): the person cancelled, the period has not ended, and they changed their
   * mind. The cancellation is removed at the provider and the row follows the provider's answer.
   * Nothing is charged now: the subscription simply renews on the day it would have ended.
   */
  async keep(userId: string): Promise<BillingStatus> {
    const row = await this.customers.findOne({ userId }).lean();
    if (!row?.subscriptionId) throw noSubscription();
    if (!row.endsAtPeriodEnd || !row.status || !PAID_STATUSES.has(row.status)) throw notEnding();
    if (row.provider === 'paddle') await this.syncPaddle(await this.paddle.keep(row.subscriptionId, this.rowEnvironment(row)), this.rowEnvironment(row));
    else await this.sync(await this.gateway.keep(row.subscriptionId));
    return this.status(userId);
  }

  /**
   * Stripe's signed webhook. A bad signature is a 400 (Stripe shows it; nothing changes). The
   * subscription is re-read from Stripe rather than trusted from the event, so events arriving
   * out of order or twice still end in Stripe's current state.
   */
  async webhook(raw: Buffer | undefined, signature: string | undefined): Promise<{ received: true }> {
    if (!this.gateway.configured) throw new NotFoundException();
    if (!raw || !signature) throw new BadRequestException('Missing signature.');
    let event: Stripe.Event;
    try {
      event = this.gateway.event(raw, signature);
    } catch {
      throw new BadRequestException('Bad signature.');
    }
    const object = event.data.object as { id?: string; object?: string; subscription?: string | { id: string } | null };
    const subscriptionId =
      object.object === 'subscription' ? object.id : typeof object.subscription === 'string' ? object.subscription : object.subscription?.id;
    if (subscriptionId && (event.type.startsWith('customer.subscription.') || event.type === 'checkout.session.completed' || event.type.startsWith('invoice.'))) {
      await this.sync(await this.gateway.subscription(subscriptionId));
    }
    return { received: true };
  }

  /**
   * Paddle's signed webhook. Like Stripe's: a bad or stale signature is a 400 and changes nothing,
   * and the subscription is re-read from Paddle rather than trusted from the event.
   */
  async paddleWebhook(raw: Buffer | undefined, signature: string | undefined): Promise<{ received: true }> {
    if (!this.paddle.configured) throw new NotFoundException();
    // Live and sandbox post here with their own secrets: the one that verifies says which sent it.
    const env = raw && signature ? this.paddle.verify(raw, signature) : undefined;
    if (!raw || !env) throw new BadRequestException('Bad signature.');
    let event: PaddleEvent;
    try {
      event = JSON.parse(raw.toString('utf8')) as PaddleEvent;
    } catch {
      throw new BadRequestException('Not JSON.');
    }
    const type = event.event_type ?? '';
    // Spec 058: a top-up (a one-off transaction, no subscription) that Paddle says is paid.
    if ((type === 'transaction.completed' || type === 'transaction.paid') && event.data?.id && event.data.custom_data?.['kind'] === 'credits') {
      await this.creditsPaid(event.data.id, env);
      return { received: true };
    }
    if (type.startsWith('adjustment.')) {
      await this.moneyReturned(event.data ?? {}, env);
      return { received: true };
    }
    const subscriptionId = type.startsWith('subscription.') ? event.data?.id : type.startsWith('transaction.') ? (event.data?.subscription_id ?? undefined) : undefined;
    if (subscriptionId) await this.syncPaddle(await this.paddle.subscription(subscriptionId, env), env);
    if (type === 'transaction.completed' || type === 'transaction.paid') await this.reportToTrybe(event.data ?? {}, env);
    return { received: true };
  }

  /**
   * LP-287: a paid subscription transaction (the first month, a renewal), reported to Trybe for an
   * account that came through a creator's link. The event is signed by Paddle, so its totals are
   * used as they are. `transaction.paid` and `transaction.completed` are the same order (the
   * transaction id). `TrybeService` decides and queues, and never throws.
   */
  private async reportToTrybe(data: PaddleTransactionData, env: BillingEnvironment): Promise<void> {
    const payment = paddlePayment(data, env === 'sandbox', new Date());
    if (!payment?.plus || !data.subscription_id) return;
    const owner = await this.customers.findOne({ subscriptionId: data.subscription_id }).select('userId').lean().catch(() => null);
    if (owner) await this.trybe.queueOrder(owner.userId, payment);
  }

  /**
   * LP-98: the money for a subscription went back, so the subscription ends now. A refund does
   * not cancel anything in Paddle, which left a refunded buyer on Plus to the end of the period
   * (or for good, if nobody cancelled by hand). Ends it on a refund Paddle has approved for the
   * whole payment, and on a chargeback; a partial refund is a courtesy and changes nothing. The
   * event is signed by Paddle and `approved` is final, so its own fields are used; the payment's
   * total and the subscription are read from Paddle.
   */
  private async moneyReturned(data: NonNullable<PaddleEvent['data']>, env: BillingEnvironment): Promise<void> {
    // LP-287: money back on a payment reported to Trybe is reported too (nothing for any other).
    const returned = env === 'sandbox' ? undefined : paddleRefund(data as PaddleAdjustmentData);
    if (returned) await this.trybe.queueRefund(returned);
    const subscriptionId = data.subscription_id;
    // Spec 058: money back for a top-up (no subscription): what is left of its credits goes.
    if (!subscriptionId && data.transaction_id && ((data.action === 'refund' && data.status === 'approved') || data.action === 'chargeback')) {
      await this.ai.refundLot('paddle', data.transaction_id, new Date().toISOString().slice(0, 10));
      return;
    }
    if (!subscriptionId) return;
    const refund = data.action === 'refund' && data.status === 'approved';
    if (!refund && data.action !== 'chargeback') return;
    if (!(await this.customers.exists({ subscriptionId }))) return;
    if (refund) {
      const returned = Number(data.totals?.total);
      const paid = data.transaction_id ? await this.paddle.transactionTotal(data.transaction_id, env) : undefined;
      if (!Number.isFinite(returned) || paid === undefined || returned < paid) return;
    }
    const subscription = await this.paddle.subscription(subscriptionId, env);
    const owner = await this.customers.findOne({ subscriptionId }).select('userId interval currency').lean();
    if (owner && env !== 'sandbox') await this.events.record(owner.userId, 'paddle', ['refund'], { interval: owner.interval, currency: owner.currency });
    if (subscription.status !== 'canceled') await this.paddle.cancelNow(subscriptionId, env);
    await this.syncPaddle(await this.paddle.subscription(subscriptionId, env), env);
  }

  /**
   * Spec 058: "Get more credits" on the web. Plus (paid) only; the pack and its price come from AI
   * settings and are signed into the transaction, never taken from the browser.
   */
  async creditsCheckout(userId: string, packId: string, currency: BillingCurrency, today: string): Promise<BillingCheckout> {
    if ((await this.ai.tierOf(userId, today)) !== 'plus') throw new ForbiddenException({ code: 'CREDITS_PLUS_ONLY', message: 'More credits are for people on Plus.' });
    const pack = (await this.ai.settings()).topUpPacks.find((each) => each.id === packId);
    if (!pack) throw new BadRequestException({ code: 'NO_SUCH_PACK', message: 'That pack is not sold any more.' });
    const env = await this.environmentFor(userId);
    if (!env) throw new ServiceUnavailableException({ code: 'BILLING_OFF', message: 'Buying credits is not open yet.' });
    const row = await this.customers.findOne({ userId }).lean();
    const customerId = row?.provider === 'paddle' && this.rowEnvironment(row) === env ? row.customerId : undefined;
    const order = { userId, packId: pack.id, credits: pack.credits, currency, cents: pack.priceCents[currency] };
    return { transactionId: await this.paddle.createCreditTransaction(order, customerId, env) };
  }

  /**
   * A top-up's transaction is paid: re-read from Paddle, believed only with the server's signature
   * and at least the promised amount in the promised currency, and granted once.
   */
  private async creditsPaid(transactionId: string, env: BillingEnvironment): Promise<void> {
    const transaction = await this.paddle.transaction(transactionId, env);
    if (transaction.status !== 'paid' && transaction.status !== 'completed') return;
    const order = taggedCreditOrder(transaction.custom_data, this.config.jwtSecret);
    if (!order) {
      this.logger.warn('A credits transaction without the server’s signature was ignored.');
      return;
    }
    const total = Number(transaction.details?.totals?.total);
    if ((transaction.currency_code ?? '').toLowerCase() !== order.currency || !Number.isFinite(total) || total < order.cents) {
      this.logger.warn('A credits transaction paid less than its order was ignored.');
      return;
    }
    if (!(await this.users.exists({ _id: order.userId }))) return;
    const boughtOn = (transaction.billed_at ?? transaction.created_at ?? new Date().toISOString()).slice(0, 10);
    await this.ai.grantLot({ userId: order.userId, provider: 'paddle', purchaseId: transaction.id, packId: order.packId, credits: order.credits, boughtOn, ...(env === 'sandbox' ? { sandbox: true } : {}) });
  }

  /**
   * Spec 059: the subscriptions giving Plus right now, for monthly recurring revenue: where each is
   * paid, its plan and whether it is still a trial, with the plan's list price. No ids; the team's
   * and sandbox ones left out.
   */
  async paidNow(today: string): Promise<PaidNow[]> {
    const team = new Set((await this.access.teamPeople()).map((person) => person.id));
    const [web, store] = await Promise.all([
      this.customers.find({ status: { $in: [...PAID_STATUSES] }, $or: [{ until: { $exists: false } }, { until: { $gte: today } }], environment: { $ne: 'sandbox' } }).select('userId provider status interval currency').lean(),
      this.store.paying(today),
    ]);
    // The prices set in AI settings (the defaults where none is set); the stores price per country.
    const settings = await this.ai.settings();
    const price = (interval?: string, currency?: string) => {
      const table = interval === 'year' ? (settings.plusYearPriceCents ?? PLUS_PRICE_DEFAULT.year) : interval === 'month' ? settings.plusPriceCents : undefined;
      return table ? (table as Record<string, number>)[currency ?? 'usd'] : undefined;
    };
    return [
      ...web.filter((row) => !team.has(row.userId)).map((row) => ({ provider: row.provider ?? 'stripe', interval: row.interval, currency: row.currency ?? 'usd', trial: row.status === 'trialing', priceCents: price(row.interval, row.currency) })),
      ...store.filter((row) => !team.has(row.userId)).map((row) => ({ provider: row.store, interval: row.interval, currency: 'usd', trial: row.status === 'trialing', priceCents: price(row.interval, 'usd') })),
    ].map((row) => Object.fromEntries(Object.entries(row).filter(([, value]) => value !== undefined)) as unknown as PaidNow);
  }

  /** LP-332: which of these accounts pay yearly (see `StoreBillingService.yearlyAmong`). */
  yearlyAmong(userIds: string[]): Promise<Set<string>> {
    return this.store.yearlyAmong(userIds);
  }

  /** Before an account is erased: its subscription is cancelled at once, so nobody is charged for a deleted account. */
  async cancelForDeletion(userId: string): Promise<void> {
    await this.store.forget(userId);
    const row = await this.customers.findOne({ userId }).lean();
    if (!row?.subscriptionId || row.status === 'canceled') return;
    const paddle = row.provider === 'paddle';
    const env = this.rowEnvironment(row);
    if (paddle ? !this.paddle.settings(env) : !this.gateway.configured) return;
    try {
      if (paddle) await this.paddle.cancelNow(row.subscriptionId, env);
      else await this.gateway.cancel(row.subscriptionId);
    } catch (error) {
      this.logger.error(`Could not cancel a subscription before deleting its account: ${error instanceof Error ? error.message : String(error)}`);
      throw new ServiceUnavailableException({ code: 'SUBSCRIPTION_NOT_CANCELLED', message: 'Your subscription could not be cancelled just now, so nothing was deleted. Try again in a minute.' });
    }
  }

  private async newCustomer(userId: string): Promise<string> {
    const user = await this.users.findById(userId).select('email name').lean<{ email: string; name: string }>();
    if (!user) throw new NotFoundException();
    const customerId = await this.gateway.createCustomer(userId, user.email, user.name);
    await this.customers.updateOne({ userId }, { $setOnInsert: { customerId } }, { upsert: true });
    return (await this.customers.findOne({ userId }).lean())!.customerId;
  }

  /** Paddle's word on a subscription: who it is for, until when, and whether Plus is on. */
  private async syncPaddle(subscription: PaddleSubscription, env: BillingEnvironment = 'live'): Promise<void> {
    // LP-98: whose subscription this is. One we already hold is its owner's. A new one is believed
    // only when it carries the server's tag for an account (`taggedAccount`): the account id in
    // `custom_data`, and even the Paddle customer, can be chosen by whoever opens a checkout.
    const held = await this.customers.findOne({ subscriptionId: subscription.id }).lean();
    const userId = held?.userId ?? taggedAccount(subscription.custom_data, this.config.jwtSecret);
    if (!userId || !(await this.users.exists({ _id: userId }))) {
      this.logger.warn('A Paddle subscription that is neither known nor tagged for an account; ignored.');
      return;
    }
    // Another, ended subscription never replaces the one that is paying for Plus now.
    const row = held ?? (await this.customers.findOne({ userId }).lean());
    if (row?.subscriptionId && row.subscriptionId !== subscription.id && row.status && PAID_STATUSES.has(row.status) && !PAID_STATUSES.has(subscription.status)) return;
    // LP-94: a sandbox subscription costs nothing, so it gives Plus to the developer and the team
    // only. For anyone else it is ignored, whatever led to it.
    if (env === 'sandbox' && !(await this.access.isTeam(userId))) {
      this.logger.warn('A sandbox subscription for an account outside the team; ignored.');
      return;
    }
    // Past due is good for a few days only (`PAST_DUE_GRACE_DAYS`), not for Paddle's month of retries.
    const until = plusUntil(subscription, new Date().toISOString());
    const code = subscription.currency_code?.toLowerCase();
    const currency = code && (BILLING_CURRENCIES as readonly string[]).includes(code) ? (code as BillingCurrency) : undefined;
    const paid = PAID_STATUSES.has(subscription.status);
    const cycle = subscription.billing_cycle;
    const interval = cycle?.frequency === 1 && (BILLING_INTERVALS as readonly string[]).includes(cycle.interval) ? (cycle.interval as BillingInterval) : undefined;
    await this.customers.updateOne(
      { userId },
      {
        $set: {
          provider: 'paddle',
          environment: env,
          ...(interval ? { interval } : {}),
          customerId: subscription.customer_id,
          subscriptionId: subscription.id,
          status: subscription.status,
          endsAtPeriodEnd: subscription.scheduled_change?.action === 'cancel',
          ...(until ? { until } : {}),
          ...(currency ? { currency } : {}),
        },
      },
      { upsert: true },
    );
    await this.ai.setPaidPlus(userId, 'paddle', paid, until);
    await this.events.changed(
      userId,
      'paddle',
      row?.subscriptionId === subscription.id ? webSnapshot(row) : undefined,
      { paid, trial: subscription.status === 'trialing', ...(until ? { until } : {}), endsAtPeriodEnd: subscription.scheduled_change?.action === 'cancel' },
      { interval, currency, sandbox: env === 'sandbox' },
    );
    if (!paid) await this.store.reconcile(userId);
    if (subscription.status === 'trialing') await this.ai.markTrialUsed(userId, subscription.started_at?.slice(0, 10) ?? new Date().toISOString().slice(0, 10));
  }

  private async sync(subscription: Stripe.Subscription): Promise<void> {
    const customerId = typeof subscription.customer === 'string' ? subscription.customer : subscription.customer.id;
    const row = await this.customers.findOne({ customerId }).lean();
    const userId = row?.userId ?? subscription.metadata?.['userId'];
    if (!userId) {
      this.logger.warn('A Stripe subscription names no account we know; ignored.');
      return;
    }
    const item = subscription.items.data[0];
    const until = dayOf(item?.current_period_end);
    const currency = (BILLING_CURRENCIES as readonly string[]).includes(subscription.currency) ? (subscription.currency as BillingCurrency) : undefined;
    const paid = PAID_STATUSES.has(subscription.status);
    await this.customers.updateOne(
      { userId },
      {
        $set: {
          customerId,
          subscriptionId: subscription.id,
          status: subscription.status,
          endsAtPeriodEnd: subscription.cancel_at_period_end,
          ...(until ? { until } : {}),
          ...(currency ? { currency } : {}),
        },
      },
      { upsert: true },
    );
    await this.ai.setPaidPlus(userId, 'stripe', paid, until);
    await this.events.changed(
      userId,
      'stripe',
      row?.subscriptionId === subscription.id ? webSnapshot(row) : undefined,
      { paid, trial: subscription.status === 'trialing', ...(until ? { until } : {}), endsAtPeriodEnd: subscription.cancel_at_period_end },
      { currency, sandbox: !subscription.livemode },
    );
    if (!paid) await this.store.reconcile(userId);
    if (subscription.status === 'trialing') await this.ai.markTrialUsed(userId, dayOf(subscription.start_date) ?? new Date().toISOString().slice(0, 10));
  }
}

class CheckoutDto {
  @IsIn(BILLING_CURRENCIES) currency!: BillingCurrency;
  /** Start with the free week (card taken now, charged when it ends) instead of paying today. */
  @IsOptional() @IsBoolean() trial?: boolean;
  /** Billed monthly (the default) or yearly. */
  @IsOptional() @IsIn(BILLING_INTERVALS) interval?: BillingInterval;
}

class CreditsCheckoutDto {
  @IsString() @Matches(/^[a-z0-9-]{1,40}$/) pack!: string;
  @IsIn(BILLING_CURRENCIES) currency!: BillingCurrency;
  /** Read by `@Today()`. */
  @IsOptional() @IsString() today?: string;
}

class EnvironmentDto {
  @IsBoolean() live!: boolean;
}

/** Closed to pages: a page has no plan of its own. */
@Controller('billing')
export class BillingController {
  constructor(
    private readonly billing: BillingService,
    private readonly store: StoreBillingService,
  ) {}

  @AsPerson()
  @Get()
  status(@CurrentUser('userId') userId: string) {
    return this.billing.status(userId);
  }

  @AsPerson()
  @Post('checkout')
  @HttpCode(200)
  checkout(@CurrentUser('userId') userId: string, @Body() dto: CheckoutDto) {
    return this.billing.checkout(userId, dto.currency, dto.trial === true, dto.interval ?? 'month');
  }

  /** Spec 058: a top-up of coach credits, paid in Paddle's checkout. */
  @Post('credits/checkout')
  @HttpCode(200)
  creditsCheckout(@CurrentUser('userId') userId: string, @Today() today: string, @Body() dto: CreditsCheckoutDto) {
    return this.billing.creditsCheckout(userId, dto.pack, dto.currency, today);
  }

  /** The developer or a team member: real payments for themselves, or back to the sandbox. */
  @AsPerson()
  @Post('environment')
  @HttpCode(200)
  environment(@CurrentUser('userId') userId: string, @Body() dto: EnvironmentDto) {
    return this.billing.setEnvironment(userId, dto.live);
  }

  @AsPerson()
  @Post('keep')
  @HttpCode(200)
  keep(@CurrentUser('userId') userId: string) {
    return this.billing.keep(userId);
  }

  @AsPerson()
  @Post('portal')
  @HttpCode(200)
  portal(@CurrentUser('userId') userId: string) {
    return this.billing.portal(userId);
  }

  /** Stripe's webhook: authenticated by its signature over the raw body, `@TokenAuth()`, never `@Public()`. */
  /** RevenueCat's webhook (the native apps' purchases): its shared secret in `Authorization`. */
  @TokenAuth()
  @Post('revenuecat-webhook')
  @HttpCode(200)
  revenueCat(@Headers('authorization') authorization: string | undefined, @Body() body: { event?: RevenueCatEvent }) {
    return this.store.webhook(authorization, body);
  }

  /** After a purchase or a restore in the app: read the person's store subscription again. */
  @AsPerson()
  @Post('store/sync')
  @HttpCode(200)
  async storeSync(@CurrentUser('userId') userId: string) {
    await this.store.sync(userId);
    return this.billing.status(userId);
  }

  /** Paddle's webhook: authenticated by `Paddle-Signature` over the raw body. `@TokenAuth()`, never `@Public()`. */
  @TokenAuth()
  @Post('paddle-webhook')
  @HttpCode(200)
  paddleWebhook(@Req() req: { rawBody?: Buffer }, @Headers('paddle-signature') signature: string | undefined) {
    return this.billing.paddleWebhook(req.rawBody, signature);
  }

  @TokenAuth()
  @Post('stripe-webhook')
  @HttpCode(200)
  webhook(@Req() req: { rawBody?: Buffer }, @Headers('stripe-signature') signature: string | undefined) {
    return this.billing.webhook(req.rawBody, signature);
  }
}

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: BillingCustomerRow.name, schema: BillingCustomerSchema },
      { name: StoreSubscriptionRow.name, schema: StoreSubscriptionSchema },
      { name: User.name, schema: UserSchema },
      { name: SubscriptionEventRow.name, schema: SubscriptionEventSchema },
      { name: TrybeOrderRow.name, schema: TrybeOrderSchema },
      { name: CodePaymentRow.name, schema: CodePaymentSchema },
    ]),
    AiCoreModule,
  ],
  controllers: [BillingController],
  providers: [BillingService, StripeGateway, PaddleGateway, RevenueCatGateway, StoreBillingService, SubscriptionEventsService, TrybeService, TrybeGateway],
  exports: [BillingService, SubscriptionEventsService, TrybeService],
})
export class BillingModule {}
