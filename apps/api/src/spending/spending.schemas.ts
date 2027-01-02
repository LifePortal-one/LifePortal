import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import {
  SPEND_BANKS,
  SPEND_KINDS,
  SPEND_MOVES,
  SPEND_SOURCES,
  SPEND_STATUSES,
  PAYMENT_CURRENCIES,
  SUPPORTED_CURRENCIES,
  type CategoryApart, CategoryJoin,
  type ShopAnswer,
  type ShopGuess, ShopProject, ProjectAnswer,
  type ReceiptItem,
} from '@life-portal/shared-types';
import {
  baseSchemaOptions,
  centsField,
  requiredCentsField,
  requiredDayField,
} from '../common/mongoose';

@Schema({ _id: false })
export class DecisionPartSub {
  @Prop({ required: true }) categoryId!: string;

  /** Absent on the first part: what the others leave. */
  @Prop(centsField) amountCents?: number;

  /** LP-618: for another project than the payment's own. */
  @Prop() projectId?: string;
}

const DecisionPartSchema = SchemaFactory.createForClass(DecisionPartSub);

/** The owner's own answer for this one payment (spec 066). Absent for most: the shop's answer covers them. */
@Schema({ _id: false })
export class DecisionSub {
  @Prop({ required: true, enum: ['sorted'] }) kind!: string;

  @Prop({ type: [DecisionPartSchema], required: true }) parts!: DecisionPartSub[];

  @Prop({ required: true }) decidedAt!: string;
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

  /** LP-624, `repaid`: whose payments it pays back. Absent on every other move. */
  @Prop({ type: [{ _id: false, paymentId: String, cents: Number }], default: undefined }) for?: { paymentId: string; cents: number }[];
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

/**
 * A payment, as recorded. What it was for is here only when the owner answered for this one payment;
 * else it is derived on every read from its shop's answer or guess (`sortedOf`, principle III).
 */
@Schema({ ...baseSchemaOptions, collection: 'spend_payments' })
export class SpendPayment {
  @Prop({ required: true }) userId!: string;

  @Prop(requiredCentsField) amountCents!: number;

  @Prop({ required: true, enum: PAYMENT_CURRENCIES, default: 'GEL' }) currency!: string;

  /** As the bank wrote it. `shopKey()` says which spellings are one shop. */
  @Prop({ trim: true, maxlength: 200 }) merchant?: string;

  @Prop({ match: [/^\d{4}$/, 'Card last four must be four digits'] }) cardLast4?: string;

  /** Full timestamp with offset, as the phone reported it. Orders the list. */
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

  /** LP-618: the project this payment alone is for, or none. */
  @Prop({ type: Object }) projectAnswer?: ProjectAnswer;

  /** LP-615: the answer as it was kept before categories, so nothing the owner said is lost. Never read. */
  @Prop({ type: Object }) decidedBefore?: Record<string, unknown>;

  /** LP-587. Written by the Money module through `SpendingService.setMove()`. */
  @Prop({ type: SpendMoveSchema }) move?: SpendMoveSub;

  /** The account it touched, when the text did not say and the owner did. */
  @Prop() accountId?: string;
}

export const SpendPaymentSchema = SchemaFactory.createForClass(SpendPayment);

// The window reads that drive every figure.
SpendPaymentSchema.index({ userId: 1, day: 1 });
// LP-624: read with every list of payments, so only the few that pay something back are in it.
SpendPaymentSchema.index({ userId: 1, 'move.to': 1 }, { partialFilterExpression: { 'move.to': 'repaid' } });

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

/** LP-615: one of a person's own categories. */
@Schema({ ...baseSchemaOptions, collection: 'spend_categories' })
export class SpendCategoryRow {
  @Prop({ required: true }) userId!: string;

  @Prop({ required: true, trim: true, maxlength: 40 }) name!: string;

  /** The name in lower case, so a person has each only once. */
  @Prop({ required: true }) key!: string;

  /** LP-617: the group it sits in, a category that is in none itself. */
  @Prop() groupId?: string;

  /** LP-618: the project it is usually for. */
  @Prop() projectId?: string;

