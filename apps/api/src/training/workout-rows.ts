import { isValidObjectId, type Model } from 'mongoose';
import { keepForRequest, perRequest } from '../common/request-memo';
import type { SetRow } from './set-row';
import type { Exercise, WorkoutExercise, WorkoutSession, WorkoutSet } from './training.schemas';

/**
 * LP-403: one workout as it is stored, read once per GET request (and once for a finish's answer,
 * `TrainingRecapService.finish()`): the workout, its recap and its plan update each read all of it.
 * Shared, so nothing here may be changed.
 */
type SessionRow = WorkoutSession & { _id: unknown };
type ExerciseRow = WorkoutExercise & { _id: unknown };
export interface WorkoutRows {
  exercises: ExerciseRow[];
  sets: SetRow[];
}

const sessionKey = (userId: string, id: string) => `workout:${userId}:${id}`;
const rowsKey = (userId: string, id: string) => `workout-rows:${userId}:${id}`;

/** The workout when it is this person's, else null (an id that is none is nobody's). */
export function workoutRow(model: Model<WorkoutSession>, userId: string, id: string): Promise<SessionRow | null> {
  if (!isValidObjectId(id)) return Promise.resolve(null);
  return perRequest(sessionKey(userId, id), async () => model.findOne({ _id: id, userId }).lean<SessionRow>());
}

/** Its exercises in order, and all their sets in the order they were done. */
export function workoutRows(exercises: Model<WorkoutExercise>, sets: Model<WorkoutSet>, userId: string, sessionId: string): Promise<WorkoutRows> {
  return perRequest(rowsKey(userId, sessionId), async () => {
    const [exerciseRows, setRows] = await Promise.all([
      exercises.find({ userId, sessionId }).sort({ order: 1 }).lean<ExerciseRow[]>(),
      sets.find({ userId, sessionId }).sort({ order: 1, loggedAt: 1 }).lean<SetRow[]>(),
    ]);
    return { exercises: exerciseRows, sets: setRows };
  });
}

/** What a write just left in the database, for the reads that follow it in the same request. */
export function keepWorkout(userId: string, session: SessionRow, rows: WorkoutRows): void {
  keepForRequest(sessionKey(userId, String(session._id)), session);
  keepForRequest(rowsKey(userId, String(session._id)), rows);
}

/** What lists and figures need of a workout without opening it. */
export interface WorkoutOutline {
  /** In order. Only its exercise, name and measure are read of each. */
  exercises: Pick<ExerciseRow, 'exerciseId' | 'sessionId' | 'snapshot'>[];
  setCount: number;
  lastSetAt?: Date;
  /** When one of its sets was last written. */
  setsChangedAt?: Date;
}

/**
 * LP-441: the outline of each of these workouts. Within one GET request each is read once, whoever
 * asks (the week's figures, the records and the list of a portal each read their own days); those
 * not read yet are read together. Shared, so nothing here may be changed.
 */
export async function workoutOutlines(
  exercises: Model<WorkoutExercise>,
  sets: Model<WorkoutSet>,
  userId: string,
  ids: readonly string[],
): Promise<Map<string, WorkoutOutline>> {
  const held = await perRequest(`workout-outlines:${userId}`, async () => new Map<string, Promise<WorkoutOutline>>());
  const missing = [...new Set(ids)].filter((id) => !held.has(id));
  if (missing.length) {
    const read = (async () => {
      const [exerciseRows, counts] = await Promise.all([
        exercises
          .find({ userId, sessionId: { $in: missing } })
          .sort({ order: 1 })
          .select('exerciseId sessionId snapshot.name snapshot.measure')
          .batchSize(1000)
          .lean<ExerciseRow[]>(),
        sets.aggregate<{ _id: string; setCount: number; lastSetAt: Date; setsChangedAt?: Date }>([
          { $match: { userId, sessionId: { $in: missing } } },
          { $group: { _id: '$sessionId', setCount: { $sum: 1 }, lastSetAt: { $max: '$loggedAt' }, setsChangedAt: { $max: '$updatedAt' } } },
        ]),
      ]);
      const found = new Map(missing.map((id): [string, WorkoutOutline] => [id, { exercises: [], setCount: 0 }]));
      for (const row of exerciseRows) found.get(row.sessionId)?.exercises.push(row);
      for (const { _id, ...counted } of counts) Object.assign(found.get(String(_id)) ?? {}, counted);
      return found;
    })();
    for (const id of missing) held.set(id, read.then((rows) => rows.get(id)!));
    // A failed read is not kept: the next one tries again.
    read.catch(() => missing.forEach((id) => held.delete(id)));
  }
  return new Map(await Promise.all([...new Set(ids)].map(async (id) => [id, await held.get(id)!] as const)));
}

/** The person's workouts of the last two years by id, once this GET request has read them. */
export const workoutsByIdKey = (userId: string) => `training-workouts-by-id:${userId}`;

/**
 * The shared exercises and the person's own among `ids`, archived ones included. Within one GET
 * request each is read once, whoever asks; those not found yet are asked for together.
 */
export async function visibleExercises(model: Model<Exercise>, userId: string, ids: readonly string[]): Promise<(Exercise & { _id: unknown })[]> {
  type Row = Exercise & { _id: unknown };
  const valid = [...new Set(ids)].filter((id) => isValidObjectId(id));
  if (!valid.length) return [];
  const held = await perRequest(`exercise-rows:${userId}`, async () => new Map<string, Promise<Row | undefined>>());
  const missing = valid.filter((id) => !held.has(id));
  if (missing.length) {
    const read = (async () => {
      const rows = await model.find({ _id: { $in: missing }, $or: [{ userId: { $exists: false } }, { userId }] }).lean<Row[]>();
      return new Map(rows.map((row) => [String(row._id), row]));
    })();
    for (const id of missing) held.set(id, read.then((rows) => rows.get(id)));
    // A failed read is not kept: the next one tries again.
    read.catch(() => missing.forEach((id) => held.delete(id)));
  }
  const rows = await Promise.all(valid.map((id) => held.get(id)));
  return rows.filter((row): row is Row => !!row);
}

/** Every plan the person can start, as `PlansService.list()` reads them in this GET request. */
export const visiblePlansKey = (userId: string) => `plans:${userId}`;
