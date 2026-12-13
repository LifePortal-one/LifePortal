import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
  UnprocessableEntityException,
} from '@nestjs/common';
import { assertFreeId, withId } from '../common/client-id';
import { InjectModel } from '@nestjs/mongoose';
import { isValidObjectId, Types, type Model } from 'mongoose';
import {
  SET_VALUE_FIELDS,
  type EquipmentType,
  type Measure,
  type Muscle,
  type PlanTarget,
  type PlannedExercise,
  type SessionDetail,
  type SessionExercise,
  type SavedSet,
  type SessionListItem,
  type SessionPage,
  type SetInput,
  type SetPatch,
  type WorkoutLift,
} from '@life-portal/shared-types';
import {
  isStaleSession,
  isValidRpe,
  openTargets,
  sessionDurationSeconds,
  validateSetValues, isPaused, type SessionPause, chosenOption, optionRest, optionTargets, slotOptions } from '@life-portal/shared-domain';
import { CatalogueService } from './catalogue.service';
import { WorkoutPhotosService } from './workout-photos';
import { PlansService, toTarget } from './plans.service';
import { ProgressService, type SharedProgress } from './progress.service';
import { toSet, type SetRow } from './set-row';
import { assertBase, atVersion, BUMP, rowDeleted, staleEdit } from '../common/row-version';
import { plannedRowId } from './planned-row-id';
import { keepWorkout, workoutRow, workoutRows, type WorkoutRows } from './workout-rows';
import { WorkoutExercise, WorkoutSession, WorkoutSet , NOT_IMPORTED } from './training.schemas';

type SessionRow = WorkoutSession & { _id: unknown };
type ExerciseRow = WorkoutExercise & { _id: unknown };
/** LP-374: a pause or resume answers with what it changed; the phone already shows the rest. */
export interface PauseResult {
  id: string;
  version?: number;
  status: SessionDetail['status'];
  pauses: SessionPause[];
}
const pauseResult = (session: SessionRow): PauseResult => ({
  id: String(session._id),
  ...(session.version ? { version: session.version } : {}),
  status: session.status as SessionDetail['status'],
  pauses: pausesOf(session) ?? [],
});

const PAGE_SIZE = 20;
/** LP-274: at most this many more workouts to finish a page's last month. */
const MONTH_CAP = 200;

/** Mongo's duplicate-key error: a retried request or a race on a unique index. */
const isDuplicateKey = (error: unknown) =>
  (error as { code?: number } | null)?.code === 11000;

/**
 * Spec 028, widened by spec 034 (issue #21): how far back a workout recorded offline may start.
 * Within it the device's time is kept as recorded; an older one is refused, never moved.
 */
export const MAX_CLIENT_BACKDATE_MS = 14 * 24 * 60 * 60 * 1000;

/**
 * Spec 034: a start older than the window. Refused with the time as recorded, so the device can
 * show it and the person can choose to save the workout with today's date instead.
 */
export function clientTimeTooOld(recordedAt: string) {
  return new UnprocessableEntityException({
    code: 'CLIENT_TIME_TOO_OLD',
    message: 'This workout was recorded more than 14 days ago.',
    recordedAt,
  });
}

/**
 * Spec 028: a time the client reports (a workout or set done offline, sent later), clamped so it
 * is never in the future and never before `floorMs`. Absent or unreadable → now.
 */
/** Stored pauses as the shared shape (ISO). */
export function pausesOf(row: { pauses?: { at: Date; until?: Date }[] }): SessionPause[] | undefined {
  return row.pauses?.length ? row.pauses.map((pause) => ({ at: pause.at.toISOString(), ...(pause.until ? { until: pause.until.toISOString() } : {}) })) : undefined;
}

export function clientTime(iso: string | undefined, floorMs: number, nowMs: number): Date {
  const parsed = iso ? Date.parse(iso) : NaN;
  if (!Number.isFinite(parsed)) return new Date(nowMs);
  return new Date(Math.max(Math.min(parsed, nowMs), Math.min(floorMs, nowMs)));
}

/** Spec 028: refuses an id the client chose that any row already has, whoever owns it. */

/**
 * Workout sessions, the exercises in them and their sets (spec 020, user story 1).
 *
 * Invariants kept here, each with a test in `sessions.service.spec.ts`:
 * - At most one open session per person; starting again resumes it (index `one_open_session`).
 * - Every create carries a `requestId`; a retry returns the original row instead of a copy.
 * - An exercise's `snapshot` is built here from the catalogue, never accepted from a request and
 *   never refreshed; `exerciseId` cannot change.
 * - A set carries exactly the fields its exercise's measure allows (`validateSetValues`).
 *
 * Every query includes `userId`, so another person's ids answer 404.
 */
@Injectable()
export class SessionsService {
  constructor(
    @InjectModel(WorkoutSession.name) private readonly sessions: Model<WorkoutSession>,
    @InjectModel(WorkoutExercise.name) private readonly exercises: Model<WorkoutExercise>,
    @InjectModel(WorkoutSet.name) private readonly sets: Model<WorkoutSet>,
    private readonly catalogue: CatalogueService,
    private readonly progress: ProgressService,
    @Optional() private readonly plans?: PlansService,
    /** LP-116: the workouts' photos (absent in unit tests that build this by hand). */
    @Optional() private readonly photos?: WorkoutPhotosService,
  ) {}

  // ---------------------------------------------------------------- sessions

  /**
   * The day of every finished workout, for profile badges (spec 022 US4). An open session does
   * not count; a finished one always has at least one set (`finish` refuses an empty one).
   */
  async finishedDays(userId: string): Promise<string[]> {
    const rows = await this.sessions
      .find({ userId, status: 'finished', ...NOT_IMPORTED })
      .select('day')
      .lean<{ day: string }[]>();
    return rows.map((row) => row.day);
  }

