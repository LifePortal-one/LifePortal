import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import type { ExerciseRankBadge, ExerciseRankView, Measure, RankStandards, SetType } from '@life-portal/shared-types';
import {
  bestStrength,
  bodyWeightOn,
  exerciseRank,
  freezeStandard,
  tournamentStandard,
  type FrozenStandard,
  type RankSet,
  type StrengthBest,
} from '@life-portal/shared-domain';
import { AccessService } from '../access/access.module';
import { NutritionService } from '../nutrition/nutrition.service';
import { CatalogueService } from './catalogue.service';
import { TrainingProfileService } from './profile.service';
import type { SharedProgress } from './progress.service';
import type { SetRow } from './set-row';
import { WorkoutExercise, WorkoutSession, WorkoutSet , NOT_IMPORTED } from './training.schemas';

type SessionRow = Pick<WorkoutSession, 'day' | 'startedAt'> & { _id: unknown };
type ExerciseRow = Pick<WorkoutExercise, 'machineId'> & { _id: unknown; snapshot?: { measure?: string } };

/** LP-441: the driver's first answer is 101 rows; with this a long history is one round trip. */
const READ_BATCH = 1000;

/** The loaded sets that counted by the end of this workout, as the domain reads them. */
function setsBy(own: SharedProgress, until: { day: string; startedAt: Date }, weighIns: Parameters<typeof bodyWeightOn>[0]): RankSet[] {
  return own.sets.flatMap((set): RankSet[] => {
    const done = own.sessions.get(set.sessionId);
    if (!done?.counts || done.day > until.day || (done.day === until.day && done.startedAt.getTime() > until.startedAt.getTime())) return [];
    return [
      {
        id: set.id,
        sessionId: set.sessionId,
        day: set.day,
        type: set.type,
        reps: set.reps,
        weightGrams: set.weightGrams,
        assistGrams: set.assistGrams,
        body: bodyWeightOn(weighIns, set.day),
        machine: own.machines.has(own.rows.get(set.id)?.workoutExerciseId ?? ''),
      },
    ];
  });
}

/**
 * Strength ranks (issue #5b), behind `trainingRanks`. Every read recomputes the rank from the
 * caller's own finished sets of one exercise, their weigh-ins (from Nutrition) and their chosen
 * standards; the arithmetic is `exerciseRank` in the domain lib. Nothing is stored, so an edited
 * or deleted set, or a corrected weigh-in, is reflected at once, and no other member's data is
 * ever read.
 */
@Injectable()
export class TrainingRankService {
  constructor(
    @InjectModel(WorkoutSession.name) private readonly sessions: Model<WorkoutSession>,
    @InjectModel(WorkoutExercise.name) private readonly workoutExercises: Model<WorkoutExercise>,
    @InjectModel(WorkoutSet.name) private readonly sets: Model<WorkoutSet>,
    private readonly catalogue: CatalogueService,
    private readonly nutrition: NutritionService,
    private readonly profiles: TrainingProfileService,
    private readonly access: AccessService,
  ) {}

  async rank(userId: string, exerciseId: string, today: string): Promise<ExerciseRankView> {
    await this.access.require(userId, 'trainingRanks');
    const exercise = await this.catalogue.readable(userId, exerciseId, { includeArchived: true });
    const measure = exercise.measure as Measure;
    const [profile, sets] = await Promise.all([this.profiles.read(userId), this.load(userId, exerciseId, measure, today)]);
    return exerciseRank({
      exerciseId,
      // A private exercise never has a benchmark, whatever it is called.
      seedKey: exercise.userId ? undefined : exercise.seedKey,
      measure,
      standards: profile.rankStandards,
      sets,
      today,
    });
  }

