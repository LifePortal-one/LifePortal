import {
  ArrayMaxSize,
  IsObject,
  ArrayMinSize,
  IsBoolean,
  IsArray,
  IsIn,
  IsInt,
  IsISO8601,
  IsMongoId,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MinLength,
  ValidateIf,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import {
  EQUIPMENT_TYPES,
  MEASURES,
  MUSCLES,
  PLAN_LIMITS,
  PLAN_TARGET_TYPES,
  SET_TYPES,
  WEIGHT_UNITS,
  RANK_STANDARDS,
  type EquipmentType,
  type Measure,
  type Muscle,
} from '@life-portal/shared-types';

/**
 * Bounds that depend on the exercise's measure (which fields apply, their ranges) are checked
 * by `validateSetValues` in the service, so the API, the form and the tests share one table.
 * These DTOs only check shape. There is deliberately no field for `snapshot`, `exerciseId` on a
 * PATCH, or `userId` anywhere: `forbidNonWhitelisted` turns them into 400s. Spec 028 added `id`
 * (an ObjectId the client chose) on creates and `startedAt`/`loggedAt`/`endedAt` for work done
 * offline; the service checks the id is unused and clamps the times. `loggedAt` is create-only.
 */
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const SUPERSET_KEY = /^[A-Za-z0-9_-]+$/;

export class StartSessionDto {
  @IsUUID() requestId!: string;
  @Matches(DAY, { message: 'day must be a calendar date in YYYY-MM-DD form' }) day!: string;
  /** Spec 023: start a plan's workout. Both or neither; checked in the service. */
  @IsOptional() @IsMongoId() planId?: string;
  @IsOptional() @IsString() @MinLength(1) @MaxLength(100) planWorkoutId?: string;
  @IsOptional() @IsMongoId() id?: string;
  @IsOptional() @IsISO8601({ strict: true }) startedAt?: string;
  /**
   * Spec 056: the option the device chose for each slot with alternatives, by plan exercise id.
   * Checked in the service: a choice that is not one of the slot's options is ignored.
   */
  @IsOptional() @IsObject() choices?: Record<string, string>;
}

/**
 * Issue #25: body weight from the finish sheet. The same bounds as Food's `UpsertWeighInDto`; the
 * version is required, so a weigh-in is never overwritten without the device having seen it.
 */
export class TrainingWeighInDto {
  @Matches(DAY, { message: 'day must be a calendar date in YYYY-MM-DD form' }) day!: string;
  @IsInt() @Min(20_000) @Max(400_000) weightGrams!: number;
  @IsInt() @Min(0) baseVersion!: number;
}

export class UpdateSessionDto {
  /** Spec 030: the version this device last saw; a stale one is refused with `STALE_EDIT`. */
  @IsOptional() @IsInt() @Min(0) baseVersion?: number;
  @IsOptional() @Matches(DAY, { message: 'day must be a calendar date in YYYY-MM-DD form' })
  day?: string;
  @IsOptional() @IsString() @MaxLength(2000) notes?: string;
}

/** Spec 025: when this rest ends, or `null` to cancel. Required, so a missing field is a 400. */
export class RestAlarmDto {
  @ValidateIf((_, value) => value !== null) @IsISO8601({ strict: true }) at!: string | null;
}

/** A workout paused or resumed; `at` when it really happened (offline), clamped like other client times. */
export class PauseSessionDto {
  @IsOptional() @IsISO8601({ strict: true }) at?: string;
}

export class FinishSessionDto {
  @IsOptional() @IsIn(['now', 'lastSet']) at?: 'now' | 'lastSet';
  @IsOptional() @IsISO8601({ strict: true }) endedAt?: string;
}

/**
 * There is no `machineId` (#14): the exercise names its equipment. An old client that still sends
 * one gets a 400 from `forbidNonWhitelisted` rather than having it silently dropped.
 */
export class AddSessionExerciseDto {
  @IsUUID() requestId!: string;
  @IsMongoId() exerciseId!: string;
  @IsOptional() @IsMongoId() id?: string;
}

export class UpdateSessionExerciseDto {
  /** Spec 030: the version this device last saw; a stale one is refused with `STALE_EDIT`. */
  @IsOptional() @IsInt() @Min(0) baseVersion?: number;
  @IsOptional() @IsString() @MaxLength(500) notes?: string;
  /** Spec 023: only for an exercise that came from a plan. */
  @IsOptional() @IsBoolean() skipped?: boolean;
  /** Spec 025: this workout's rest after a set of it; `null` goes back to the plan or default. */
  @IsOptional() @ValidateIf((_, value) => value !== null) @IsInt() @Min(0) @Max(PLAN_LIMITS.restMax)
  restSeconds?: number | null;
  /** Spec 025: the superset key; `null` takes it out of any superset. */
  @IsOptional() @ValidateIf((_, value) => value !== null) @Matches(SUPERSET_KEY) @MaxLength(PLAN_LIMITS.superset)
  superset?: string | null;
}

/** Spec 023: the replacement for an exercise with no sets. There is no field for `planned`. */
export class SwapSessionExerciseDto {
  @IsUUID() requestId!: string;
  @IsMongoId() exerciseId!: string;
  @IsOptional() @IsMongoId() id?: string;
}

// ------------------------------------------------------------------ own exercises
// Create and update are separate classes on purpose: a subclass cannot drop the parent's
// `@IsOptional()`, so "required on create" would silently become optional.

export class CreateExerciseDto {
  @IsString() @MinLength(1) @MaxLength(120) name!: string;
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) @MaxLength(120, { each: true })
  aliases?: string[];
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(MUSCLES.length) @IsIn(MUSCLES, { each: true })
  primaryMuscles!: Muscle[];
  @IsOptional() @IsArray() @ArrayMaxSize(MUSCLES.length) @IsIn(MUSCLES, { each: true })
  secondaryMuscles?: Muscle[];
  @IsIn(EQUIPMENT_TYPES) equipmentType!: EquipmentType;
  @IsIn(MEASURES) measure!: Measure;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) @MaxLength(500, { each: true })
  instructions?: string[];
  @IsOptional() @IsMongoId() imageMediaId?: string;
}