  /**
   * Starts a workout, empty or (spec 023) from a plan's workout. A plan start copies the
   * workout's exercises and targets onto the session (`planned`): suggestions are fixed here and
   * never follow later edits of the plan. An open session is resumed instead, with nothing added.
   */
  async start(
    userId: string,
    input: {
      requestId: string;
      day: string;
      planId?: string;
      planWorkoutId?: string;
      /** Spec 028: the id the client gave it (offline). */
      id?: string;
      /** Spec 028: when it really started (offline). Spec 034: more than 14 days ago is refused. */
      startedAt?: string;
      /** Spec 056: the option the device chose per slot with alternatives; checked against the plan. */
      choices?: Record<string, string>;
    },
    nowMs = Date.now(),
  ): Promise<SessionDetail> {
    if (Boolean(input.planId) !== Boolean(input.planWorkoutId)) {
      throw new BadRequestException('Send both planId and planWorkoutId, or neither.');
    }
    // LP-374: asked together (each was a trip to the database of its own), then decided in the same
    // order as before; what a decision does not get to is never looked at.
    // LP-403: an id somebody has is found by the insert itself, which refuses it.
    const planned = input.planId && input.planWorkoutId ? this.planWorkout(userId, input.planId, input.planWorkoutId) : undefined;
    planned?.catch(() => undefined);
    const held = await this.sessions.find({ userId, $or: [{ requestId: input.requestId }, { status: 'open' }] }).lean<SessionRow[]>();
    const retried = held.find((row) => row.requestId === input.requestId);
    const open = held.find((row) => row.status === 'open');
    if (retried) {
      await this.finishPlanStart(userId, retried, input.choices);
      return this.detailOf(userId, retried, nowMs);
    }
    const recorded = input.startedAt ? Date.parse(input.startedAt) : NaN;
    if (Number.isFinite(recorded) && recorded < nowMs - MAX_CLIENT_BACKDATE_MS)
      throw clientTimeTooOld(input.startedAt as string);
    if (open && input.id) throw this.sessionConflict(open);
    if (open) return { ...(await this.detailOf(userId, open, nowMs)), resumed: true };
    const fromPlan = await planned;
    try {
      const created = await this.sessions.create({
        ...withId(input.id),
        userId,
        requestId: input.requestId,
        day: input.day,
        status: 'open',
        startedAt: input.startedAt ? clientTime(input.startedAt, nowMs - MAX_CLIENT_BACKDATE_MS, nowMs) : new Date(nowMs),
        ...(fromPlan
          ? {
              plan: {
                planId: String(fromPlan.plan._id),
                planWorkoutId: fromPlan.workout.id,
                planName: fromPlan.plan.name,
                workoutName: fromPlan.workout.name,
                // Issue #15: so a later "update this day" can say the day was edited since.
                revision: fromPlan.workout.revision ?? 0,
              },
            }
          : {}),
      });
      const row = created.toObject() as SessionRow;
      const added = fromPlan ? await this.addPlanned(userId, row, fromPlan.workout, input.choices) : { rows: [], notes: undefined };
      // Just made: what is in it is known, and it has no sets.
      return this.detailOf(userId, row, nowMs, added && { exercises: added.rows, sets: [] }, added?.notes);
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
      // Lost a race: the same request retried, or another device opened a session first.
      const mine = await this.sessions.findOne({ userId, requestId: input.requestId }).lean<SessionRow>();
      const winner = mine ?? (await this.sessions.findOne({ userId, status: 'open' }).lean<SessionRow>());
      if (!winner) {
        if (input.id) throw new ConflictException({ code: 'ID_TAKEN', message: 'That id is already in use. Try again.' });
        throw error;
      }
      // Spec 028: a workout with its own id (made offline) is never folded into another one.
      if (!mine && input.id) throw this.sessionConflict(winner);
      const detail = await this.detailOf(userId, winner, nowMs);
      return winner.requestId === input.requestId ? detail : { ...detail, resumed: true };
    }
  }

  /**
   * Spec 028: a workout made offline (it has its own id) while another one is open, here or on
   * another device. Never merged and never resumed silently: the person chooses.
   */
  private sessionConflict(open: SessionRow) {
    return new ConflictException({
      code: 'SESSION_CONFLICT',
      message: 'Another workout is already open, probably on another device.',
      openSessionId: String(open._id),
    });
  }

  async current(userId: string, nowMs = Date.now()): Promise<SessionDetail | null> {
    const open = await this.sessions.findOne({ userId, status: 'open' }).lean<SessionRow>();
    return open ? this.detailOf(userId, open, nowMs) : null;
  }

  async detail(userId: string, id: string, nowMs = Date.now()): Promise<SessionDetail> {
    return this.detailOf(userId, await this.ownedSession(userId, id), nowMs);
  }

  async list(userId: string, cursor?: string): Promise<SessionPage> {
    const after = decodeCursor(cursor);
    const filter: Record<string, unknown> = { userId };
    if (after) {
      filter['$or'] = [
        { day: { $lt: after.day } },
        { day: after.day, startedAt: { $lt: new Date(after.startedAt) } },
      ];
    }
    const rows = await this.sessions
      .find(filter)
      .sort({ day: -1, startedAt: -1 })
      .limit(PAGE_SIZE + 1)
      .lean<SessionRow[]>();
    const page = rows.slice(0, PAGE_SIZE);
    let more = rows.length > PAGE_SIZE;
    // LP-274: a page ends on a month's first day, so History's calendar never shows a month half
    // loaded (with "Older workouts" still to press, a blank day could have been a workout).
    const oldest = page[page.length - 1];
    if (more && oldest) {
      const monthStart = `${oldest.day.slice(0, 7)}-01`;
      const rest = await this.sessions
        .find({
          userId,
          day: { $gte: monthStart },
          $or: [{ day: { $lt: oldest.day } }, { day: oldest.day, startedAt: { $lt: oldest.startedAt } }],
        })
        .sort({ day: -1, startedAt: -1 })
        .limit(MONTH_CAP)
        .lean<SessionRow[]>();
      page.push(...rest);
      more = rest.length >= MONTH_CAP || (await this.sessions.exists({ userId, day: { $lt: monthStart } })) !== null;
    }
    const sessions = await this.listItems(userId, page);
    const last = page[page.length - 1];
    return {
      sessions,
      nextCursor:
        more && last
          ? encodeCursor({ day: last.day, startedAt: last.startedAt.toISOString() })
          : undefined,
    };
  }

  /** The newest workouts finished here (none imported), as History lists them, for a portal (LP-375). */
  async recentOwn(userId: string, limit: number): Promise<SessionListItem[]> {
    const rows = await this.sessions
      .find({ userId, status: 'finished', ...NOT_IMPORTED })
      .sort({ day: -1, startedAt: -1 })
      .limit(limit)
      .select('day status startedAt endedAt pauses plan.planName plan.workoutName')
      .lean<SessionRow[]>();
    return this.listItems(userId, rows);
  }

  private async listItems(userId: string, page: SessionRow[]): Promise<SessionListItem[]> {
    const ids = page.map((row) => String(row._id));
    if (!ids.length) return [];
    const [exercises, sets] = await Promise.all([
      this.exercises
        .find({ userId, sessionId: { $in: ids } })
        .sort({ order: 1 })
        .select('sessionId snapshot.name')
        .lean<ExerciseRow[]>(),
      this.sets
        .find({ userId, sessionId: { $in: ids } })
        .select('sessionId loggedAt')
        .lean<SetRow[]>(),
    ]);
    const photos = await Promise.all(page.map((row) => this.photos?.signed(row, false)));
    return page.map((row, index) => {
      const photo = photos[index];
      const id = String(row._id);
      const own = sets.filter((set) => set.sessionId === id);
      const lastSetAt = latest(own.map((set) => set.loggedAt));
      return {
        id,
        day: row.day,
        status: row.status as SessionListItem['status'],
        ...(row.imported ? { importedFrom: row.imported.source } : {}),
        startedAt: row.startedAt.toISOString(),
        endedAt: row.endedAt?.toISOString(),
        durationSeconds: sessionDurationSeconds({
          startedAt: row.startedAt.toISOString(),
          endedAt: row.endedAt?.toISOString(),
          lastSetAt,
          pauses: pausesOf(row),
        }),
        exerciseNames: exercises
          .filter((exercise) => exercise.sessionId === id)
          .map((exercise) => exercise.snapshot.name),
        setCount: own.length,
        ...(row.plan ? { plan: { planName: row.plan.planName, workoutName: row.plan.workoutName } } : {}),
        ...(photo ? { photo } : {}),
      };
    });
  }

