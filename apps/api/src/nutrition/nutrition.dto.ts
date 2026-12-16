import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsMongoId,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  ACTIVITY_LEVELS,
  FOOD_ENTRY_MODES,
  FOOD_UNITS,
  FOOD_VISIBILITY,
  MEAL_SLOTS,
  NUTRITION_GOALS,
  SEXES,
  RECIPE_LIMITS,
} from '@life-portal/shared-types';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MESSAGE = { message: 'Must be a calendar date in YYYY-MM-DD form' };

/** Ceilings that catch a typo without arguing with a real meal. */
const MAX_AMOUNT = 20_000;
const MAX_NUTRIENT_MG = 100_000;

export class CreateFoodDto {
  @IsString() @MaxLength(160) name!: string;
  @IsOptional() @IsString() @MaxLength(120) brand?: string;
  @IsOptional() @IsIn(FOOD_UNITS) unit?: string;
  @IsInt() @Min(1) @Max(5000) servingSize!: number;
  @IsOptional() @IsString() @MaxLength(60) servingLabel?: string;
  /** Which way the numbers below are stated. The service normalises to per-100 on write. */
  @IsOptional() @IsIn(FOOD_ENTRY_MODES) entryMode?: string;
  @IsInt() @Min(0) @Max(9000) energyKcal!: number;
  @IsInt() @Min(0) @Max(MAX_NUTRIENT_MG * 20) proteinMg!: number;
  @IsInt() @Min(0) @Max(MAX_NUTRIENT_MG * 20) fatMg!: number;
  @IsInt() @Min(0) @Max(MAX_NUTRIENT_MG * 20) carbMg!: number;
  @IsOptional() @IsInt() @Min(0) fibreMg?: number;
  @IsOptional() @IsInt() @Min(0) sugarMg?: number;
  @IsOptional() @IsInt() @Min(0) satFatMg?: number;
  @IsOptional() @IsInt() @Min(0) sodiumMg?: number;
  @IsOptional() @IsBoolean() favourite?: boolean;
  @IsOptional() @IsString() @MaxLength(32) barcode?: string;
  @IsOptional() @IsBoolean() archived?: boolean;
  @IsOptional() @IsString() @MaxLength(500) notes?: string;
  @IsOptional() @IsIn(FOOD_VISIBILITY) visibility?: string;
  /** An upload (from `POST /media`) to copy in as the food's picture. */
  @IsOptional() @IsMongoId() imageMediaId?: string;
}

/** PATCH variant: every field optional. */
export class UpdateFoodDto extends CreateFoodDto {
  /** Removes the food's picture. */
  @IsOptional() @IsBoolean() removeImage?: boolean;
  @IsOptional() @IsString() @MaxLength(160) override name!: string;
  @IsOptional() @IsInt() @Min(1) @Max(5000) override servingSize!: number;
  @IsOptional() @IsInt() @Min(0) @Max(9000) override energyKcal!: number;
  @IsOptional() @IsInt() @Min(0) override proteinMg!: number;
  @IsOptional() @IsInt() @Min(0) override fatMg!: number;
  @IsOptional() @IsInt() @Min(0) override carbMg!: number;
}

export class ImportFoodDto {
  @IsString() @MaxLength(64) code!: string;
}

/**
 * An amount is given either in base units or in servings — never both, never neither. The
 * service converts servings with the food's serving size and stores base units, so the stored
 * row does not depend on a serving size that may later be edited.
 */
export class CreateEntryDto {
  /** Spec 029: the id chosen on the device for a meal logged offline. Never the facts. */
  @IsOptional() @IsMongoId() id?: string;
  @Matches(DAY, DAY_MESSAGE) day!: string;
  @IsIn(MEAL_SLOTS) slot!: string;
  @IsMongoId() foodId!: string;
  @IsOptional() @IsInt() @Min(1) @Max(MAX_AMOUNT) amount?: number;
  @IsOptional() @IsNumber() @Min(0.01) @Max(100) servings?: number;
  @IsOptional() @IsString() @MaxLength(300) note?: string;
}

export class UpdateEntryDto {
  /** Spec 030: the version this device last saw; a stale one is refused with `STALE_EDIT`. */
  @IsOptional() @IsInt() @Min(0) baseVersion?: number;
  @IsOptional() @Matches(DAY, DAY_MESSAGE) day?: string;
  @IsOptional() @IsIn(MEAL_SLOTS) slot?: string;
  @IsOptional() @IsInt() @Min(1) @Max(MAX_AMOUNT) amount?: number;
  @IsOptional() @IsNumber() @Min(0.01) @Max(100) servings?: number;
  @IsOptional() @IsString() @MaxLength(300) note?: string;
}

