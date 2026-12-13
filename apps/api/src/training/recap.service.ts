import { Injectable } from '@nestjs/common';
import type { FinishedWorkout, WorkoutRecap } from '@life-portal/shared-types';
import { workoutRecap, type RankBeforeAfter } from '@life-portal/shared-domain';
import { AccessService } from '../access/access.module';
import { readingOnce } from '../common/request-memo';
import { TrainingLevelService } from './level.service';
import { PlanDayUpdateService } from './plan-day-update.service';
import { TrainingRankService } from './rank.service';
import { SessionsService } from './sessions.service';

/**
 * Issue #25: a finished workout's recap, recomputed on every read as of that workout (never
 * stored). Records are the marks on its sets; strength ranks and the training level are worked
 * out by their own engines without and with it, and only when those features are on. An open
 * workout gets its numbers only: nothing is earned until it is finished.
 */
@Injectable()
export class TrainingRecapService {
  constructor(
    private readonly sessions: SessionsService,
    private readonly levels: TrainingLevelService,
    private readonly ranks: TrainingRankService,
    private readonly access: AccessService,
    private readonly planUpdates: PlanDayUpdateService,
  ) {}

  /**
   * LP-403: finishes a workout and answers with what the app shows next, the recap and what the
   * workout would change in its plan, read once for all three. Nothing after the save may make it
   * fail: a part that does is left out, and the app asks that part's own route.
   */
  async finish(userId: string, id: string, at: 'now' | 'lastSet' | undefined, nowMs: number, endedAt?: string): Promise<FinishedWorkout> {
    const closed = await this.sessions.close(userId, id, at, nowMs, endedAt);
    return readingOnce(async () => {
      // First, so that the exercises it needs are read together with the workout's own.
      await this.planUpdates.prefetch(userId, closed.session, closed.rows.exercises.map((row) => row.exerciseId)).catch(() => undefined);
      const detail = await this.sessions.closed(userId, closed, nowMs);
      const [recap, planUpdate] = await Promise.all([
        this.recap(userId, id).catch(() => undefined),
        this.planUpdates.preview(userId, id).catch(() => undefined),
      ]);
      return { ...detail, ...(recap ? { recap } : {}), ...(planUpdate ? { planUpdate } : {}) };
    });
  }

  async recap(userId: string, id: string): Promise<WorkoutRecap> {
    const { detail: session, progress } = await this.sessions.forRecap(userId, id);
    if (session.status !== 'finished') return workoutRecap({ session });
    const at = { id: session.id, day: session.day, startedAt: new Date(session.startedAt) };
    const { access } = await this.access.forUser(userId);

    const exerciseIds = [...new Set(session.exercises.filter((exercise) => exercise.sets.some((set) => set.type !== 'warmup')).map((exercise) => exercise.exerciseId))];
    const [levels, ranks] = await Promise.all([
      access.trainingLevels ? this.levels.aroundSession(userId, at) : undefined,
      access.trainingRanks
        ? this.ranks.aroundSession(userId, exerciseIds, at, progress).then((rows) =>
            rows.flatMap((row, index): RankBeforeAfter[] =>
              row ? [{ exerciseId: exerciseIds[index], name: nameOf(session.exercises, exerciseIds[index]) ?? row.name, before: row.before, after: row.after }] : [],
            ),
          )
        : undefined,
    ]);
    return workoutRecap({ session, ...(levels ? { levels } : {}), ...(ranks ? { ranks } : {}) });
  }
}

/** The name the exercise had in this workout (its snapshot), as everywhere else in the workout. */
function nameOf(exercises: { exerciseId: string; snapshot: { name: string } }[], exerciseId: string): string | undefined {
  return exercises.find((exercise) => exercise.exerciseId === exerciseId)?.snapshot.name;
}
