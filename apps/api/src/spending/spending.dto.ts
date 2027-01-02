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
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { PAYMENT_CURRENCIES, SPEND_BANKS, SPEND_KINDS, type SortAnswerInput } from '@life-portal/shared-types';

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
}

/** What this one payment was for. `none` takes the answer back. */
export class SetDecisionDto {
  @IsIn(['sorted', 'none']) kind!: 'sorted' | 'none';

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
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

  /** The cash-flow lines it pays. */
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsMongoId({ each: true }) lineIds?: string[];
}

export class CreateIngestTokenDto {
  @IsString() @MaxLength(60) label!: string;

  @Matches(DAY, { message: DAY_MESSAGE }) expiresAt!: string;
}