  async update(
    userId: string,
    id: string,
    patch: { day?: string; notes?: string; baseVersion?: number },
    nowMs = Date.now(),
  ): Promise<{ id: string; version?: number; day: string; notes?: string }> {
    const base = patch.baseVersion;
    const session = await assertBase(
      await this.findOwned<SessionRow>(this.sessions, userId, id),
      base,
      (row) => this.detailOf(userId, row as SessionRow, nowMs),
      () => new NotFoundException(`Workout ${id} not found`),
    );
    const set: Record<string, unknown> = {};
    const unset: Record<string, 1> = {};
    if (patch.day !== undefined) set['day'] = patch.day;
    if (patch.notes !== undefined) {
      if (patch.notes.trim()) set['notes'] = patch.notes.trim();
      else unset['notes'] = 1;
    }
    if (Object.keys(set).length || Object.keys(unset).length) {
      const result = await this.sessions.updateOne(
        { _id: session._id, userId, ...atVersion(base) },
        { ...(Object.keys(set).length ? { $set: set } : {}), ...(Object.keys(unset).length ? { $unset: unset } : {}), ...BUMP },
        { runValidators: true },
      );
      if (!result.matchedCount) await this.raceLost(this.sessions, userId, id, (row) => this.detailOf(userId, row as SessionRow, nowMs));
    }
    // LP-374: what changed, not the workout worked out again; the page has the rest. Another edit
    // may have landed in between (no `baseVersion`), so the row is read, by its id.
    const after = await this.ownedSession(userId, id);
    return {
      id,
      ...(after.version ? { version: after.version } : {}),
      day: after.day,
      ...(after.notes ? { notes: after.notes } : {}),
    };
  }

  /**
   * Finishes a session at now, or at its last set (for one left open by mistake). A session
   * with no sets cannot be finished: the client offers to discard it instead (story 1, #6).
   */
  async finish(
    userId: string,
    id: string,
    at: 'now' | 'lastSet' = 'now',
    nowMs = Date.now(),
    /** Spec 028: when it was really finished (offline); never before its last set. */
    endedAtIso?: string,
  ): Promise<SessionDetail> {
    const { session, rows } = await this.close(userId, id, at, nowMs, endedAtIso);
    return this.detailOf(userId, session, nowMs, rows);
  }

  /** `finish()` without its answer: the workout as it was left, and the rows still in it. */
  async close(userId: string, id: string, at: 'now' | 'lastSet' = 'now', nowMs = Date.now(), endedAtIso?: string): Promise<{ session: SessionRow; rows: WorkoutRows }> {
    // LP-403: the whole workout, once: what is dropped, when it ended and the answer all come from it.
    const [session, rows] = await Promise.all([this.ownedSession(userId, id), workoutRows(this.exercises, this.sets, userId, id)]);
    if (session.status === 'finished') return { session, rows };
    const lastSetAt = latest(rows.sets.map((set) => set.loggedAt));
    if (!lastSetAt) {
      throw new ConflictException({
        code: 'EMPTY_SESSION',
        message: 'This workout has no sets yet. Discard it instead?',
      });
    }
    // Planned exercises with nothing logged are not part of the workout (FR-016).
    const logged = new Set(rows.sets.map((set) => set.workoutExerciseId));
    const unlogged = new Set(rows.exercises.filter((row) => row.planned && !logged.has(String(row._id))).map((row) => String(row._id)));
    if (unlogged.size) await this.exercises.deleteMany({ userId, sessionId: id, _id: { $in: [...unlogged] } });
    const kept = { exercises: rows.exercises.filter((row) => !unlogged.has(String(row._id))), sets: rows.sets };
    const floor = Math.max(session.startedAt.getTime(), Date.parse(lastSetAt));
    const endedAt = endedAtIso
      ? clientTime(endedAtIso, floor, Math.max(nowMs, floor))
      : at === 'lastSet'
        ? new Date(lastSetAt)
        : new Date(Math.max(nowMs, session.startedAt.getTime()));
    const { matchedCount } = await this.sessions.updateOne(
      { _id: session._id, userId, status: 'open' },
      { $set: { status: 'finished', endedAt } },
    );
    // Finished while paused: the pause ends with the workout.
    const ended = await this.closePause(session, endedAt);
    // LP-374: the row in hand with what was just written to it; read again only when another
    // device finished it first.
    return { session: matchedCount ? { ...ended, status: 'finished', endedAt } : await this.ownedSession(userId, id), rows: kept };
  }

  /** The answer to `close()`, whose rows the reads after it in this request find ready (LP-403). */
  async closed(userId: string, { session, rows }: { session: SessionRow; rows: WorkoutRows }, nowMs = Date.now()): Promise<SessionDetail> {
    keepWorkout(userId, session, rows);
    return this.detailOf(userId, session, nowMs, rows);
  }

  /**
   * A workout paused: its clock stops and the time does not count. Pausing a paused workout, or a
   * finished one, changes nothing (a retry from the outbox is harmless).
   */
  async pause(userId: string, id: string, atIso?: string, nowMs = Date.now()): Promise<PauseResult> {
    const session = await this.ownedSession(userId, id);
    if (session.status !== 'open' || isPaused(pausesOf(session))) return pauseResult(session);
    const last = session.pauses?.[session.pauses.length - 1]?.until?.getTime() ?? 0;
    const at = clientTime(atIso, Math.max(session.startedAt.getTime(), last), nowMs);
    await this.sessions.updateOne({ _id: session._id, userId, status: 'open' }, { $push: { pauses: { at } } });
    return pauseResult({ ...session, pauses: [...(session.pauses ?? []), { at }] });
  }

  /** The paused workout goes on. Resuming one that is not paused changes nothing. */
  async resume(userId: string, id: string, atIso?: string, nowMs = Date.now()): Promise<PauseResult> {
    const session = await this.ownedSession(userId, id);
    const open = session.pauses?.[session.pauses.length - 1];
    if (session.status !== 'open' || !open || open.until) return pauseResult(session);
    return pauseResult(await this.closePause(session, clientTime(atIso, open.at.getTime(), nowMs)));
  }

