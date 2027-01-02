import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsBoolean, IsIn, IsInt, IsMongoId, IsNumber, IsOptional, IsString, Matches, Max, MaxLength, Min, MinLength, NotEquals, ValidateIf, ValidateNested } from 'class-validator';
import { ACCOUNT_ROLES, PLAN_GIVES, SPEND_BANKS, SPEND_MOVES, SPEND_SORT_MODELS, SUPPORTED_CURRENCIES, type SpendSortModel } from '@life-portal/shared-types';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MESSAGE = 'Must be a calendar date in YYYY-MM-DD form';
/** Above any real balance, and far below where cents stop being exact. */
const MOST = 1_000_000_000_00;
/** `null` clears an optional field; absent leaves it. */
const unlessNull = (_: unknown, value: unknown) => value !== null && value !== undefined;

export class FigureDto {
  @IsIn(SUPPORTED_CURRENCIES) currency!: string;
  @IsInt() @Min(0) @Max(MOST) amountCents!: number;
}

export class CreateAccountDto {
  @IsString() @MinLength(1) @MaxLength(60) name!: string;
  @IsOptional() @IsIn(SPEND_BANKS) bank?: string;
  @IsIn(ACCOUNT_ROLES) role!: string;
  @IsOptional() @IsArray() @ArrayMaxSize(10) @Matches(/^\d{4}$/, { each: true, message: 'Only the last four digits of a card' }) cards?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(3) @ValidateNested({ each: true }) @Type(() => FigureDto) figures?: FigureDto[];
  @IsOptional() @IsNumber() @Min(0) @Max(1) yearlyRate?: number;
}

export class UpdateAccountDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(60) name?: string;
  @IsOptional() @IsIn(ACCOUNT_ROLES) role?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(10) @Matches(/^\d{4}$/, { each: true, message: 'Only the last four digits of a card' }) cards?: string[];
  @IsOptional() @IsNumber() @Min(0) @Max(1) yearlyRate?: number;
}

export class PotDto {
  @IsString() @MinLength(1) @MaxLength(60) name!: string;
  @IsOptional() @IsIn(SUPPORTED_CURRENCIES) currency?: string;
  @ValidateIf(unlessNull) @IsInt() @Min(1) @Max(MOST) targetCents?: number | null;
  @ValidateIf(unlessNull) @IsInt() @Min(1) @Max(60) targetMonths?: number | null;
  @ValidateIf(unlessNull) @Matches(DAY, { message: DAY_MESSAGE }) by?: string | null;
  @ValidateIf(unlessNull) @IsMongoId() accountId?: string | null;
  /** Creating only: what is already put aside for it. */
  @IsOptional() @IsInt() @Min(0) @Max(MOST) startCents?: number;
}

export class UpdatePotDto extends PotDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(60) override name!: string;
}

/** Between pots, or between a pot and the savings in none. No bank is involved. */
export class MovePotMoneyDto {
  @IsOptional() @IsMongoId() fromPotId?: string;
  @IsOptional() @IsMongoId() toPotId?: string;
  @IsInt() @Min(1) @Max(MOST) amountCents!: number;
  @IsIn(SUPPORTED_CURRENCIES) currency!: string;
}

export class PlanLineDto {
  @IsString() @MaxLength(40) id!: string;
  @IsIn(['pot', 'debt', 'stocks']) to!: string;
  @ValidateIf((line: PlanLineDto) => line.to !== 'stocks') @IsMongoId() targetId?: string;
  @IsIn(PLAN_GIVES) give!: string;
  @ValidateIf((line: PlanLineDto) => line.give === 'fixed') @IsInt() @Min(1) @Max(MOST) cents?: number;
  @ValidateIf((line: PlanLineDto) => line.give === 'percent') @IsInt() @Min(1) @Max(100) pct?: number;
  @IsOptional() @IsInt() @Min(1) @Max(60) upToMonths?: number;
}

export class SetPlanDto {
  @IsArray() @ArrayMaxSize(40) @ValidateNested({ each: true }) @Type(() => PlanLineDto) lines!: PlanLineDto[];
  /** What the fixed amounts are in; absent, the currency shown. */
  @IsOptional() @IsIn(SUPPORTED_CURRENCIES) currency?: string;
}

export class SetLifeDto {
  /** A month of daily life in the currency shown; null goes by the real average. */
  @ValidateIf((dto: SetLifeDto) => dto.cents !== null) @IsInt() @Min(1) @Max(MOST) cents!: number | null;
}

export class AskCoachDto {
  @IsString() @MinLength(1) @MaxLength(2000) text!: string;
  /** Who answers; absent (an older app), the best one. */
  @IsOptional() @IsIn(SPEND_SORT_MODELS) model?: SpendSortModel;
}

export class ApproveDto {
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(100) @IsMongoId({ each: true }) ids!: string[];
}

export class CoachConsentDto {
  @IsBoolean() given!: boolean;
}

/** What a movement was. `none` takes an answer back. */
export class AnswerDto {
  @IsOptional() @IsIn([...SPEND_MOVES, 'none']) to?: string;
  /** The savings or investment account, the loan, or the income. */
  @IsOptional() @IsMongoId() targetId?: string;
  /** Savings only: a pot's id, `usual` (as the plan divides it, the default) or `none`. */
  @IsOptional() @Matches(/^(usual|none|[0-9a-f]{24})$/) @NotEquals('') pot?: string;
  /** Between own accounts: it came back from savings or the investment account. */
  @IsOptional() @IsBoolean() back?: boolean;
  /** From savings: money had run out. */
  @IsOptional() @IsBoolean() short?: boolean;
  /** The person's own category, for a move between own accounts or money in. */
  @IsOptional() @IsString() @MaxLength(60) label?: string;
  /** LP-621: a debt whose figure has this payment in it already, so none is added. */
  @IsOptional() @IsBoolean() counted?: boolean;
  /** LP-624, `repaid`: the payments it pays back. */
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(20) @IsMongoId({ each: true }) forIds?: string[];
  /** The account it left or reached, when the text named no card. */
  @IsOptional() @IsMongoId() accountId?: string;
}