export class UpdateExerciseDto {
  @IsOptional() @IsString() @MinLength(1) @MaxLength(120) name?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) @MaxLength(120, { each: true })
  aliases?: string[];
  @IsOptional() @IsArray() @ArrayMinSize(1) @ArrayMaxSize(MUSCLES.length) @IsIn(MUSCLES, { each: true })
  primaryMuscles?: Muscle[];
  @IsOptional() @IsArray() @ArrayMaxSize(MUSCLES.length) @IsIn(MUSCLES, { each: true })
  secondaryMuscles?: Muscle[];
  @IsOptional() @IsIn(EQUIPMENT_TYPES) equipmentType?: EquipmentType;
  @IsOptional() @IsIn(MEASURES) measure?: Measure;
  @IsOptional() @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) @MaxLength(500, { each: true })
  instructions?: string[];
  @IsOptional() @IsMongoId() imageMediaId?: string;
  @IsOptional() @IsBoolean() removeImage?: boolean;
}

export class ReorderDto {
  @IsArray() @ArrayMaxSize(100) @IsMongoId({ each: true }) ids!: string[];
}

export class UpdateSetDto {
  /** Spec 030: the version this device last saw; a stale one is refused with `STALE_EDIT`. */
  @IsOptional() @IsInt() @Min(0) baseVersion?: number;
  @IsOptional() @IsIn(SET_TYPES) type?: (typeof SET_TYPES)[number];
  @IsOptional() @IsInt() reps?: number | null;
  @IsOptional() @IsInt() weightGrams?: number | null;
  @IsOptional() @IsInt() assistGrams?: number | null;
  @IsOptional() @IsInt() durationSeconds?: number | null;
  @IsOptional() @IsInt() distanceMeters?: number | null;
  @IsOptional() @IsNumber() rpe?: number | null;
  @IsOptional() @IsInt() @Min(0) @Max(3600) restSeconds?: number | null;
}

export class CreateSetDto extends UpdateSetDto {
  @IsUUID() requestId!: string;
  @IsOptional() @IsMongoId() id?: string;
  @IsOptional() @IsISO8601({ strict: true }) loggedAt?: string;
}

export class UpdateTrainingProfileDto {
  @IsOptional() @IsIn(WEIGHT_UNITS) weightUnit?: (typeof WEIGHT_UNITS)[number];
  @IsOptional() @IsInt() @Min(0) @Max(900) defaultRestSeconds?: number;
  @IsOptional() @IsIn(RANK_STANDARDS) rankStandards?: (typeof RANK_STANDARDS)[number];
  /** Spec 046: what Training shows on the portal. */
  @IsOptional() @IsBoolean() shareWorkouts?: boolean;
  @IsOptional() @IsBoolean() shareRecords?: boolean;
  @IsOptional() @IsBoolean() shareLevel?: boolean;
  @IsOptional() @IsBoolean() shareRanks?: boolean;
}

// ------------------------------------------------------------------ plans (spec 023)
// Shape and size only. Which fields a target may carry depends on its exercise's measure, so
// `validatePlan` checks that in the service, with the same rules the editor uses.

