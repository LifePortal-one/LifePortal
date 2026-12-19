import { copyOf, keepForRequest, perRequest } from '../common/request-memo';
import { createHash } from 'node:crypto';
import { Injectable, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import type { Measure, RecordEntry, TrainingSummary } from '@life-portal/shared-types';
import type { TrainingStreakWithImports } from '@life-portal/shared-domain';
import {
  RECENT_RECORD_DAYS,
  addDays,
  mergeExternalWorkouts,
  recordEntryFor,
  sessionDurationSeconds,
  trainingStreakWithImports,
  weekSummary,
  weekdayOf,
} from '@life-portal/shared-domain';
import { ExternalWorkoutRow } from './external-workouts';
import { PlansService } from './plans.service';
import { TrainingProfileService } from './profile.service';
import { ProgressService } from './progress.service';
import { keptRecords, recordsAsOf } from './kept-records';
import { workoutOutlines, workoutsByIdKey, type WorkoutOutline } from './workout-rows';
import { NOT_IMPORTED, WorkoutExercise, WorkoutSession, WorkoutSet } from './training.schemas';

type SessionRow = WorkoutSession & { _id: unknown };
type ExerciseRow = WorkoutOutline['exercises'][number];

/**
 * The Home card's figures (spec 020 US4, research R11): workouts and time this week, then the
 * newest personal record within 14 days or days since the last workout, and the open session.
 * All derived on read; the arithmetic is `weekSummary` in the domain lib. `today` is the
 * person's day, sent by the browser like every dashboard read.
 */
/** How far back the streak looks: two years of weeks. */
const STREAK_DAYS = 7 * 104;

@Injectable()
export class TrainingSummaryService {
  constructor(
    @InjectModel(WorkoutSession.name) private readonly sessions: Model<WorkoutSession>,
    @InjectModel(WorkoutExercise.name) private readonly workoutExercises: Model<WorkoutExercise>,
    @InjectModel(WorkoutSet.name) private readonly sets: Model<WorkoutSet>,
    private readonly progress: ProgressService,
    private readonly profiles: TrainingProfileService,
    @Optional() private readonly plans?: PlansService,
    /** LP-153: other apps' workouts, counted beside ours. */
    @Optional() @InjectModel(ExternalWorkoutRow.name) private readonly external?: Model<ExternalWorkoutRow>,
  ) {}

  /**
   * The training streak (LP-273, `trainingStreak`): finished workouts of the last two years and
   * other apps' workouts (LP-153). LP-291 (owner, 2026-12-09): workouts
   * imported from a previous app count too, the part they make up said apart
   * (`trainingStreakWithImports`). A portal shows the same streak (owner, 2026-12-12).
   */
  async ownStreak(userId: string, today: string): Promise<TrainingStreakWithImports> {
    // LP-325: Home's card and the portal's both ask; one read per GET request.
    return copyOf(await perRequest(`training-streak:${userId}:${today}`, () => this.readOwnStreak(userId, today)));
  }

  /**
   * LP-476: the days the person finished a workout of their own here (imported ones included, other
   * apps' left out), for the widget's guess at the next workout day. The rows are the kept ones.
   */
  async workoutDays(userId: string, today: string): Promise<string[]> {
    const rows = await this.workouts(userId, today);
    return rows.filter((row) => row.status === 'finished' && row.day <= today).map((row) => row.day);
  }

  private async readOwnStreak(userId: string, today: string): Promise<TrainingStreakWithImports> {
    const [rows, theirs] = await Promise.all([this.workouts(userId, today), this.others(userId, today)]);
    const ours = rows.filter((row) => row.status === 'finished' && row.day <= today);
    const here = [...ours.filter((row) => !row.imported), ...theirs].map((row) => row.day);
    return trainingStreakWithImports(here, ours.filter((row) => row.imported).map((row) => row.day), today);
  }

  /**
   * Every workout of the last two years, the open one included, newest first and only what lists
   * and figures need: one read per GET request (LP-375) where the streak, the week, the last
   * workout, the open one and a portal's strip each asked on their own. Shared: never changed.
   */
  workouts(userId: string, today: string): Promise<SessionRow[]> {
    const since = addDays(today, -STREAK_DAYS);
    return perRequest(`training-workouts:${userId}:${today}`, async () => {
      await recordsAsOf();
      const rows = await this.sessions
        .find({ userId, day: { $gte: since } })
        .sort({ day: -1, startedAt: -1 })
        .select('day status startedAt endedAt imported pauses plan.planName plan.workoutName')
        .batchSize(1000)
        .lean<SessionRow[]>();
      // LP-441: an exercise's history needs each of its workouts' day and start, which are these.
      keepForRequest(workoutsByIdKey(userId), new Map(rows.map((row) => [String(row._id), row])));
      return rows;
    });
  }

  /**
   * LP-441: a portal's Training parts and its Home card look at different days of the same
   * workouts. This reads the widest of each once, so that every part after it finds its own in it:
   * the outlines of the last `recordDays` days and of `newest`, and the records of those days
   * (the history of every exercise done in them, unless they are kept). Only within a GET request;
   * anywhere else each part reads its own.
   */
  async readTogether(userId: string, today: string, { recordDays, newest }: { recordDays: number; newest: readonly SessionRow[] }): Promise<void> {
    const rows = await this.workouts(userId, today);
    const since = addDays(today, -(Math.max(recordDays, RECENT_RECORD_DAYS) - 1));
    const recent = rows.filter((row) => row.day >= since);
    await workoutOutlines(this.workoutExercises, this.sets, userId, [...new Set([...recent, ...newest, ...rows.slice(0, 1)].map((row) => String(row._id)))]);
    if (recordDays) await this.portalRecords(userId, today, recordDays);
  }

  /** The records of a portal: set in the last `days` days, never in a workout imported from another app (LP-311). */
  async portalRecords(userId: string, today: string, days: number) {
    const since = addDays(today, -(days - 1));
    const rows = (await this.workouts(userId, today)).filter((row) => row.day >= since && row.day <= today && !row.imported);
    return this.recordsIn(userId, rows, rows, since, today);
  }

  /**
   * LP-441: `recentRecords()` of the exercises done in `rows` (newest first), set in the workouts
   * `only`, kept until training is written (`kept-records.ts`). What each workout holds now is part
   * of what it is kept under, so a set this process did not see written still counts.
   */
  private async recordsIn(userId: string, rows: readonly SessionRow[], only: readonly SessionRow[] | undefined, since: string, today: string, read?: ReadonlyMap<string, WorkoutOutline>) {
    if (!rows.length) return [];
    const outlines = read ?? (await workoutOutlines(this.workoutExercises, this.sets, userId, rows.map((row) => String(row._id))));
    const within = only && new Set(only.map((row) => String(row._id)));
    const holds = rows.map((row) => {
      const id = String(row._id);
      const own = outlines.get(id);
      return [id, row.day, row.startedAt.getTime(), own?.setCount, own?.lastSetAt?.getTime(), own?.setsChangedAt?.getTime(), within?.has(id)];
    });
    const key = createHash('sha1').update(JSON.stringify([since, today, !!within, holds])).digest('base64');
    const records = await keptRecords.get(userId, key, () => this.recentRecords(userId, inDoneOrder(rows, outlines), since, today, within), await recordsAsOf());
    return records.map((record) => ({ ...record }));
  }

  /** LP-153: other apps' workouts of the last two years, once per GET request. */
  private async others(userId: string, today: string): Promise<{ day: string; startedAt: Date; endedAt: Date }[]> {
    const { external } = this;
    if (!external) return [];
    const since = addDays(today, -STREAK_DAYS);
    return perRequest(`training-others:${userId}:${today}`, async () =>
      external.find({ userId, day: { $gte: since, $lte: today } }).select('day startedAt endedAt').lean<{ day: string; startedAt: Date; endedAt: Date }[]>(),
    );
  }

  /**
   * `withoutImports` (LP-303): what a portal shows other people. Imported workouts leave
   * this week's count and minutes, the last workout and the records; the streak alone keeps them
   * (LP-291, owner 2026-12-12).
   */
  async summary(userId: string, today: string, options: { withoutImports?: boolean } = {}): Promise<TrainingSummary> {
    const read = await this.figures(userId, today);
    const { since, open, profile, outlines, nextPlanWorkout, others, streak } = read;
    // LP-374: both readers' figures come from the one read; for a portal the imported rows drop out.
    const counted = (row: SessionRow | null): row is SessionRow => !!row && !(options.withoutImports && row.imported);
    const recent = read.recent.filter(counted);
    const last = counted(read.last) ? read.last : read.lastOwn;
    const byId = new Map<string, SessionRow>();
    for (const row of [...recent, last, open]) if (row) byId.set(String(row._id), row);
    const sessions = [...byId.entries()].map(([id, row]) => ({
      id,
      day: row.day,
      status: row.status as 'open' | 'finished',
      durationSeconds: sessionDurationSeconds({
        startedAt: row.startedAt.toISOString(),
        endedAt: row.endedAt?.toISOString(),
        lastSetAt: outlines.get(id)?.lastSetAt?.toISOString(),
      }),
    }));
    const records = await this.recordsIn(userId, read.recent, options.withoutImports ? recent : undefined, since, today, outlines);
    const other = standaloneCount(others, recent);
    return {
      ...weekSummary({ sessions, records, today }),
      ...(other ? { otherWorkoutsThisWeek: other } : {}),
      streak: copyOf(streak),
      weightUnit: profile.weightUnit,
      ...(nextPlanWorkout ? { nextPlanWorkout: { ...nextPlanWorkout } } : {}),
    };
  }

  /**
   * Everything `summary()` is worked out from, once per GET request (LP-374): Home's card, the
   * phone's widget and a portal each ask for a summary, with and without imported workouts.
   * Shared, so nothing in it may be changed.
   */
  private figures(userId: string, today: string) {
    return perRequest(`training-summary:${userId}:${today}`, () => this.readFigures(userId, today));
  }

  private async readFigures(userId: string, today: string) {
    // 14 days covers this week (at most 7) and the record window.
    const since = addDays(today, -(RECENT_RECORD_DAYS - 1));
    const monday = addDays(today, -((weekdayOf(today) + 6) % 7));
    const [rows, profile, every, streak] = await Promise.all([
      this.workouts(userId, today),
      this.profiles.read(userId),
      this.others(userId, today),
      this.ownStreak(userId, today),
    ]);
    const others = every.filter((row) => row.day >= monday);
    const recent = rows.filter((row) => row.day >= since);
    const open = rows.find((row) => row.status === 'open') ?? null;
    // Newest first. Someone back after more than two years has their last workout further back.
    const latest = async (own: object, among: SessionRow[]) =>
      among.find((row) => row.day <= today) ??
      (await this.sessions.findOne({ userId, day: { $lte: today }, ...own }).sort({ day: -1, startedAt: -1 }).lean<SessionRow>());
    const last = await latest({}, rows);
    // The last one done here, when the newest of all came from another app.
    const lastOwn = last?.imported ? await latest(NOT_IMPORTED, rows.filter((row) => !row.imported)) : null;
    const ids = [...new Set([...recent, last, lastOwn, open].flatMap((row) => (row ? [String(row._id)] : [])))];
    const [outlines, nextPlanWorkout] = await Promise.all([
      workoutOutlines(this.workoutExercises, this.sets, userId, ids),
      // With a workout open, Play resumes it, so the plan's next workout is not needed.
      open ? undefined : this.plans?.nextUp(userId, today),
    ]);
    return { since, recent, last, lastOwn, open, profile, outlines, nextPlanWorkout, others, streak };
  }

  /**
   * Records **set** (marked) in the window, for exercises done in it. Only those exercises' full
   * histories are loaded, because a mark depends on every earlier set. With `onlySessions`, only
   * sets logged in those sessions are reported (LP-311: a portal never shows a record set in a
   * workout imported from another app, though the import still counts as earlier history).
   */
  async recentRecords(
    userId: string,
    exerciseRows: ExerciseRow[],
    since: string,
    today: string,
    onlySessions?: ReadonlySet<string>,
  ): Promise<(RecordEntry & { exerciseName: string })[]> {
    const wanted = new Map<string, { exerciseId: string; measure: Measure; name: string }>();
    // Named as in the workouts reported on, when an exercise was also done in one that is not.
    const reported = (row: ExerciseRow) => !onlySessions || onlySessions.has(row.sessionId);
    for (const row of [...exerciseRows.filter((each) => !reported(each)), ...exerciseRows.filter(reported)]) {
      const measure = row.snapshot.measure as Measure;
      wanted.set(`${row.exerciseId}:${measure}`, { exerciseId: row.exerciseId, measure, name: row.snapshot.name });
    }
    if (!wanted.size) return [];
    const loaded = await this.progress.load(userId, [...wanted.values()]);
    // One group per marked set, in done order. A set can hold several records at once (a new
    // heaviest is usually a new 1RM too); its kinds stay in `RECORD_KINDS` order, so the card
    // names the plainest one — "heaviest" before an estimate.
    const bySet: { day: string; at: number; entries: (RecordEntry & { exerciseName: string })[] }[] = [];
    for (const [key, item] of wanted) {
      const progress = loaded.get(key);
      if (!progress) continue;
      for (const set of progress.sets) {
        if (set.day < since || set.day > today) continue;
        if (onlySessions && !onlySessions.has(set.sessionId)) continue;
        const entries = (progress.marks.get(set.id) ?? []).flatMap((kind) => {
          const entry = recordEntryFor(kind, progress.measure, set);
          return entry ? [{ ...entry, exerciseName: item.name }] : [];
        });
        if (entries.length) bySet.push({ day: set.day, at: progress.rows.get(set.id)?.loggedAt.getTime() ?? 0, entries });
      }
    }
    // Latest set first across every exercise (LP-326): by day, then by when it was logged, so a
    // list cut to its first few always keeps the newest records. Reversing first keeps the done
    // order, newest first, for sets that tie on both.
    return bySet
      .reverse()
      .sort((a, b) => b.day.localeCompare(a.day) || b.at - a.at)
      .flatMap((group) => group.entries);
  }
}

/** The last done come last, so an exercise renamed since is called what it was called last. */
const inDoneOrder = (newestFirst: readonly SessionRow[], outlines: ReadonlyMap<string, WorkoutOutline>): ExerciseRow[] =>
  [...newestFirst].reverse().flatMap((row) => outlines.get(String(row._id))?.exercises ?? []);

/** LP-153: how many of other apps' workouts are not one of ours (merged ones count as ours). */
function standaloneCount(others: { startedAt: Date; endedAt: Date }[], ours: SessionRow[]): number {
  if (!others.length) return 0;
  const sessions = ours.map((row) => ({
    id: String(row._id),
    startedAt: row.startedAt.toISOString(),
    // A workout still open runs until now: the Watch recording it alongside is the usual case.
    endedAt: (row.endedAt ?? new Date()).toISOString(),
  }));
  const externals = others.map((row) => ({ startedAt: row.startedAt.toISOString(), endedAt: row.endedAt.toISOString() }));
  return mergeExternalWorkouts(sessions, externals).standalone.length;
}