  /**
   * Every exercise the caller holds (`ranked`) or has held (`inactive`, with the highest ever) a
   * rank on, for marking exercises in a list. The same arithmetic as `rank()`, over all of the
   * caller's own sets read once; nothing is stored. Empty until standards are chosen.
   */
  async badges(userId: string, today: string): Promise<ExerciseRankBadge[]> {
    await this.access.require(userId, 'trainingRanks');
    const profile = await this.profiles.read(userId);
    if (!profile.rankStandards) return [];
    const [rows, workoutExercises] = await Promise.all([
      this.sets
        .find({ userId })
        .select('sessionId workoutExerciseId exerciseId type reps weightGrams assistGrams')
        .batchSize(READ_BATCH)
        .lean<SetRow[]>(),
      this.workoutExercises.find({ userId }).select('_id machineId snapshot.measure').batchSize(READ_BATCH).lean<ExerciseRow[]>(),
    ]);
    if (!rows.length) return [];
    // A private exercise never has a benchmark, so only shared catalogue rows can be ranked.
    const exercises = (await this.catalogue.rankable(userId, [...new Set(rows.map((row) => row.exerciseId))])).filter(
      (exercise) => !exercise.userId && exercise.seedKey,
    );
    if (!exercises.length) return [];
    const sessionRows = await this.sessions
      .find({ userId, status: 'finished', day: { $lte: today }, ...NOT_IMPORTED })
      .select('day startedAt')
      .lean<SessionRow[]>();
    if (!sessionRows.length) return [];
    const sessions = new Map(sessionRows.map((row) => [String(row._id), row]));
    const byId = new Map(workoutExercises.map((row) => [String(row._id), row]));
    const weighIns = await this.nutrition.weighInsUpTo(userId, today);
    const setsOf = new Map<string, SetRow[]>();
    for (const row of rows) {
      const own = setsOf.get(row.exerciseId);
      if (own) own.push(row);
      else setsOf.set(row.exerciseId, [row]);
    }
    return exercises.flatMap((exercise) => {
      const exerciseId = String(exercise._id);
      const measure = exercise.measure as Measure;
      const sets = (setsOf.get(exerciseId) ?? []).flatMap((row) => this.rankSet(row, sessions, byId, measure, weighIns));
      const view = exerciseRank({ exerciseId, seedKey: exercise.seedKey, measure, standards: profile.rankStandards, sets, today });
      const position = view.status === 'ranked' ? view.current : view.status === 'inactive' ? view.highest : undefined;
      if (!position || view.status === 'unranked') return [];
      return [{ exerciseId, status: view.status, tier: position.tier, division: position.division }];
    });
  }

  /**
   * For tournaments (#12): a member's rank on a catalogue exercise under the given standards (their
   * competition category), counting only sets logged before `savedBefore` when given, so a set
   * saved after a lock or a deadline never changes what was frozen. No feature check: the caller
   * has already decided this member may be ranked here. Also returns the exercise's name.
   */
  async rankFor(
    userId: string,
    exerciseId: string,
    today: string,
    standards: RankStandards,
    savedBefore?: Date,
  ): Promise<{ view: ExerciseRankView; name: string; seedKey?: string }> {
    const exercise = await this.catalogue.readable(userId, exerciseId, { includeArchived: true });
    const measure = exercise.measure as Measure;
    const seedKey = exercise.userId ? undefined : exercise.seedKey;
    const sets = await this.load(userId, exerciseId, measure, today, savedBefore);
    return { view: exerciseRank({ exerciseId, seedKey, measure, standards, sets, today }), name: exercise.name, seedKey };
  }

  /**
   * For tournament scoring (#12): the best valid strength score (no work-capacity bonus) among a
   * member's sets dated `from`–`to` and saved before `savedBefore`, under the standard frozen at
   * the lock (`locked`: its copy, or for older entries its version name, or today's when that
   * version no longer exists: `changed`). Returns the copy it scored under, which the lock stores.
   * Sets are read under the frozen standard's measure. No feature check, as for `rankFor`.
   */
  async strengthBest(
    userId: string,
    exerciseId: string,
    standards: RankStandards,
    window: { from: string; to: string },
    savedBefore: Date,
    locked: string | FrozenStandard | undefined,
    today: string,
  ): Promise<{ best?: StrengthBest; version?: string; standard?: FrozenStandard; changed: boolean }> {
    const exercise = await this.catalogue.readable(userId, exerciseId, { includeArchived: true });
    const measure = exercise.measure as Measure;
    const scoring = tournamentStandard(exercise.userId ? undefined : exercise.seedKey, measure, locked, today);
    if (!scoring) return { changed: false };
    const sets = await this.load(userId, exerciseId, scoring.standard.measure, window.to, savedBefore);
    const best = bestStrength(scoring.standard, standards, sets, window.from, window.to);
    return {
      ...(best ? { best } : {}),
      version: scoring.version,
      standard: freezeStandard(scoring.version, scoring.standard),
      changed: scoring.changed,
    };
  }