export class PlanTargetDto {
  @IsIn(PLAN_TARGET_TYPES) type!: (typeof PLAN_TARGET_TYPES)[number];
  @IsOptional() @IsInt() reps?: number;
  @IsOptional() @IsInt() repsMax?: number;
  @IsOptional() @IsInt() weightGrams?: number;
  @IsOptional() @IsInt() assistGrams?: number;
  @IsOptional() @IsInt() durationSeconds?: number;
  @IsOptional() @IsInt() distanceMeters?: number;
}

/** Spec 056: an alternative in a slot. */
export class PlanAlternativeDto {
  @IsMongoId() exerciseId!: string;
  @IsOptional() @IsArray() @ArrayMaxSize(PLAN_LIMITS.targetsMax)
  @ValidateNested({ each: true }) @Type(() => PlanTargetDto)
  targets?: PlanTargetDto[];
  @IsOptional() @IsInt() @Min(0) @Max(PLAN_LIMITS.restMax) restSeconds?: number;
}

export class PlanExerciseDto {
  /** The id it was given; absent for a new exercise. */
  @IsOptional() @IsString() @MaxLength(100) id?: string;
  @IsMongoId() exerciseId!: string;
  @IsOptional() @IsInt() @Min(0) @Max(PLAN_LIMITS.restMax) restSeconds?: number;
  @IsOptional() @IsString() @MaxLength(PLAN_LIMITS.note) note?: string;
  @IsOptional() @Matches(SUPERSET_KEY) @MaxLength(PLAN_LIMITS.superset) superset?: string;
  @IsArray() @ArrayMinSize(PLAN_LIMITS.targetsMin) @ArrayMaxSize(PLAN_LIMITS.targetsMax)
  @ValidateNested({ each: true }) @Type(() => PlanTargetDto)
  targets!: PlanTargetDto[];
  @IsOptional() @IsArray() @ArrayMaxSize(PLAN_LIMITS.alternatives)
  @ValidateNested({ each: true }) @Type(() => PlanAlternativeDto)
  alternatives?: PlanAlternativeDto[];
  @IsOptional() @IsIn(['rotate', 'pick']) rotation?: 'rotate' | 'pick';
}

export class PlanWorkoutDto {
  @IsOptional() @IsString() @MaxLength(100) id?: string;
  /** Issue #15: the day's revision as loaded, so a stale save answers 409 instead of undoing an edit. */
  @IsOptional() @IsInt() @Min(0) revision?: number;
  @IsString() @MaxLength(PLAN_LIMITS.name) name!: string;
  @IsArray() @ArrayMaxSize(PLAN_LIMITS.exercises)
  @ValidateNested({ each: true }) @Type(() => PlanExerciseDto)
  exercises!: PlanExerciseDto[];
}

export class ReplacePlanDto {
  @IsString() @MaxLength(PLAN_LIMITS.name) name!: string;
  @IsOptional() @IsString() @MaxLength(PLAN_LIMITS.description) description?: string;
  /** LP-480: ISO weekdays, 1 Monday … 7 Sunday. */
  @IsOptional() @IsArray() @ArrayMaxSize(7) @IsInt({ each: true }) @Min(1, { each: true }) @Max(7, { each: true }) trainingDays?: number[];
  @IsArray() @ArrayMaxSize(PLAN_LIMITS.workouts)
  @ValidateNested({ each: true }) @Type(() => PlanWorkoutDto)
  workouts!: PlanWorkoutDto[];
}

export class CreatePlanDto extends ReplacePlanDto {
  @IsUUID() requestId!: string;
}

export class CopyPlanDto {
  @IsUUID() requestId!: string;
}

/** LP-556: the workout that comes next, or with `skip` the one to pass over. */
export class NextWorkoutDto {
  @IsString() @MaxLength(100) workoutId!: string;
  @IsOptional() @IsBoolean() skip?: boolean;
}

/** Issue #15: apply a finished workout's changes to its plan day, at the revision reviewed. */
export class PlanDayUpdateDto {
  @IsUUID() requestId!: string;
  @IsInt() @Min(0) revision!: number;
}

/** Save a finished ad-hoc workout as a new workout of an own plan (`planId`) or of a new plan (`planName`). */
export class PlanSaveDto {
  @IsUUID() requestId!: string;
  @IsString() @MinLength(1) @MaxLength(PLAN_LIMITS.name) workoutName!: string;
  @IsOptional() @IsMongoId() planId?: string;
  @IsOptional() @IsString() @MaxLength(PLAN_LIMITS.name) planName?: string;
}