  /** Ends the open pause, if there is one, at `until` (never before it began). The row with it. */
  private async closePause<T extends Pick<SessionRow, '_id' | 'pauses'>>(session: T, until: Date): Promise<T> {
    const index = (session.pauses?.length ?? 0) - 1;
    const open = session.pauses?.[index];
    if (!session.pauses || !open || open.until) return session;
    const end = new Date(Math.max(until.getTime(), open.at.getTime()));
    const pauses = [...session.pauses.slice(0, index), { at: open.at, until: end }];
    await this.sessions.updateOne({ _id: session._id, [`pauses.${index}.until`]: { $exists: false } }, { $set: { [`pauses.${index}.until`]: end } });
    return { ...session, pauses };
  }

  /** Spec 030: deleting a workout already gone (from another device) counts as done. */
  async remove(userId: string, id: string): Promise<{ id: string; deleted: true }> {
    if (!isValidObjectId(id)) throw new NotFoundException(`Workout ${id} not found`);
    const session = await this.sessions.findOne({ _id: id, userId }).lean<SessionRow>();
    if (!session) return { id, deleted: true };
    await this.sets.deleteMany({ userId, sessionId: id });
    await this.exercises.deleteMany({ userId, sessionId: id });
    await this.sessions.deleteOne({ _id: session._id, userId });
    if (this.photos) await this.photos.deleteFiles(session);
    return { id, deleted: true };
  }

  // ---------------------------------------------------------------- exercises in a session

  async addExercise(
    userId: string,
    sessionId: string,
    input: { requestId: string; exerciseId: string; id?: string },
  ): Promise<SessionExercise> {
    await this.ownedSession(userId, sessionId);
    const retried = await this.exercises.findOne({ userId, requestId: input.requestId }).lean<ExerciseRow>();
    if (retried) return this.toSessionExercise(retried, []);
    await assertFreeId(this.exercises, input.id);
    const exercise = await this.catalogue.readable(userId, input.exerciseId);
    const last = await this.exercises
      .findOne({ userId, sessionId })
      .sort({ order: -1 })
      .select('order')
      .lean<ExerciseRow>();
    try {
      const created = await this.exercises.create({
        ...withId(input.id),
        userId,
        sessionId,
        requestId: input.requestId,
        order: (last?.order ?? -1) + 1,
        exerciseId: String(exercise._id),
        // The one deliberate copy: what the exercise was called and how it was measured when it
        // was done. Built here, never from the request.
        snapshot: snapshotOf(exercise),
      });
      return this.toSessionExercise(created.toObject() as ExerciseRow, []);
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
      const winner = await this.exercises.findOne({ userId, requestId: input.requestId }).lean<ExerciseRow>();
      if (!winner) throw error;
      return this.toSessionExercise(winner, []);
    }
  }

  async updateExercise(
    userId: string,
    sessionId: string,
    workoutExerciseId: string,
    patch: { notes?: string; skipped?: boolean; restSeconds?: number | null; superset?: string | null; baseVersion?: number },
  ): Promise<SessionExercise> {
    const base = patch.baseVersion;
    const present = async (found: ExerciseRow) =>
      this.toSessionExercise(found, await this.sets.find({ userId, workoutExerciseId }).sort({ order: 1 }).lean<SetRow[]>());
    const row = await assertBase(
      isValidObjectId(sessionId) && isValidObjectId(workoutExerciseId)
        ? await this.exercises.findOne({ _id: workoutExerciseId, userId, sessionId }).lean<ExerciseRow>()
        : null,
      base,
      present,
      () => new NotFoundException(`Exercise ${workoutExerciseId} not found in this workout`),
    );
    const set: Record<string, unknown> = {};
    const unset: Record<string, 1> = {};
    if (patch.skipped !== undefined) {
      if (!row.planned) throw new BadRequestException('Only an exercise from a plan can be skipped.');
      if (patch.skipped) set['skipped'] = true;
      else unset['skipped'] = 1;
    }
    // Spec 025: what the person chose during this workout; `planned` is never touched.
    if (patch.restSeconds !== undefined) {
      if (patch.restSeconds === null) unset['restSeconds'] = 1;
      else set['restSeconds'] = patch.restSeconds;
    }
    if (patch.superset !== undefined) {
      if (patch.superset === null) unset['superset'] = 1;
      else set['superset'] = patch.superset;
    }
    if (patch.notes !== undefined) {
      if (patch.notes.trim()) set['notes'] = patch.notes.trim();
      else unset['notes'] = 1;
    }
    if (Object.keys(set).length || Object.keys(unset).length) {
      const result = await this.exercises.updateOne(
        { _id: row._id, userId, ...atVersion(base) },
        { ...(Object.keys(set).length ? { $set: set } : {}), ...(Object.keys(unset).length ? { $unset: unset } : {}), ...BUMP },
      );
      if (!result.matchedCount) await this.raceLost(this.exercises, userId, workoutExerciseId, (found) => present(found as ExerciseRow));
    }
    const [updated, sets] = await Promise.all([
      this.exercises.findOne({ _id: row._id, userId }).lean<ExerciseRow>(),
      this.sets.find({ userId, workoutExerciseId }).sort({ order: 1, loggedAt: 1 }).lean<SetRow[]>(),
    ]);
    return this.toSessionExercise(updated ?? row, sets);
  }

  /** The full id array in the new order, as boards and the cheat queue do. */
  async reorderExercises(userId: string, sessionId: string, ids: string[]): Promise<string[]> {
    await this.ownedSession(userId, sessionId);
    const rows = await this.exercises.find({ userId, sessionId }).select('_id').lean<ExerciseRow[]>();
    const current = new Set(rows.map((row) => String(row._id)));
    if (ids.length !== current.size || new Set(ids).size !== ids.length || !ids.every((id) => current.has(id))) {
      throw new BadRequestException('Send every exercise in this workout exactly once.');
    }
    await this.exercises.bulkWrite(
      ids.map((id, order) => ({
        updateOne: { filter: { _id: id, userId, sessionId }, update: { $set: { order } } },
      })),
    );
    return ids;
  }