  /**
   * Issue #25: its exercises' ranks as of a finished workout, without and with that workout's sets,
   * in the order asked. Only sessions done by then count (a later workout on the same day is left
   * out), and the benchmark is the one that applied on that day. LP-374: the sets come from the
   * `progress` the workout itself was read with. No feature check: the recap has done it.
   */
  async aroundSession(
    userId: string,
    exerciseIds: string[],
    session: { id: string; day: string; startedAt: Date },
    progress: ReadonlyMap<string, SharedProgress>,
  ): Promise<({ before: ExerciseRankView; after: ExerciseRankView; name: string } | undefined)[]> {
    if (!exerciseIds.length) return [];
    const [catalogue, profile, weighIns] = await Promise.all([
      this.catalogue.readableMany(userId, exerciseIds),
      this.profiles.read(userId),
      this.nutrition.weighInsUpTo(userId, session.day),
    ]);
    return Promise.all(
      exerciseIds.map(async (exerciseId) => {
        const exercise = catalogue.get(exerciseId);
        return exercise && this.aroundOne(userId, exercise, session, profile.rankStandards, weighIns, progress.get(`${exerciseId}:${exercise.measure}`));
      }),
    );
  }

  private async aroundOne(
    userId: string,
    exercise: Awaited<ReturnType<CatalogueService['readable']>>,
    session: { id: string; day: string; startedAt: Date },
    standards: RankStandards | undefined,
    weighIns: Parameters<typeof bodyWeightOn>[0],
    own: SharedProgress | undefined,
  ) {
    const exerciseId = String(exercise._id);
    const measure = exercise.measure as Measure;
    const seedKey = exercise.userId ? undefined : exercise.seedKey;
    // The catalogue's measure changed since this workout: its sets were not loaded under it.
    const sets = own ? setsBy(own, session, weighIns) : await this.load(userId, exerciseId, measure, session.day, undefined, session);
    const input = { exerciseId, seedKey, measure, standards, today: session.day };
    return {
      before: exerciseRank({ ...input, sets: sets.filter((set) => set.sessionId !== session.id) }),
      after: exerciseRank({ ...input, sets }),
      name: exercise.name,
    };
  }

  /** The caller's sets of one exercise under its current measure, in finished sessions up to today. */
  private async load(
    userId: string,
    exerciseId: string,
    measure: Measure,
    today: string,
    savedBefore?: Date,
    /** Issue #25: leave out workouts started after this one on its day. */
    until?: { day: string; startedAt: Date },
  ): Promise<RankSet[]> {
    const [rows, exercises] = await Promise.all([
      this.sets.find({ userId, exerciseId, ...(savedBefore ? { loggedAt: { $lt: savedBefore } } : {}) }).lean<SetRow[]>(),
      this.workoutExercises.find({ userId, exerciseId }).select('_id machineId snapshot.measure').lean<ExerciseRow[]>(),
    ]);
    if (!rows.length) return [];
    const byId = new Map(exercises.map((row) => [String(row._id), row]));
    const sessionRows = await this.sessions
      .find({ userId, status: 'finished', day: { $lte: today }, ...NOT_IMPORTED, _id: { $in: [...new Set(rows.map((row) => row.sessionId))] } })
      .select('day startedAt')
      .lean<SessionRow[]>();
    const sessions = new Map(
      sessionRows
        .filter((row) => !until || row.day !== until.day || row.startedAt.getTime() <= until.startedAt.getTime())
        .map((row) => [String(row._id), row]),
    );
    const weighIns = sessionRows.length ? await this.nutrition.weighInsUpTo(userId, today) : [];
    return rows.flatMap((row) => this.rankSet(row, sessions, byId, measure, weighIns));
  }

  /** A stored set as the domain reads it; none when its session does not count or its measure differs. */
  private rankSet(
    row: SetRow,
    sessions: Map<string, SessionRow>,
    workoutExercises: Map<string, ExerciseRow>,
    measure: Measure,
    weighIns: Parameters<typeof bodyWeightOn>[0],
  ): RankSet[] {
    const session = sessions.get(row.sessionId);
    const workoutExercise = workoutExercises.get(row.workoutExerciseId);
    if (!session || workoutExercise?.snapshot?.measure !== measure) return [];
    return [
      {
        id: String(row._id),
        sessionId: row.sessionId,
        day: session.day,
        type: row.type as SetType,
        reps: row.reps,
        weightGrams: row.weightGrams,
        assistGrams: row.assistGrams,
        body: bodyWeightOn(weighIns, session.day),
        machine: !!workoutExercise.machineId,
      },
    ];
  }
}