/** LP-470: a meal's foods in the order the person put them. */
export class OrderEntriesDto {
  @Matches(DAY, DAY_MESSAGE) day!: string;
  @IsIn(MEAL_SLOTS) slot!: string;
  @IsArray() @ArrayMaxSize(200) @IsMongoId({ each: true }) ids!: string[];
}

export class RepeatMealDto {
  @Matches(DAY, DAY_MESSAGE) sourceDay!: string;
  @IsOptional() @IsIn(MEAL_SLOTS) sourceSlot?: string;
  @IsOptional() @IsArray() @IsMongoId({ each: true }) entryIds?: string[];
  @Matches(DAY, DAY_MESSAGE) day!: string;
  @IsOptional() @IsIn(MEAL_SLOTS) slot?: string;
}

/** LP-426: a food made with the meal it is logged in (the AI's estimate, or a label it read). Per 100. */
export class NewFoodDto {
  @IsString() @MaxLength(160) name!: string;
  @IsOptional() @IsString() @MaxLength(120) brand?: string;
  @IsIn(FOOD_UNITS) unit!: string;
  @IsInt() @Min(1) @Max(5000) servingSize!: number;
  @IsInt() @Min(0) @Max(9000) energyKcal!: number;
  @IsInt() @Min(0) @Max(MAX_NUTRIENT_MG * 20) proteinMg!: number;
  @IsInt() @Min(0) @Max(MAX_NUTRIENT_MG * 20) fatMg!: number;
  @IsInt() @Min(0) @Max(MAX_NUTRIENT_MG * 20) carbMg!: number;
  @IsOptional() @IsString() @MaxLength(500) notes?: string;
}

/**
 * One food of a meal logged together. It is the person's own (`foodId`), one from the world
 * database (`worldId`), or a new one (`food`, with the id the device chose for it in `foodId`).
 */
export class LogFoodItemDto {
  @IsMongoId() id!: string;
  @IsInt() @Min(1) @Max(MAX_AMOUNT) amount!: number;
  @IsOptional() @IsString() @MaxLength(300) note?: string;
  @IsOptional() @IsMongoId() foodId?: string;
  @IsOptional() @IsMongoId() worldId?: string;
  @IsOptional() @ValidateNested() @Type(() => NewFoodDto) food?: NewFoodDto;
  /** The earlier meal this repeats: its own numbers are used when its food has been deleted. */
  @IsOptional() @IsMongoId() repeats?: string;
}

/** The scan a photographed plate came from, and which of its items were logged. */
export class LoggedScanDto {
  @IsMongoId() id!: string;
  @IsArray() @ArrayMaxSize(50) @IsInt({ each: true }) @Min(0, { each: true }) items!: number[];
}

export class LogFoodsDto {
  @Matches(DAY, DAY_MESSAGE) day!: string;
  @IsIn(MEAL_SLOTS) slot!: string;
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => LogFoodItemDto)
  items!: LogFoodItemDto[];
  @IsOptional() @ValidateNested() @Type(() => LoggedScanDto) scan?: LoggedScanDto;
}

export class SavedMealComponentDto {
  @IsMongoId() foodId!: string;
  @IsInt() @Min(1) @Max(MAX_AMOUNT) amount!: number;
}

export class CreateSavedMealDto {
  @IsString() @MaxLength(120) name!: string;
  @IsOptional() @IsIn(MEAL_SLOTS) defaultSlot?: string;
  /** Spec 042: may be empty when the recipe has written ingredients or steps instead. */
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => SavedMealComponentDto)
  components?: SavedMealComponentDto[];
  @IsOptional() @IsArray() @ArrayMaxSize(RECIPE_LIMITS.ingredients) @IsString({ each: true }) @MaxLength(RECIPE_LIMITS.ingredientLength, { each: true })
  ingredients?: string[];
  @IsOptional() @IsArray() @ArrayMaxSize(RECIPE_LIMITS.steps) @IsString({ each: true }) @MaxLength(RECIPE_LIMITS.stepLength, { each: true })
  steps?: string[];
  /** Spec 044: how many servings the whole recipe makes. */
  @IsOptional() @IsInt() @Min(1) @Max(RECIPE_LIMITS.servingsMax) servings?: number;
}

export class UpdateSavedMealDto extends CreateSavedMealDto {
  @IsOptional() @IsString() @MaxLength(120) override name!: string;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => SavedMealComponentDto)
  override components?: SavedMealComponentDto[];
  @IsOptional() @IsBoolean() archived?: boolean;
}

export class SaveSlotAsMealDto {
  @IsString() @MaxLength(120) name!: string;
  @Matches(DAY, DAY_MESSAGE) day!: string;
  @IsIn(MEAL_SLOTS) slot!: string;
}

