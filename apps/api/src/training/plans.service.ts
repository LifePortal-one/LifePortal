import { BadRequestException, ConflictException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { alreadyAsked, perRequest } from '../common/request-memo';
import { isValidObjectId, Types, type Model, type PipelineStage, type QueryFilter } from 'mongoose';
import {
  PLAN_LIMITS,
  type EquipmentType,
  type Measure,
  type PlanDetail,
  type PlanInput,
  type PlanList,
  type PlanListItem,
  type PlanTarget,
  type NextPlanWorkout,
} from '@life-portal/shared-types';
import { addDays, lastDoneOption, planProgress,
  workoutAfterSkip, planUses, recentPlanIds, slotOptions, validatePlan, type ChosenNext, type PlanSessionRef } from '@life-portal/shared-domain';
import plansFile from './catalogue/plans.json';
import type { PlansFile } from './plan.seeder';
import { Exercise, TrainingPlan, WorkoutExercise, WorkoutSession, WorkoutSet } from './training.schemas';
import { type PlanChoice, TrainingProfileService } from './profile.service';
import { visiblePlansKey } from './workout-rows';

export type PlanRow = TrainingPlan & { _id: unknown; createdAt?: Date; updatedAt?: Date };
type ExerciseRow = Pick<Exercise, 'name' | 'measure' | 'equipmentType' | 'archived'> & { _id: unknown };

/** Ready-made plans are listed in the order the seed file gives them. */
const SEED_ORDER = new Map((plansFile as PlansFile).plans.map((plan, index) => [plan.seedKey, index]));

/**
 * Workout plans (spec 023). Shared (ready-made) plans have no `userId`, so, as in
 * `CatalogueService`, reads need `$or` with the caller's own rows and this does not extend
 * `OwnedCrudService`: its scoping would hide every shared plan. Every filter is written here, and
 * someone else's plan answers 404 like a missing one.
 */
@Injectable()
export class PlansService {
  constructor(
    @InjectModel(TrainingPlan.name) private readonly plans: Model<TrainingPlan>,
    @InjectModel(Exercise.name) private readonly exercises: Model<Exercise>,
    @Optional() @InjectModel(WorkoutSession.name) private readonly sessions?: Model<WorkoutSession>,
    @Optional() @InjectModel(WorkoutExercise.name) private readonly workoutExercises?: Model<WorkoutExercise>,
    @Optional() @InjectModel(WorkoutSet.name) private readonly workoutSets?: Model<WorkoutSet>,
    @Optional() private readonly profile?: TrainingProfileService,
  ) {}

  /**
   * Spec 056: for each slot with alternatives, the option on which sets were last logged in a
   * finished workout of that slot (newest first). Derived every time; nothing is stored. Plan
   * exercise ids are unique to their plan, so the slot id alone finds its workouts.
   */
  async lastDoneOptions(userId: string, slots: readonly { id: string; options: readonly string[] }[]): Promise<Map<string, string>> {
    const found = new Map<string, string>();
    const rotating = slots.filter((slot) => slot.options.length > 1);
    if (!rotating.length || !this.sessions || !this.workoutExercises || !this.workoutSets) return found;
    type Row = { _id: unknown; sessionId: string; exerciseId: string; planned?: { planExerciseId: string } };
    const rows = await this.workoutExercises
      .find({ userId, 'planned.planExerciseId': { $in: rotating.map((slot) => slot.id) } })
      .select('sessionId exerciseId planned.planExerciseId')
      .sort({ createdAt: -1 })
      .limit(400)
      .lean<Row[]>();
    if (!rows.length) return found;
    const finished = await this.sessions
      .find({ userId, status: 'finished', _id: { $in: [...new Set(rows.map((row) => row.sessionId))].filter(isValidObjectId) } })
      .select('endedAt startedAt')
      .lean<{ _id: unknown; endedAt?: Date; startedAt?: Date }[]>();
    const endedAt = new Map(finished.map((row) => [String(row._id), new Date(row.endedAt ?? row.startedAt ?? 0).getTime()]));
    const counted = rows.filter((row) => endedAt.has(row.sessionId));
    const logged = new Set(
      (await this.workoutSets.distinct('workoutExerciseId', { userId, workoutExerciseId: { $in: counted.map((row) => String(row._id)) } })).map(String),
    );
    counted.sort((a, b) => (endedAt.get(b.sessionId) ?? 0) - (endedAt.get(a.sessionId) ?? 0));
    for (const slot of rotating) {
      const history = counted
        .filter((row) => row.planned?.planExerciseId === slot.id)
        .map((row) => ({ exerciseId: row.exerciseId, logged: logged.has(String(row._id)) }));
      const last = lastDoneOption(slot.options, history);
      if (last) found.set(slot.id, last);
    }
    return found;
  }

  /**
   * The caller's sessions that count for a plan, as progress reads them (research R8): those
   * started from one, and ad-hoc ones saved into one afterwards (`planUpdate` with no `plan`),
   * which count for the workout they became. Open ones count; deleted ones are simply gone.
   * A plan workout that updated its day (#15) still counts only for the plan it was started from.
   */
  private async sessionRefs(userId: string, { planIds, since }: { planIds?: string[]; since?: string }): Promise<PlanSessionRef[]> {
    if (!this.sessions) return [];
    type Ref = { planId: string; planWorkoutId: string };
    type Row = { plan?: Ref; planUpdate?: Ref; day: string; startedAt?: Date };
    const of = planIds ? { $in: planIds } : { $exists: true };
    const day = since ? { day: { $gte: since } } : {};
    const fields = 'plan.planId plan.planWorkoutId planUpdate.planId planUpdate.planWorkoutId day startedAt';
    const rows = await this.sessions
      .find({ userId, $or: [{ 'plan.planId': of }, { 'plan.planId': { $exists: false }, 'planUpdate.planId': of }], ...day })
      .select(fields)
      .lean<Row[]>();
    return refsOf(rows);
  }

  /** Every workout that counts for a plan, once per GET request (LP-403): the list and the suggestions both ask. */
  private allRefs(userId: string): Promise<PlanSessionRef[]> {
    return perRequest(`plan-workouts:${userId}`, () => this.sessionRefs(userId, {}));
  }

  private async withProgress(userId: string, rows: PlanRow[], read?: PlanSessionRef[]): Promise<PlanListItem[]> {
    const ids = rows.map((row) => String(row._id));
    const choice = await this.profile?.planChoice(userId);
    const sessions = read ?? (ids.length ? await this.sessionRefs(userId, { planIds: ids }) : []);
    return rows.map((row) => {
      const item = toListItem(row);
      const id = String(row._id);
      const progress = planProgress(
        row.workouts.map((workout) => workout.id),
        sessions.filter((session) => session.planId === id),
        chosenNext(row, choice),
      );
      const days = Object.values(progress.lastDoneDay).sort();
      const next = row.workouts.find((workout) => workout.id === progress.nextWorkoutId);
      return {
        ...item,
        ...(days.length ? { lastDoneDay: days[days.length - 1] } : {}),
        ...(next ? { nextWorkout: { id: next.id, name: next.name } } : {}),
        ...(days.length ? { uses: planUses(id, sessions) } : {}),
      };
    });
  }

  /**
   * LP-530: the current plan, in a list of one, or an empty list. It is the plan last switched to,
   * by a workout, "Use this plan" or a chosen next workout, in the 28 days up to `today`; so
   * switching to a plan ends the one before it. Still a list because apps read it as one.
   */
  suggested(userId: string, today: string): Promise<PlanListItem[]> {
    return perRequest(`plans-suggested:${userId}:${today}`, () => this.readSuggested(userId, today));
  }

  private async readSuggested(userId: string, today: string): Promise<PlanListItem[]> {
    // LP-375: every workout started from a plan, once: the recent ones say which plans, and all of
    // them which day of the plan comes next.
    const every = await this.allRefs(userId);
    const since = addDays(today, -27);
    const sessions = every.filter((each) => each.day >= since);
    const choice = await this.profile?.planChoice(userId);
    const switched = choice && choice.day >= since ? [{ planId: choice.planId, planWorkoutId: '', day: choice.day, startedAt: new Date(choice.at).getTime() }] : [];
    const trained = recentPlanIds([...sessions, ...switched], today, 28, 10).filter(isValidObjectId);
    const choseNext = ((await this.profile?.planChosenDay(userId)) ?? '') >= since;
    if (!trained.length && !choseNext) return [];
    const listed = alreadyAsked<PlanRow[]>(visiblePlansKey(userId));
    // LP-521: choosing a plan's next workout is using the plan, so one not trained yet can lead.
    const rows = await (listed ??
      this.plans
        .find({
          archived: false,
          $or: [
            ...(choseNext ? [{ userId, 'nextUp.day': { $gte: since } }] : []),
            ...(trained.length ? [{ _id: { $in: trained }, userId }, { _id: { $in: trained }, userId: { $exists: false } }] : []),
          ],
        } as QueryFilter<TrainingPlan>)
        .lean<PlanRow[]>());
    const chosen = rows.flatMap((row) =>
      row.nextUp && row.nextUp.day >= since ? [{ planId: String(row._id), planWorkoutId: row.nextUp.workoutId, day: row.nextUp.day, startedAt: new Date(row.nextUp.at).getTime() }] : [],
    );
    // Plans deleted or archived since drop out; look at a few more so one can still show.
    const ids = recentPlanIds([...sessions, ...switched, ...chosen], today, 28, 10);
    if (!ids.length) return [];
    const byId = new Map(rows.map((row) => [String(row._id), row]));
    const ordered = ids.flatMap((id) => byId.get(id) ?? []).slice(0, 1);
    return this.withProgress(userId, ordered, every);
  }

  /**
   * The workout Home's Play starts (issue #7): the next workout of the most recently used plan
   * among `suggested()`, or undefined when none was used in the last 28 days.
   */
  async nextUp(userId: string, today: string): Promise<NextPlanWorkout | undefined> {
    const [plan] = await this.suggested(userId, today);
    if (!plan?.nextWorkout) return undefined;
    return {
      planId: plan.id,
      planName: plan.name,
      planWorkoutId: plan.nextWorkout.id,
      workoutName: plan.nextWorkout.name,
      ...(plan.trainingDays?.length ? { trainingDays: [...plan.trainingDays] } : {}),
    };
  }

  /** Shared rows, or rows owned by this user. Nothing else is ever readable. */
  private visible(userId: string, extra: Record<string, unknown> = {}): QueryFilter<TrainingPlan> {
    return { ...extra, $or: [{ userId: { $exists: false } }, { userId }] } as QueryFilter<TrainingPlan>;
  }

  async list(userId: string): Promise<PlanList> {
    const [rows, refs] = await Promise.all([
      perRequest(visiblePlansKey(userId), async () => this.plans.find(this.visible(userId, { archived: false })).lean<PlanRow[]>()),
      this.allRefs(userId),
    ]);
    const shared = rows
      .filter((row) => !row.userId)
      .sort((a, b) => (SEED_ORDER.get(a.seedKey ?? '') ?? 999) - (SEED_ORDER.get(b.seedKey ?? '') ?? 999));
    const own = rows
      .filter((row) => row.userId)
      .sort((a, b) => stamp(b) - stamp(a));
    const [sharedItems, ownItems] = await Promise.all([this.withProgress(userId, shared, refs), this.withProgress(userId, own, refs)]);
    return { shared: sharedItems, own: ownItems };
  }

  async detail(userId: string, id: string): Promise<PlanDetail> {
    const row = await this.readable(userId, id);
    const ids = [...new Set(row.workouts.flatMap((workout) => workout.exercises.flatMap((exercise) => slotOptions(exercise))))];
    const lastDone = await this.lastDoneOptions(
      userId,
      row.workouts.flatMap((workout) => workout.exercises.map((exercise) => ({ id: exercise.id, options: slotOptions(exercise) }))),
    );
    const exercises = await this.exercises
      .find({ _id: { $in: ids.filter(isValidObjectId) }, $or: [{ userId: { $exists: false } }, { userId }] })
      .select('name measure equipmentType archived')
      .lean<ExerciseRow[]>();
    const byId = new Map(exercises.map((exercise) => [String(exercise._id), exercise]));
    const every = await this.allRefs(userId);
    const progress = planProgress(
      row.workouts.map((workout) => workout.id),
      every.filter((session) => session.planId === String(row._id)),
      chosenNext(row, await this.profile?.planChoice(userId)),
    );
    const uses = planUses(String(row._id), every);
    return {
      id: String(row._id),
      name: row.name,
      ...(row.description ? { description: row.description } : {}),
      isOwn: Boolean(row.userId),
      archived: row.archived,
      ...(row.copiedFrom ? { copiedFrom: { planId: row.copiedFrom.planId, name: row.copiedFrom.name } } : {}),
      ...(row.sharedBy ? { sharedBy: sharedBy(row.sharedBy) } : {}),
      ...(row.trainingDays?.length ? { trainingDays: [...row.trainingDays] } : {}),
      ...(uses.length ? { uses } : {}),
      workouts: row.workouts.map((workout) => ({
        id: workout.id,
        revision: workout.revision ?? 0,
        name: workout.name,
        ...(workout.sharedBy ? { sharedBy: sharedBy(workout.sharedBy) } : {}),
        ...(progress.lastDoneDay[workout.id] ? { lastDoneDay: progress.lastDoneDay[workout.id] } : {}),
        isNext: workout.id === progress.nextWorkoutId,
        exercises: workout.exercises.map((exercise) => {
          const about = (exerciseId: string) => {
            const found = byId.get(exerciseId);
            return found
              ? {
                  name: found.name,
                  measure: found.measure as Measure,
                  equipmentType: found.equipmentType as EquipmentType,
                  archived: found.archived,
                }
              : { name: 'Exercise no longer available', measure: 'weight_reps' as Measure, equipmentType: 'other' as EquipmentType, archived: true };
          };
          const alternatives = alternativesOf(exercise);
          return {
            id: exercise.id,
            exerciseId: exercise.exerciseId,
            exercise: about(exercise.exerciseId),
            ...(exercise.restSeconds != null ? { restSeconds: exercise.restSeconds } : {}),
            ...(exercise.note ? { note: exercise.note } : {}),
            ...(exercise.superset ? { superset: exercise.superset } : {}),
            targets: exercise.targets.map(toTarget),
            ...(alternatives
              ? {
                  alternatives: alternatives.map((alternative) => ({ ...alternative, exercise: about(alternative.exerciseId) })),
                  rotation: exercise.rotation ?? 'rotate',
                  ...(lastDone.get(exercise.id) ? { lastDoneExerciseId: lastDone.get(exercise.id) } : {}),
                }
              : {}),
          };
        }),
      })),
    };
  }

  // ---------------------------------------------------------------- own plans (US2)

  /** A new own plan. Ids are assigned here; a retried `requestId` returns the original. */
  async create(userId: string, input: PlanInput & { requestId: string }): Promise<PlanDetail> {
    const retried = await this.plans.findOne({ userId, requestId: input.requestId }).lean<PlanRow>();
    if (retried) return this.detail(userId, String(retried._id));
    await this.assertUnderLimit(userId);
    const clean = await this.checked(userId, input, new Map(), new Map());
    try {
      const created = await this.plans.create({ userId, requestId: input.requestId, archived: false, ...clean });
      return this.detail(userId, String(created._id));
    } catch (error) {
      if ((error as { code?: number }).code !== 11000) throw error;
      const winner = await this.plans.findOne({ userId, requestId: input.requestId }).lean<PlanRow>();
      if (!winner) throw error;
      return this.detail(userId, String(winner._id));
    }
  }

  /**
   * Replaces the whole of an own plan (last write wins, research R1). An item that carries an `id`
   * keeps it, so sessions keep pointing at their workout; an unknown `id` is refused rather than
   * trusted; items without one are new; items left out are removed.
   */
  async replace(userId: string, id: string, input: PlanInput): Promise<PlanDetail> {
    const row = await this.own(userId, id);
    const workoutIds = new Map(row.workouts.map((workout) => [workout.id, workout]));
    const exerciseIds = new Map(
      row.workouts.flatMap((workout) => workout.exercises.map((exercise) => [exercise.id, exercise] as const)),
    );
    const clean = await this.checked(userId, input, workoutIds, exerciseIds);
    // Issue #15: a day whose exercises change gets a new revision. A save that carries an older
    // revision and would change the day refuses instead of undoing the newer edit.
    const workouts = clean.workouts.map((workout, index) => {
      const stored = workoutIds.get(workout.id);
      if (!stored) return workout;
      const revision = stored.revision ?? 0;
      if (dayKey(stored.exercises) === dayKey(workout.exercises)) return { ...workout, ...(revision ? { revision } : {}) };
      const sent = input.workouts[index]?.revision;
      if (sent !== undefined && sent < revision) throw planChanged(stored.name);
      return { ...workout, revision: revision + 1 };
    });
    // An optional field left out of the save is removed, not kept.
    const unset = {
      ...(clean.description === undefined ? { description: 1 } : {}),
      ...(clean.trainingDays === undefined ? { trainingDays: 1 } : {}),
    };
    await this.plans.updateOne(
      { _id: row._id, userId },
      {
        $set: {
          name: clean.name,
          workouts,
          ...(clean.description !== undefined ? { description: clean.description } : {}),
          ...(clean.trainingDays !== undefined ? { trainingDays: clean.trainingDays } : {}),
        },
        ...(Object.keys(unset).length ? { $unset: unset } : {}),
      },
      { runValidators: true },
    );
    return this.detail(userId, id);
  }

  /** LP-530: "Use this plan": makes any plan the caller can see their current one. */
  async use(userId: string, id: string, day: string, now = new Date()): Promise<{ id: string }> {
    const row = await this.readable(userId, id);
    if (!row.workouts.length) throw new BadRequestException('This plan has no workouts yet.');
    await this.profile?.choosePlan(userId, { planId: String(row._id), day, at: now });
    return { id };
  }

  /** LP-521: makes a workout of an own plan the next one, until the plan is trained again. */
  async chooseNext(userId: string, id: string, workoutId: string, now = new Date(), day = now.toISOString().slice(0, 10)): Promise<void> {
    const row = await this.own(userId, id);
    if (!row.workouts.some((workout) => workout.id === workoutId)) throw new NotFoundException(`Workout ${workoutId} not found in this plan`);
    await this.plans.updateOne({ _id: row._id, userId }, { $set: { nextUp: { workoutId, day, at: now } } });
    await this.profile?.markPlanChosen(userId, day);
  }

  /**
   * LP-556: the next workout of any plan the caller can see: the one named, or with `skip` the one
   * after it. The skipped one is named, not "whatever is next", so a request sent twice skips once.
   */
  async setNext(userId: string, id: string, input: { workoutId: string; skip?: boolean }, day: string, now = new Date()): Promise<{ id: string; nextWorkout: { id: string; name: string } }> {
    const row = await this.readable(userId, id);
    const ids = row.workouts.map((workout) => workout.id);
    if (!ids.includes(input.workoutId)) throw new NotFoundException(`Workout ${input.workoutId} not found in this plan`);
    const next = input.skip ? workoutAfterSkip(ids, input.workoutId) : input.workoutId;
    const workout = row.workouts.find((each) => each.id === next);
    if (!workout) throw new BadRequestException('This plan has no other workout to go to.');
    if (row.userId) await this.chooseNext(userId, id, workout.id, now, day);
    // A ready-made plan is everyone's row, so the choice is kept with the person's own.
    else await this.profile?.choosePlan(userId, { planId: String(row._id), day, at: now, workoutId: workout.id });
    return { id, nextWorkout: { id: workout.id, name: workout.name } };
  }

  /**
   * Issue #15: replaces one day's exercises of an own plan, and only that day, if it is still at
   * `revision`. Validated as a whole plan, so a day this leaves invalid is refused. 409
   * `PLAN_CHANGED` when the day moved on since it was reviewed.
   */
  async replaceDay(
    userId: string,
    id: string,
    workoutId: string,
    revision: number,
    exercises: PlanInput['workouts'][number]['exercises'],
  ): Promise<void> {
    const row = await this.own(userId, id);
    const stored = row.workouts.find((workout) => workout.id === workoutId);
    if (!stored) throw new NotFoundException(`Workout ${workoutId} not found in this plan`);
    if ((stored.revision ?? 0) !== revision) throw planChanged(stored.name);
    const input: PlanInput = {
      name: row.name,
      ...(row.description ? { description: row.description } : {}),
      workouts: row.workouts.map((workout) => ({
        id: workout.id,
        name: workout.name,
        exercises: workout.id === workoutId ? exercises : workout.exercises.map(toExerciseInput),
      })),
    };
    const clean = await this.checked(
      userId,
      input,
      new Map(row.workouts.map((workout) => [workout.id, workout])),
      new Map(row.workouts.flatMap((workout) => workout.exercises.map((exercise) => [exercise.id, exercise] as const))),
    );
    const day = clean.workouts.find((workout) => workout.id === workoutId);
    if (!day) throw new NotFoundException(`Workout ${workoutId} not found in this plan`);
    const atRevision = revision === 0 ? { $or: [{ revision: 0 }, { revision: { $exists: false } }] } : { revision };
    const result = await this.plans.updateOne(
      { _id: row._id, userId, workouts: { $elemMatch: { id: workoutId, ...atRevision } } },
      { $set: { 'workouts.$[day].exercises': day.exercises, 'workouts.$[day].revision': revision + 1 } },
      { arrayFilters: [{ 'day.id': workoutId }], runValidators: true },
    );
    if (!result.matchedCount) throw planChanged(stored.name);
  }

  /**
   * Adds a workout (day) to the end of an own plan, with the id the caller chose. Validated as a
   * whole plan, so a full plan refuses. Adding an id the plan already has changes nothing, which
   * is what makes a retry safe.
   */
  async addDay(
    userId: string,
    id: string,
    day: { id: string; name: string; exercises: PlanInput['workouts'][number]['exercises'] },
  ): Promise<void> {
    const row = await this.own(userId, id);
    if (row.workouts.some((workout) => workout.id === day.id)) return;
    const input: PlanInput = {
      name: row.name,
      ...(row.description ? { description: row.description } : {}),
      workouts: [
        ...row.workouts.map((workout) => ({ id: workout.id, name: workout.name, exercises: workout.exercises.map(toExerciseInput) })),
        day,
      ],
    };
    const clean = await this.checked(
      userId,
      input,
      new Map<string, unknown>([...row.workouts.map((workout) => [workout.id, workout] as const), [day.id, day]]),
      new Map(row.workouts.flatMap((workout) => workout.exercises.map((exercise) => [exercise.id, exercise] as const))),
    );
    const added = clean.workouts[clean.workouts.length - 1];
    await this.plans.updateOne(
      { _id: row._id, userId, 'workouts.id': { $ne: day.id } },
      { $push: { workouts: added } },
      { runValidators: true },
    );
  }

  /** Any plan the caller can see, as a new own plan with new ids. Never linked to the original. */
  async copy(userId: string, id: string, requestId: string): Promise<PlanDetail> {
    const retried = await this.plans.findOne({ userId, requestId }).lean<PlanRow>();
    if (retried) return this.detail(userId, String(retried._id));
    const source = await this.readable(userId, id);
    await this.assertUnderLimit(userId);
    const suffix = ' (copy)';
    const created = await this.plans.create({
      userId,
      requestId,
      archived: false,
      name: `${source.name.slice(0, PLAN_LIMITS.name - suffix.length)}${suffix}`,
      ...(source.description ? { description: source.description } : {}),
      copiedFrom: { planId: String(source._id), name: source.name },
      workouts: source.workouts.map((workout) => ({
        id: newId(),
        name: workout.name,
        exercises: workout.exercises.map((exercise) => ({
          id: newId(),
          exerciseId: exercise.exerciseId,
          ...(exercise.restSeconds != null ? { restSeconds: exercise.restSeconds } : {}),
          ...(exercise.note ? { note: exercise.note } : {}),
          ...(exercise.superset ? { superset: exercise.superset } : {}),
          targets: exercise.targets.map(toTarget),
          ...rotationOf(exercise),
        })),
      })),
    });
    return this.detail(userId, String(created._id));
  }

  // ---------------------------------------------------------------- copies from posts (spec 036)

  /** Where a member's copy of a post is: a whole plan, or one workout inside a plan of theirs. */
  async copyOfPost(userId: string, postId: string): Promise<{ planId: string; planWorkoutId?: string } | undefined> {
    const whole = await this.plans.findOne({ userId, postImportKey: postId }).lean<PlanRow>();
    if (whole) return { planId: String(whole._id) };
    const holding = await this.plans.findOne({ userId, 'workouts.id': postId }).lean<PlanRow>();
    return holding ? { planId: String(holding._id), planWorkoutId: postId } : undefined;
  }

  /**
   * LP-536: how many accounts have a copy of each of these posts, as `{postId, n}` rows, for the read
   * that counts likes and comments. Counted from the copies kept now, so a deleted one stops counting.
   */
  copiesOfPosts(ids: readonly string[]): { coll: string; pipeline: Exclude<PipelineStage, PipelineStage.Merge | PipelineStage.Out>[] } {
    return {
      coll: this.plans.collection.name,
      pipeline: [
        { $match: { $or: [{ postImportKey: { $in: [...ids] } }, { 'workouts.id': { $in: [...ids] } }] } },
        { $project: { userId: 1, postId: { $concatArrays: [['$postImportKey'], '$workouts.id'] } } },
        { $unwind: '$postId' },
        { $match: { postId: { $in: [...ids] } } },
        { $group: { _id: { postId: '$postId', userId: '$userId' } } },
        { $group: { _id: '$_id.postId', n: { $sum: 1 } } },
        { $project: { _id: 0, postId: '$_id', n: 1 } },
      ],
    };
  }

  /**
   * A post's workouts as a new own plan, marked with where it came from. Validated like any plan,
   * so the copier's own limits and exercise visibility apply. A retried `requestId` returns the
   * plan it made.
   */
  async importFromPost(
    userId: string,
    input: PlanInput & { requestId: string },
    source: { postId: string; sharedBy: { label: string; postId?: string; authorId?: string } },
  ): Promise<string> {
    const plan = await this.create(userId, input);
    await this.plans.updateOne({ _id: plan.id, userId }, { $set: { postImportKey: source.postId, sharedBy: source.sharedBy } });
    return plan.id;
  }

  /**
   * A post's single workout as a new day of an own plan. The day's id is the post's, which is
   * what makes a repeat find it again (`copyOfPost`) and `addDay` refuse to add it twice.
   */
  async importDayFromPost(
    userId: string,
    planId: string,
    day: { name: string; exercises: PlanInput['workouts'][number]['exercises'] },
    source: { postId: string; sharedBy: { label: string; postId?: string; authorId?: string } },
  ): Promise<void> {
    await this.addDay(userId, planId, { id: source.postId, ...day });
    await this.plans.updateOne(
      { _id: planId, userId },
      { $set: { 'workouts.$[day].sharedBy': source.sharedBy } },
      { arrayFilters: [{ 'day.id': source.postId }] },
    );
  }

  /** Own plans only. Sessions started from it keep their frozen names and suggestions. */
  async remove(userId: string, id: string): Promise<{ id: string; deleted: true }> {
    const row = await this.own(userId, id);
    await this.plans.deleteOne({ _id: row._id, userId });
    return { id, deleted: true };
  }

  private async assertUnderLimit(userId: string) {
    if ((await this.plans.countDocuments({ userId })) >= PLAN_LIMITS.ownPlans) {
      throw new ConflictException({
        code: 'PLAN_LIMIT',
        message: `You can keep up to ${PLAN_LIMITS.ownPlans} plans. Delete one to make room.`,
      });
    }
  }

  /** The caller's own plan; shared and other people's plans are a 404, as for exercises. */
  private async own(userId: string, id: string): Promise<PlanRow> {
    if (!isValidObjectId(id)) throw new NotFoundException(`Plan ${id} not found`);
    const row = await this.plans.findOne({ _id: id, userId }).lean<PlanRow>();
    if (!row) throw new NotFoundException(`Plan ${id} not found`);
    return row;
  }

  /**
   * Trims and checks a plan, resolving ids: a sent id must be one of `known`, each at most once.
   * Exercises must be shared or the caller's own (archived own ones too, so a plan keeps working
   * after its exercise is deleted).
   */
  private async checked(
    userId: string,
    input: PlanInput,
    knownWorkouts: Map<string, unknown>,
    knownExercises: Map<string, unknown>,
  ) {
    const ids = [...new Set(input.workouts.flatMap((w) => w.exercises.flatMap((e) => slotOptions(e))))].filter(isValidObjectId);
    const rows = await this.exercises
      .find({ _id: { $in: ids }, $or: [{ userId: { $exists: false } }, { userId }] })
      .select('measure')
      .lean<{ _id: unknown; measure: string }[]>();
    const measures = new Map(rows.map((row) => [String(row._id), row.measure as Measure]));
    const days = [...new Set(input.trainingDays ?? [])].filter((day) => Number.isInteger(day) && day >= 1 && day <= 7).sort((a, b) => a - b);
    const plan: PlanInput = {
      name: input.name.trim(),
      description: input.description?.trim() || undefined,
      workouts: input.workouts.map((workout) => ({
        ...workout,
        name: workout.name.trim(),
        exercises: workout.exercises.map((exercise) => ({
          ...exercise,
          note: exercise.note?.trim() || undefined,
          targets: exercise.targets.map(toTarget),
          ...(exercise.alternatives
            ? {
                alternatives: exercise.alternatives.map((alternative) => ({
                  exerciseId: alternative.exerciseId,
                  ...(alternative.targets?.length ? { targets: alternative.targets.map(toTarget) } : {}),
                  ...(alternative.restSeconds != null ? { restSeconds: alternative.restSeconds } : {}),
                })),
              }
            : {}),
        })),
      })),
    };
    const problems = validatePlan(plan, (exerciseId) => measures.get(exerciseId));
    if (problems.length) {
      throw new BadRequestException({ message: problems.map((p) => p.message), problems });
    }
    const seen = new Set<string>();
    const resolve = (id: string | undefined, known: Map<string, unknown>) => {
      if (id === undefined) return newId();
      if (!known.has(id) || seen.has(id)) throw new BadRequestException(`Unknown or repeated id ${id} in this plan.`);
      seen.add(id);
      return id;
    };
    return {
      name: plan.name,
      description: plan.description,
      trainingDays: days.length ? days : undefined,
      workouts: plan.workouts.map((workout) => ({
        id: resolve(workout.id, knownWorkouts),
        name: workout.name,
        exercises: workout.exercises.map((exercise) => ({
          id: resolve(exercise.id, knownExercises),
          exerciseId: exercise.exerciseId,
          ...(exercise.restSeconds != null ? { restSeconds: exercise.restSeconds } : {}),
          ...(exercise.note ? { note: exercise.note } : {}),
          ...(exercise.superset ? { superset: exercise.superset } : {}),
          targets: exercise.targets,
          ...rotationOf(exercise),
        })),
      })),
    };
  }

  /** The raw plan, shared or the caller's own (archived ones too), or 404. */
  async readable(userId: string, id: string): Promise<PlanRow> {
    if (!isValidObjectId(id)) throw new NotFoundException(`Plan ${id} not found`);
    const row = await perRequest(`plan:${userId}:${id}`, async () => this.plans.findOne(this.visible(userId, { _id: id })).lean<PlanRow>());
    if (!row) throw new NotFoundException(`Plan ${id} not found`);
    return row;
  }
}

const newId = () => new Types.ObjectId().toHexString();

type SessionRef = { planId: string; planWorkoutId: string };
function refsOf(rows: { plan?: SessionRef; planUpdate?: SessionRef; day: string; startedAt?: Date }[]): PlanSessionRef[] {
  return rows.flatMap((row) => {
    const ref = row.plan ?? row.planUpdate;
    if (!ref) return [];
    return [{ planId: ref.planId, planWorkoutId: ref.planWorkoutId, day: row.day, startedAt: row.startedAt ? new Date(row.startedAt).getTime() : 0 }];
  });
}

const sharedBy = (value: { label: string; postId?: string; authorId?: string }) => ({
  label: value.label,
  ...(value.postId ? { postId: value.postId } : {}),
  ...(value.authorId ? { authorId: value.authorId } : {}),
});

type StoredExercise = TrainingPlan['workouts'][number]['exercises'][number];

/** A stored plan exercise as input, without Mongo's extras. */
export function toExerciseInput(exercise: StoredExercise) {
  return {
    id: exercise.id,
    exerciseId: exercise.exerciseId,
    ...(exercise.restSeconds != null ? { restSeconds: exercise.restSeconds } : {}),
    ...(exercise.note ? { note: exercise.note } : {}),
    ...(exercise.superset ? { superset: exercise.superset } : {}),
    targets: exercise.targets.map(toTarget),
    ...rotationOf(exercise),
  };
}

/** Spec 056: a slot's alternatives without Mongo's extras, or undefined for a plain slot. */
export function alternativesOf(exercise: { alternatives?: readonly { exerciseId: string; targets?: readonly PlanTarget[]; restSeconds?: number | null }[] }) {
  if (!exercise.alternatives?.length) return undefined;
  return exercise.alternatives.map((alternative) => ({
    exerciseId: alternative.exerciseId,
    ...(alternative.targets?.length ? { targets: alternative.targets.map(toTarget) } : {}),
    ...(alternative.restSeconds != null ? { restSeconds: alternative.restSeconds } : {}),
  }));
}

/** Spec 056: `alternatives` and `rotation` to spread into a stored or input slot; nothing for a plain one. */
export function rotationOf(exercise: { alternatives?: readonly { exerciseId: string; targets?: readonly PlanTarget[]; restSeconds?: number | null }[]; rotation?: 'rotate' | 'pick' }) {
  const alternatives = alternativesOf(exercise);
  return alternatives ? { alternatives, rotation: exercise.rotation ?? ('rotate' as const) } : {};
}

/** A day's exercises as a comparable string: what a revision tracks (the name is not part of it). */
function dayKey(exercises: readonly StoredExercise[]): string {
  return JSON.stringify(exercises.map(toExerciseInput));
}

/** Issue #15: the day was changed since the caller read it. */
export function planChanged(dayName: string) {
  return new ConflictException({
    code: 'PLAN_CHANGED',
    message: `${dayName} was changed since you opened it. Review it again.`,
  });
}

const stamp = (row: PlanRow) => (row.updatedAt ?? row.createdAt)?.getTime() ?? 0;

/** A stored target without Mongo's extras: only the fields that are set. */
export function toTarget(target: PlanTarget): PlanTarget {
  const out: PlanTarget = { type: target.type ?? 'working' };
  for (const field of ['reps', 'repsMax', 'weightGrams', 'assistGrams', 'durationSeconds', 'distanceMeters'] as const) {
    const value = target[field];
    if (value !== undefined && value !== null) out[field] = value;
  }
  return out;
}

/** An own plan keeps its chosen next workout; a ready-made one's is in the person's last choice (LP-556). */
function chosenNext(row: PlanRow, choice?: PlanChoice): ChosenNext | undefined {
  if (!row.userId) return choice?.workoutId && choice.planId === String(row._id) ? { workoutId: choice.workoutId, at: new Date(choice.at).getTime() } : undefined;
  return row.nextUp ? { workoutId: row.nextUp.workoutId, at: new Date(row.nextUp.at).getTime() } : undefined;
}

function toListItem(row: PlanRow): PlanListItem {
  return {
    id: String(row._id),
    name: row.name,
    ...(row.description ? { description: row.description } : {}),
    isOwn: Boolean(row.userId),
    workoutCount: row.workouts.length,
    exerciseCount: row.workouts.reduce((total, workout) => total + workout.exercises.length, 0),
    ...(row.trainingDays?.length ? { trainingDays: [...row.trainingDays] } : {}),
  };
}
