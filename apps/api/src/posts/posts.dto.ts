import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsMongoId,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import {
  AUDIENCES,
  DIET_TOPICS,
  POST_SEARCH_TYPES,
  type DietTopic,
  type PostSearchType,
  FEED_METRIC_EVENTS,
  FEED_METRICS_RANGES,
  MAX_FOR_YOU_INTERESTS,
  MAX_POST_ITEMS,
  MAX_POST_MEDIA,
  MEAL_SLOTS,
  POST_KINDS,
  REPORT_REASONS,
  TRAINING_POST_KINDS,
  type TrainingPostKind,
  type Audience,
  type FeedMetricEvent,
  type FoodPostKind,
  type MealSlot,
  type PostSelection,
  type ReportReason,
} from '@life-portal/shared-types';
class ComponentDto {
  @IsMongoId() foodId!: string;
  @IsInt() @Min(1) @Max(20000) amount!: number;
}
export class PostSelectionDto implements PostSelection {
  @IsIn(POST_KINDS) kind!: FoodPostKind;
  @ValidateIf((_, v: unknown) => v !== undefined) @IsMongoId() entryId?: string;
  @ValidateIf((_, v: unknown) => v !== undefined)
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  day?: string;
  @ValidateIf((_, v: unknown) => v !== undefined)
  @IsIn(MEAL_SLOTS)
  slot?: MealSlot;
  @ValidateIf((_, v: unknown) => v !== undefined) @IsMongoId() foodId?: string;
  @ValidateIf((_, v: unknown) => v !== undefined)
  @IsMongoId()
  savedMealId?: string;
  @ValidateIf((_, v: unknown) => v !== undefined)
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_POST_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => ComponentDto)
  components?: ComponentDto[];
  @ValidateIf((_, v: unknown) => v !== undefined) @IsMongoId() mealPlanId?: string;
}
/**
 * Spec 036: what to share from Training. Only the shape is checked here; which fields belong to
 * which kind, and that the ids are the caller's own, is `TrainingPublicationService`'s job.
 */
