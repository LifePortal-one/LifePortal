import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  Equals,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsMongoId,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { PAYMENT_CURRENCIES, RECEIPT_UNITS, SPEND_BANKS, SPEND_KINDS, type Currency, type ReceiptItem, type ReceiptUnit, type SortAnswerInput } from '@life-portal/shared-types';
import { RECEIPT_ITEMS_MAX, SPLIT_MAX } from '@life-portal/shared-domain';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MESSAGE = 'Must be a calendar date in YYYY-MM-DD form';

/** What a phone automation submits. `raw` is kept whether or not it parses. */
export class IngestDto {
  @IsOptional() @IsIn(['sms', 'notification', 'manual']) source?: string;

  @IsOptional() @IsIn(SPEND_BANKS) bank?: string;

  @IsString() @MaxLength(2000) raw!: string;

  /**
   * When the phone says this happened. Ideally ISO with an offset, but deliberately **not**
   * validated as such: an iOS date variable left on its default format sends locale prose, and
   * rejecting the request over it would lose the message a Shortcut can never resend. Anything
   * unreadable falls back to the arrival time.
   */
  @IsOptional() @IsString() @MaxLength(80) at?: string;
}

/** LP-578: a paste of bank messages. Nothing is stored unless `save` is true. */
export class ImportMessagesDto {
  @IsString() @MaxLength(1_000_000) text!: string;

  @IsBoolean() save!: boolean;
}

export class CreatePaymentDto {
  @IsInt() @Min(0) amountCents!: number;

  @IsOptional() @IsIn(PAYMENT_CURRENCIES) currency?: string;

  @IsOptional() @IsString() @MaxLength(200) merchant?: string;

  @IsOptional()
  @Matches(/^\d{4}$/, { message: 'Card last four must be four digits' })
  cardLast4?: string;

  @IsOptional() @IsISO8601() at?: string;

  @IsOptional() @Matches(DAY, { message: DAY_MESSAGE }) day?: string;

  @IsOptional() @IsIn(['out', 'in']) direction?: string;

  /** LP-576: `payment` is a purchase, stored as no kind at all. */
  @IsOptional() @IsIn(['payment', ...SPEND_KINDS]) kind?: string;

  @IsOptional() @IsInt() @Min(0) notReallySpentCents?: number;
}

/** PATCH variant. Also how an `unparsed` row is completed: supplying an amount records it. */
export class UpdatePaymentDto {
  @IsOptional() @IsInt() @Min(0) amountCents?: number;

  @IsOptional() @IsIn(PAYMENT_CURRENCIES) currency?: string;

  @IsOptional() @IsString() @MaxLength(200) merchant?: string;

  /**
   * Editable after the fact; an empty string clears the field.
   */
  @IsOptional()
  @Matches(/^(\d{4})?$/, { message: 'Card last four must be four digits' })
  cardLast4?: string;

  @IsOptional() @IsISO8601() at?: string;

  @IsOptional() @Matches(DAY, { message: DAY_MESSAGE }) day?: string;

  @IsOptional() @IsIn(['out', 'in']) direction?: string;

  /** LP-576: `payment` is a purchase, stored as no kind at all. */
  @IsOptional() @IsIn(['payment', ...SPEND_KINDS]) kind?: string;

  /**
   * Money paid back — a share of a dinner, or a refund.
   *
   * Never more than the payment: the service rejects that rather than letting a payment
   * contribute negative spending.
   */
  @IsOptional() @IsInt() @Min(0) notReallySpentCents?: number;
}

export class DecisionPartDto {
  @IsOptional() @IsMongoId() categoryId?: string;

  /** Or a category that may not exist yet. */
  @IsOptional() @IsString() @MaxLength(80) newCategory?: string;

  /** The group a new category goes in. */
  @IsOptional() @IsMongoId() groupId?: string;

  /** The first part may leave it out: it is then what the others leave. */
  @IsOptional() @IsInt() @Min(1) amountCents?: number;

  /** LP-618: a part for another project than the payment's own. */
  @IsOptional() @IsMongoId() projectId?: string;
}

/** What this one payment was for. `none` takes the answer back. */
export class SetDecisionDto {
  @IsIn(['sorted', 'none']) kind!: 'sorted' | 'none';

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(SPLIT_MAX)
  @ValidateNested({ each: true })
  @Type(() => DecisionPartDto)
  parts?: DecisionPartDto[];
}

/** One answer for every payment at a shop: a category, or `differs`, or `notSpending`, or `clear`. */
export class ShopAnswerDto implements SortAnswerInput {
  @IsString() @MaxLength(260) key!: string;

  @IsOptional() @IsMongoId() categoryId?: string;

