import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import {
  SPEND_BANKS,
  SPEND_KINDS,
  SPEND_MOVES,
  SPEND_SOURCES,
  SPEND_STATUSES,
  PAYMENT_CURRENCIES,
  SUPPORTED_CURRENCIES,
} from '@life-portal/shared-types';
import {
  baseSchemaOptions,
  centsField,
  dayField,
  requiredCentsField,
  requiredDayField,
} from '../common/mongoose';

/**
 * One part of a confirmation: an amount, the line it lands on, and the day or days whose
 * allowance it consumes.
 *
 * `forDay`/`throughDay` are why a payment has **two** notions of when. `day` on the payment is
 * when the money left the account; this is which day's allowance paid for it. They coincide
 * unless the owner says tonight's shopping is for tomorrow, or that one carton of milk covers
 * four breakfasts.
 */
@Schema({ _id: false })
export class ConfirmedAllocationSub {
  @Prop({ required: true }) expenseId!: string;

  @Prop(requiredCentsField) amountCents!: number;

  @Prop(dayField) forDay?: string;

  @Prop(dayField) throughDay?: string;
}

const ConfirmedAllocationSchema = SchemaFactory.createForClass(ConfirmedAllocationSub);

/**
 * The owner's answer to "what was this for". Absent for most payments, which is the normal state.
 *
 * `kind` rather than two nullable fields, so a row cannot be both confirmed and custom.
 */
@Schema({ _id: false })
export class DecisionSub {
  @Prop({ required: true, enum: ['confirmed', 'custom'] }) kind!: string;

  @Prop({ type: [ConfirmedAllocationSchema], default: undefined })
  allocations?: ConfirmedAllocationSub[];

  @Prop({ trim: true, maxlength: 120 }) purpose?: string;

  @Prop({ required: true }) decidedAt!: string;

  @Prop() promotedToExpenseId?: string;
}

const DecisionSchema = SchemaFactory.createForClass(DecisionSub);

/** LP-587: where a movement went when it was no purchase. Never beside a decision. */
@Schema({ _id: false })
export class SpendMoveSub {
  @Prop({ required: true, enum: SPEND_MOVES }) to!: string;

  @Prop() targetId?: string;

  @Prop({ required: true, enum: ['person', 'plan', 'salary'] }) by!: string;

  @Prop() noPot?: boolean;

  @Prop() back?: boolean;

  @Prop() short?: boolean;

  @Prop({ maxlength: 60 }) label?: string;
}

const SpendMoveSchema = SchemaFactory.createForClass(SpendMoveSub);

/** LP-570: the other source's telling of the same payment, so it is counted once. */
@Schema({ _id: false })
export class PaymentTwinSub {
  @Prop({ required: true, enum: SPEND_SOURCES }) source!: string;

  @Prop({ required: true }) raw!: string;

  @Prop({ required: true }) receivedAt!: string;
}

const PaymentTwinSchema = SchemaFactory.createForClass(PaymentTwinSub);

/** LP-605: the AI's estimate of what a payment was for. Never counted; only the person's decision is. */
@Schema({ _id: false })
export class SuggestionSub {
  @Prop({ required: true, enum: ['confirmed', 'custom'] }) kind!: string;
  @Prop({ type: [ConfirmedAllocationSchema], default: undefined }) allocations?: ConfirmedAllocationSub[];
  @Prop({ trim: true, maxlength: 120 }) purpose?: string;
  @Prop({ required: true, min: 0, max: 100 }) confidence!: number;
}
const SuggestionSchema = SchemaFactory.createForClass(SuggestionSub);

/**
 * A payment, as recorded. It holds **what happened and never what it was for** — the
 * decomposition against the budget is derived on every read (principle III).
 */
@Schema({ ...baseSchemaOptions, collection: 'spend_payments' })
export class SpendPayment {
  @Prop({ required: true }) userId!: string;

  @Prop(requiredCentsField) amountCents!: number;

  @Prop({ required: true, enum: PAYMENT_CURRENCIES, default: 'GEL' }) currency!: string;

  /** Shown so a payment is recognisable. Deliberately never interpreted — the same shop sells
   * dinner one visit and a vase the next, so a merchant does not predict a purpose. */
  @Prop({ trim: true, maxlength: 200 }) merchant?: string;

  @Prop({ match: [/^\d{4}$/, 'Card last four must be four digits'] }) cardLast4?: string;

  /** Full timestamp with offset, as the phone reported it. Orders the cascade. */
  @Prop({ required: true }) at!: string;