export class TrainingSelectionDto {
  @IsIn(TRAINING_POST_KINDS) kind!: TrainingPostKind;
  @ValidateIf((_, v: unknown) => v !== undefined) @IsMongoId() sessionId?: string;
  @ValidateIf((_, v: unknown) => v !== undefined) @IsBoolean() includeSets?: boolean;
  @ValidateIf((_, v: unknown) => v !== undefined) @IsBoolean() showRecords?: boolean;
  @ValidateIf((_, v: unknown) => v !== undefined) @IsMongoId() planId?: string;
  @ValidateIf((_, v: unknown) => v !== undefined)
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(14)
  @ArrayUnique()
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  workoutIds?: string[];
  @ValidateIf((_, v: unknown) => v !== undefined) @IsMongoId() exerciseId?: string;
}
export class PreviewPostDto {
  @ValidateIf((_, v: unknown) => v !== undefined)
  @ValidateNested()
  @Type(() => PostSelectionDto)
  source?: PostSelectionDto;
  /** Spec 036: preview a Training attachment instead. */
  @ValidateIf((_, v: unknown) => v !== undefined)
  @ValidateNested()
  @Type(() => TrainingSelectionDto)
  training?: TrainingSelectionDto;
}
export class CreatePostDto {
  /** Absent for a post without food. */
  @ValidateIf((_, v: unknown) => v !== undefined)
  @ValidateNested()
  @Type(() => PostSelectionDto)
  source?: PostSelectionDto;
  @ValidateIf((o: CreatePostDto) => o.source !== undefined)
  @Matches(/^[a-f0-9]{64}$/)
  previewHash?: string;
  @ValidateIf((_, v: unknown) => v !== undefined)
  @IsArray()
  @ArrayMaxSize(MAX_POST_MEDIA)
  @ArrayUnique()
  @IsMongoId({ each: true })
  mediaIds?: string[];
  @IsUUID() requestId!: string;
  @IsString() @MaxLength(120) title!: string;
  @IsString() @MaxLength(1000) caption!: string;
  @IsIn(AUDIENCES) audience!: Audience;
  /** Make it link-only: private, but open to people it is sent to or who have its link. */
  @ValidateIf((_, v: unknown) => v !== undefined) @IsBoolean() linkOnly?: boolean;
  /** Spec 036: a Training attachment, with the hash of the preview the author saw. */
  @ValidateIf((_, v: unknown) => v !== undefined)
  @ValidateNested()
  @Type(() => TrainingSelectionDto)
  training?: TrainingSelectionDto;
  @ValidateIf((o: CreatePostDto) => o.training !== undefined)
  @Matches(/^[a-f0-9]{64}$/)
  trainingHash?: string;
  /** Spec 036: whether viewers may copy the Training attachment. Absent means yes. */
  @ValidateIf((_, v: unknown) => v !== undefined) @IsBoolean() allowCopy?: boolean;
  /** LP-457: one of the author's own wishes. */
  @ValidateIf((_, v: unknown) => v !== undefined) @IsMongoId() wishId?: string;
}
export class UpdatePostDto {
  @IsString() @MaxLength(120) title!: string;
  @IsString() @MaxLength(1000) caption!: string;
  @IsIn(AUDIENCES) audience!: Audience;
  /** Spec 036: change the copy permission of a post with a Training attachment. */
  @ValidateIf((_, v: unknown) => v !== undefined) @IsBoolean() allowCopy?: boolean;
}
/** `PUT /posts/for-you/preferences` (#10). Ids are checked against the catalogue in the service. */
export class FeedPreferencesDto {
  @IsArray()
  @ArrayMaxSize(MAX_FOR_YOU_INTERESTS)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  interests!: string[];
}
/** One For You measurement event (#11). The post is checked for eligibility in the service. */
class FeedMetricInputDto {
  @IsString() @MaxLength(24) postId!: string;
  @IsIn(FEED_METRIC_EVENTS) type!: FeedMetricEvent;
}
/** `POST /posts/for-you/metrics/events`: at most 50 events, the shared domain cap. */
export class FeedMetricsBatchDto {
  @IsArray()
  @ArrayMaxSize(50)
  @ValidateNested({ each: true })
  @Type(() => FeedMetricInputDto)
  events!: FeedMetricInputDto[];
  @ValidateIf((_, v: unknown) => v !== undefined) @IsBoolean() visit?: boolean;
}
export class FeedMetricsOptOutDto {
  @IsBoolean() optedOut!: boolean;
}
export class FeedMetricsReportDto {
  @Type(() => Number) @IsIn(FEED_METRICS_RANGES) range = 7;
}
export class ForYouDto {
  @ValidateIf((_, v: unknown) => v !== undefined)
  @IsString()
  @MaxLength(256)
  cursor?: string;
}
/** LP-38: `GET /posts/search`. */
export class PostSearchDto {
  @ValidateIf((_, v: unknown) => v !== undefined) @IsString() @MaxLength(80) q?: string;
  @ValidateIf((_, v: unknown) => v !== undefined) @IsIn(POST_SEARCH_TYPES) type?: PostSearchType;
  @ValidateIf((_, v: unknown) => v !== undefined) @IsIn(DIET_TOPICS) diet?: DietTopic;
  @ValidateIf((_, v: unknown) => v !== undefined) @Type(() => Number) @IsInt() @Min(0) @Max(10_000) maxKcal?: number;
  @ValidateIf((_, v: unknown) => v !== undefined) @Type(() => Number) @IsInt() @Min(0) @Max(1_000) minProteinG?: number;
  @ValidateIf((_, v: unknown) => v !== undefined) @IsString() @MaxLength(256) cursor?: string;
}
export class PostListDto {
  @ValidateIf((_, v: unknown) => v !== undefined)
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  today?: string;
  @ValidateIf((_, v: unknown) => v !== undefined)
  @IsMongoId()
  authorId?: string;
  @ValidateIf((_, v: unknown) => v !== undefined)
  @IsString()
  @MaxLength(256)
  cursor?: string;
  @IsIn(['normal', 'friend', 'stranger']) preview:
    | 'normal'
    | 'friend'
    | 'stranger' = 'normal';
}
/** Spec 036: copy a post's Training attachment. A single workout names a plan of the copier's, or a new one. */
export class TrainingCopyDto {
  @IsUUID() requestId!: string;
  @ValidateIf((_, v: unknown) => v !== undefined) @IsMongoId() planId?: string;
  @ValidateIf((_, v: unknown) => v !== undefined) @IsString() @MaxLength(80) planName?: string;
}
export class ImportPostDto {
  /** Empty only for a meal plan of rules alone; the service refuses it otherwise. */
  @IsArray()
  @ArrayMaxSize(MAX_POST_ITEMS)
  @ArrayUnique()
  @Matches(/^\d{1,4}$/, { each: true })
  itemKeys!: string[];
  @IsIn(['skip', 'copy']) duplicatePolicy: 'skip' | 'copy' = 'skip';
  @IsBoolean() saveAsMeal = false;
  /** Spec 042: also make the reader their own copy of a published meal plan. */
  @ValidateIf((_, v: unknown) => v !== undefined) @IsBoolean() savePlan?: boolean;
  @ValidateIf((_, v: unknown) => v !== undefined)
  @IsString()
  @MaxLength(120)
  mealName?: string;
}
export class ReportPostDto {
  @IsIn(REPORT_REASONS) reason!: ReportReason;
}

export class UpdatePostAudienceDto {
  @IsIn(AUDIENCES) audience!: Audience;
}
/** LP-544: a tag by its place in the text. The server checks that the name there is the person's. */
export class CommentTagDto {
  @IsMongoId() userId!: string;
  @IsInt() @Min(0) @Max(1000) start!: number;
  @IsInt() @Min(2) @Max(1000) length!: number;
}
export class AddPostCommentDto {
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  )
  @IsString()
  @Matches(/\S/)
  @MaxLength(1000)
  text!: string;
  @IsUUID() requestId!: string;
  /** The comment this answers. Replies are one level deep. */
  @ValidateIf((_, v: unknown) => v !== undefined) @IsMongoId() parentId?: string;
  /** Spec 031: the id the device chose, so it can show and withdraw the comment before sync. */
  @IsOptional() @IsMongoId() id?: string;
  @IsOptional() @IsArray() @ArrayMaxSize(50) @ValidateNested({ each: true }) @Type(() => CommentTagDto) tags?: CommentTagDto[];
}

/** Spec 045: posts seen on screen or opened, for page insights. */
export class PostViewsDto {
  @IsArray() @ArrayMaxSize(50) @IsMongoId({ each: true }) ids!: string[];
}
