import { alreadyAsked, perRequest } from '../common/request-memo';
import { BadRequestException, Injectable, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import type {
  ExerciseHistory,
  ExerciseHistorySession,
  ExerciseListItem,
  ExerciseProgressView,
  Measure,
  OneRepMaxEstimate,
  ProgressRange,
  RecordKind,
  SetType,
  WorkoutLift,
} from '@life-portal/shared-types';
import {
  bestOneRepMax,
  bestSetOf,
  bodyWeightOn,
  effectiveLoadGrams,
  personalRecords,
  nextRecord,
  pointsInRange,
  progressMetricsFor,
  progressPoints,
  progressTrend,
  sessionVolumeGrams,
  thinPoints,
  type BodyWeight,
  type ProgressSet,
} from '@life-portal/shared-domain';
import { NutritionService } from '../nutrition/nutrition.service';
import { CatalogueService } from './catalogue.service';
import { TrainingProfileService } from './profile.service';
import { toSet, type SetRow } from './set-row';
import { workoutsByIdKey } from './workout-rows';
import { recordsAsOf } from './kept-records';
import { WorkoutExercise, WorkoutSession, WorkoutSet } from './training.schemas';

type SessionRow = WorkoutSession & { _id: unknown };
type SetLoad = { grams: number; bodyWeightDay: string };
type ExerciseRow = WorkoutExercise & { _id: unknown };

/** History pages: 20 sessions. */
export const HISTORY_PAGE_SIZE = 20;

const NEEDS_BODY_WEIGHT = new Set<Measure>(['bodyweight_reps', 'assisted_reps']);

/** One exercise's sets in the order they were done, ready for the pure progress functions. */
export interface ExerciseProgress {
  measure: Measure;
  /** In done order: session day, session start, the time the set was logged. */
  sets: ProgressSet[];
  byId: Map<string, ProgressSet>;
  rows: Map<string, SetRow>;
  sessions: Map<string, ProgressSession>;
  marks: Map<string, RecordKind[]>;
  /**
   * Sets of this exercise logged under another measure (the catalogue changed how it is logged).
   * They stay in their workouts as logged, and are not counted here.
   */
  otherMeasureSets: number;
  /** The workout exercises logged on a private machine (before #14): a rank marks their sets. */
  machines: Set<string>;
}

/** A workout as progress reads it; `counts`: finished here, not imported, so a rank may use it. */
export interface ProgressSession {
  day: string;
  startedAt: Date;
  counts: boolean;
}

/** LP-379: the driver's first answer is 101 rows; with this a long history is one round trip. */
const READ_BATCH = 1000;

/** What progress reads of a set: its values and what `toSet` returns, not its bookkeeping. */
const SET_FIELDS =
  'sessionId workoutExerciseId exerciseId order type reps weightGrams assistGrams durationSeconds distanceMeters rpe restSeconds loggedAt version';

/** A lift's whole history as it is stored, for `assemble()`. */
interface Gathered {
  workoutExercises: Pick<ExerciseRow, '_id' | 'order' | 'machineId' | 'snapshot'>[];
  rows: SetRow[];
  sessions: Pick<SessionRow, '_id' | 'day' | 'startedAt' | 'status' | 'imported' | 'pauses'>[];
  weighIns: BodyWeight[];
}

/** `ExerciseProgress` as `load()` hands it out: shared with the rest of the request, so read-only. */
export interface SharedProgress {
  readonly measure: Measure;
  readonly sets: readonly Readonly<ProgressSet>[];
  readonly byId: ReadonlyMap<string, Readonly<ProgressSet>>;
  readonly rows: ReadonlyMap<string, Readonly<SetRow>>;
  readonly sessions: ReadonlyMap<string, Readonly<ProgressSession>>;
  readonly marks: ReadonlyMap<string, readonly RecordKind[]>;
  readonly otherMeasureSets: number;
  /** The workout exercises logged on a private machine (before #14): a rank marks their sets. */
  readonly machines: ReadonlySet<string>;
}

/**
 * Progress for spec 020 US3: per-exercise history, records and labelled 1RM estimates. Nothing
 * here is stored (principle 3): every figure is recomputed from `workout_sets` on read, so a
 * corrected or deleted set moves every record at once. Body weight comes from Nutrition's
 * `weighInsUpTo` (principle 4); a set never carries one.
 *
 * Only sets logged under the exercise's current measure count: a shared catalogue row's measure
 * could change in a catalogue version, and past sets keep the measure in their snapshot.
 */
@Injectable()
export class ProgressService {
  constructor(
    @InjectModel(WorkoutSession.name) private readonly sessions: Model<WorkoutSession>,
    @InjectModel(WorkoutExercise.name) private readonly workoutExercises: Model<WorkoutExercise>,
    @InjectModel(WorkoutSet.name) private readonly sets: Model<WorkoutSet>,
    private readonly catalogue: CatalogueService,
    private readonly nutrition: NutritionService,
    @Optional() private readonly profiles?: TrainingProfileService,
  ) {}

  /**
   * Every set of each `(exerciseId, measure)` the caller logged, in done order, with body weight
   * where the measure needs it, and the record marks. A few queries for any number of exercises.
   */
  async load(
    userId: string,
    wanted: { exerciseId: string; measure: Measure }[],
  ): Promise<ReadonlyMap<string, SharedProgress>> {
    if (!wanted.length) return new Map();
    // LP-325: the portal's records, level and ranks ask for the same lifts; one read per GET request.
    const lifts = wanted.map((item) => `${item.exerciseId}:${item.measure}`);
    const key = [...lifts].sort().join(',');
    // LP-397: and some of the lifts a wider read of this request already has are taken from it: the
    // open workout's, after Home's card read every lift of the last two weeks.
    await recordsAsOf();
    const before = await this.readBefore(userId, lifts);
    if (before) return before;
    // LP-372: shared, not copied (the copy was a quarter of the API's CPU): the type is read-only,
    // so a caller that tried to change it would not compile.
    const found = perRequest(`progress:${userId}:${key}`, () => this.read(userId, wanted));
    const reads = await this.readsHere(userId);
    const read = { lifts: new Set(lifts), found };
    reads.push(read);
    // A failed read is not kept: the next caller tries again.
    found.catch(() => reads.splice(reads.indexOf(read), 1));
    return found;
  }

  /** These lifts (`<exerciseId>:<measure>`) from one read this GET request already made, if one has them all. */
  async readBefore(userId: string, lifts: string[]): Promise<ReadonlyMap<string, SharedProgress> | undefined> {
    const covering = (await this.readsHere(userId)).find((read) => lifts.every((lift) => read.lifts.has(lift)));
    if (!covering) return undefined;
    const found = await covering.found;
    return new Map(lifts.flatMap((lift) => (found.has(lift) ? [[lift, found.get(lift)!] as const] : [])));
  }

  private readsHere(userId: string) {
    return perRequest(`progress-reads:${userId}`, async () => [] as { lifts: Set<string>; found: Promise<ReadonlyMap<string, SharedProgress>> }[]);
  }

  private async read(
    userId: string,
    wanted: { exerciseId: string; measure: Measure }[],
  ): Promise<Map<string, ExerciseProgress>> {
    return assemble(wanted, await this.gather(userId, wanted));
  }

  /**
   * LP-403: one lift's history just before a set of it is saved, with the workout the set goes into.
   * What a new set is checked against is in it, and `after()` says what the set changed without
   * reading any of it again. Never shared: a write must see the rows as they are.
   */
  async beforeSet(userId: string, lift: { exerciseId: string; measure: Measure }, sessionId: string) {
    const found = await this.gather(userId, [lift], sessionId);
    return {
      session: found.sessions.find((row) => String(row._id) === sessionId),
      sets: found.rows as readonly SetRow[],
      after: (row: SetRow): WorkoutLift => liftOf(lift, assemble([lift], { ...found, rows: [...found.rows, row] }), sessionId),
    };
  }

  /** A lift as it now stands in one workout: what an answered set changed for the sets around it. */
  async liftIn(userId: string, lift: { exerciseId: string; measure: Measure }, sessionId: string): Promise<WorkoutLift> {
    return liftOf(lift, await this.load(userId, [lift]), sessionId);
  }

  /** The rows `wanted` is worked out from; `sessionId` is read too, even when nothing of it is in them. */
  private async gather(userId: string, wanted: { exerciseId: string; measure: Measure }[], sessionId?: string): Promise<Gathered> {
    const exerciseIds = [...new Set(wanted.map((item) => item.exerciseId))];
    const [workoutExercises, rows] = await Promise.all([
      this.workoutExercises
        .find({ userId, exerciseId: { $in: exerciseIds } })
        .select('_id order snapshot.measure machineId')
        .batchSize(READ_BATCH)
        .lean<ExerciseRow[]>(),
      this.sets.find({ userId, exerciseId: { $in: exerciseIds } }).select(SET_FIELDS).batchSize(READ_BATCH).lean<SetRow[]>(),
    ]);
    const sessionIds = [...new Set([...rows.map((row) => row.sessionId), ...(sessionId ? [sessionId] : [])])];
    // LP-441: the workouts of the last two years are usually here already, for the streak and the week.
    const known = await alreadyAsked<ReadonlyMap<string, SessionRow>>(workoutsByIdKey(userId));
    const missing = known ? sessionIds.filter((id) => !known.has(id)) : sessionIds;
    const sessions = [
      ...(known ? sessionIds.flatMap((id) => known.get(id) ?? []) : []),
      ...(missing.length
        ? await this.sessions
            .find({ userId, _id: { $in: missing } })
            .select(`day startedAt status imported.source${sessionId ? ' pauses' : ''}`)
            .batchSize(READ_BATCH)
            .lean<SessionRow[]>()
        : []),
    ];
    const latestDay = sessions.reduce((max, row) => (row.day > max ? row.day : max), '');
    const weighIns: BodyWeight[] =
      latestDay && wanted.some((item) => NEEDS_BODY_WEIGHT.has(item.measure))
        ? await this.nutrition.weighInsUpTo(userId, latestDay)
        : [];
    return { workoutExercises, rows, sessions, weighIns };
  }

  /**
   * `{effectiveLoad}` for a bodyweight or assisted set with a weigh-in on or before its day, else
   * `{}`: a plain weight × reps set's load is its weight, and without a weigh-in there is none.
   */
  static loadField(progress: SharedProgress | undefined, setId: string): { effectiveLoad?: SetLoad } {
    if (!progress || !NEEDS_BODY_WEIGHT.has(progress.measure)) return {};
    const set = progress.byId.get(setId);
    const load = set && effectiveLoadGrams(progress.measure, set, set.body);
    return load?.bodyWeightDay ? { effectiveLoad: { grams: load.grams, bodyWeightDay: load.bodyWeightDay } } : {};
  }

  /** The best estimate among one session's sets of an exercise. */
  static sessionOneRepMax(progress: SharedProgress | undefined, sessionId: string): OneRepMaxEstimate | undefined {
    if (!progress) return undefined;
    return bestOneRepMax(progress.measure, progress.sets.filter((set) => set.sessionId === sessionId));
  }

  /**
   * One exercise's history: sessions newest first, 20 a page, each with its sets, best set, volume
   * and 1RM estimate; records over every set ever, not just the page.
   */
  async history(userId: string, exerciseId: string, before?: string): Promise<ExerciseHistory> {
    const exercise = await this.catalogue.get(userId, exerciseId);
    const cursor = before ? decodeCursor(before) : undefined;
    const progress = (await this.load(userId, [{ exerciseId: exercise.id, measure: exercise.measure }])).get(
      `${exercise.id}:${exercise.measure}`,
    );
    const allSets = progress?.sets ?? [];
    const measure = exercise.measure;
    const { best } = personalRecords(measure, allSets);

    const bySession = new Map<string, { day: string; startedAt: Date; sessionId: string; sets: ProgressSet[] }>();
    for (const set of allSets) {
      const meta = progress?.sessions.get(set.sessionId);
      if (!meta) continue;
      const group = bySession.get(set.sessionId) ?? { ...meta, sessionId: set.sessionId, sets: [] };
      group.sets.push(set);
      bySession.set(set.sessionId, group);
    }
    const ordered = [...bySession.values()]
      .sort((a, b) => b.day.localeCompare(a.day) || b.startedAt.getTime() - a.startedAt.getTime() || b.sessionId.localeCompare(a.sessionId))
      .filter((item) => !cursor || isBefore(item, cursor));
    const page = ordered.slice(0, HISTORY_PAGE_SIZE);
    const sessions: ExerciseHistorySession[] = page.map((group) => ({
      sessionId: group.sessionId,
      day: group.day,
      sets: group.sets.flatMap((set) => {
        const row = progress?.rows.get(set.id);
        return row
          ? [{ ...toSet(row), records: [...(progress?.marks.get(set.id) ?? [])], ...ProgressService.loadField(progress, set.id) }]
          : [];
      }),
      bestSetId: bestSetOf(measure, group.sets),
      volumeGrams: sessionVolumeGrams(measure, group.sets),
      oneRepMax: bestOneRepMax(measure, group.sets),
    }));
    const last = page[page.length - 1];
    return {
      exercise: listItem(exercise),
      sessions,
      records: best,
      nextCursor:
        ordered.length > HISTORY_PAGE_SIZE && last
          ? encodeCursor({ day: last.day, startedAt: last.startedAt.toISOString(), sessionId: last.sessionId })
          : undefined,
    };
  }

  /**
   * The statistics view (issue #6): one point per session in `range` up to `today`, thinned to
   * at most 200, a 4-week trend of the primary metric, the next record to aim for, and records
   * over every set ever. Derived on read, like everything here.
   */
  async progressView(userId: string, exerciseId: string, range: ProgressRange, today: string): Promise<ExerciseProgressView> {
    const exercise = await this.catalogue.get(userId, exerciseId);
    const measure = exercise.measure;
    const [loaded, profile] = await Promise.all([
      this.load(userId, [{ exerciseId: exercise.id, measure }]),
      this.profiles?.read(userId),
    ]);
    const own = loaded.get(`${exercise.id}:${measure}`);
    const sets = (own?.sets ?? []).filter((set) => set.day <= today);
    const all = progressPoints(measure, sets);
    const inRange = pointsInRange(all, range, today);
    const metrics = progressMetricsFor(measure);
    const records = personalRecords(measure, sets).best;
    return {
      exercise: listItem(exercise),
      range,
      metrics,
      points: thinPoints(inRange, metrics[0]),
      sessionsInRange: inRange.length,
      totalSessions: all.length,
      lastDay: all[all.length - 1]?.day,
      trend: progressTrend(all, metrics[0], today),
      nextRecord: nextRecord(measure, records, sets, profile?.weightUnit ?? 'kg'),
      records,
      ...(own?.otherMeasureSets ? { earlierMeasureSets: own.otherMeasureSets } : {}),
    };
  }
}

/** Days and ids are plain ASCII, so their own order is the alphabet's (`localeCompare` is far slower). */
const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Every lift of `wanted` from its stored rows: in done order, with body weight and record marks. */
function assemble(wanted: { exerciseId: string; measure: Measure }[], { workoutExercises, rows, sessions: sessionRows, weighIns }: Gathered): Map<string, ExerciseProgress> {
  const result = new Map<string, ExerciseProgress>();
  const machines = new Set(workoutExercises.filter((row) => row.machineId).map((row) => String(row._id)));
  const measureOf = new Map(workoutExercises.map((row) => [String(row._id), row.snapshot?.measure as Measure]));
  const blockOrder = new Map(workoutExercises.map((row) => [String(row._id), row.order]));
  const sessions = new Map(
    sessionRows.map((row): [string, ProgressSession] => [
      String(row._id),
      { day: row.day, startedAt: row.startedAt, counts: row.status === 'finished' && !row.imported },
    ]),
  );
  // LP-441: each exercise's sets once, instead of going through them all for every exercise.
  const rowsOf = new Map<string, SetRow[]>();
  for (const row of rows) {
    const own = rowsOf.get(row.exerciseId);
    if (own) own.push(row);
    else rowsOf.set(row.exerciseId, [row]);
  }
  for (const { exerciseId, measure } of wanted) {
    const logged = rowsOf.get(exerciseId) ?? [];
    // Each set paired with its session; a set whose session is gone is not progress.
    const mine = logged.flatMap((row) => {
      const session = sessions.get(row.sessionId);
      return measureOf.get(row.workoutExerciseId) === measure && session ? [{ row, session }] : [];
    });
    mine.sort(
      (a, b) =>
        compareText(a.session.day, b.session.day) ||
        a.session.startedAt.getTime() - b.session.startedAt.getTime() ||
        compareText(a.row.sessionId, b.row.sessionId) ||
        // LP-405: a set's `order` is its place in its own block, and a workout may hold the same
        // exercise in two blocks, so the time says which was done first; places only settle a tie.
        a.row.loggedAt.getTime() - b.row.loggedAt.getTime() ||
        (blockOrder.get(a.row.workoutExerciseId) ?? 0) - (blockOrder.get(b.row.workoutExerciseId) ?? 0) ||
        a.row.order - b.row.order,
    );
    const sets = mine.map(({ row, session }): ProgressSet => ({
      id: String(row._id),
      sessionId: row.sessionId,
      day: session.day,
      type: row.type as SetType,
      reps: row.reps,
      weightGrams: row.weightGrams,
      assistGrams: row.assistGrams,
      durationSeconds: row.durationSeconds,
      distanceMeters: row.distanceMeters,
      body: NEEDS_BODY_WEIGHT.has(measure) ? bodyWeightOn(weighIns, session.day) : undefined,
    }));
    result.set(`${exerciseId}:${measure}`, {
      measure,
      sets,
      byId: new Map(sets.map((set) => [set.id, set])),
      rows: new Map(mine.map(({ row }) => [String(row._id), row])),
      sessions,
      machines,
      marks: personalRecords(measure, sets).marks,
      otherMeasureSets: logged.filter(
        (row) =>
          sessions.has(row.sessionId) &&
          measureOf.get(row.workoutExerciseId) !== undefined &&
          measureOf.get(row.workoutExerciseId) !== measure,
      ).length,
    });
  }
  return result;
}

/** The marks, loads and best estimate of a lift's sets in one workout, as the workout itself says them. */
function liftOf(lift: { exerciseId: string; measure: Measure }, progress: ReadonlyMap<string, SharedProgress>, sessionId: string): WorkoutLift {
  const own = progress.get(`${lift.exerciseId}:${lift.measure}`);
  const oneRepMax = ProgressService.sessionOneRepMax(own, sessionId);
  return {
    ...lift,
    ...(oneRepMax ? { oneRepMax } : {}),
    sets: Object.fromEntries(
      (own?.sets ?? [])
        .filter((set) => set.sessionId === sessionId)
        .map((set) => [set.id, { records: [...(own?.marks.get(set.id) ?? [])], ...ProgressService.loadField(own, set.id) }]),
    ),
  };
}

function listItem(exercise: ExerciseListItem): ExerciseListItem {
  return {
    id: exercise.id,
    name: exercise.name,
    primaryMuscles: exercise.primaryMuscles,
    equipmentType: exercise.equipmentType,
    measure: exercise.measure,
    isOwn: exercise.isOwn,
  };
}

interface Cursor {
  day: string;
  startedAt: string;
  sessionId: string;
}

function encodeCursor(cursor: Cursor): string {
  return Buffer.from(JSON.stringify(cursor)).toString('base64url');
}

function decodeCursor(text: string): Cursor {
  try {
    const parsed = JSON.parse(Buffer.from(text, 'base64url').toString('utf8')) as Cursor;
    if (typeof parsed.day === 'string' && typeof parsed.startedAt === 'string' && typeof parsed.sessionId === 'string') {
      return parsed;
    }
  } catch {
    // fall through
  }
  throw new BadRequestException('That page link is not valid any more. Reload the history.');
}

/** Strictly older than the cursor in newest-first order. */
function isBefore(item: { day: string; startedAt: Date; sessionId: string }, cursor: Cursor): boolean {
  if (item.day !== cursor.day) return item.day < cursor.day;
  const a = item.startedAt.getTime();
  const b = Date.parse(cursor.startedAt);
  if (a !== b) return a < b;
  return item.sessionId < cursor.sessionId;
}