export class LogSavedMealDto {
  @Matches(DAY, DAY_MESSAGE) day!: string;
  @IsOptional() @IsIn(MEAL_SLOTS) slot?: string;
  /** Spec 029: one device-chosen id per component, in component order. */
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsMongoId({ each: true }) ids?: string[];
  /** Spec 044: how many of the recipe's servings, in quarters. Absent: one. */
  @IsOptional() @IsNumber() @Min(0.25) @Max(RECIPE_LIMITS.logServingsMax) servings?: number;
  /** Spec 044: the id that groups this logging's meals, chosen by the device. */
  @IsOptional() @IsMongoId() logId?: string;
}

export class UpdateProfileDto {
  @IsOptional()
  @IsIn(['sitting', 'mixed', 'moving', 'demanding', 'varies'])
  everydayMovement?: string;
  @IsOptional() @IsNumber() @Min(0) @Max(21) exerciseSessionsPerWeek?: number;
  @IsOptional() @IsInt() @Min(1) @Max(300) exerciseMinutes?: number;
  @IsOptional()
  @IsIn(['strength', 'walk_run', 'cycling', 'swimming', 'sports', 'mixed'])
  exerciseType?: string;
  @IsOptional() @IsString() @MaxLength(500) nutritionPreferences?: string;
  @IsOptional() @IsString() @MaxLength(80) timeZone?: string;
  @IsOptional() @IsIn(SEXES) sex?: string;
  @IsOptional() @IsInt() @Min(100) @Max(250) heightCm?: number;
  @IsOptional() @Matches(DAY, DAY_MESSAGE) birthDate?: string;
  @IsOptional() @IsIn(ACTIVITY_LEVELS) activityLevel?: string;
  @IsOptional() @IsIn(NUTRITION_GOALS) goal?: string;
  @IsOptional() @IsInt() @Min(800) @Max(5000) basalRateKcal?: number;
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(7)
  @IsInt({ each: true })
  @Min(0, { each: true })
  @Max(6, { each: true })
  cheatDays?: number[];
  @IsOptional() @IsInt() @Min(0) @Max(12) dayStartHour?: number;
  @IsOptional() @IsInt() @Min(800) @Max(8000) energyOverrideKcal?: number;
  @IsOptional() @IsInt() @Min(20_000) @Max(400_000) targetWeightGrams?: number;
  @IsOptional() @IsInt() @Min(0) @Max(500) proteinOverrideG?: number;
  @IsOptional() @IsInt() @Min(0) @Max(500) fatOverrideG?: number;
  @IsOptional() @IsInt() @Min(0) @Max(1000) carbOverrideG?: number;
  @IsOptional() @IsIn(FOOD_VISIBILITY) defaultFoodVisibility?: string;
  @IsOptional() @IsBoolean() shareMeals?: boolean;
  @IsOptional() @IsBoolean() shareDiary?: boolean;
  @IsOptional() @IsBoolean() shareWeight?: boolean;
  @IsOptional() @IsBoolean() shareTargets?: boolean;
  /** When changing defaultFoodVisibility, also update all foods that had the old default. */
  @IsOptional() @IsBoolean() updateExistingFoodsVisibility?: boolean;
}

export class UpsertWeighInDto {
  /** Spec 030: the version this device last saw for that day (0: none); a stale one is refused with `STALE_EDIT`. */
  @IsOptional() @IsInt() @Min(0) baseVersion?: number;
  @IsOptional() @Matches(DAY, DAY_MESSAGE) day?: string;
  @IsInt() @Min(20_000) @Max(400_000) weightGrams!: number;
  @IsOptional() @IsNumber() @Min(0.03) @Max(0.6) bodyFatPct?: number;
  @IsOptional() @IsString() @MaxLength(300) note?: string;
}

export class CreateCheatMealDto {
  @IsMongoId() foodId!: string;
  @IsOptional() @IsInt() @Min(1) @Max(MAX_AMOUNT) amount?: number;
  @IsOptional() @IsNumber() @Min(0.01) @Max(100) servings?: number;
  @IsOptional() @IsString() @MaxLength(300) note?: string;
}

export class UpdateCheatMealDto {
  @IsOptional() @IsInt() @Min(1) @Max(MAX_AMOUNT) amount?: number;
  @IsOptional() @IsNumber() @Min(0.01) @Max(100) servings?: number;
  @IsOptional() @IsBoolean() eaten?: boolean;
  @IsOptional() @IsString() @MaxLength(300) note?: string;
}

export class ReorderCheatDto {
  @IsArray() @IsMongoId({ each: true }) order!: string[];
}

export class ImportPublicFoodDto {
  @IsMongoId() foodId!: string;
}
