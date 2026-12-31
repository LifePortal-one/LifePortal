import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, HttpException, HttpStatus, Inject, Injectable, Logger, OnModuleInit, Param, Post, Put } from '@nestjs/common';
import { InjectModel, Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { IsArray, IsBoolean, IsInt, IsObject, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';
import { isValidObjectId, type Model } from 'mongoose';
import {
  AI_EFFORTS,
  type AiEffort,
  AI_TIERS,
  MEAL_GUESS_MODELS,
  PHOTO_RATE_MESSAGE,
  PHOTOS_HIDDEN_PER_DAY_DEFAULT,
  PHOTOS_HIDDEN_PER_DAY_TRIAL,
  PHOTOS_PER_HOUR_DEFAULT,
  PLUS_PRICE_DEFAULT,
  type AiCredits,
  type AiEconomics,
  type AiSettings,
  type AiSettingsChange,
  type AiSettingsView,
  type AiTier,
  type AiTierSettings,
  type AiUsageMe,
  type CreditPack,
  type EntitlementSource,
  type MealGuessModel,
  type MealGuessProvider,
  type MyPlan,
} from '@life-portal/shared-types';
import { addDays, coachCredits, creditLotExpiry, currentPlus, effectiveTier, flaggedPhotoDays, plusGrants, netRevenueCents, nextMonthStart, offerTrialNow, photoDayStop, photoRate, trialEnd, usageWarning, photosLeft, withinAllowance, type CoachCredits, type EntitlementFacts, type UsageWarning } from '@life-portal/shared-domain';
import { AccessService } from '../access/access.module';
import { copyOf, forgetRequest, perRequest, perRequestAlways } from '../common/request-memo';
import { AsPerson } from '../auth/acting';
import { CurrentUser } from '../auth/current-user.decorator';
import { User } from '../auth/schemas/user.schema';
import { Today } from '../common/today';
import { CONFIG, type AppConfig } from '../config/configuration';
import { NotificationsService } from '../notifications/notifications.service';

/**
 * Spec 053: who is on which tier (entitlements), what each tier gets (the developer's AI
 * settings), and what each person has used this month. Payment providers write entitlements;
 * every AI feature reads the tier and asks `AiUsageService` which model to use and whether there
 * is room. Days are the person's own (`?today=`), like everywhere else.
 */

// ------------------------------------------------------------------ records

@Schema({ collection: 'entitlements', timestamps: true, versionKey: false })
export class EntitlementRow {
  @Prop({ required: true, unique: true }) userId!: string;
  /** Plus from a payment, a store or the developer. */
  @Prop({ type: Object }) plus?: { source: EntitlementSource; until?: string; active: boolean };
  /** LP-247: Plus per source, each written only by its own source; `plus` is worked out from them. */
  @Prop({ type: Object }) plusSources?: Partial<Record<EntitlementSource, { active: boolean; until?: string }>>;
  @Prop() trialStartedOn?: string;
  @Prop() trialUntil?: string;
  /** Gentle reminders that a free week is waiting: how many, and the last one's day. */
  @Prop({ default: 0 }) trialOffers!: number;
  @Prop() lastTrialOfferOn?: string;
}
export const EntitlementSchema = SchemaFactory.createForClass(EntitlementRow);

@Schema({ collection: 'ai_settings', timestamps: true, versionKey: false })
export class AiSettingsRow {
  @Prop({ required: true, unique: true }) key!: string;
  @Prop({ type: Object, required: true }) value!: AiSettings;
  @Prop() updatedBy?: string;
  /** One-time changes already applied to the stored settings (LP-336). */
  @Prop({ type: [String] }) migrations?: string[];
}
export const AiSettingsSchema = SchemaFactory.createForClass(AiSettingsRow);

/** Every change to the AI settings: who and what, never a person's data. */
@Schema({ collection: 'ai_settings_log', timestamps: true, versionKey: false })
export class AiSettingsLogRow {
  @Prop({ required: true }) by!: string;
  @Prop({ required: true }) summary!: string;
}
export const AiSettingsLogSchema = SchemaFactory.createForClass(AiSettingsLogRow);

/** One person's AI use in one month. Owned: deleted with the account. */
@Schema({ collection: 'ai_usage', timestamps: true, versionKey: false })
export class AiUsageRow {
  @Prop({ required: true }) userId!: string;
  @Prop({ required: true }) month!: string;
  @Prop({ type: String, required: true }) tier!: AiTier;
  @Prop({ default: 0 }) photos!: number;
  @Prop({ default: 0 }) followUps!: number;
  @Prop({ default: 0 }) chatMessages!: number;
  @Prop({ default: 0 }) chatTokens!: number;
  @Prop({ default: 0 }) photoCostMicros!: number;
  @Prop({ default: 0 }) chatCostMicros!: number;
  /** Spec 058: the chat's cost split by coach (the tier's chat model is the head coach, anything else the assistant). */
  @Prop({ default: 0 }) headCostMicros!: number;
  @Prop({ default: 0 }) assistantCostMicros!: number;
  /** Spec 058: the month's credits as granted (the most this month's tier gave); absent before credits. */
  @Prop() creditsGranted?: number;
  @Prop({ default: 0 }) failures!: number;
  /** Days this month the person reached the daily photo cap. */
  @Prop({ default: 0 }) capDays!: number;
  @Prop({ type: Object, default: {} }) warned!: Partial<Record<UsageWarning, boolean>>;
}
export const AiUsageSchema = SchemaFactory.createForClass(AiUsageRow);
AiUsageSchema.index({ userId: 1, month: 1 }, { unique: true });
AiUsageSchema.index({ month: 1 });

/**
 * Spec 058: credits a person bought. Written once, from the payment provider's verified word, and
 * never decremented: what is left is derived on read (`coachCredits`). Owned: deleted with the
 * account. `provider` + `purchaseId` is unique, so a purchase grants once however often it is told.
 */
@Schema({ collection: 'coach_credit_lots', timestamps: true, versionKey: false })
export class CreditLotRow {
  @Prop({ required: true }) userId!: string;
  @Prop({ type: String, required: true }) provider!: 'paddle' | 'apple';
  @Prop({ required: true }) purchaseId!: string;
  @Prop({ required: true }) packId!: string;
  @Prop({ required: true }) credits!: number;
  @Prop({ required: true }) boughtOn!: string;
  @Prop({ required: true }) expiresOn!: string;
  /** The month's chat cost when it was bought: earlier answers never come out of it. */
  @Prop({ required: true }) startUsedMicros!: number;
  @Prop() refundedOn?: string;
  /** LP-515: the month's chat cost when it was refunded: later answers never come out of it. */
  @Prop() refundedUsedMicros?: number;
  @Prop() sandbox?: boolean;
}
export const CreditLotSchema = SchemaFactory.createForClass(CreditLotRow);
CreditLotSchema.index({ provider: 1, purchaseId: 1 }, { unique: true });
CreditLotSchema.index({ userId: 1, expiresOn: 1 });

/** One person's AI on one day, for the daily caps. Owned. */
@Schema({ collection: 'ai_day_counts', timestamps: true, versionKey: false })
export class AiDayCountRow {
  @Prop({ required: true }) userId!: string;
  @Prop({ required: true }) day!: string;
  @Prop({ default: 0 }) photos!: number;
  @Prop({ default: 0 }) followUps!: number;
  @Prop({ default: 0 }) chatMessages!: number;
}
export const AiDayCountSchema = SchemaFactory.createForClass(AiDayCountRow);
AiDayCountSchema.index({ userId: 1, day: 1 }, { unique: true });
// LP-336: the developer's list of days with more than 100 photos.
AiDayCountSchema.index({ day: 1, photos: 1 });

/**
 * LP-336: when each photo the AI read for a person happened, for the hidden hourly rate limit.
 * Nothing else: no feature, no model, no content. Mongo deletes each row two hours after it was
 * written. Owned machinery: deleted with the account, not exported.
 */
@Schema({ collection: 'ai_photo_times', timestamps: { createdAt: true, updatedAt: false }, versionKey: false })
export class AiPhotoTimeRow {
  @Prop({ required: true }) userId!: string;
}
export const AiPhotoTimeSchema = SchemaFactory.createForClass(AiPhotoTimeRow);
AiPhotoTimeSchema.index({ userId: 1, createdAt: 1 });
AiPhotoTimeSchema.index({ createdAt: 1 }, { expireAfterSeconds: 7200 });

/** Calls, tokens and cost by day, model and feature. Holds no person. */
@Schema({ collection: 'ai_daily', timestamps: true, versionKey: false })
export class AiDailyRow {
  @Prop({ required: true }) day!: string;
  @Prop({ required: true }) model!: string;
  @Prop({ type: String, required: true }) feature!: AiFeature;
  @Prop({ default: 0 }) calls!: number;
  @Prop({ default: 0 }) inputTokens!: number;
  @Prop({ default: 0 }) outputTokens!: number;
  @Prop({ default: 0 }) costMicros!: number;
}
export const AiDailySchema = SchemaFactory.createForClass(AiDailyRow);
AiDailySchema.index({ day: 1, model: 1, feature: 1 }, { unique: true });

/** How often people change what the meal guess said, by day and model. Holds no person. */
@Schema({ collection: 'ai_quality', timestamps: true, versionKey: false })
export class AiQualityRow {
  @Prop({ required: true }) day!: string;
  @Prop({ required: true }) model!: string;
  @Prop({ default: 0 }) guesses!: number;
  @Prop({ default: 0 }) itemsShown!: number;
  @Prop({ default: 0 }) itemsRemoved!: number;
  @Prop({ default: 0 }) amountsChanged!: number;
}
export const AiQualitySchema = SchemaFactory.createForClass(AiQualityRow);
AiQualitySchema.index({ day: 1, model: 1 }, { unique: true });

/** `summary` (LP-82): the coach summarising older messages: the person's chat tokens and cost, never a message. */
/** `progress` (spec 055): a paid-Plus analysis of two progress photos; it counts as one photo. */
/** `passOn` (LP-516): the assistant coach reading a message it passed to the head coach; it costs, but is not a message. */
/** `spending` (LP-577): sorting payments; counted in the day's totals and the provider's cap, in no person's allowance. */
export type AiFeature = 'photo' | 'followUp' | 'label' | 'chat' | 'passOn' | 'summary' | 'progress' | 'spending';

// ------------------------------------------------------------------ defaults

/** Plus's (and the free week's) assistant coach reserve, in credits. */
const ASSISTANT_RESERVE_PLUS = 300;
/** What it was before: a stored value still at this is moved to the new one, once. */
const ASSISTANT_RESERVE_BEFORE = 100;

const PLUS: AiTierSettings = {
  photoModel: 'claude-sonnet-5-6',
  photoFallbackModel: 'claude-haiku-5-5',
  chatModel: 'claude-haiku-5-5',
  chatFallbackModel: 'claude-haiku-5-5',
  // LP-336 (owner, 2026-12-11): Plus and the trial have no monthly or daily photo limit; the hidden
  // hourly rate limit and the month's budget (then the fallback model) keep the cost bounded.
  photosPerMonth: null,
  photosPerDay: null,
  followUpsPerDay: 30,
  chatMessagesPerDay: 60,
  creditsPerMonth: 400,
  // LP-336 follow-up (owner, 2026-12-11): was 100.
  assistantReserveCredits: ASSISTANT_RESERVE_PLUS,
  maxReplyTokens: 700,
  photoEffort: 'low',
  chatEffort: 'low',
  webSearchesPerMessage: 3,
  lookupsPerAnswer: 10,
  budgetMicros: 1_000_000,
  photosHiddenPerDay: PHOTOS_HIDDEN_PER_DAY_DEFAULT,
  features: { mealGuess: true, questions: true, chat: true, labels: true },
};

/**
 * LP-336 (owner, 2026-12-11): the free week is a quarter of a month, so its monthly amounts are a
 * quarter of Plus's (against trial farming), and its hidden daily photo stop half. Its daily and
 * hourly rates are Plus's.
 */
const TRIAL_QUARTER = { creditsPerMonth: 100, assistantReserveCredits: 75, budgetMicros: 250_000, photosHiddenPerDay: PHOTOS_HIDDEN_PER_DAY_TRIAL } as const;
/** What the trial had before, per field: a stored value still at one of these is moved, once. */
const TRIAL_BEFORE: Record<keyof typeof TRIAL_QUARTER, readonly number[]> = {
  creditsPerMonth: [150],
  assistantReserveCredits: [300, 100],
  budgetMicros: [1_000_000],
  photosHiddenPerDay: [PHOTOS_HIDDEN_PER_DAY_DEFAULT],
};

/**
 * The starting settings (owner, 2026-11-29/30; LP-53): Plus and the trial get the strong photo
 * model and a cheap chat; Free gets 3 photos a month on the same strong model, so free users see
 * the real quality, and a short chat. Everything is the developer's to change in Menu → AI settings.
 */
export function defaultAiSettings(photoModel?: string): AiSettings {
  const strong = photoModel && MEAL_GUESS_MODELS.some((model) => model.id === photoModel) ? photoModel : PLUS.photoModel;
  const plus = { ...PLUS, photoModel: strong };
  return {
    tiers: {
      // The free week: a quarter of Plus's month (LP-336; the credits were 150).
      trial: { ...plus, ...TRIAL_QUARTER },
      plus,
      free: {
        ...plus,
        photosPerMonth: 3,
        photosPerDay: 3,
        followUpsPerDay: 5,
        chatMessagesPerDay: 5,
        // Free has no head coach: the assistant answers from its small reserve.
        creditsPerMonth: 0,
        assistantReserveCredits: 20,
        maxReplyTokens: 400,
        // Free never searches the web: each search costs about a cent.
        webSearchesPerMessage: 0,
        budgetMicros: 50_000,
      },
    },
    providers: { anthropic: { enabled: true, monthlyCapMicros: 50_000_000 }, openai: { enabled: true, monthlyCapMicros: 50_000_000 } },
    trialDays: 7,
    photosPerHour: PHOTOS_PER_HOUR_DEFAULT,
    plusPriceCents: { ...PLUS_PRICE_DEFAULT.month },
    plusYearPriceCents: { ...PLUS_PRICE_DEFAULT.year },
    creditMicros: CREDIT_MICROS_DEFAULT,
    topUpPacks: TOP_UP_PACKS_DEFAULT.map((pack) => ({ ...pack, priceCents: { ...pack.priceCents } })),
  };
}

/** Spec 058: one credit is a cent of real AI cost until the developer says otherwise. */
export const CREDIT_MICROS_DEFAULT = 10_000;
/** Spec 058: fewer credits per dollar than Plus's 400 for $11.99 (FR-015). */
export const TOP_UP_PACKS_DEFAULT: CreditPack[] = [
  { id: 'credits-150', credits: 150, priceCents: { usd: 499, eur: 499 }, appleProductId: 'credits_150' },
  { id: 'credits-350', credits: 350, priceCents: { usd: 1099, eur: 1099 }, appleProductId: 'credits_350' },
];

const monthOf = (day: string) => day.slice(0, 7);
export const modelById = (id: string): MealGuessModel | undefined => MEAL_GUESS_MODELS.find((model) => model.id === id);

/** The features that read a photo: each counts as one photo and is under the hidden hourly and daily stops. */
const PHOTO_FEATURES: readonly AiFeature[] = ['photo', 'label', 'progress'];

/** LP-336: the photo allowances' "no limit", from the settings that came before it. */
export const PHOTO_LIMITS_MIGRATION = 'lp336-no-photo-limits';
/** LP-336 follow-up: Plus's and the trial's assistant reserve from 100 to 300 credits. */
export const ASSISTANT_RESERVE_MIGRATION = 'lp336-assistant-reserve-300';
/** Every one-time change to the stored settings. A save marks them all: none ever overrides a later save. */
/** LP-336 follow-up: the trial's monthly amounts a quarter of Plus's, its daily stop half. */
export const TRIAL_QUARTER_MIGRATION = 'lp336-trial-quarter';
/** LP-492: saved model choices from Claude Sonnet 5.5 / Opus 5.5 to their 5.6 successors (same prices). */
export const MODELS_56_MIGRATION = 'lp492-claude-5-6';
export const SETTINGS_MIGRATIONS = [PHOTO_LIMITS_MIGRATION, ASSISTANT_RESERVE_MIGRATION, TRIAL_QUARTER_MIGRATION, MODELS_56_MIGRATION];

/** LP-492: each model and the one that replaces it, for the stored settings. */
export const MODEL_SUCCESSORS: Readonly<Record<string, string>> = {
  'claude-sonnet-5-5': 'claude-sonnet-5-6',
  'claude-opus-5-5': 'claude-opus-5-6',
};

/** LP-492: the stored model fields to move to a successor, as `$set` paths. Pure, for the test. */
export function modelSuccessorUpdates(tiers: Partial<Record<string, Partial<Record<string, unknown>>>>): Record<string, string> {
  const set: Record<string, string> = {};
  for (const [tier, row] of Object.entries(tiers)) {
    for (const key of ['photoModel', 'photoFallbackModel', 'chatModel', 'chatFallbackModel']) {
      const now = row?.[key];
      if (typeof now === 'string' && MODEL_SUCCESSORS[now]) set[`value.tiers.${tier}.${key}`] = MODEL_SUCCESSORS[now];
    }
  }
  return set;
}

/** Plain-language differences between two settings, for the history. `null` reads as "no limit". */
export function describeChange(before: AiSettings, after: AiSettings): string {
  const changes: string[] = [];
  for (const tier of AI_TIERS) {
    const a = before.tiers[tier];
    const b = after.tiers[tier];
    for (const key of Object.keys(b) as (keyof AiTierSettings)[]) {
      const show = (value: unknown) => (value === null ? 'no limit' : JSON.stringify(value));
      if (JSON.stringify(a?.[key]) !== JSON.stringify(b[key])) changes.push(`${tier}.${key}: ${show(a?.[key])} → ${show(b[key])}`);
    }
  }
  for (const provider of ['anthropic', 'openai'] as const) {
    if (JSON.stringify(before.providers[provider]) !== JSON.stringify(after.providers[provider])) changes.push(`${provider}: ${JSON.stringify(after.providers[provider])}`);
  }
  if (before.trialDays !== after.trialDays) changes.push(`trialDays: ${before.trialDays} → ${after.trialDays}`);
  if (before.photosPerHour !== after.photosPerHour) changes.push(`photosPerHour: ${before.photosPerHour} → ${after.photosPerHour}`);
  if (JSON.stringify(before.plusYearPriceCents) !== JSON.stringify(after.plusYearPriceCents)) changes.push(`plusYearPriceCents: ${JSON.stringify(after.plusYearPriceCents)}`);
  if (JSON.stringify(before.plusPriceCents) !== JSON.stringify(after.plusPriceCents)) changes.push(`plusPriceCents: ${JSON.stringify(after.plusPriceCents)}`);
  if (before.creditMicros !== after.creditMicros) changes.push(`creditMicros: ${before.creditMicros} → ${after.creditMicros}`);
  if (JSON.stringify(before.topUpPacks) !== JSON.stringify(after.topUpPacks)) changes.push(`topUpPacks: ${JSON.stringify(after.topUpPacks)}`);
  return changes.join('; ').slice(0, 2000) || 'No change';
}

/** Settings from a request, checked against the model list and sensible ranges. */
export function checkAiSettings(input: AiSettings): AiSettings {
  const known = new Set(MEAL_GUESS_MODELS.map((model) => model.id));
  const int = (value: unknown, min: number, max: number, field: string) => {
    if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) throw new BadRequestException(`${field} must be a whole number from ${min} to ${max}.`);
    return value;
  };
  // LP-336: a photo allowance may be `null`, no limit.
  const allowance = (value: unknown, max: number, field: string) => (value === null ? null : int(value, 0, max, field));
  const defaults = defaultAiSettings();
  // The hidden daily stop was one global value before it was per tier (an older page may send it).
  const legacyStop = (input as { photosHiddenPerDay?: number }).photosHiddenPerDay;
  // Absent is the default (an older page saving); anything else must be a known level.
  const effort = (value: unknown, field: string): AiEffort => {
    if (value === undefined) return 'low';
    if (!(AI_EFFORTS as readonly unknown[]).includes(value)) throw new BadRequestException(`${field} must be low, medium or high.`);
    return value as AiEffort;
  };
  const tiers = {} as Record<AiTier, AiTierSettings>;
  for (const tier of AI_TIERS) {
    const row = input.tiers?.[tier];
    if (!row) throw new BadRequestException(`Settings for ${tier} are missing.`);
    for (const key of ['photoModel', 'photoFallbackModel', 'chatModel', 'chatFallbackModel'] as const) {
      if (!known.has(row[key])) throw new BadRequestException(`${tier}.${key}: unknown model.`);
    }
    tiers[tier] = {
      photoModel: row.photoModel,
      photoFallbackModel: row.photoFallbackModel,
      chatModel: row.chatModel,
      chatFallbackModel: row.chatFallbackModel,
      photosPerMonth: allowance(row.photosPerMonth, 10_000, `${tier}.photosPerMonth`),
      photosPerDay: allowance(row.photosPerDay, 500, `${tier}.photosPerDay`),
      followUpsPerDay: int(row.followUpsPerDay, 0, 500, `${tier}.followUpsPerDay`),
      chatMessagesPerDay: int(row.chatMessagesPerDay, 0, 1000, `${tier}.chatMessagesPerDay`),
      // Absent (an older page): its old global value, else the tier's default.
      photosHiddenPerDay: int(row.photosHiddenPerDay ?? legacyStop ?? defaults.tiers[tier].photosHiddenPerDay, 1, 10_000, `${tier}.photosHiddenPerDay`),
      creditsPerMonth: int(row.creditsPerMonth ?? 0, 0, 1_000_000, `${tier}.creditsPerMonth`),
      assistantReserveCredits: int(row.assistantReserveCredits ?? 0, 0, 1_000_000, `${tier}.assistantReserveCredits`),
      maxReplyTokens: int(row.maxReplyTokens, 100, 8000, `${tier}.maxReplyTokens`),
      photoEffort: effort(row.photoEffort, `${tier}.photoEffort`),
      chatEffort: effort(row.chatEffort, `${tier}.chatEffort`),
      webSearchesPerMessage: int(row.webSearchesPerMessage ?? 0, 0, 5, `${tier}.webSearchesPerMessage`),
      lookupsPerAnswer: int(row.lookupsPerAnswer ?? PLUS.lookupsPerAnswer, 1, 30, `${tier}.lookupsPerAnswer`),
      budgetMicros: int(row.budgetMicros, 0, 100_000_000, `${tier}.budgetMicros`),
      features: {
        mealGuess: row.features?.mealGuess !== false,
        questions: row.features?.questions !== false,
        chat: row.features?.chat !== false,
        labels: row.features?.labels !== false,
      },
    };
  }
  const provider = (name: MealGuessProvider) => ({
    enabled: input.providers?.[name]?.enabled !== false,
    monthlyCapMicros: int(input.providers?.[name]?.monthlyCapMicros, 0, 10_000_000_000, `${name}.monthlyCapMicros`),
  });
  return {
    tiers,
    providers: { anthropic: provider('anthropic'), openai: provider('openai') },
    trialDays: int(input.trialDays, 1, 60, 'trialDays'),
    // Absent is the default (an older page saving).
    photosPerHour: int(input.photosPerHour ?? PHOTOS_PER_HOUR_DEFAULT, 1, 1000, 'photosPerHour'),
    plusPriceCents: { usd: int(input.plusPriceCents?.usd, 0, 100_000, 'plusPriceCents.usd'), eur: int(input.plusPriceCents?.eur, 0, 100_000, 'plusPriceCents.eur') },
    // Absent is the default (an older page saving).
    plusYearPriceCents: input.plusYearPriceCents
      ? { usd: int(input.plusYearPriceCents.usd, 0, 1_000_000, 'plusYearPriceCents.usd'), eur: int(input.plusYearPriceCents.eur, 0, 1_000_000, 'plusYearPriceCents.eur') }
      : { ...PLUS_PRICE_DEFAULT.year },
    creditMicros: int(input.creditMicros ?? CREDIT_MICROS_DEFAULT, 100, 10_000_000, 'creditMicros'),
    topUpPacks: checkPacks(input.topUpPacks ?? TOP_UP_PACKS_DEFAULT, tiers.plus.creditsPerMonth, input.plusPriceCents, int),
  };
}

/**
 * Top-up packs: distinct ids, sensible numbers, and never a better deal per dollar or euro than
 * Plus's own monthly credits (FR-015), so Plus stays the way to get the coach cheaply.
 */
function checkPacks(packs: CreditPack[], plusCredits: number, plusPrice: { usd: number; eur: number } | undefined, int: (value: unknown, min: number, max: number, field: string) => number): CreditPack[] {
  if (!Array.isArray(packs) || packs.length > 6) throw new BadRequestException('topUpPacks: at most 6 packs.');
  const seen = new Set<string>();
  return packs.map((pack, index) => {
    const id = String(pack?.id ?? '');
    if (!/^[a-z0-9-]{1,40}$/.test(id) || seen.has(id)) throw new BadRequestException(`topUpPacks[${index}].id must be unique: lowercase letters, digits and dashes.`);
    seen.add(id);
    const credits = int(pack.credits, 1, 1_000_000, `topUpPacks[${index}].credits`);
    const priceCents = { usd: int(pack.priceCents?.usd, 50, 100_000, `topUpPacks[${index}].priceCents.usd`), eur: int(pack.priceCents?.eur, 50, 100_000, `topUpPacks[${index}].priceCents.eur`) };
    for (const currency of ['usd', 'eur'] as const) {
      const plusCents = plusPrice?.[currency] ?? 0;
      if (plusCents > 0 && plusCredits > 0 && credits * plusCents > plusCredits * priceCents[currency]) {
        throw new BadRequestException(`topUpPacks[${index}] gives more credits per ${currency.toUpperCase()} than Plus does; Plus must stay the better deal.`);
      }
    }
    const appleProductId = typeof pack.appleProductId === 'string' && pack.appleProductId.trim() ? pack.appleProductId.trim() : undefined;
    if (appleProductId && !/^[A-Za-z0-9._-]{1,100}$/.test(appleProductId)) throw new BadRequestException(`topUpPacks[${index}].appleProductId is not a product id.`);
    return { id, credits, priceCents, ...(appleProductId ? { appleProductId } : {}) };
  });
}

// ------------------------------------------------------------------ services

/** What a feature may do now: the model to use, or why not. */
export interface AiGrant {
  tier: AiTier;
  settings: AiTierSettings;
  model: MealGuessModel;
  /** The month's budget is spent (or the first choice's provider is off): this is the fallback. */
  onStandard: boolean;
  /** Spec 058, chat only: which coach this is, and whether the head coach is resting (back on `until`). */
  coach?: 'head' | 'assistant';
  headResting?: { until?: string };
}

/** Provider keys, as the rest of the AI code knows them. */
export const AI_PROVIDER_KEYS = 'AI_PROVIDER_KEYS';
export type ProviderKeys = () => Record<MealGuessProvider, boolean>;

@Injectable()
export class AiCoreService implements OnModuleInit {
  private readonly logger = new Logger(AiCoreService.name);
  private cache?: { at: number; value: AiSettings };

  constructor(
    @InjectModel(CreditLotRow.name) private readonly lots: Model<CreditLotRow>,
    @InjectModel(EntitlementRow.name) private readonly entitlements: Model<EntitlementRow>,
    @InjectModel(AiSettingsRow.name) private readonly settingsRows: Model<AiSettingsRow>,
    @InjectModel(AiSettingsLogRow.name) private readonly log: Model<AiSettingsLogRow>,
    @InjectModel(AiUsageRow.name) private readonly usage: Model<AiUsageRow>,
    @InjectModel(AiDayCountRow.name) private readonly dayCounts: Model<AiDayCountRow>,
    @InjectModel(AiPhotoTimeRow.name) private readonly photoTimes: Model<AiPhotoTimeRow>,
    @InjectModel(AiDailyRow.name) private readonly daily: Model<AiDailyRow>,
    @InjectModel(AiQualityRow.name) private readonly quality: Model<AiQualityRow>,
    @InjectModel(User.name) private readonly users: Model<User>,
    private readonly access: AccessService,
    private readonly notifications: NotificationsService,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {}

  onModuleInit() {
    this.notifications.register({
      type: 'aiUsage',
      requires: ['nutrition'],
      windowMs: 0,
      personal: true,
      collapseKey: () => 'aiUsage',
      url: () => '/settings/ai-usage',
    });
    void this.migrateSettings();
    void this.closeRefundedLots();
  }

  /** The one-time changes to the stored settings, in order. Never throws. */
  private async migrateSettings(): Promise<void> {
    await this.migratePhotoLimits();
    await this.migrateAssistantReserve();
    await this.migrateTrialQuarter();
    await this.migrateModels56();
  }

  /**
   * LP-492, once: saved model choices on Claude Sonnet 5.5 or Opus 5.5 move to their 5.6 successors
   * (same prices). Other choices stay; the row is marked so a later choice of a 5.5 model stands, and
   * the history says what moved. Never throws.
   */
  private async migrateModels56(): Promise<void> {
    try {
      const row = await this.settingsRows.findOne({ key: 'main', migrations: { $ne: MODELS_56_MIGRATION } }).lean();
      if (!row?.value?.tiers) return;
      const set = modelSuccessorUpdates(row.value.tiers as never);
      const done = await this.settingsRows.updateOne({ key: 'main', migrations: { $ne: MODELS_56_MIGRATION } }, { ...(Object.keys(set).length ? { $set: set } : {}), $addToSet: { migrations: MODELS_56_MIGRATION } });
      if (!done.modifiedCount || !Object.keys(set).length) return;
      this.cache = undefined;
      const moved = Object.entries(set).map(([path, model]) => `${path.replace('value.tiers.', '')} → ${model}`).join(', ');
      await this.log.create({ by: 'Update (LP-492)', summary: `Claude 5.6 models: ${moved}.`.slice(0, 2000) });
      this.logger.log(`AI settings: moved to the Claude 5.6 models (LP-492): ${moved}.`);
    } catch (error) {
      this.logger.warn(`Could not move the AI settings to the 5.6 models: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /**
   * LP-336 follow-up, once: the trial's credits, assistant reserve, photo budget and hidden daily
   * stop moved to a quarter (the stop to half) of Plus's. Each field only where the stored value is
   * still a previous default (or missing): anything the owner chose stays. Marked, and every save
   * marks it, so it never overwrites a later save. Never throws.
   */
  private async migrateTrialQuarter(): Promise<void> {
    try {
      const row = await this.settingsRows.findOne({ key: 'main', migrations: { $ne: TRIAL_QUARTER_MIGRATION } }).lean();
      const trial = row?.value?.tiers?.trial;
      if (!row || !trial) return;
      const set: Record<string, number> = {};
      const moved: string[] = [];
      for (const key of Object.keys(TRIAL_QUARTER) as (keyof typeof TRIAL_QUARTER)[]) {
        const stored = (trial as Partial<AiTierSettings>)[key];
        const before = key === 'photosHiddenPerDay' ? (stored ?? (row.value as { photosHiddenPerDay?: number }).photosHiddenPerDay) : stored;
        if (before === undefined || TRIAL_BEFORE[key].includes(before)) {
          set[`value.tiers.trial.${key}`] = TRIAL_QUARTER[key];
          moved.push(`${key}: ${before ?? '–'} → ${TRIAL_QUARTER[key]}`);
        }
      }
      const done = await this.settingsRows.updateOne(
        { key: 'main', migrations: { $ne: TRIAL_QUARTER_MIGRATION } },
        { ...(moved.length ? { $set: set } : {}), $addToSet: { migrations: TRIAL_QUARTER_MIGRATION } },
      );
      if (!done.modifiedCount || !moved.length) return;
      this.cache = undefined;
      await this.log.create({ by: 'Update (LP-336)', summary: `The free week at a quarter of Plus's month: trial.${moved.join('; trial.')}.` });
      this.logger.log('AI settings: the trial set to a quarter of Plus (LP-336).');
    } catch (error) {
      this.logger.warn(`Could not update the trial: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /**
   * LP-336 follow-up, once: Plus's and the trial's assistant reserve from 100 to 300 credits. A
   * tier whose stored reserve is not 100 (or absent) was set by the owner and is left alone; the
   * row is marked so this never runs again, and every save marks it too, so a value the owner
   * saves later is never overwritten. Never throws.
   */
  private async migrateAssistantReserve(): Promise<void> {
    try {
      const row = await this.settingsRows.findOne({ key: 'main', migrations: { $ne: ASSISTANT_RESERVE_MIGRATION } }).lean();
      if (!row?.value?.tiers) return;
      const set: Record<string, number> = {};
      for (const tier of ['plus', 'trial'] as const) {
        const stored = row.value.tiers[tier]?.assistantReserveCredits;
        if (row.value.tiers[tier] && (stored === undefined || stored === ASSISTANT_RESERVE_BEFORE)) set[`value.tiers.${tier}.assistantReserveCredits`] = ASSISTANT_RESERVE_PLUS;
      }
      const done = await this.settingsRows.updateOne(
        { key: 'main', migrations: { $ne: ASSISTANT_RESERVE_MIGRATION } },
        { ...(Object.keys(set).length ? { $set: set } : {}), $addToSet: { migrations: ASSISTANT_RESERVE_MIGRATION } },
      );
      if (!done.modifiedCount || !Object.keys(set).length) return;
      this.cache = undefined;
      const tiers = Object.keys(set).map((key) => key.split('.')[2]).join(' and ');
      await this.log.create({ by: 'Update (LP-336)', summary: `Assistant reserve ${ASSISTANT_RESERVE_BEFORE} → ${ASSISTANT_RESERVE_PLUS} credits for ${tiers}.` });
      this.logger.log(`AI settings: assistant reserve set to ${ASSISTANT_RESERVE_PLUS} for ${tiers} (LP-336).`);
    } catch (error) {
      this.logger.warn(`Could not update the assistant reserve: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /**
   * LP-336, once: the stored settings from before it had Plus and the trial at 150 photos a month
   * and 30 a day; the owner's rule is now no limit for both. Only the two allowances of those two
   * tiers change (Free and everything else stay as set); the row is marked so this never runs
   * again, even if the developer later sets a limit, and the history says so. Never throws.
   */
  private async migratePhotoLimits(): Promise<void> {
    try {
      const row = await this.settingsRows.findOne({ key: 'main', migrations: { $ne: PHOTO_LIMITS_MIGRATION } }).lean();
      if (!row?.value?.tiers) return;
      const set: Record<string, null> = {};
      for (const tier of ['plus', 'trial'] as const) {
        if (!row.value.tiers[tier]) continue;
        set[`value.tiers.${tier}.photosPerMonth`] = null;
        set[`value.tiers.${tier}.photosPerDay`] = null;
      }
      const done = await this.settingsRows.updateOne({ key: 'main', migrations: { $ne: PHOTO_LIMITS_MIGRATION } }, { $set: set, $addToSet: { migrations: PHOTO_LIMITS_MIGRATION } });
      if (!done.modifiedCount) return;
      this.cache = undefined;
      const before = (tier: 'plus' | 'trial') => `${tier} ${row.value.tiers[tier]?.photosPerMonth ?? '–'}/month, ${row.value.tiers[tier]?.photosPerDay ?? '–'}/day`;
      await this.log.create({ by: 'Update (LP-336)', summary: `Meal photos with no monthly or daily limit for Plus and the trial (were ${before('plus')}; ${before('trial')}). Hidden limit: photosPerHour.` });
      this.logger.log('AI settings: Plus and trial photo allowances set to no limit (LP-336).');
    } catch (error) {
      this.logger.warn(`Could not update the photo allowances: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  keys(): Record<MealGuessProvider, boolean> {
    return {
      anthropic: !!this.config.anthropicApiKey || this.config.anthropicFederation,
      openai: !!this.config.openaiApiKey,
    };
  }

  // ---- entitlements

  private async facts(userId: string): Promise<EntitlementFacts | undefined> {
    // Once per request (LP-380: a message to the coach asked four times); every write here forgets it.
    return copyOf((await perRequestAlways(`entitlement:${userId}`, async () => this.entitlements.findOne({ userId }).lean())) ?? undefined);
  }

  /** This month's usage row, read once per GET request. */
  private async monthOfUsage(userId: string, today: string) {
    return copyOf(await perRequest(`ai-usage:${userId}:${monthOf(today)}`, async () => this.usage.findOne({ userId, month: monthOf(today) }).lean()));
  }

  async tierOf(userId: string, today: string): Promise<AiTier> {
    return effectiveTier(await this.facts(userId), today);
  }

  async plan(userId: string, today: string): Promise<MyPlan> {
    const [facts, settings] = await Promise.all([this.facts(userId), this.settings()]);
    const tier = effectiveTier(facts, today);
    const plus = currentPlus(facts, today);
    const until = tier === 'plus' ? plus?.until : tier === 'trial' ? facts?.trialUntil : undefined;
    return {
      tier,
      ...(tier === 'plus' && plus ? { source: plus.source } : tier === 'trial' ? { source: 'trial' as const } : {}),
      ...(until ? { until } : {}),
      trialAvailable: !facts?.trialStartedOn && tier === 'free',
      trialDays: settings.trialDays,
      offerTrialNow: offerTrialNow(facts, today),
    };
  }

  /** Payments are set up, so the free week is the start of a subscription and needs a card. */
  private async trialNeedsCard(userId: string): Promise<boolean> {
    if (this.config.paddle || this.config.stripe) return true;
    // Only Paddle's sandbox is set up (LP-94): it is the team's, so only they have a checkout.
    return !!this.config.paddleSandbox && (await this.access.isTeam(userId));
  }

  /**
   * The person opts in to the free week. Once per account; Plus needs none. While payments are
   * not set up it needs no card and renews nothing; once they are (owner, 2026-12-01) it starts
   * only through the checkout (`POST /billing/checkout { trial: true }`), never from here.
   */
  async startTrial(userId: string, today: string): Promise<MyPlan> {
    if (await this.trialNeedsCard(userId)) throw new BadRequestException({ code: 'TRIAL_NEEDS_CARD', message: 'The free week now starts from the checkout.' });
    const settings = await this.settings();
    const facts = await this.facts(userId);
    if (facts?.trialStartedOn) throw new BadRequestException({ code: 'TRIAL_USED', message: 'The free week has already been used on this account.' });
    if (effectiveTier(facts, today) === 'plus') throw new BadRequestException({ code: 'ALREADY_PLUS', message: 'You already have Plus.' });
    await this.entitlements.updateOne({ userId }, { $set: { trialStartedOn: today, trialUntil: trialEnd(today, settings.trialDays) } }, { upsert: true });
    forgetRequest(`entitlement:${userId}`);
    return this.plan(userId, today);
  }

  /**
   * LP-332: which of these accounts started their free week. Ids in, ids out; read only for the
   * creators' performance counts, never returned.
   */
  async trialStartedAmong(userIds: string[]): Promise<Set<string>> {
    if (!userIds.length) return new Set();
    const rows = await this.entitlements.find({ userId: { $in: userIds }, trialStartedOn: { $exists: true } }).select('userId').lean();
    return new Set(rows.map((row) => row.userId));
  }

  /** Whether this account's one free week is still unused. */
  async trialUnused(userId: string): Promise<boolean> {
    return !(await this.facts(userId))?.trialStartedOn;
  }

  /**
   * A subscription's free week began (the provider's webhook says `trialing`): the account's one
   * trial is used. The first day wins; `setPaidPlus` has made the row by now.
   */
  async markTrialUsed(userId: string, day: string): Promise<void> {
    await this.entitlements.updateOne({ userId, trialStartedOn: { $exists: false } }, { $set: { trialStartedOn: day } });
    forgetRequest(`entitlement:${userId}`);
  }

  /** The reminder card was shown (or dismissed): counted, so it stays rare. */
  async trialOfferSeen(userId: string, today: string): Promise<MyPlan> {
    await this.entitlements.updateOne({ userId }, { $inc: { trialOffers: 1 }, $set: { lastTrialOfferOn: today } }, { upsert: true });
    forgetRequest(`entitlement:${userId}`);
    return this.plan(userId, today);
  }

  /** Developer: put a person on Plus (testers, friends) or back to their own state. */
  async comp(developerId: string, userId: string, input: { plus: boolean; until?: string }): Promise<MyPlan> {
    this.access.requireDeveloper(developerId);
    if (!isValidObjectId(userId) || !(await this.users.exists({ _id: userId }))) throw new BadRequestException('No such account.');
    await this.writePlusSource(userId, 'comp', input.plus ? { active: true, ...(input.until ? { until: input.until } : {}) } : null);
    const today = new Date().toISOString().slice(0, 10);
    return this.plan(userId, today);
  }

  /** The developer's look at one person's plan (Menu → People). */
  async planFor(developerId: string, userId: string, today: string): Promise<MyPlan> {
    this.access.requireDeveloper(developerId);
    if (!isValidObjectId(userId)) throw new BadRequestException('No such account.');
    return this.plan(userId, today);
  }

  /**
   * Payment providers' only door: what one source says about Plus. LP-247: each source keeps its
   * own grant, so a source ending never ends Plus that another still gives (a web subscription
   * paid to the end of its year, a store one that renews, a gift).
   */
  async setPaidPlus(userId: string, source: Exclude<EntitlementSource, 'trial' | 'comp' | 'creator'>, active: boolean, until?: string): Promise<void> {
    await this.writePlusSource(userId, source, { active, ...(until ? { until } : {}) });
  }

  /**
   * LP-279: the creator program's only door (`CreatorsService`, after the developer approved or
   * revoked). Its own source, so it never touches a payment's grant and a payment never ends it;
   * the tier treats it exactly like a paid Plus (same allowances and credits). `null` removes it.
   */
  async setCreatorPlus(userId: string, grant: { until?: string } | null): Promise<void> {
    await this.writePlusSource(userId, 'creator', grant ? { active: true, ...(grant.until ? { until: grant.until } : {}) } : null);
  }

  /** LP-279: each account's creator grant as stored, for Menu → Creators. */
  async creatorGrants(userIds: string[]): Promise<Map<string, { active: boolean; until?: string }>> {
    if (!userIds.length) return new Map();
    const rows = await this.entitlements.find({ userId: { $in: userIds } }).lean();
    return new Map(rows.flatMap((row) => {
      const grant = row.plusSources?.creator;
      return grant ? [[row.userId, grant] as const] : [];
    }));
  }

  /**
   * One source's grant (`null` removes it), then `plus` worked out again from every source for
   * reading at a glance. A row from before sources keeps its single Plus as that source's grant.
   */
  private async writePlusSource(userId: string, source: EntitlementSource, grant: { active: boolean; until?: string } | null): Promise<void> {
    const row = await this.entitlements.findOne({ userId }).lean();
    const sources: Partial<Record<EntitlementSource, { active: boolean; until?: string }>> = Object.fromEntries(plusGrants(row ?? undefined));
    if (grant) sources[source] = grant;
    else delete sources[source];
    const plus = currentPlus({ plusSources: sources }, new Date().toISOString().slice(0, 10));
    await this.entitlements.updateOne({ userId }, { $set: { plusSources: sources, ...(plus ? { plus } : {}) }, ...(plus ? {} : { $unset: { plus: '' } }) }, { upsert: true });
    forgetRequest(`entitlement:${userId}`);
  }

  // ---- settings

  async settings(): Promise<AiSettings> {
    if (this.cache && Date.now() - this.cache.at < 30_000) return this.cache.value;
    const row = await this.settingsRows.findOne({ key: 'main' }).lean();
    let value = row?.value;
    if (!value) {
      // The model the developer chose for the meal guess before tiers existed becomes the default.
      const legacy = await this.settingsRows.db.collection('meal_guess_settings').findOne({ key: 'main' });
      value = defaultAiSettings(typeof legacy?.['model'] === 'string' ? legacy['model'] : undefined);
    }
    // Settings saved before a field existed get its default.
    const fresh = defaultAiSettings();
    value = {
      ...value,
      plusYearPriceCents: value.plusYearPriceCents ?? { ...PLUS_PRICE_DEFAULT.year },
      creditMicros: value.creditMicros ?? CREDIT_MICROS_DEFAULT,
      topUpPacks: value.topUpPacks ?? fresh.topUpPacks,
      photosPerHour: value.photosPerHour ?? PHOTOS_PER_HOUR_DEFAULT,
      tiers: Object.fromEntries(
        AI_TIERS.map((tier) => [
          tier,
          {
            photoEffort: 'low',
            chatEffort: 'low',
            webSearchesPerMessage: tier === 'free' ? 0 : PLUS.webSearchesPerMessage,
            lookupsPerAnswer: PLUS.lookupsPerAnswer,
            creditsPerMonth: fresh.tiers[tier].creditsPerMonth,
            assistantReserveCredits: fresh.tiers[tier].assistantReserveCredits,
            // Before it was per tier, the stop was one global value.
            photosHiddenPerDay: (value as { photosHiddenPerDay?: number }).photosHiddenPerDay ?? fresh.tiers[tier].photosHiddenPerDay,
            ...value!.tiers[tier],
          },
        ]),
      ) as AiSettings['tiers'],
    };
    this.cache = { at: Date.now(), value };
    return value;
  }

  async settingsView(developerId: string, today: string): Promise<AiSettingsView> {
    this.access.requireDeveloper(developerId);
    const [settings, row, history, spend] = await Promise.all([
      this.settings(),
      this.settingsRows.findOne({ key: 'main' }).lean(),
      this.log.find().sort({ createdAt: -1 }).limit(50).lean(),
      this.providerSpend(today),
    ]);
    return {
      ...settings,
      ...(row ? { updatedAt: (row as unknown as { updatedAt: Date }).updatedAt.toISOString(), updatedBy: row.updatedBy } : {}),
      history: history.map((entry): AiSettingsChange => ({ at: (entry as unknown as { createdAt: Date }).createdAt.toISOString(), by: entry.by, summary: entry.summary })),
      providerSpend: spend,
      keys: this.keys(),
    };
  }

  async saveSettings(developerId: string, today: string, input: AiSettings): Promise<AiSettingsView> {
    this.access.requireDeveloper(developerId);
    const next = checkAiSettings(input);
    const before = await this.settings();
    const by = (await this.users.findById(developerId).select('name').lean())?.name ?? 'Developer';
    // Settings saved from now on are already past LP-336's one-time change: it never overrides them.
    await this.settingsRows.updateOne({ key: 'main' }, { $set: { value: next, updatedBy: by }, $addToSet: { migrations: { $each: SETTINGS_MIGRATIONS } } }, { upsert: true });
    await this.log.create({ by, summary: describeChange(before, next) });
    this.cache = undefined;
    return this.settingsView(developerId, today);
  }

  // ---- usage

  private async providerSpend(today: string): Promise<Record<MealGuessProvider, number>> {
    const rows = await this.daily.aggregate<{ _id: string; cost: number }>([
      { $match: { day: { $gte: `${monthOf(today)}-01`, $lte: `${monthOf(today)}-31` } } },
      { $group: { _id: '$model', cost: { $sum: '$costMicros' } } },
    ]);
    const spend: Record<MealGuessProvider, number> = { anthropic: 0, openai: 0 };
    for (const row of rows) {
      const model = modelById(row._id);
      if (model) spend[model.provider] += row.cost;
    }
    return spend;
  }

  // ---- credits (spec 058)

  /**
   * The person's credits now, derived from the months' recorded chat cost and the lots they
   * bought (FR-009a): nothing here is stored or decremented. `row` is this month's usage when the
   * caller already has it.
   */
  private async creditsOf(userId: string, today: string, tierSettings: AiTierSettings, creditMicros: number, row?: Pick<AiUsageRow, 'chatCostMicros' | 'creditsGranted'> | null): Promise<CoachCredits> {
    const lots = await this.lots.find({ userId, expiresOn: { $gt: `${monthOf(today)}-01` } }).lean();
    const firstMonth = lots.reduce((first, lot) => (lot.boughtOn.slice(0, 7) < first ? lot.boughtOn.slice(0, 7) : first), monthOf(today));
    const months = firstMonth < monthOf(today) ? await this.usage.find({ userId, month: { $gte: firstMonth, $lt: monthOf(today) } }).select('month chatCostMicros creditsGranted').lean() : [];
    const current = row === undefined ? await this.monthOfUsage(userId, today) : row;
    return coachCredits({
      today,
      creditMicros,
      // A tier change within the month never takes credits away (trial → Plus adds them).
      grantCredits: Math.max(current?.creditsGranted ?? 0, tierSettings.creditsPerMonth),
      reserveCredits: tierSettings.assistantReserveCredits,
      // Months from before credits existed had no grant on record: as granted in full, they never touch a lot.
      months: [
        ...months.map((month) => ({ month: month.month, grantCredits: month.creditsGranted ?? Number.MAX_SAFE_INTEGER / creditMicros / 2, costMicros: month.chatCostMicros ?? 0 })),
        { month: monthOf(today), grantCredits: 0, costMicros: current?.chatCostMicros ?? 0 },
      ],
      lots: lots.map((lot) => ({ id: String(lot._id), credits: lot.credits, boughtOn: lot.boughtOn, expiresOn: lot.expiresOn, startUsedMicros: lot.startUsedMicros, ...(lot.refundedOn ? { refundedOn: lot.refundedOn } : {}), ...(lot.refundedUsedMicros !== undefined ? { refundedUsedMicros: lot.refundedUsedMicros } : {}) })),
    });
  }

  /** The credits as people see them (Menu → AI this month, the chat's wall). */
  async credits(userId: string, today: string): Promise<AiCredits | undefined> {
    const [settings, tier] = await Promise.all([this.settings(), this.tierOf(userId, today)]);
    const tierSettings = settings.tiers[tier];
    if (!tierSettings.features.chat) return undefined;
    const credits = await this.creditsOf(userId, today, tierSettings, settings.creditMicros);
    return {
      monthGrant: credits.monthGrant,
      monthLeft: credits.monthLeft,
      boughtLeft: credits.boughtLeft,
      left: credits.left,
      ...(credits.nextExpiry ? { nextExpiry: credits.nextExpiry } : {}),
      reserve: { usedShare: credits.reserve.credits > 0 ? Math.min(1, credits.reserve.used / credits.reserve.credits) : 1, available: credits.reserve.available },
      resetsOn: credits.resetsOn,
      canBuy: tier === 'plus' && settings.topUpPacks.length > 0,
    };
  }

  /**
   * Spec 058: a top-up paid for. Only the payment code calls this, from the provider's verified
   * word; once per purchase (a second call for the same purchase changes nothing). Returns
   * whether it was new.
   */
  async grantLot(input: { userId: string; provider: 'paddle' | 'apple'; purchaseId: string; packId: string; credits: number; boughtOn: string; sandbox?: boolean }): Promise<boolean> {
    const startUsedMicros = await this.chatCostIn(input.userId, input.boughtOn);
    const result = await this.lots.updateOne(
      { provider: input.provider, purchaseId: input.purchaseId },
      {
        $setOnInsert: {
          userId: input.userId,
          packId: input.packId,
          credits: input.credits,
          boughtOn: input.boughtOn,
          expiresOn: creditLotExpiry(input.boughtOn),
          startUsedMicros,
          ...(input.sandbox ? { sandbox: true } : {}),
        },
      },
      { upsert: true },
    );
    if (result.upsertedCount) this.logger.log(`Credits granted: ${input.credits} from ${input.provider}${input.sandbox ? ' (sandbox)' : ''}.`);
    return result.upsertedCount > 0;
  }

  /** The money for a top-up went back: what is left of it is gone (what was used stays used). */
  async refundLot(provider: 'paddle' | 'apple', purchaseId: string, day: string): Promise<void> {
    const lot = await this.lots.findOne({ provider, purchaseId, refundedOn: { $exists: false } }).select('userId').lean();
    if (!lot) return;
    await this.lots.updateOne({ _id: lot._id, refundedOn: { $exists: false } }, { $set: { refundedOn: day, refundedUsedMicros: await this.chatCostIn(lot.userId, day) } });
  }

  /** What the month of `day` has cost in chat so far, in micros. */
  private async chatCostIn(userId: string, day: string): Promise<number> {
    return (await this.usage.findOne({ userId, month: monthOf(day) }).select('chatCostMicros').lean())?.chatCostMicros ?? 0;
  }

  /**
   * LP-515, at start: a refund from before `refundedUsedMicros` was kept stops covering answers now.
   * What it covered until now stays covered, so nobody loses credits for answers already given.
   * Finds nothing once done. Never throws.
   */
  private async closeRefundedLots(): Promise<void> {
    try {
      const open = await this.lots.find({ refundedOn: { $exists: true }, refundedUsedMicros: { $exists: false } }).select('userId refundedOn').lean();
      for (const lot of open) await this.lots.updateOne({ _id: lot._id }, { $set: { refundedUsedMicros: await this.chatCostIn(lot.userId, lot.refundedOn!) } });
      if (open.length) this.logger.log(`Coach credits: ${open.length} refunded top-up(s) no longer cover new answers (LP-515).`);
    } catch (error) {
      this.logger.warn(`Could not close refunded top-ups: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** The purchases a provider already granted for this person (to tell new from old, and refunds). */
  async lotIds(userId: string, provider: 'paddle' | 'apple'): Promise<string[]> {
    return (await this.lots.find({ userId, provider, refundedOn: { $exists: false } }).select('purchaseId').lean()).map((lot) => lot.purchaseId);
  }

  private providerOpen(model: MealGuessModel | undefined, settings: AiSettings, spend: Record<MealGuessProvider, number>): model is MealGuessModel {
    if (!model) return false;
    const provider = settings.providers[model.provider];
    return this.keys()[model.provider] && provider.enabled && spend[model.provider] < provider.monthlyCapMicros;
  }

  /**
   * The model a feature may use for this person now, and whether it is allowed at all. Refuses
   * past a monthly or daily allowance; past the money budget (or with the first choice's provider
   * off or over its cap) it grants the fallback model instead of refusing.
   */
  async grant(userId: string, today: string, feature: AiFeature, options: { coach?: 'head' | 'assistant'; photos?: number } = {}): Promise<AiGrant> {
    const [settings, tier, row, day, spend] = await Promise.all([
      this.settings(),
      this.tierOf(userId, today),
      this.monthOfUsage(userId, today),
      this.dayCounts.findOne({ userId, day: today }).lean(),
      this.providerSpend(today),
    ]);
    const tierSettings = settings.tiers[tier];
    // `tier` lets the chat offer Plus to a Free person who ran out (LP-124).
    const limit = (code: string, message: string) => new ForbiddenException({ code, message, tier });
    const free = tier === 'free';
    if (feature === 'chat') {
      if (!tierSettings.features.chat) throw limit('AI_NOT_IN_TIER', 'The AI chat is part of Plus.');
      if ((day?.chatMessages ?? 0) >= tierSettings.chatMessagesPerDay) {
        throw limit('AI_DAY_LIMIT', free ? 'That is today’s free chat. It resets tomorrow, or try Plus to keep talking.' : 'That is today’s chat. It resets tomorrow.');
      }
      // Spec 058: credits decide, not tokens; the wall is no credits and no assistant reserve.
      const credits = await this.creditsOf(userId, today, tierSettings, settings.creditMicros, row);
      if (!credits.available && !credits.reserve.available) {
        throw free
          ? limit('AI_MONTH_LIMIT', `That is this month’s free chat. It resets on ${credits.resetsOn}, or try Plus to keep talking.`)
          : new ForbiddenException({ code: 'AI_CREDITS_OUT', message: `Both coaches are resting until ${credits.resetsOn}.`, tier, resetsOn: credits.resetsOn, canBuy: tier === 'plus' });
      }
      const first = modelById(tierSettings.chatModel);
      const fallback = modelById(tierSettings.chatFallbackModel);
      // The head coach answers while credits last, unless the assistant was asked for; the
      // assistant answers from the credits too, then from its own reserve.
      const headOpen = credits.available && this.providerOpen(first, settings, spend);
      const headResting = headOpen ? undefined : credits.available ? {} : { until: credits.resetsOn };
      if (headOpen && options.coach !== 'assistant') return { tier, settings: tierSettings, model: first!, onStandard: false, coach: 'head' };
      if (this.providerOpen(fallback, settings, spend)) return { tier, settings: tierSettings, model: fallback!, onStandard: !headOpen, coach: 'assistant', ...(headResting ? { headResting } : {}) };
      if (headOpen) return { tier, settings: tierSettings, model: first!, onStandard: false, coach: 'head' };
      throw new ForbiddenException({ code: 'AI_OFF', message: 'The AI is resting for a moment. Search instead; it will be back soon.' });
    } else if (feature === 'progress') {
      // The owner's rule: paid Plus only, not the free week, and no free try.
      if (tier !== 'plus') throw limit('AI_NOT_IN_TIER', 'Progress analysis is part of Plus.');
      if (!withinAllowance(row?.photos ?? 0, tierSettings.photosPerMonth)) throw limit('AI_MONTH_LIMIT', `This month’s photos are used up. They come back on ${nextMonthStart(today)}.`);
      if (!withinAllowance(day?.photos ?? 0, tierSettings.photosPerDay)) throw limit('AI_DAY_LIMIT', 'That is today’s photos. It resets tomorrow.');
    } else if (feature === 'followUp') {
      if ((day?.followUps ?? 0) >= tierSettings.followUpsPerDay) throw limit('AI_DAY_LIMIT', 'That is a lot of corrections today. Adjust the amounts by hand; it resets tomorrow.');
    } else {
      if (!tierSettings.features[feature === 'label' ? 'labels' : 'mealGuess']) throw limit('AI_NOT_IN_TIER', 'Reading photos is part of Plus.');
      if (!withinAllowance(row?.photos ?? 0, tierSettings.photosPerMonth)) {
        throw limit('AI_MONTH_LIMIT', free ? `That is this month’s free photos. They come back on ${nextMonthStart(today)}, or try Plus for more.` : `This month’s photos are used up. They come back on ${nextMonthStart(today)}.`);
      }
      if (!withinAllowance(day?.photos ?? 0, tierSettings.photosPerDay)) throw limit('AI_DAY_LIMIT', 'That is today’s photos. Search for the rest; it resets tomorrow.');
      // LP-499: several photos in one message: all of them must fit, or the person is told how many do.
      const left = photosLeft(row?.photos ?? 0, tierSettings.photosPerMonth, day?.photos ?? 0, tierSettings.photosPerDay);
      if (left !== null && (options.photos ?? 1) > left) throw limit('AI_PHOTOS_LEFT', `You have ${left} ${left === 1 ? 'photo' : 'photos'} left. Send that many or fewer.`);
    }
    if (PHOTO_FEATURES.includes(feature)) {
      // LP-336 follow-up: the hidden daily stop, counted from the photos read on the person's day.
      const stop = photoDayStop(day?.photos ?? 0, tierSettings.photosHiddenPerDay, today);
      if ('retryAt' in stop) throw new HttpException({ code: 'AI_RATE_LIMIT', message: PHOTO_RATE_MESSAGE, retryAt: stop.retryAt }, HttpStatus.TOO_MANY_REQUESTS);
      await this.checkPhotoRate(userId, settings.photosPerHour);
    }
    // Spec 058: the budget is the photos' alone now; the chat runs on credits (above).
    const overBudget = (row?.photoCostMicros ?? 0) >= tierSettings.budgetMicros;
    const first = modelById(tierSettings.photoModel);
    const fallback = modelById(tierSettings.photoFallbackModel);
    if (!overBudget && this.providerOpen(first, settings, spend)) return { tier, settings: tierSettings, model: first, onStandard: false };
    if (this.providerOpen(fallback, settings, spend)) return { tier, settings: tierSettings, model: fallback, onStandard: true };
    throw new ForbiddenException({ code: 'AI_OFF', message: 'The AI is resting for a moment. Search instead; it will be back soon.' });
  }

  /**
   * LP-577: sorting payments. No tier has it (Money is for the internal cohort), so the caller
   * names the model; the provider's switch, key and monthly cap still decide.
   */
  async grantSpending(today: string, modelId: string): Promise<MealGuessModel> {
    const [settings, spend] = await Promise.all([this.settings(), this.providerSpend(today)]);
    const model = modelById(modelId);
    if (this.providerOpen(model, settings, spend)) return model;
    throw new ForbiddenException({ code: 'AI_OFF', message: 'This AI is switched off, has no key, or has reached its monthly limit.' });
  }

  /**
   * LP-336: the hidden hourly rate limit, every tier, every route that reads a photo (the camera,
   * labels, progress, the coach's photos and its second look). A 429 with a neutral message and
   * the time the next is possible; never a number, never a meter.
   */
  private async checkPhotoRate(userId: string, perHour: number): Promise<void> {
    const now = Date.now();
    const recent = await this.photoTimes.find({ userId, createdAt: { $gt: new Date(now - 3_600_000) } }).select('createdAt').lean();
    const verdict = photoRate(recent.map((row) => (row as unknown as { createdAt: Date }).createdAt.getTime()), now, perHour);
    if ('retryAt' in verdict) throw new HttpException({ code: 'AI_RATE_LIMIT', message: PHOTO_RATE_MESSAGE, retryAt: new Date(verdict.retryAt).toISOString() }, HttpStatus.TOO_MANY_REQUESTS);
  }

  /**
   * After a call: counts and cost for the person (month and day), the no-person daily totals,
   * and a usage warning when one is due. Never awaited by the feature; never throws.
   */
  async record(userId: string, today: string, feature: AiFeature, model: MealGuessModel, usage: { inputTokens: number; outputTokens: number; costMicros: number; meteredTokens?: number }, failed = false, coach?: 'head' | 'assistant'): Promise<void> {
    try {
      const tier = await this.tierOf(userId, today);
      const month = monthOf(today);
      const inc: Record<string, number> = {};
      const dayInc: Record<string, number> = {};
      const max: Record<string, number> = {};
      if (failed) inc['failures'] = 1;
      else if (feature === 'chat' || feature === 'passOn' || feature === 'summary') {
        // Spec 058: tokens weighted by price, so a cached re-read counts as what it costs.
        inc['chatTokens'] = usage.meteredTokens ?? usage.inputTokens + usage.outputTokens;
        inc['chatCostMicros'] = usage.costMicros;
        const tierSettings = (await this.settings()).tiers[tier];
        const head = coach ? coach === 'head' : model.id === tierSettings.chatModel;
        inc[head ? 'headCostMicros' : 'assistantCostMicros'] = usage.costMicros;
        max['creditsGranted'] = tierSettings.creditsPerMonth;
        if (feature === 'chat') {
          inc['chatMessages'] = 1;
          dayInc['chatMessages'] = 1;
        }
      } else {
        inc[feature === 'followUp' ? 'followUps' : 'photos'] = 1;
        inc['photoCostMicros'] = usage.costMicros;
        dayInc[feature === 'followUp' ? 'followUps' : 'photos'] = 1;
      }
      const row = await this.usage.findOneAndUpdate({ userId, month }, { $inc: inc, $set: { tier }, ...(Object.keys(max).length ? { $max: max } : {}) }, { upsert: true, returnDocument: 'after' }).lean();
      if (Object.keys(dayInc).length) {
        const day = await this.dayCounts.findOneAndUpdate({ userId, day: today }, { $inc: dayInc }, { upsert: true, returnDocument: 'after' }).lean();
        const settings = (await this.settings()).tiers[tier];
        if (feature === 'photo' && day && settings.photosPerDay !== null && day.photos === settings.photosPerDay) await this.usage.updateOne({ userId, month }, { $inc: { capDays: 1 } });
      }
      // LP-336: a photo read (not a failed call) counts toward the hidden hourly limit.
      if (!failed && PHOTO_FEATURES.includes(feature)) await this.photoTimes.create({ userId });
      if (!failed) {
        await this.daily.updateOne(
          { day: today, model: model.id, feature },
          { $inc: { calls: 1, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, costMicros: usage.costMicros } },
          { upsert: true },
        );
        if (row) await this.warnIfDue(userId, today, tier, row);
      }
    } catch (error) {
      this.logger.warn(`Could not record AI use: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** Calls counted in the day's totals only (the developer's comparisons). Never throws. */
  async recordDaily(today: string, model: MealGuessModel, feature: AiFeature, usage: { inputTokens: number; outputTokens: number; costMicros: number }): Promise<void> {
    try {
      await this.daily.updateOne(
        { day: today, model: model.id, feature },
        { $inc: { calls: 1, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, costMicros: usage.costMicros } },
        { upsert: true },
      );
    } catch (error) {
      this.logger.warn(`Could not record AI use: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /** Totals by model since a day (the comparison page's "last 30 days"). */
  dailyTotals(since: string) {
    return this.daily.aggregate<{ _id: string; calls: number; inputTokens: number; outputTokens: number; costMicros: number }>([
      { $match: { day: { $gte: since } } },
      { $group: { _id: '$model', calls: { $sum: '$calls' }, inputTokens: { $sum: '$inputTokens' }, outputTokens: { $sum: '$outputTokens' }, costMicros: { $sum: '$costMicros' } } },
    ]);
  }

  /**
   * How much of the month is used, 0 to 1+: the larger of photos and the month's credits (spec
   * 058). With bought credits left the chat is not running out, so it does not warn.
   */
  private async usedShare(userId: string, today: string, row: AiUsageRow, settings: AiTierSettings, creditMicros: number): Promise<number> {
    // No monthly limit (LP-336): photos never warn.
    const photos = settings.photosPerMonth ? row.photos / settings.photosPerMonth : 0;
    if (!settings.features.chat || settings.creditsPerMonth <= 0) return photos;
    const credits = await this.creditsOf(userId, today, settings, creditMicros, row);
    const chat = credits.boughtLeft > 0 || credits.monthGrant <= 0 ? 0 : 1 - credits.monthLeft / credits.monthGrant;
    return Math.max(photos, chat);
  }

  private async warnIfDue(userId: string, today: string, tier: AiTier, row: AiUsageRow): Promise<void> {
    const all = await this.settings();
    const settings = all.tiers[tier];
    const warning = usageWarning(await this.usedShare(userId, today, row, settings, all.creditMicros), today, row.warned ?? {});
    if (!warning) return;
    // Marked first, so two calls at once send one notification.
    const marked = await this.usage.updateOne({ userId, month: row.month, [`warned.${warning}`]: { $ne: true } }, { $set: { [`warned.${warning}`]: true } });
    if (marked.modifiedCount) void this.notifications.remind({ type: 'aiUsage', recipientId: userId, targetId: warning });
  }

  /** Menu → AI this month. */
  async usageMe(userId: string, today: string): Promise<AiUsageMe> {
    const [plan, settings, row] = await Promise.all([this.plan(userId, today), this.settings(), this.monthOfUsage(userId, today)]);
    const tierSettings = settings.tiers[plan.tier];
    const credits = await this.credits(userId, today);
    return {
      tier: plan.tier,
      month: monthOf(today),
      resetsOn: nextMonthStart(today),
      photos: { used: row?.photos ?? 0, limit: tierSettings.photosPerMonth },
      ...(credits ? { credits } : {}),
      onStandard: (row?.photoCostMicros ?? 0) >= tierSettings.budgetMicros,
      plan,
    };
  }

  /** The review sheet says how much the person changed (no content, no person). */
  async feedback(today: string, input: { model: string; itemsShown: number; itemsRemoved: number; amountsChanged: number }): Promise<void> {
    if (!modelById(input.model)) return;
    await this.quality.updateOne(
      { day: today, model: input.model },
      { $inc: { guesses: 1, itemsShown: input.itemsShown, itemsRemoved: input.itemsRemoved, amountsChanged: input.amountsChanged } },
      { upsert: true },
    );
  }

  // ---- economics (developer)

  async economics(developerId: string, today: string): Promise<AiEconomics> {
    this.access.requireDeveloper(developerId);
    const month = monthOf(today);
    const settings = await this.settings();
    const since = addDays(today, -30);
    const [people, entitlements, usage, spend, quality, heavyDays] = await Promise.all([
      this.users.countDocuments({ kind: { $ne: 'page' } }),
      this.entitlements.find().lean(),
      this.usage.find({ month }).lean(),
      this.providerSpend(today),
      this.quality.aggregate<{ _id: string; guesses: number; itemsShown: number; itemsRemoved: number; amountsChanged: number }>([
        { $match: { day: { $gte: `${month}-01`, $lte: `${month}-31` } } },
        { $group: { _id: '$model', guesses: { $sum: '$guesses' }, itemsShown: { $sum: '$itemsShown' }, itemsRemoved: { $sum: '$itemsRemoved' }, amountsChanged: { $sum: '$amountsChanged' } } },
      ]),
      // LP-336: days that reached the hidden daily stop, the last 30 days.
      this.dayCounts.find({ day: { $gte: since }, photos: { $gte: Math.min(...AI_TIERS.map((tier) => settings.tiers[tier].photosHiddenPerDay)) } }).select('userId day photos').sort({ day: -1 }).limit(500).lean(),
    ]);
    const tierOfUser = new Map(entitlements.map((row) => [row.userId, effectiveTier(row, today)]));
    const countIn = (tier: AiTier) => (tier === 'free' ? people - [...tierOfUser.values()].filter((value) => value !== 'free').length : [...tierOfUser.values()].filter((value) => value === tier).length);
    const tiers = AI_TIERS.map((tier) => {
      const rows = usage.filter((row) => row.tier === tier);
      const costs = rows.map((row) => row.photoCostMicros + row.chatCostMicros).sort((a, b) => b - a);
      const paid = entitlements.filter((row) => tier === 'plus' && effectiveTier(row, today) === 'plus' && !['comp', 'creator'].includes(currentPlus(row, today)?.source ?? ''));
      return {
        tier,
        people: countIn(tier),
        active: rows.length,
        paying: paid.length,
        revenueCents: paid.reduce((sum, row) => sum + netRevenueCents(settings.plusPriceCents.usd, currentPlus(row, today)!.source), 0),
        photoCostMicros: rows.reduce((sum, row) => sum + row.photoCostMicros, 0),
        chatCostMicros: rows.reduce((sum, row) => sum + row.chatCostMicros, 0),
        headCostMicros: rows.reduce((sum, row) => sum + (row.headCostMicros ?? 0), 0),
        assistantCostMicros: rows.reduce((sum, row) => sum + (row.assistantCostMicros ?? 0), 0),
        averageCostMicros: rows.length ? Math.round(costs.reduce((a, b) => a + b, 0) / rows.length) : 0,
        worst5CostMicros: costs.length ? costs[Math.min(costs.length - 1, Math.floor(costs.length * 0.05))] : 0,
      };
    });
    // Each flagged day is measured against the stop of the tier the account had that month.
    const heavyMonths = heavyDays.length ? await this.usage.find({ $or: heavyDays.map((row) => ({ userId: row.userId, month: monthOf(row.day) })) }).select('userId month tier').lean() : [];
    const tierOnDay = (row: { userId: string; day: string }): AiTier =>
      heavyMonths.find((each) => each.userId === row.userId && each.month === monthOf(row.day))?.tier ?? tierOfUser.get(row.userId) ?? 'free';
    const named = [...new Set([...usage.map((row) => row.userId), ...heavyDays.map((row) => row.userId)])].filter((id) => isValidObjectId(id));
    const names = new Map((await this.users.find({ _id: { $in: named } }).select('name').lean()).map((user) => [String(user._id), user.name]));
    const flagged = usage
      .map((row) => {
        const tierSettings = settings.tiers[row.tier] ?? settings.tiers.free;
        const cost = row.photoCostMicros + row.chatCostMicros;
        const flags = [
          ...(row.photoCostMicros >= tierSettings.budgetMicros ? ['over photo budget'] : []),
          ...(row.capDays >= 3 ? [`daily cap on ${row.capDays} days`] : []),
          ...(row.failures >= 10 ? [`${row.failures} failed calls`] : []),
        ];
        return { userId: row.userId, name: names.get(row.userId) ?? 'Unknown', tier: row.tier, costMicros: cost, photos: row.photos, chatMessages: row.chatMessages, failures: row.failures, flags };
      })
      .sort((a, b) => b.flags.length - a.flags.length || b.costMicros - a.costMicros)
      .slice(0, 25);
    return {
      month,
      tiers,
      providers: spend,
      quality: quality.map(({ _id, ...rest }) => ({ model: _id, ...rest })).sort((a, b) => b.guesses - a.guesses),
      people: flagged,
      photoStopPerDay: Object.fromEntries(AI_TIERS.map((tier) => [tier, settings.tiers[tier].photosHiddenPerDay])) as Record<AiTier, number>,
      photoFlags: flaggedPhotoDays(heavyDays, since, (row) => settings.tiers[tierOnDay(row)].photosHiddenPerDay)
        .slice(0, 50)
        .map((row) => ({ userId: row.userId, name: names.get(row.userId) ?? 'Unknown', tier: tierOnDay(row), day: row.day, photos: row.photos })),
    };
  }
}

// ------------------------------------------------------------------ routes

class CompDto {
  @IsBoolean() plus!: boolean;
  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) until?: string;
}
class FeedbackDto {
  @IsString() @MaxLength(60) model!: string;
  @IsInt() @Min(0) @Max(25) itemsShown!: number;
  @IsInt() @Min(0) @Max(25) itemsRemoved!: number;
  @IsInt() @Min(0) @Max(25) amountsChanged!: number;
}
class AiSettingsDto {
  @IsObject() tiers!: AiSettings['tiers'];
  @IsObject() providers!: AiSettings['providers'];
  @IsInt() trialDays!: number;
  @IsObject() plusPriceCents!: AiSettings['plusPriceCents'];
  @IsOptional() @IsObject() plusYearPriceCents?: AiSettings['plusYearPriceCents'];
  // Checked in full by `checkAiSettings`; listed so the page can send them.
  @IsOptional() @IsInt() photosPerHour?: number;
  @IsOptional() @IsInt() photosHiddenPerDay?: number;
  @IsOptional() @IsInt() creditMicros?: number;
  @IsOptional() @IsArray() topUpPacks?: AiSettings['topUpPacks'];
}

@Controller('ai')
export class AiCoreController {
  constructor(private readonly ai: AiCoreService) {}

  @Get('plan')
  plan(@CurrentUser('userId') userId: string, @Today() today: string) {
    return this.ai.plan(userId, today);
  }

  @Post('plan/trial')
  @HttpCode(200)
  startTrial(@CurrentUser('userId') userId: string, @Today() today: string) {
    return this.ai.startTrial(userId, today);
  }

  @Post('plan/trial-offer-seen')
  @HttpCode(200)
  trialOfferSeen(@CurrentUser('userId') userId: string, @Today() today: string) {
    return this.ai.trialOfferSeen(userId, today);
  }

  @Get('usage')
  usage(@CurrentUser('userId') userId: string, @Today() today: string) {
    return this.ai.usageMe(userId, today);
  }

  @Post('feedback')
  @HttpCode(204)
  async feedback(@Today() today: string, @Body() dto: FeedbackDto) {
    await this.ai.feedback(today, dto);
  }

  @AsPerson()
  @Get('admin/settings')
  settings(@CurrentUser('userId') userId: string, @Today() today: string) {
    return this.ai.settingsView(userId, today);
  }

  @AsPerson()
  @Put('admin/settings')
  saveSettings(@CurrentUser('userId') userId: string, @Today() today: string, @Body() dto: AiSettingsDto) {
    return this.ai.saveSettings(userId, today, dto as AiSettings);
  }

  @AsPerson()
  @Get('admin/economics')
  economics(@CurrentUser('userId') userId: string, @Today() today: string) {
    return this.ai.economics(userId, today);
  }

  @AsPerson()
  @Get('admin/plus/:userId')
  planFor(@CurrentUser('userId') developerId: string, @Param('userId') userId: string, @Today() today: string) {
    return this.ai.planFor(developerId, userId, today);
  }

  @AsPerson()
  @Put('admin/plus/:userId')
  comp(@CurrentUser('userId') developerId: string, @Param('userId') userId: string, @Body() dto: CompDto) {
    return this.ai.comp(developerId, userId, dto);
  }
}

export const AI_CORE_MODELS = [
  { name: EntitlementRow.name, schema: EntitlementSchema },
  { name: AiSettingsRow.name, schema: AiSettingsSchema },
  { name: AiSettingsLogRow.name, schema: AiSettingsLogSchema },
  { name: AiUsageRow.name, schema: AiUsageSchema },
  { name: CreditLotRow.name, schema: CreditLotSchema },
  { name: AiDayCountRow.name, schema: AiDayCountSchema },
  { name: AiPhotoTimeRow.name, schema: AiPhotoTimeSchema },
  { name: AiDailyRow.name, schema: AiDailySchema },
  { name: AiQualityRow.name, schema: AiQualitySchema },
];
