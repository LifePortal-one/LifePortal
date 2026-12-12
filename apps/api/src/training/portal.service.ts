import { pausesOf } from './sessions.service';
import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import type { PortalTraining } from '@life-portal/shared-types';
import { RECORD_LABELS, addDays, formatRecordValue, portalTrainingWeek, sessionDurationSeconds, type TrainingStreak } from '@life-portal/shared-domain';
import { CatalogueService } from './catalogue.service';
import { TrainingLevelService } from './level.service';
import { TrainingProfileService } from './profile.service';
import { TrainingRankService } from './rank.service';
import { TrainingSummaryService } from './summary.service';
import { SessionsService } from './sessions.service';
import { WorkoutExercise, WorkoutSession , NOT_IMPORTED } from './training.schemas';

const RECORD_DAYS = 60;
const RECENT_WORKOUTS = 20;

/**
 * Spec 046: Training on a portal, part by part behind the owner's own switches (workouts,
 * records, level, ranks). The caller checks the module's audience. Body weight never appears:
 * records that depend on a weigh-in are left out, and ranks are shown as their tier only.
 */
@Injectable()
export class TrainingPortalService {
  constructor(
    @InjectModel(WorkoutSession.name) private readonly sessions: Model<WorkoutSession>,
    @InjectModel(WorkoutExercise.name) private readonly workoutExercises: Model<WorkoutExercise>,
    private readonly profiles: TrainingProfileService,
    private readonly summary: TrainingSummaryService,
    private readonly levels: TrainingLevelService,
    private readonly ranks: TrainingRankService,
    private readonly catalogue: CatalogueService,
    private readonly history: SessionsService,
  ) {}

  /** Which parts the owner shares, for Home's card on the portal. */
  async shares(userId: string): Promise<{ workouts: boolean; records: boolean }> {
    const profile = await this.profiles.read(userId);
    return { workouts: profile.shareWorkouts, records: profile.shareRecords };
  }

  /** Every sharing switch, to tell whether a kept public portal still shows what is shared (LP-375). */
  async sharing(userId: string): Promise<string> {
    const { shareWorkouts, shareRecords, shareLevel, shareRanks } = await this.profiles.read(userId);
    return JSON.stringify([shareWorkouts, shareRecords, shareLevel, shareRanks]);
  }

  /** Spec 057: finished workouts per day from `from` to `to` (a challenge counts them). */
  async workoutsPerDay(userIds: string[], from: string, to: string): Promise<Map<string, Map<string, number>>> {
    const rows = await this.sessions
      .find({ userId: { $in: userIds }, status: 'finished', day: { $gte: from, $lte: to }, ...NOT_IMPORTED })
      .select('userId day')
      .lean<{ userId: string; day: string }[]>();
    const out = new Map<string, Map<string, number>>();
    for (const row of rows) {
      const days = out.get(row.userId) ?? new Map<string, number>();
      out.set(row.userId, days.set(row.day, (days.get(row.day) ?? 0) + 1));
    }
    return out;
  }

  /** LP-143: weeks in a row with a workout (ours or another app's), for the phone's widget. */
  async weekStreak(userId: string, today: string): Promise<number> {
    return (await this.streak(userId, today)).weeks;
  }

  /**
   * LP-273: the training streak, weeks and days trained in it: the person's own figure, so a visitor
   * reads the same one, workouts imported from a previous app included (LP-291, owner 2026-12-12).
   */
  async streak(userId: string, today: string): Promise<TrainingStreak> {
    const { weeks, days } = await this.summary.ownStreak(userId, today);
    return { weeks, days };
  }

  async portal(userId: string, today: string): Promise<PortalTraining | undefined> {
    const profile = await this.profiles.read(userId);
    if (!profile.shareWorkouts && !profile.shareRecords && !profile.shareLevel && !profile.shareRanks) return undefined;
    const out: PortalTraining = { weightUnit: profile.weightUnit };
    if (profile.shareWorkouts) {
      const rows = (await this.summary.workouts(userId, today)).filter((row) => row.status === 'finished' && row.day <= today && !row.imported);
      const timed = rows.map((row) => ({
        day: row.day,
        name: row.plan?.workoutName ?? 'Workout',
        durationSeconds: sessionDurationSeconds({ startedAt: row.startedAt.toISOString(), endedAt: row.endedAt?.toISOString(), pauses: pausesOf(row) }),
      }));
      const [week, history, streak] = await Promise.all([
        this.summary.summary(userId, today, { withoutImports: true }),
        this.history.recentOwn(userId, RECENT_WORKOUTS),
        this.streak(userId, today),
      ]);
      out.workouts = {
        thisWeek: week.workoutsThisWeek,
        minutesThisWeek: Math.round(week.secondsThisWeek / 60),
        streakWeeks: streak.weeks,
        streakDays: streak.days,
        days: portalTrainingWeek(today, timed),
        // As History lists them: finished only, no ids (nothing on a portal opens a workout yet),
        // and never the workout's photo (LP-116): that is the person's own, shared only by posting.
        // Never a workout imported from another app either (LP-307, spec 060 FR-007).
        recent: history
          .map(({ id: _id, startedAt: _start, endedAt: _end, photo: _photo, importedFrom: _from, ...row }) => row),
        summary: {
          workoutsThisWeek: week.workoutsThisWeek,
          secondsThisWeek: week.secondsThisWeek,
          weightUnit: week.weightUnit,
          ...(week.daysSinceLast !== undefined ? { daysSinceLast: week.daysSinceLast } : {}),
          ...(profile.shareRecords && week.latestRecord && !week.latestRecord.bodyWeightDay ? { latestRecord: week.latestRecord } : {}),
        },
      };
    }
    if (profile.shareRecords) {
      const since = addDays(today, -(RECORD_DAYS - 1));
      // Never a record set in a workout imported from another app (LP-311, spec 060 FR-007).
      const recent = (await this.summary.workouts(userId, today)).filter((row) => row.day >= since && row.day <= today && !row.imported);
      const exercises = recent.length
        ? await this.workoutExercises.find({ userId, sessionId: { $in: recent.map((row) => String(row._id)) } }).select('exerciseId snapshot').lean()
        : [];
      const records = await this.summary.recentRecords(userId, exercises as never, since, today, new Set(recent.map((row) => String(row._id))));
      const seen = new Set<string>();
      out.records = records
        // Never a record that rests on a weigh-in: that would show body weight.
        .filter((record) => !record.bodyWeightDay)
        .filter((record) => (seen.has(record.setId) ? false : !!seen.add(record.setId)))
        .slice(0, 5)
        .map((record) => ({ exerciseName: record.exerciseName, label: RECORD_LABELS[record.kind], value: formatRecordValue(record, profile.weightUnit), day: record.day }));
    }
    if (profile.shareLevel) {
      const level = await this.levels.level(userId, today).catch(() => undefined);
      if (level) out.level = { level: level.level, xpIntoLevel: level.xpIntoLevel, xpForLevel: level.xpForLevel };
    }
    if (profile.shareRanks) {
      const badges = await this.ranks.badges(userId, today).catch(() => []);
      if (badges.length) {
        const names = new Map((await this.catalogue.publishable(userId, badges.map((badge) => badge.exerciseId))).map((row) => [String(row._id), row.name]));
        out.ranks = badges
          .map((badge) => ({ exerciseName: names.get(badge.exerciseId) ?? 'Exercise', tier: badge.tier, division: badge.division, current: badge.status === 'ranked' }))
          .slice(0, 12);
      }
    }
    return out;
  }
}