  /** The cash-flow lines it pays; such a category is no daily life. */
  @Prop({ type: [String], default: undefined }) lineIds?: string[];
}

export const SpendCategoryRowSchema = SchemaFactory.createForClass(SpendCategoryRow);
SpendCategoryRowSchema.index({ userId: 1, key: 1 }, { unique: true });

/** LP-618: what payments are for, across categories. */
@Schema({ ...baseSchemaOptions, collection: 'spend_projects' })
export class SpendProjectRow {
  @Prop({ required: true }) userId!: string;

  @Prop({ required: true, trim: true, maxlength: 40 }) name!: string;

  /** The name in lower case, so a person has each only once. */
  @Prop({ required: true }) key!: string;

  /** LP-626: it holds other names. */
  @Prop() group?: boolean;

  /** The group it is in. */
  @Prop() groupId?: string;
}

export const SpendProjectRowSchema = SchemaFactory.createForClass(SpendProjectRow);
SpendProjectRowSchema.index({ userId: 1, key: 1 }, { unique: true });

/** LP-615: what the person said of a shop, and what the AI thinks of it. Payments there are read through it. */
@Schema({ ...baseSchemaOptions, collection: 'spend_shops' })
export class SpendShopRow {
  @Prop({ required: true }) userId!: string;

  /** `groupKey()`: a shop, a person, or one repeating amount. */
  @Prop({ required: true }) key!: string;

  @Prop({ type: Object }) answer?: ShopAnswer;

  @Prop({ type: Object }) guess?: ShopGuess;

  /** LP-618: what payments there are for. */
  @Prop({ type: Object }) project?: ShopProject;

  /** LP-618: the person said it is a subscription, or that it is none. */
  @Prop() repeats?: boolean;
}

export const SpendShopRowSchema = SchemaFactory.createForClass(SpendShopRow);
SpendShopRowSchema.index({ userId: 1, key: 1 }, { unique: true });

/** LP-615: whether the AI may sort a person's payments, and the joins it waits to be told about. */
@Schema({ ...baseSchemaOptions, collection: 'spend_sorting' })
export class SpendSortingRow {
  @Prop({ required: true, unique: true }) userId!: string;

  @Prop() allowedAt?: Date;

  @Prop({ type: Array, default: undefined }) joins?: CategoryJoin[];

  /** LP-618: categories it thinks are a category and a project in one. */
  @Prop({ type: Array, default: undefined }) apart?: CategoryApart[];

  /** Large runs started on a day: each costs real money. */
  @Prop() runsDay?: string;

  @Prop() runs?: number;

  /** LP-623: whether receipts may be sent to the AI, apart from the shops. */
  @Prop() receiptsAllowedAt?: Date;

  @Prop() readsDay?: string;

  @Prop() reads?: number;
}

export const SpendSortingRowSchema = SchemaFactory.createForClass(SpendSortingRow);

/** LP-623: a payment's receipt: its photos, and the products read from them or typed in. */
@Schema({ ...baseSchemaOptions, collection: 'spend_receipts' })
export class SpendReceiptRow {
  @Prop({ required: true }) userId!: string;

  @Prop({ required: true }) paymentId!: string;

  /** Storage keys never leave the API: a read signs them. */
  @Prop({ type: Array, default: [] }) photos!: { key: string; width: number; height: number }[];

  @Prop({ required: true, enum: PAYMENT_CURRENCIES }) currency!: string;

  @Prop({ type: Array, default: [] }) items!: ReceiptItem[];

  /** A service charge, or a discount below zero. */
  @Prop({ type: Number, default: 0 }) otherCents!: number;

  @Prop() readAt?: Date;
}

export const SpendReceiptRowSchema = SchemaFactory.createForClass(SpendReceiptRow);
SpendReceiptRowSchema.index({ userId: 1, paymentId: 1 }, { unique: true });

/** The sorting tests of LP-577. Nothing writes or reads them; kept so deleting an account removes what is there. */
@Schema({ ...baseSchemaOptions, collection: 'spend_sort_runs' })
export class SpendSortRun {
  @Prop({ required: true }) userId!: string;
}

export const SpendSortRunSchema = SchemaFactory.createForClass(SpendSortRun);
SpendSortRunSchema.index({ userId: 1, createdAt: -1 });