  @IsOptional() @IsString() @MaxLength(80) newCategory?: string;

  /** The group a new category goes in. */
  @IsOptional() @IsMongoId() groupId?: string;

  @IsOptional() @Equals(true) differs?: true;

  @IsOptional() @Equals(true) notSpending?: true;

  @IsOptional() @Equals(true) clear?: true;
}

export class ShopAnswersDto {
  @IsArray() @ArrayMaxSize(1000) @ValidateNested({ each: true }) @Type(() => ShopAnswerDto) answers!: ShopAnswerDto[];
}

/** LP-618: one of: a project, a new one, `none` (it is for no project), `clear` (they have not said). */
export class ProjectPickDto {
  @IsOptional() @IsMongoId() projectId?: string;

  @IsOptional() @IsString() @MaxLength(80) newProject?: string;

  /** Where a new one goes. */
  @IsOptional() @IsMongoId() groupId?: string;

  @IsOptional() @Equals(true) none?: true;

  @IsOptional() @Equals(true) clear?: true;
}

export class ShopProjectDto extends ProjectPickDto {
  @IsString() @MaxLength(260) key!: string;

  /** Only payments of about this much, where one shop bills several projects. */
  @IsOptional() @IsInt() @Min(1) aboutCents?: number;

  @IsOptional() @IsIn(PAYMENT_CURRENCIES) currency?: Currency;
}

export class ShopRepeatsDto {
  @IsString() @MaxLength(260) key!: string;

  /** Null: as the payments themselves show. */
  @IsOptional() @IsBoolean() repeats?: boolean | null;
}

export class ProjectDto {
  @IsString() @MaxLength(80) name!: string;

  /** LP-626: a group of names, or the group it goes in. */
  @IsOptional() @Equals(true) group?: true;

  @IsOptional() @IsMongoId() groupId?: string;
}

export class ChangeProjectDto {
  @IsOptional() @IsString() @MaxLength(80) name?: string;

  /** Null: out of its group. */
  @IsOptional() @IsMongoId() groupId?: string | null;
}

/** A category that is really one and a project together. */
export class ApartDto extends ProjectPickDto {
  @IsString() @MaxLength(80) name!: string;
}

export class AnswerApartDto {
  @IsMongoId() categoryId!: string;

  @IsBoolean() apart!: boolean;
}

export class AllowSortingDto {
  @IsBoolean() allowed!: boolean;
}

export class JoinDto {
  /** The categories of the join being answered. */
  @IsArray() @ArrayMaxSize(50) @IsMongoId({ each: true }) of!: string[];

  @IsBoolean() join!: boolean;

  /** The question was whether they go in one group. */
  @IsOptional() @Equals(true) group?: true;
}

export class CategoryDto {
  @IsOptional() @IsString() @MaxLength(80) name?: string;

  /** The group it goes in; null takes it out of its group. */
  @IsOptional() @IsMongoId() groupId?: string | null;

  /** LP-618: the project it is usually for; null for none. */
  @IsOptional() @IsMongoId() projectId?: string | null;

  /** The cash-flow lines it pays. */
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsMongoId({ each: true }) lineIds?: string[];
}

export class CreateIngestTokenDto {
  @IsString() @MaxLength(60) label!: string;

  @Matches(DAY, { message: DAY_MESSAGE }) expiresAt!: string;
}

/** LP-623: a photo of a receipt, re-drawn on the phone and sent as base64 JPEG. */
export class ReceiptPhotoDto {
  @IsString() @MaxLength(1_900_000) photo!: string;
}

export class ReceiptItemDto implements ReceiptItem {
  @IsString() @IsNotEmpty() @MaxLength(80) name!: string;

  @IsOptional() @IsString() @MaxLength(120) printed?: string;

  @IsInt() @Min(0) @Max(100_000_000) cents!: number;

  @IsOptional() @IsNumber({ maxDecimalPlaces: 3 }) @Min(0.001) @Max(10_000) count?: number;

  @IsOptional() @IsIn(RECEIPT_UNITS) unit?: ReceiptUnit;

  @IsOptional() @IsMongoId() categoryId?: string;

  @IsOptional() @IsMongoId() projectId?: string;

  @IsOptional() @Equals(true) unsure?: true;
}

export class ReceiptDto {
  @IsArray() @ArrayMaxSize(RECEIPT_ITEMS_MAX) @ValidateNested({ each: true }) @Type(() => ReceiptItemDto) items!: ReceiptItemDto[];

  @IsInt() @Min(-100_000_000) @Max(100_000_000) otherCents!: number;

  /** When it was read in the wrong one. */
  @IsOptional() @IsIn(PAYMENT_CURRENCIES) currency?: Currency;
}