  /**
   * Spec 023: replaces an exercise that has no sets yet with another, in the same place. A new
   * row, with a new snapshot, because `exerciseId` is never editable. The plan's targets carry
   * over when the measure is the same; otherwise the same number of empty sets remain.
   */
  async swapExercise(
    userId: string,
    sessionId: string,
    workoutExerciseId: string,
    input: { requestId: string; exerciseId: string; id?: string },
  ): Promise<SessionExercise> {
    await this.ownedSession(userId, sessionId);
    const retried = await this.exercises.findOne({ userId, requestId: input.requestId }).lean<ExerciseRow>();
    if (retried) return this.toSessionExercise(retried, []);
    const row = await this.ownedExercise(userId, sessionId, workoutExerciseId);
    await assertFreeId(this.exercises, input.id);
    if (await this.sets.exists({ userId, workoutExerciseId })) {
      throw new ConflictException({
        code: 'HAS_SETS',
        message: 'This exercise already has sets. Add the other exercise instead.',
      });
    }
    const exercise = await this.catalogue.readable(userId, input.exerciseId);
    // Spec 056: switching to another of the slot's options takes that option's planned sets, as
    // frozen at the start, and keeps the list so the chip can switch again.
    const option = row.planned?.options?.find((candidate) => candidate.exerciseId === String(exercise._id));
    const planned = row.planned
      ? {
          planExerciseId: row.planned.planExerciseId,
          // Spec 056: an option's own rest goes with it.
          ...((option ? option.restSeconds : row.planned.restSeconds) != null ? { restSeconds: option ? option.restSeconds : row.planned.restSeconds } : {}),
          ...(row.planned.note ? { note: row.planned.note } : {}),
          targets: option
            ? option.targets.map(toTarget)
            : exercise.measure === row.snapshot.measure
              ? row.planned.targets.map(toTarget)
              : row.planned.targets.map((target) => ({ type: target.type ?? 'working' })),
          ...(row.planned.options?.length
            ? {
                options: row.planned.options.map((candidate) => ({
                  exerciseId: candidate.exerciseId,
                  name: candidate.name,
                  targets: candidate.targets.map(toTarget),
                  ...(candidate.restSeconds != null ? { restSeconds: candidate.restSeconds } : {}),
                })),
              }
            : {}),
        }
      : undefined;
    let created: ExerciseRow;
    try {
      created = (
        await this.exercises.create({
          ...withId(input.id),
          userId,
          sessionId,
          requestId: input.requestId,
          order: row.order,
          exerciseId: String(exercise._id),
          snapshot: snapshotOf(exercise),
          ...(planned ? { planned } : {}),
          // A swap keeps the exercise's place: its superset and the rest chosen for it.
          ...(row.restSeconds != null ? { restSeconds: row.restSeconds } : {}),
          ...(row.superset ? { superset: row.superset } : {}),
        })
      ).toObject() as ExerciseRow;
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
      const winner = await this.exercises.findOne({ userId, requestId: input.requestId }).lean<ExerciseRow>();
      if (!winner) throw error;
      return this.toSessionExercise(winner, []);
    }
    await this.exercises.deleteOne({ _id: row._id, userId });
    return this.toSessionExercise(created, []);
  }

  async removeExercise(
    userId: string,
    sessionId: string,
    workoutExerciseId: string,
  ): Promise<{ id: string; deleted: true }> {
    // Spec 030: one already gone (deleted on another device, or with its workout) counts as done.
    if (!isValidObjectId(sessionId) || !isValidObjectId(workoutExerciseId)) {
      throw new NotFoundException(`Exercise ${workoutExerciseId} not found in this workout`);
    }
    const row = await this.exercises.findOne({ _id: workoutExerciseId, userId, sessionId }).lean<ExerciseRow>();
    if (!row) return { id: workoutExerciseId, deleted: true };
    // Issue #15: a plan exercise removed on purpose, as opposed to one left undone (finishing drops
    // those too). Recorded first, so a retried delete still records it.
    if (row.planned) {
      await this.sessions.updateOne(
        { _id: sessionId, userId },
        { $addToSet: { removedPlanExerciseIds: row.planned.planExerciseId } },
      );
    }
    await this.sets.deleteMany({ userId, workoutExerciseId });
    await this.exercises.deleteOne({ _id: row._id, userId });
    return { id: workoutExerciseId, deleted: true };
  }

  // ---------------------------------------------------------------- sets

  async addSet(
    userId: string,
    sessionId: string,
    workoutExerciseId: string,
    input: SetInput,
    nowMs = Date.now(),
  ): Promise<SavedSet> {
    const parent = await this.ownedExercise(userId, sessionId, workoutExerciseId);
    const values = pickValues(input);
    this.assertValid(parent.snapshot.measure as Measure, values, input.rpe);
    // LP-403: the lift's history is read to say which records the set holds. Read before the save,
    // it also says what the set is checked against: the sets already there and the workout itself.
    const history = await this.progress.beforeSet(userId, liftOf(parent), sessionId);
    const { session } = history;
    if (input.loggedAt && !session) throw new NotFoundException(`Workout ${sessionId} not found`);
    const order = history.sets.reduce((last, set) => (set.workoutExerciseId === workoutExerciseId ? Math.max(last, set.order) : last), -1) + 1;
    // Spec 028: a set logged offline keeps the time it was done, within its workout.
    const loggedAt = input.loggedAt && session ? clientTime(input.loggedAt, session.startedAt.getTime(), nowMs) : new Date(nowMs);
    try {
      const created = await this.sets.create({
        ...withId(input.id),
        userId,
        sessionId,
        workoutExerciseId,
        exerciseId: parent.exerciseId,
        requestId: input.requestId,
        order,
        type: input.type ?? 'working',
        ...values,
        ...(input.rpe != null ? { rpe: input.rpe } : {}),
        ...(input.restSeconds != null ? { restSeconds: input.restSeconds } : {}),
        loggedAt,
      });
      const row = created.toObject() as SetRow;
      // A set logged while paused means the workout goes on.
      if (session) await this.closePause(session, loggedAt);
      return savedSet(row, history.after(row));
    } catch (error) {
      // The same set sent twice is the one already here; an id another row has, whoever's, is refused.
      if (!isDuplicateKey(error)) throw error;
      const winner = await this.sets.findOne({ userId, requestId: input.requestId }).lean<SetRow>();
      if (winner) return this.withRecords(userId, parent, winner);
      if (input.id) throw new ConflictException({ code: 'ID_TAKEN', message: 'That id is already in use. Try again.' });
      throw error;
    }
  }

  /** A set response with the records it holds, and what it changed for the sets around it. */
  private async withRecords(userId: string, parent: ExerciseRow, row: SetRow): Promise<SavedSet> {
    return savedSet(row, await this.progress.liftIn(userId, liftOf(parent), row.sessionId));
  }

  /**
   * Corrects a set's own values. `null` clears an optional field. The parent exercise's snapshot
   * decides what is valid, and is never touched.
   */
  async updateSet(userId: string, setId: string, patch: SetPatch & { baseVersion?: number }): Promise<SavedSet> {
    const base = patch.baseVersion;
    const found = await this.findOwned<SetRow>(this.sets, userId, setId);
    const parent = found
      ? await this.exercises.findOne({ _id: (found as SetRow).workoutExerciseId, userId }).lean<ExerciseRow>()
      : null;
    // A set whose exercise is gone is as deleted as the set.
    const row = await assertBase(
      parent ? (found as SetRow | null) : null,
      base,
      (current) => this.withRecords(userId, parent as ExerciseRow, current),
      () => new NotFoundException(`Set ${setId} not found`),
    );
    if (!parent) throw new NotFoundException(`Set ${setId} not found`);
    const merged = { ...pickValues(row), ...pickValues(patch, true) };
    const rpe = patch.rpe === undefined ? row.rpe : (patch.rpe ?? undefined);
    this.assertValid(parent.snapshot.measure as Measure, merged, rpe);
    const set: Record<string, unknown> = {};
    const unset: Record<string, 1> = {};
    for (const field of [...SET_VALUE_FIELDS, 'rpe', 'restSeconds', 'type'] as const) {
      if (!(field in patch)) continue;
      const value = patch[field as keyof SetPatch];
      if (value === null || value === undefined) unset[field] = 1;
      else set[field] = value;
    }
    if ('type' in unset) delete unset['type'];
    if (Object.keys(set).length || Object.keys(unset).length) {
      const updated = await this.sets
        .findOneAndUpdate(
          { _id: row._id, userId, ...atVersion(base) },
          { ...(Object.keys(set).length ? { $set: set } : {}), ...(Object.keys(unset).length ? { $unset: unset } : {}), ...BUMP },
          { runValidators: true, returnDocument: 'after' },
        )
        .lean<SetRow>();
      if (updated) return this.withRecords(userId, parent, updated);
      await this.raceLost(this.sets, userId, setId, (current) => this.withRecords(userId, parent, current as SetRow));
    }
    return this.withRecords(userId, parent, row);
  }

