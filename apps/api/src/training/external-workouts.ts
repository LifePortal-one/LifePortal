import { Body, Controller, Delete, Get, Injectable, Post, Query } from '@nestjs/common';
import { InjectModel, Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsInt, IsISO8601, IsOptional, IsString, Matches, Max, MaxLength, Min, ValidateNested } from 'class-validator';
import { Model } from 'mongoose';
import { EXTERNAL_WORKOUT_ACTIVITIES, type ExternalWorkout, type ExternalWorkoutActivity } from '@life-portal/shared-types';
import { RequireModule } from '../access/access.module';
import { CurrentUser } from '../auth/current-user.decorator';
import { baseSchemaOptions } from '../common/mongoose';

/**
 * LP-153: workouts other apps saved to Apple Health (Health Connect later), as the iPhone app
 * reads them. Kept per account, keyed by Health's own id, so a sync is idempotent and a workout
 * deleted in Health is deleted here. Shown in Training beside ours (`mergeExternalWorkouts` decides
 * which are really ours) and counted for "this week" and the week streak, never for ranks,
 * records, levels or badges, never on a portal or in a post (private: no route reads another
 * person's). Disconnecting Health deletes them.
 */
const PROVIDERS = ['appleHealth', 'healthConnect'] as const;
type Provider = (typeof PROVIDERS)[number];

@Schema({ ...baseSchemaOptions, collection: 'training_external_workouts' })
export class ExternalWorkoutRow {
  @Prop({ required: true }) userId!: string;
  @Prop({ type: String, required: true, enum: PROVIDERS }) provider!: Provider;
  /** Health's id for it (`HKWorkout.uuid`). */
  @Prop({ required: true }) healthId!: string;
  @Prop({ type: String, required: true, enum: EXTERNAL_WORKOUT_ACTIVITIES }) activity!: ExternalWorkoutActivity;
  @Prop({ required: true, maxlength: 80 }) sourceName!: string;
  @Prop({ required: true }) startedAt!: Date;
  @Prop({ required: true }) endedAt!: Date;
  /** The phone's calendar day it started on. */
  @Prop({ required: true, match: /^\d{4}-\d{2}-\d{2}$/ }) day!: string;
  @Prop({ required: true, min: 0 }) durationSeconds!: number;
  @Prop({ min: 0 }) energyKcal?: number;
  /** Whole metres. */
  @Prop({ min: 0 }) distanceMeters?: number;
}
export const ExternalWorkoutSchema = SchemaFactory.createForClass(ExternalWorkoutRow);
ExternalWorkoutSchema.index({ userId: 1, provider: 1, healthId: 1 }, { unique: true });
ExternalWorkoutSchema.index({ userId: 1, day: 1 });

class UpsertDto {
  @IsString() @MaxLength(80) healthId!: string;
  @IsIn(EXTERNAL_WORKOUT_ACTIVITIES) activity!: ExternalWorkoutActivity;
  @IsString() @MaxLength(80) sourceName!: string;
  @IsISO8601({ strict: true }) startedAt!: string;
  @IsISO8601({ strict: true }) endedAt!: string;
  @Matches(/^\d{4}-\d{2}-\d{2}$/) day!: string;
  @Type(() => Number) @IsInt() @Min(0) @Max(7 * 86_400) durationSeconds!: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(50_000) energyKcal?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(1_000_000) distanceMeters?: number;
}

export class ExternalWorkoutSyncDto {
  @IsIn(PROVIDERS) provider!: Provider;
  @IsArray() @ArrayMaxSize(500) @ValidateNested({ each: true }) @Type(() => UpsertDto) upserts!: UpsertDto[];
  @IsArray() @ArrayMaxSize(500) @IsString({ each: true }) @MaxLength(80, { each: true }) deletes!: string[];
}

const toDto = (row: ExternalWorkoutRow & { _id: unknown }): ExternalWorkout => ({
  id: String(row._id),
  provider: row.provider,
  activity: row.activity,
  sourceName: row.sourceName,
  startedAt: row.startedAt.toISOString(),
  endedAt: row.endedAt.toISOString(),
  day: row.day,
  durationSeconds: row.durationSeconds,
  ...(row.energyKcal != null ? { energyKcal: row.energyKcal } : {}),
  ...(row.distanceMeters != null ? { distanceMeters: row.distanceMeters } : {}),
});

@Injectable()
export class ExternalWorkoutsService {
  constructor(@InjectModel(ExternalWorkoutRow.name) private readonly rows: Model<ExternalWorkoutRow>) {}

  async sync(userId: string, dto: ExternalWorkoutSyncDto): Promise<{ saved: number; deleted: number }> {
    const valid = dto.upserts.filter(({ startedAt, endedAt }) => Date.parse(endedAt) >= Date.parse(startedAt));
    // LP-379: the first sync sends months of them: one write, in the order they came.
    if (valid.length)
      await this.rows.bulkWrite(
        valid.map(({ healthId, startedAt, endedAt, ...rest }) => ({
          updateOne: {
            filter: { userId, provider: dto.provider, healthId },
            update: { $set: { ...rest, startedAt: new Date(startedAt), endedAt: new Date(endedAt) } },
            upsert: true,
          },
        })),
      );
    const saved = valid.length;
    const { deletedCount } = dto.deletes.length
      ? await this.rows.deleteMany({ userId, provider: dto.provider, healthId: { $in: dto.deletes } })
      : { deletedCount: 0 };
    return { saved, deleted: deletedCount };
  }

  /** The person's own, between two days (inclusive), newest first. */
  async list(userId: string, from: string, to: string): Promise<ExternalWorkout[]> {
    const rows = await this.rows.find({ userId, day: { $gte: from, $lte: to } }).sort({ startedAt: -1 }).limit(500).lean<(ExternalWorkoutRow & { _id: unknown })[]>();
    return rows.map(toDto);
  }

  /** Disconnecting Health. */
  async removeAll(userId: string, provider: Provider): Promise<number> {
    const { deletedCount } = await this.rows.deleteMany({ userId, provider });
    return deletedCount;
  }
}

/** LP-153. Closed to pages (no `@ForPages`): a page has no workouts. */
@RequireModule('training')
@Controller('training/external-workouts')
export class ExternalWorkoutsController {
  constructor(private readonly workouts: ExternalWorkoutsService) {}

  @Get()
  list(@CurrentUser('userId') userId: string, @Query('from') from: string, @Query('to') to: string) {
    const day = /^\d{4}-\d{2}-\d{2}$/;
    const today = new Date().toISOString().slice(0, 10);
    return this.workouts.list(userId, day.test(from ?? '') ? from : '0000-01-01', day.test(to ?? '') ? to : today);
  }

  @Post('sync')
  sync(@CurrentUser('userId') userId: string, @Body() dto: ExternalWorkoutSyncDto) {
    return this.workouts.sync(userId, dto);
  }

  @Delete()
  async remove(@CurrentUser('userId') userId: string, @Query('provider') provider?: string) {
    return { deleted: await this.workouts.removeAll(userId, provider === 'healthConnect' ? 'healthConnect' : 'appleHealth') };
  }
}
