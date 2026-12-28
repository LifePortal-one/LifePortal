import { copyOf, perRequest } from '../common/request-memo';
import { Injectable, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import type { RankStandards, TrainingProfile as TrainingProfileDto, WeightUnit } from '@life-portal/shared-types';
import { NutritionService } from '../nutrition/nutrition.service';
import { TrainingProfile } from './training.schemas';

const DEFAULTS: Pick<TrainingProfileDto, 'weightUnit' | 'defaultRestSeconds'> = { weightUnit: 'kg', defaultRestSeconds: 90 };

/** LP-530: the plan switched to; `workoutId` (LP-556) when a ready-made plan's next workout was chosen. */
export type PlanChoice = NonNullable<TrainingProfile['planChoice']>;

/**
 * Training preferences, one row per user, made by the first change; until then, the defaults.
 *
 * Upserts seed only the defaults the caller did not send: a field in both `$set` and
 * `$setOnInsert` makes Mongo reject the whole update (CLAUDE.md).
 */
@Injectable()
export class TrainingProfileService {
  constructor(
    @InjectModel(TrainingProfile.name) private readonly profiles: Model<TrainingProfile>,
    @Optional() private readonly nutrition?: NutritionService,
  ) {}

  /** The profile without creating a row, for reads elsewhere (the Home card). */
  async read(userId: string): Promise<TrainingProfileDto> {
    // LP-325: one read per GET request, a copy for each caller.
    return copyOf(toDto(await this.row(userId)));
  }

  private row(userId: string) {
    return perRequest(`training-profile:${userId}`, async () => this.profiles.findOne({ userId }).lean());
  }

  /** LP-521: the last day a next workout was chosen in one of their plans; from the read Home makes anyway. */
  async planChosenDay(userId: string): Promise<string | undefined> {
    return (await this.row(userId))?.planChosenDay;
  }

  /** LP-530: the last plan switched to with "Use this plan". */
  async planChoice(userId: string): Promise<PlanChoice | undefined> {
    return (await this.row(userId))?.planChoice;
  }

  async choosePlan(userId: string, choice: PlanChoice): Promise<void> {
    await this.profiles.updateOne({ userId }, { $set: { planChoice: choice }, $setOnInsert: { userId, ...DEFAULTS } }, { upsert: true });
  }

  async markPlanChosen(userId: string, day: string): Promise<void> {
    await this.profiles.updateOne({ userId }, { $set: { planChosenDay: day }, $setOnInsert: { userId, ...DEFAULTS } }, { upsert: true });
  }

  /** LP-377: a plain read; the row is made by the first change. */
  async get(userId: string): Promise<TrainingProfileDto> {
    return this.withFigure(userId, await this.read(userId));
  }

  async update(userId: string, patch: Partial<TrainingProfileDto>): Promise<TrainingProfileDto> {
    return this.withFigure(userId, await this.upsert(userId, patch));
  }

  /** LP-531: whose body the exercise pictures show, from the sex in their Food profile. Read, never stored here. */
  private async withFigure(userId: string, profile: TrainingProfileDto): Promise<TrainingProfileDto> {
    const figure = await this.nutrition?.sexOf(userId);
    return figure ? { ...profile, figure } : profile;
  }

  private async upsert(
    userId: string,
    patch: Partial<TrainingProfileDto>,
  ): Promise<TrainingProfileDto> {
    const set: Partial<TrainingProfileDto> = {};
    if (patch.weightUnit !== undefined) set.weightUnit = patch.weightUnit;
    if (patch.defaultRestSeconds !== undefined) set.defaultRestSeconds = patch.defaultRestSeconds;
    if (patch.rankStandards !== undefined) set.rankStandards = patch.rankStandards;
    for (const key of ['shareWorkouts', 'shareRecords', 'shareLevel', 'shareRanks'] as const) if (patch[key] !== undefined) set[key] = patch[key];
    const onInsert: Record<string, unknown> = { userId };
    for (const [key, value] of Object.entries(DEFAULTS) as [string, unknown][]) {
      if (!(key in set)) onInsert[key] = value;
    }
    const row = await this.profiles
      .findOneAndUpdate(
        { userId },
        { ...(Object.keys(set).length ? { $set: set } : {}), $setOnInsert: onInsert },
        { upsert: true, new: true, runValidators: true },
      )
      .lean();
    return toDto(row);
  }
}

function toDto(
  row: { weightUnit?: string; defaultRestSeconds?: number; rankStandards?: string; shareWorkouts?: boolean; shareRecords?: boolean; shareLevel?: boolean; shareRanks?: boolean } | null,
): TrainingProfileDto {
  return {
    weightUnit: (row?.weightUnit ?? DEFAULTS.weightUnit) as WeightUnit,
    defaultRestSeconds: row?.defaultRestSeconds ?? DEFAULTS.defaultRestSeconds,
    ...(row?.rankStandards ? { rankStandards: row.rankStandards as RankStandards } : {}),
    shareWorkouts: row?.shareWorkouts === true,
    shareRecords: row?.shareRecords === true,
    shareLevel: row?.shareLevel === true,
    shareRanks: row?.shareRanks === true,
  };
}