  /** Spec 030: deleting a set already gone (from another device) counts as done. */
  async removeSet(userId: string, setId: string): Promise<{ id: string; deleted: true }> {
    if (!isValidObjectId(setId)) throw new NotFoundException(`Set ${setId} not found`);
    await this.sets.deleteOne({ _id: setId, userId });
    return { id: setId, deleted: true };
  }

  // ---------------------------------------------------------------- plan starts (spec 023)

  /** The plan (shared or the caller's) and its workout, or 404; 400 when it has no exercises. */
  private async planWorkout(userId: string, planId: string, planWorkoutId: string) {
    if (!this.plans) throw new NotFoundException(`Plan ${planId} not found`);
    const plan = await this.plans.readable(userId, planId);
    const workout = plan.workouts.find((candidate) => candidate.id === planWorkoutId);
    if (!workout) throw new NotFoundException(`Workout ${planWorkoutId} not found in this plan`);
    if (!workout.exercises.length) {
      throw new BadRequestException({
        code: 'EMPTY_WORKOUT',
        message: 'This workout has no exercises yet. Add some to the plan first.',
      });
    }
    return { plan, workout };
  }

  /**
   * One workout exercise per planned exercise, with its targets copied. Each row's `requestId` is
   * derived from the session's, so a retried start fills in what is missing and never doubles.
   */
  private async addPlanned(
    userId: string,
    session: SessionRow,
    workout: {
      exercises: {
        id: string;
        exerciseId: string;
        restSeconds?: number;
        note?: string;
        superset?: string;
        targets: PlanTarget[];
        alternatives?: { exerciseId: string; targets?: PlanTarget[]; restSeconds?: number }[];
        rotation?: 'rotate' | 'pick';
      }[];
    },
    choices?: Record<string, string>,
  ): Promise<{ rows: ExerciseRow[]; notes: Map<string, string> } | undefined> {
    const sessionId = String(session._id);
    // Spec 056: which option each slot with alternatives is done with. The device's choice when it
    // is one of the slot's options (it decided offline, or the person picked), otherwise the
    // rotation from the option last done; the same rule the device applies.
    const slots = workout.exercises.map((planned) => ({ ...planned, targets: planned.targets.map(toTarget) }));
    const [done, readable] = await Promise.all([
      this.plans?.lastDoneOptions(userId, slots.map((slot) => ({ id: slot.id, options: slotOptions(slot) }))),
      this.catalogue.readableMany(userId, slots.flatMap((slot) => slotOptions(slot))),
    ]);
    const lastDone = done ?? new Map<string, string>();
    const rows = await Promise.all(
      slots.map(async (slot) => {
        const options = slotOptions(slot);
        const found = options.map((option) => readable.get(option));
        const usable = options.filter((_, index) => found[index]);
        let exerciseId = chosenOption(slot, { choice: choices?.[slot.id], lastDone: lastDone.get(slot.id) });
        if (!usable.includes(exerciseId)) exerciseId = slot.exerciseId;
        const exercise = found[options.indexOf(exerciseId)] ?? (await this.catalogue.readable(userId, slot.exerciseId, { includeArchived: true }));
        const frozen =
          usable.length > 1
            ? usable.map((id) => {
                const rest = optionRest(slot, id);
                return { exerciseId: id, name: (found[options.indexOf(id)] as { name: string }).name, targets: optionTargets(slot, id).map(toTarget), ...(rest != null ? { restSeconds: rest } : {}) };
              })
            : undefined;
        return { slot, exercise, targets: optionTargets(slot, exerciseId), rest: optionRest(slot, exerciseId), frozen };
      }),
    );
    const planned = rows.map(({ slot: planned, exercise, targets, rest, frozen }, order) => ({
          // Spec 028: derived, so a device that started this workout offline already knows it.
          _id: new Types.ObjectId(plannedRowId(session.requestId, planned.id)),
          userId,
          sessionId,
          requestId: `${session.requestId}:${planned.id}`,
          order,
          exerciseId: String(exercise._id),
          snapshot: snapshotOf(exercise),
          planned: {
            planExerciseId: planned.id,
            ...(rest != null ? { restSeconds: rest } : {}),
            ...(planned.note ? { note: planned.note } : {}),
            targets: targets.map(toTarget),
            ...(frozen ? { options: frozen } : {}),
          },
          // Spec 025: the superset is copied like the targets, but the person may change it.
          ...(planned.superset ? { superset: planned.superset } : {}),
    }));
    try {
      const made = await this.exercises.insertMany(planned);
      return { rows: made.map((row) => row.toObject() as ExerciseRow), notes: this.catalogue.notesOf(rows.map(({ exercise }) => exercise)) };
    } catch (error) {
      if (!isDuplicateKey(error)) throw error;
    }
    // Some are there already (a start that died half way, or two retries at once): the missing ones
    // one by one, and whoever asked reads what is there.
    for (const row of planned) {
      try {
        await this.exercises.create(row);
      } catch (error) {
        if (!isDuplicateKey(error)) throw error;
      }
    }
    return undefined;
  }

  /** A retried plan start whose first attempt died before adding its exercises. */
  private async finishPlanStart(userId: string, session: SessionRow, choices?: Record<string, string>) {
    if (!session.plan || session.status !== 'open') return;
    if (await this.exercises.exists({ userId, sessionId: String(session._id) })) return;
    try {
      const { workout } = await this.planWorkout(userId, session.plan.planId, session.plan.planWorkoutId);
      await this.addPlanned(userId, session, workout, choices);
    } catch {
      // The plan changed or went away in between: the workout stays as it is.
    }
  }

  // ---------------------------------------------------------------- helpers

  private assertValid(measure: Measure, values: Record<string, number | undefined>, rpe?: number) {
    const problem = validateSetValues(measure, values);
    if (problem) throw new BadRequestException(problem);
    if (rpe != null && !isValidRpe(rpe)) {
      throw new BadRequestException('RPE must be between 1 and 10, in half steps.');
    }
  }