  /**
   * Written once at ingest, never recomputed.
   *
   * The server derives it with `localDay(at, dayStartHour)` — and `dayStartHour` is a setting the
   * owner can change, so recomputing this later would silently move payments between days and
   * alter what past periods spent. Freezing it keeps the answer that was true at the time.
   */
  @Prop({ ...requiredDayField, index: true }) day!: string;

  @Prop({ required: true, enum: ['out', 'in'], default: 'out' }) direction!: string;

  /** LP-576: absent on a purchase, so rows from before it read the same. */
  @Prop({ enum: SPEND_KINDS }) kind?: string;

  /** The other side of an `exchange`. */
  @Prop(centsField) exchangedCents?: number;

  @Prop({ enum: SUPPORTED_CURRENCIES }) exchangedCurrency?: string;

  @Prop({ required: true, enum: SPEND_SOURCES, default: 'manual' }) source!: string;

  @Prop({ enum: SPEND_BANKS }) bank?: string;

  /** Kept for every submission, recognised or not, so nothing is ever lost to a parser change. */
  @Prop() raw?: string;

  /** When the submission arrived. Drives duplicate detection — see the service. */
  @Prop() rawReceivedAt?: string;

  /** Set once, when the other source reports this payment too (LP-570). */
  @Prop({ type: PaymentTwinSchema }) twin?: PaymentTwinSub;

  @Prop({ required: true, enum: SPEND_STATUSES, default: 'recorded' }) status!: string;

  /**
   * The balance a message reported, of that card's account only (LP-587): `accountBalances()` counts
   * from the last one. Never the owner's whole balance, and no check on what was captured.
   */
  @Prop(centsField) reportedBalanceCents?: number;

  /**
   * The currency that balance is printed in — the *account's*, which a foreign-currency payment
   * does not share. Absent on rows ingested before it was captured.
   */
  @Prop({ enum: SUPPORTED_CURRENCIES }) reportedBalanceCurrency?: string;

  /** Cashback, which accrues to a loyalty pot rather than the account. Recorded, then ignored. */
  @Prop(centsField) cashbackCents?: number;

  /** Paid back, or refunded. Counts as neither spending nor consumption. */
  @Prop(centsField) notReallySpentCents?: number;

  @Prop({ type: DecisionSchema }) decision?: DecisionSub;

  @Prop({ type: SuggestionSchema }) suggestion?: SuggestionSub;

  /** LP-587. Written by the Money module through `SpendingService.setMove()`. */
  @Prop({ type: SpendMoveSchema }) move?: SpendMoveSub;

  /** The account it touched, when the text did not say and the owner did. */
  @Prop() accountId?: string;
}

export const SpendPaymentSchema = SchemaFactory.createForClass(SpendPayment);

// The window reads that drive every figure.
SpendPaymentSchema.index({ userId: 1, day: 1 });

/**
 * LP-575: a bank's text that is no payment (a declined card, a notice), kept for later analysis.
 * Apart from `spend_payments`, so no figure can ever count one. Never a code: see `bankTextToKeep`.
 */
@Schema({ ...baseSchemaOptions, collection: 'bank_texts' })
export class BankText {
  @Prop({ required: true }) userId!: string;

  @Prop({ required: true, enum: SPEND_BANKS }) bank!: string;

  @Prop({ required: true }) raw!: string;

  @Prop({ required: true }) receivedAt!: string;

  @Prop(requiredDayField) day!: string;
}

export const BankTextSchema = SchemaFactory.createForClass(BankText);
BankTextSchema.index({ userId: 1, receivedAt: -1 });

/**
 * A credential letting a phone automation submit on the owner's behalf.
 *
 * Presented as `lp_<tokenId>_<secret>`: embedding the row id means exactly one comparison
 * per request however many tokens exist, rather than one per stored token.
 */
@Schema({ ...baseSchemaOptions, collection: 'ingest_tokens' })
export class IngestToken {
  @Prop({ required: true, index: true }) userId!: string;

  @Prop({ required: true, trim: true, maxlength: 60 }) label!: string;

  /** `sha256:<hex>` (LP-379), or bcrypt until an older token is next used. Never recoverable. */
  @Prop({ required: true }) secretHash!: string;

  /** Required: no non-expiring credential for a route that writes financial records. */
  @Prop(requiredDayField) expiresAt!: string;

  /** What tells the owner the automation is still running. */
  @Prop() lastUsedAt?: string;

  /** Set rather than deleted, so a revoked credential stays auditable. */
  @Prop() revokedAt?: string;
}

export const IngestTokenSchema = SchemaFactory.createForClass(IngestToken);
