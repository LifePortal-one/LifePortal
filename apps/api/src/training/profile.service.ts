import { copyOf, perRequest } from '../common/request-memo';
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import type { RankStandards, TrainingProfile as TrainingProfileDto, WeightUnit } from '@life-portal/shared-types';
import { TrainingProfile } from './training.schemas';

const DEFAULTS: Pick<TrainingProfileDto, 'weightUnit' | 'defaultRestSeconds'> = { weightUnit: 'kg', defaultRestSeconds: 90 };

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
  async planChoice(userId: string): Promise<{ planId: string; day: string; at: Date } | undefined> {
    return (await this.row(userId))?.planChoice;
  }

  async choosePlan(userId: string, choice: { planId: string; day: string; at: Date }): Promise<void> {
    await this.profiles.updateOne({ userId }, { $set: { planChoice: choice }, $setOnInsert: { userId, ...DEFAULTS } }, { upsert: true });
  }

  async markPlanChosen(userId: string, day: string): Promise<void> {
    await this.profiles.updateOne({ userId }, { $set: { planChosenDay: day }, $setOnInsert: { userId, ...DEFAULTS } }, { upsert: true });
  }

  /** LP-377: a plain read; the row is made by the first change. */
  get(userId: string): Promise<TrainingProfileDto> {
    return this.read(userId);
  }

  update(userId: string, patch: Partial<TrainingProfileDto>): Promise<TrainingProfileDto> {
    return this.upsert(userId, patch);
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