  /** The caller's row with this id, or null (an invalid id is no row). */
  private async findOwned<T>(model: { findOne(filter: object): { lean<R>(): Promise<R | null> } }, userId: string, id: string): Promise<T | null> {
    return isValidObjectId(id) ? model.findOne({ _id: id, userId }).lean<T>() : null;
  }

  /**
   * Spec 030: a checked edit that matched nothing lost a race with another device between the
   * check and the write. Says which way: deleted, or changed (with the row as it is now).
   */
  private async raceLost(
    model: { findOne(filter: object): { lean<R>(): Promise<R | null> } },
    userId: string,
    id: string,
    present: (row: unknown) => unknown,
  ): Promise<never> {
    const now = await model.findOne({ _id: id, userId }).lean<object>();
    throw now ? staleEdit(await present(now)) : rowDeleted();
  }

  /** LP-374: their open workout exists (the lock screen's key and sets); 404 when finished or not theirs. */
  async assertOpen(userId: string, id: string): Promise<void> {
    if (!isValidObjectId(id) || !(await this.sessions.exists({ _id: id, userId, status: 'open' })))
      throw new NotFoundException('This workout is not open.');
  }

  private async ownedSession(userId: string, id: string): Promise<SessionRow> {
    const row = await workoutRow(this.sessions, userId, id);
    if (!row) throw new NotFoundException(`Workout ${id} not found`);
    return row;
  }

  private async ownedExercise(userId: string, sessionId: string, id: string): Promise<ExerciseRow> {
    if (!isValidObjectId(sessionId) || !isValidObjectId(id)) {
      throw new NotFoundException(`Exercise ${id} not found in this workout`);
    }
    const row = await this.exercises.findOne({ _id: id, userId, sessionId }).lean<ExerciseRow>();
    if (!row) throw new NotFoundException(`Exercise ${id} not found in this workout`);
    return row;
  }

  private async detailOf(userId: string, session: SessionRow, nowMs: number, known?: WorkoutRows, notes?: ReadonlyMap<string, string>): Promise<SessionDetail> {
    return (await this.detailAndProgress(userId, session, nowMs, known, true, notes)).detail;
  }

  /**
   * A finished workout with the progress its marks came from, so the recap asks for neither again
   * (LP-374). `previous` is not in it: a recap says nothing about last time.
   */
  async forRecap(userId: string, id: string, nowMs = Date.now()) {
    return this.detailAndProgress(userId, await this.ownedSession(userId, id), nowMs, undefined, false);
  }

  private async detailAndProgress(
    userId: string,
    session: SessionRow,
    nowMs: number,
    known?: WorkoutRows,
    withPrevious = true,
    /** How each exercise's weight is meant, when the caller has just read the exercises. */
    notes?: ReadonlyMap<string, string>,
  ): Promise<{ detail: SessionDetail; progress: ReadonlyMap<string, SharedProgress> }> {
    const id = String(session._id);
    const { exercises, sets } = known ?? (await workoutRows(this.exercises, this.sets, userId, id));
    // Only a set can hold a mark or an estimate, so the history of a lift with none here is not read.
    const done = new Set(sets.map((set) => set.workoutExerciseId));
    const lifts = exercises.filter((exercise) => done.has(String(exercise._id))).map(liftOf);
    // LP-397: "last time" comes from the lifts' history when Home's card has read it in this request.
    // LP-403: and so it does when every exercise has a set, as once a workout is finished: the
    // history its records are worked out from holds last time's sets too.
    const history = !withPrevious
      ? undefined
      : ((await this.progress.readBefore(userId, exercises.map((exercise) => `${exercise.exerciseId}:${exercise.snapshot.measure}`))) ??
        (exercises.length && exercises.every((exercise) => done.has(String(exercise._id))) ? await this.progress.load(userId, lifts) : undefined));
    const [previous, loadNotes, progress] = await Promise.all([
      !withPrevious
        ? new Map<string, SessionExercise['previous']>()
        : history
          ? this.previousFrom(userId, id, session.startedAt, exercises, history)
          : this.previousSets(userId, id, session.startedAt, exercises),
      notes ?? (withPrevious && exercises.length ? this.catalogue.loadNotes(userId, exercises.map((exercise) => exercise.exerciseId)) : new Map<string, string>()),
      history ?? this.progress.load(userId, lifts),
    ]);
    const lastSetAt = latest(sets.map((set) => set.loggedAt));
    const startedAt = session.startedAt.toISOString();
    const status = session.status as SessionDetail['status'];
    const photo = await this.photos?.signed(session, true);
    const detail: SessionDetail = {
      id,
      day: session.day,
      status,
      startedAt,
      endedAt: session.endedAt?.toISOString(),
      notes: session.notes,
      ...(session.imported ? { importedFrom: session.imported.source } : {}),
      ...(session.version ? { version: session.version } : {}),
      durationSeconds: sessionDurationSeconds({ startedAt, endedAt: session.endedAt?.toISOString(), lastSetAt, pauses: pausesOf(session) }),
      ...(session.pauses?.length ? { pauses: pausesOf(session) } : {}),
      isStale: isStaleSession({ status, startedAt, lastSetAt }, nowMs),
      lastSetAt,
      ...(session.plan ? { plan: toSessionPlan(session.plan) } : {}),
      ...(photo ? { photo } : {}),
      exercises: exercises.map((exercise) => {
        const own = progress.get(`${exercise.exerciseId}:${exercise.snapshot.measure}`);
        const item = this.toSessionExercise(
          exercise,
          sets.filter((set) => set.workoutExerciseId === String(exercise._id)),
        );
        return {
          ...item,
          sets: item.sets.map((set) => ({
            ...set,
            records: [...(own?.marks.get(set.id) ?? [])],
            ...ProgressService.loadField(own, set.id),
          })),
          previous: previous.get(exercise.exerciseId),
          oneRepMax: ProgressService.sessionOneRepMax(own, id),
          ...(loadNotes.has(exercise.exerciseId) ? { loadNote: loadNotes.get(exercise.exerciseId) } : {}),
        };
      }),
    };
    return { detail, progress };
  }

  /**
   * `previousSets()` from the lifts' history, already read. A lift also logged under another
   * measure is asked for on its own: the history holds only the sets of one measure.
   */
  private async previousFrom(
    userId: string,
    sessionId: string,
    before: Date,
    exercises: ExerciseRow[],
    progress: ReadonlyMap<string, SharedProgress>,
  ): Promise<Map<string, SessionExercise['previous']>> {
    const result = new Map<string, SessionExercise['previous']>();
    const apart: ExerciseRow[] = [];
    for (const exercise of exercises) {
      if (result.has(exercise.exerciseId)) continue;
      const own = progress.get(`${exercise.exerciseId}:${exercise.snapshot.measure}`);
      if (!own || own.otherMeasureSets) {
        apart.push(exercise);
        continue;
      }
      const rows = [...own.rows.values()];
      const last = rows.reduce<Readonly<SetRow> | undefined>(
        (newest, row) => (row.sessionId !== sessionId && row.loggedAt < before && (!newest || row.loggedAt > newest.loggedAt) ? row : newest),
        undefined,
      );
      const day = last && own.sessions.get(last.sessionId)?.day;
      if (!last || day === undefined) continue;
      result.set(exercise.exerciseId, { sessionId: last.sessionId, day, sets: rows.filter((row) => row.sessionId === last.sessionId).map(toSet) });
    }
    if (apart.length) for (const [id, found] of await this.previousSets(userId, sessionId, before, apart)) result.set(id, found);
    return result;
  }

  /**
   * For each exercise, the person's sets of it from their most recent session that started
   * before this one: what "last time" means beside a set row.
   */
  private async previousSets(
    userId: string,
    sessionId: string,
    before: Date,
    exercises: ExerciseRow[],
  ): Promise<Map<string, SessionExercise['previous']>> {
    const result = new Map<string, SessionExercise['previous']>();
    const exerciseIds = [...new Set(exercises.map((exercise) => exercise.exerciseId))];
    if (!exerciseIds.length) return result;
    // LP-374: the workout each was last done in, for all of them at once, then those workouts.
    const last = await this.sets.aggregate<{ _id: string; sessionId: string }>([
      { $match: { userId, exerciseId: { $in: exerciseIds }, sessionId: { $ne: sessionId }, loggedAt: { $lt: before } } },
      { $sort: { exerciseId: 1, loggedAt: -1 } },
      { $group: { _id: '$exerciseId', sessionId: { $first: '$sessionId' } } },
    ]);
    if (!last.length) return result;
    const sessionIds = [...new Set(last.map((row) => row.sessionId))];
    const [sessions, sets] = await Promise.all([
      this.sessions.find({ _id: { $in: sessionIds }, userId }).select('day').lean<SessionRow[]>(),
      this.sets
        .find({ userId, sessionId: { $in: sessionIds }, exerciseId: { $in: last.map((row) => row._id) } })
        .sort({ order: 1, loggedAt: 1 })
        .lean<SetRow[]>(),
    ]);
    const dayOf = new Map(sessions.map((row) => [String(row._id), row.day]));
    for (const { _id: exerciseId, sessionId: from } of last) {
      const day = dayOf.get(from);
      if (day === undefined) continue;
      result.set(exerciseId, { sessionId: from, day, sets: sets.filter((set) => set.exerciseId === exerciseId && set.sessionId === from).map(toSet) });
    }
    return result;
  }

  private toSessionExercise(row: ExerciseRow, sets: SetRow[]): SessionExercise {
    const planned: PlannedExercise | undefined = row.planned
      ? {
          planExerciseId: row.planned.planExerciseId,
          ...(row.planned.restSeconds != null ? { restSeconds: row.planned.restSeconds } : {}),
          ...(row.planned.note ? { note: row.planned.note } : {}),
          targets: row.planned.targets.map(toTarget),
          ...(row.planned.options?.length
            ? {
                options: row.planned.options.map((option) => ({
                  exerciseId: option.exerciseId,
                  name: option.name,
                  targets: option.targets.map(toTarget),
                  ...(option.restSeconds != null ? { restSeconds: option.restSeconds } : {}),
                })),
              }
            : {}),
        }
      : undefined;
    return {
      id: String(row._id),
      sessionId: row.sessionId,
      exerciseId: row.exerciseId,
      // Legacy (before #14): read back as logged, never written any more.
      ...(row.machineId ? { machineId: row.machineId } : {}),
      order: row.order,
      snapshot: {
        name: row.snapshot.name,
        equipmentType: row.snapshot.equipmentType as EquipmentType,
        measure: row.snapshot.measure as Measure,
        primaryMuscles: row.snapshot.primaryMuscles as Muscle[],
        machineName: row.snapshot.machineName,
        machineBrand: row.snapshot.machineBrand,
      },
      notes: row.notes,
      ...(row.version ? { version: row.version } : {}),
      sets: sets.map(toSet),
      ...(planned ? { planned } : {}),
      skipped: Boolean(row.skipped),
      openTargets: openTargets(planned, sets.length, Boolean(row.skipped)),
      ...(row.restSeconds != null ? { restSeconds: row.restSeconds } : {}),
      ...(row.superset ? { superset: row.superset } : {}),
    };
  }
}

/** The lift an exercise of a workout counts for: its exercise, measured as it was then. */
const liftOf = (row: ExerciseRow) => ({ exerciseId: row.exerciseId, measure: row.snapshot.measure as Measure });

function savedSet(row: SetRow, lift: WorkoutLift): SavedSet {
  const own = lift.sets[String(row._id)] ?? { records: [] };
  return { set: { ...toSet(row), ...own }, records: own.records, lift };
}

/**
 * What an exercise was when it was added to a workout. Built here, never from a request. Since #14
 * there is no machine part: the exercise's name says its equipment. Rows logged earlier keep
 * their `machineName`/`machineBrand` as history.
 */
function snapshotOf(exercise: { name: string; equipmentType: string; measure: string; primaryMuscles: string[] }) {
  return {
    name: exercise.name,
    equipmentType: exercise.equipmentType,
    measure: exercise.measure,
    primaryMuscles: exercise.primaryMuscles,
  };
}

function toSessionPlan(plan: NonNullable<SessionRow['plan']>) {
  return {
    planId: plan.planId,
    planWorkoutId: plan.planWorkoutId,
    planName: plan.planName,
    workoutName: plan.workoutName,
  };
}

/** The value fields of a set or request. With `keepNull`, `null` survives to mean "clear it". */
function pickValues(
  source: Partial<Record<(typeof SET_VALUE_FIELDS)[number], number | null | undefined>>,
  keepNull = false,
): Record<string, number | undefined> {
  const values: Record<string, number | undefined> = {};
  for (const field of SET_VALUE_FIELDS) {
    if (!(field in source)) continue;
    const value = source[field];
    if (value === undefined) continue;
    if (value === null) {
      if (keepNull) values[field] = undefined;
      continue;
    }
    values[field] = value;
  }
  return values;
}


function latest(dates: Date[]): string | undefined {
  if (!dates.length) return undefined;
  return new Date(Math.max(...dates.map((date) => date.getTime()))).toISOString();
}

function encodeCursor(position: { day: string; startedAt: string }): string {
  return Buffer.from(JSON.stringify(position)).toString('base64url');
}

function decodeCursor(cursor?: string): { day: string; startedAt: string } | undefined {
  if (!cursor) return undefined;
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as {
      day?: unknown;
      startedAt?: unknown;
    };
    if (
      typeof parsed.day === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(parsed.day) &&
      typeof parsed.startedAt === 'string' &&
      !Number.isNaN(Date.parse(parsed.startedAt))
    ) {
      return { day: parsed.day, startedAt: parsed.startedAt };
    }
  } catch {
    // fall through
  }
  throw new BadRequestException('Invalid cursor');
}
