'use client';

import { actingPageId } from './identity';
import { useRouter } from 'next/navigation';
import { useCallback, useMemo, useRef, useState } from 'react';
import type {
  ExerciseListItem,
  PlanDetail,
  PlannedExercise,
  ProgressPhotoCamera,
  SessionDetail,
  SessionExercise,
  SessionListItem,
  SessionPage,
  SetPatch,
  WorkoutSet,
  SetValues,
  SetType,
} from '@life-portal/shared-types';
import { chosenOption, hasAlternatives, optionRest, optionTargets, type RotationSlot } from '@life-portal/shared-domain';
import { api, ApiError, NetworkError } from './api';
import { useApi } from './hooks';
import { useLiveConnected } from './live';
import { getWithOfflineCopy } from './offline/reads';
import { enqueueWrite, outbox, outboxItems, subscribeOutbox, useOutbox } from './offline/runtime';
import { moduleWrites } from './offline/settling';
import { newObjectId, plannedRowId } from './offline/planned-row-id';
import {
  createdIds,
  localSession,
  metaOf,
  overlayCurrent,
  overlayHistory,
  overlaySession,
  type OfflineRow,
  type TrainingWriteMeta,
} from './offline/training-overlay';
import { earlierEditsOf } from './offline/conflicts';
import type { OutboxItem, WriteMethod } from './offline/types';
import { afterTrainingWrite } from './training-after-write';
import { clearDrafts } from './training-drafts';
import { CURRENT_KEY, planKey, revalidateTraining, sessionKey, useWorkoutDay } from './training';

/**
 * Workouts that work without a connection (spec 028, issue #17), built on the outbox (spec 027).
 *
 * Every change to a workout — starting one, adding, swapping, moving or removing an exercise,
 * logging, correcting or unticking a set, notes, finishing, deleting — is a write kept on the
 * device and sent in order. Each create carries an id chosen here, so later writes can refer to a
 * row the server has not seen yet, and a retry is answered with the same row. The screens read
 * the server's last copy (kept on the device) with those writes applied (`training-overlay.ts`),
 * so a workout looks the same offline, after a reload, and once synced.
 *
 * Records, ranks, levels and tournaments stay the server's: nothing here computes them, and the
 * workout says that sets not yet sent are not counted.
 */

/** The exercises a workout may use offline (own, recent, in plans), kept on the device. */
export const OFFLINE_EXERCISES_KEY = '/training/exercises/offline';

// ------------------------------------------------------------------ what the screens read

const writesOf = moduleWrites('training.', async (item, result) => {
  const meta = metaOf(item);
  await (meta ? afterTrainingWrite(meta, result) : revalidateTraining());
});
const isTraining = writesOf.owns;

if (typeof window !== 'undefined') {
  // An online start that finds a workout already open (a stale screen, another device) with
  // nothing logged in it yet is simply dropped, and the open workout shown — what starting did
  // before spec 028. Once something was logged against it, the person decides (sync sheet).
  subscribeOutbox(() => {
    const items = outboxItems();
    for (const item of items) {
      if (item.kind !== 'training.start' || item.state !== 'conflict' || item.lastErrorCode !== 'SESSION_CONFLICT') continue;
      if (items.some((other) => other.dependsOn?.includes(item.id))) continue;
      void outbox.discard(item.id).then(() => revalidateTraining());
    }
  });
}

/**
 * The training writes to apply, in order: everything still on the device except writes the server
 * refused (those are listed for the person to retry or discard, not shown as done), then the
 * acknowledged ones still settling.
 */
export function useTrainingWrites(): TrainingWriteMeta[] {
  const items = writesOf.useItems();
  return useMemo(
    () => items.map(metaOf).filter((meta): meta is TrainingWriteMeta => Boolean(meta)),
    [items],
  );
}

/** The plan-day update for one workout still on this device, if any (pending, or refused). */
export function usePlanUpdateItem(sessionId: string): OutboxItem | undefined {
  const snapshot = useOutbox();
  return snapshot.items.find((item) => item.kind === 'training.plan-update' && metaOf(item)?.sessionId === sessionId);
}

/** For the workout screen's notes: whether writes are waiting offline, and the latest refusal. */
export function useTrainingSync(): { waiting: number; offline: boolean; error: string | null } {
  const snapshot = useOutbox();
  return useMemo(() => {
    const training = snapshot.items.filter(isTraining);
    const waiting = training.filter((item) => item.state === 'pending' || item.state === 'auth');
    const refused = training.filter((item) => item.state === 'error' || item.state === 'conflict');
    return {
      waiting: waiting.length,
      offline: snapshot.offline && waiting.length > 0,
      error: refused.length ? (refused[refused.length - 1].lastError ?? 'Could not save.') : null,
    };
  }, [snapshot]);
}

/**
 * Spec 028: a workout started on this device while another was open (usually on another device).
 * The server never merges the two; the person resolves it in the sync sheet.
 */
export function isSessionConflict(item: OutboxItem): boolean {
  return item.state === 'conflict' && item.lastErrorCode === 'SESSION_CONFLICT' && Boolean(item.lastErrorData?.['openSessionId']);
}

/**
 * Finishes the workout that is open on the server (at its last set; one with no sets is
 * discarded, as finishing an empty workout is), then sends this device's workout again.
 */
export async function finishOtherAndRetry(item: OutboxItem): Promise<void> {
  const openId = item.lastErrorData?.['openSessionId'];
  if (!openId) return;
  try {
    await api.post(`${base(openId)}/finish`, { at: 'lastSet' });
  } catch (caught) {
    if (!(caught instanceof ApiError) || caught.code !== 'EMPTY_SESSION') throw caught;
    await api.delete(base(openId));
  }
  await outbox.retry(item.id);
  await revalidateTraining();
}

/**
 * Spec 034: saves a workout refused as recorded too long ago with the times the person confirmed
 * (`movedToToday`). Each write is replaced in place, dependents before the start, so none of
 * them can be sent with the old times.
 */
export async function saveMovedWorkout(writes: readonly { id: string; body: unknown; meta: unknown }[]): Promise<void> {
  for (const write of writes) await outbox.replace(write.id, { id: crypto.randomUUID(), body: write.body, meta: write.meta });
  await revalidateTraining();
}

/** Gives up the training writes the server refused. Explicit: the person pressed Discard. */
export async function discardRefusedTraining(): Promise<void> {
  for (const item of outboxItems()) {
    if (isTraining(item) && (item.state === 'error' || item.state === 'conflict')) await outbox.discard(item.id);
  }
}

/** The open workout, with this device's writes applied. */
export function useCurrentSession(enabled = true) {
  const liveUp = useLiveConnected();
  // Spec 040: a page never has a workout.
  const result = useApi<SessionDetail | null | undefined>(enabled && !actingPageId() ? CURRENT_KEY : null, {
    // A workout started on another device shows up when this one comes back to the app.
    revalidateOnFocus: true,
    // LP-135: while one is open, a set logged on another device (or from the lock screen) shows
    // here without a pull to refresh: the live connection says so (LP-374). Asked for once a
    // minute only while that is down, and only while the page is visible (SWR's default).
    refreshInterval: (latest) => (latest?.status === 'open' && !liveUp ? 60_000 : 0),
  });
  const writes = useTrainingWrites();
  const data = useMemo(
    () => (result.data === undefined && !writes.length ? undefined : overlayCurrent(result.data ?? null, writes) ?? undefined),
    [result.data, writes],
  );
  const usable = data !== undefined || result.data !== undefined;
  // LP-324: the server answered that no workout is open, and this device has none waiting.
  const none = result.data === null && data === undefined;
  return { ...result, data, none, error: usable ? undefined : result.error, isLoading: result.isLoading && !usable };
}

/** One workout (History), with this device's writes applied; one made offline exists only here. */
export function useSessionDetail(id: string) {
  const result = useApi<SessionDetail>(sessionKey(id));
  const writes = useTrainingWrites();
  const mine = useMemo(() => writes.filter((meta) => meta.sessionId === id), [writes, id]);
  const data = useMemo(() => {
    if (result.data) return overlaySession(result.data, mine) ?? undefined;
    return localSession(id, mine) ?? undefined;
  }, [result.data, mine, id]);
  return { ...result, data, error: data ? undefined : result.error, isLoading: result.isLoading && !data };
}

/** History's first page, with workouts that exist only on this device at the top. */
export function useHistoryPage() {
  const result = useApi<SessionPage>('/training/sessions');
  const writes = useTrainingWrites();
  const data = useMemo<SessionPage | undefined>(() => {
    if (!result.data && !writes.length) return undefined;
    const sessions: SessionListItem[] = overlayHistory(result.data?.sessions ?? [], writes);
    return { ...(result.data ?? {}), sessions };
  }, [result.data, writes]);
  return { ...result, data, error: data ? undefined : result.error, isLoading: result.isLoading && !data };
}

// ------------------------------------------------------------------ writes

/** Items still on the device that create any of `ids`: a write about those ids waits for them. */
function creatorsOf(ids: (string | undefined)[]): string[] {
  const wanted = new Set(ids.filter(Boolean));
  return outboxItems()
    .filter((item) => {
      const meta = metaOf(item);
      return meta ? createdIds(meta).some((id) => wanted.has(id)) : false;
    })
    .map((item) => item.id);
}

function referencedIds(meta: TrainingWriteMeta): string[] {
  switch (meta.op) {
    case 'start':
      return [];
    case 'exercise.add':
      return [meta.sessionId];
    case 'exercise.swap':
      return [meta.sessionId, meta.fromId];
    case 'exercise.remove':
    case 'exercise.patch':
      return [meta.sessionId, meta.workoutExerciseId];
    case 'exercise.order':
      return [meta.sessionId, ...meta.ids];
    case 'set.add':
      return [meta.sessionId, meta.workoutExerciseId];
    case 'set.patch':
    case 'set.remove':
      return [meta.sessionId, meta.setId];
    default:
      return [meta.sessionId];
  }
}

async function write(
  meta: TrainingWriteMeta,
  request: { method: WriteMethod; path: string; body?: unknown },
  label: string,
  id: string = crypto.randomUUID(),
): Promise<void> {
  // A plan-day update is worked out from the finished workout, so it waits for all of it; so do
  // its photos (LP-138), which need the workout on the server.
  const dependsOn =
    meta.op === 'plan-update' || meta.op === 'photo.put' || meta.op === 'progress.put'
      ? outboxItems().filter((item) => metaOf(item)?.sessionId === meta.sessionId).map((item) => item.id)
      : [
          ...creatorsOf(referencedIds(meta)),
          // Spec 030: a second edit of a row is made on top of the first, so it never overtakes it.
          ...earlierEditsOf(outboxItems(), { kind: `training.${meta.op}`, meta }),
        ];
  await enqueueWrite({
    id,
    kind: `training.${meta.op}`,
    ...request,
    meta,
    label,
    ...(dependsOn.length ? { dependsOn } : {}),
  });
}

/** A set's own values, as a new set would be logged with them. */
function setValueOf(set: Partial<WorkoutSet>): SetValues & { type?: SetType; rpe?: number; restSeconds?: number } {
  return Object.fromEntries(
    (['reps', 'weightGrams', 'assistGrams', 'durationSeconds', 'distanceMeters', 'type', 'rpe', 'restSeconds'] as const)
      .filter((field) => set[field] != null)
      .map((field) => [field, set[field]]),
  ) as SetValues & { type?: SetType; rpe?: number; restSeconds?: number };
}

const base = (sessionId: string) => `/training/sessions/${sessionId}`;

function rowFrom(exercise: Pick<ExerciseListItem, 'id' | 'name' | 'equipmentType' | 'measure' | 'primaryMuscles'>, id: string): OfflineRow {
  return {
    id,
    exerciseId: exercise.id,
    snapshot: {
      name: exercise.name,
      equipmentType: exercise.equipmentType,
      measure: exercise.measure,
      primaryMuscles: exercise.primaryMuscles,
    },
  };
}

/** The exercises kept for offline use, or none. Never throws. */
async function offlineExercises(): Promise<ExerciseListItem[]> {
  return getWithOfflineCopy<ExerciseListItem[]>(OFFLINE_EXERCISES_KEY).catch(() => []);
}

/**
 * Spec 056: one of a slot's options as an exercise to swap to, from the exercises kept on the
 * device; with only its frozen name, the details the device lacks are filled in on sync.
 */
export async function optionAsExercise(option: { exerciseId: string; name: string }, current: SessionExercise): Promise<ExerciseListItem> {
  const known = (await offlineExercises()).find((exercise) => exercise.id === option.exerciseId);
  return (
    known ??
    ({
      id: option.exerciseId,
      name: option.name,
      equipmentType: current.snapshot.equipmentType,
      measure: current.snapshot.measure,
      primaryMuscles: [],
    } as unknown as ExerciseListItem)
  );
}

/**
 * The rows a plan start makes, with the ids the server will give them, from the plan as this
 * device has it. The server copies the plan as it is when the start arrives; its copy wins on sync.
 */
/** Spec 056: a plan slot as the rotation reads it, from the plan as the device holds it. */
function rotationSlot(item: PlanDetail['workouts'][number]['exercises'][number]): RotationSlot {
  return {
    id: item.id,
    exerciseId: item.exerciseId,
    targets: item.targets,
    ...(item.restSeconds != null ? { restSeconds: item.restSeconds } : {}),
    ...(item.alternatives?.length
      ? {
          alternatives: item.alternatives.map((alternative) => ({
            exerciseId: alternative.exerciseId,
            ...(alternative.targets ? { targets: alternative.targets } : {}),
            ...(alternative.restSeconds != null ? { restSeconds: alternative.restSeconds } : {}),
          })),
        }
      : {}),
    ...(item.rotation ? { rotation: item.rotation } : {}),
  };
}

/**
 * Spec 056: what the "pick when starting" sheet needs. Registered by the app shell
 * (`StartPickHost`); resolves with the chosen exercise per slot, or `null` when the person backs
 * out (then nothing starts). Without a host, pick slots rotate like the others.
 */
export interface PickSlot {
  id: string;
  options: { exerciseId: string; name: string }[];
  lastDoneExerciseId?: string;
}
let pickPrompt: ((slots: PickSlot[]) => Promise<Record<string, string> | null>) | null = null;
export function setStartPickPrompt(prompt: typeof pickPrompt) {
  pickPrompt = prompt;
}

/** Thrown when the person backs out of the pick sheet: a start that did not happen, not an error. */
export class StartCancelled extends Error {
  constructor() {
    super('Start cancelled.');
    this.name = 'StartCancelled';
  }
}

async function plannedRows(
  plan: PlanDetail,
  planWorkoutId: string,
  requestId: string,
  choices: Record<string, string>,
): Promise<OfflineRow[] | undefined> {
  const day = plan.workouts.find((workout) => workout.id === planWorkoutId);
  if (!day?.exercises.length) return undefined;
  const known = new Map((await offlineExercises()).map((exercise) => [exercise.id, exercise]));
  return Promise.all(
    day.exercises.map(async (item) => {
      // Spec 056: the option this start uses, decided here (online or not) and sent as a choice,
      // so the server freezes the same one.
      const slot = rotationSlot(item);
      const exerciseId = chosenOption(slot, { choice: choices[item.id], lastDone: item.lastDoneExerciseId });
      if (hasAlternatives(slot)) choices[item.id] = exerciseId;
      const about = exerciseId === item.exerciseId ? item.exercise : (item.alternatives?.find((alternative) => alternative.exerciseId === exerciseId)?.exercise ?? item.exercise);
      const options = hasAlternatives(slot)
        ? [
            { exerciseId: item.exerciseId, name: item.exercise.name },
            ...(item.alternatives ?? []).map((alternative) => ({ exerciseId: alternative.exerciseId, name: alternative.exercise.name })),
          ]
            .map((option) => {
              const rest = optionRest(slot, option.exerciseId);
              return { ...option, targets: optionTargets(slot, option.exerciseId), ...(rest != null ? { restSeconds: rest } : {}) };
            })
        : undefined;
      return {
        id: await plannedRowId(requestId, item.id),
        exerciseId,
        snapshot: {
          name: about.name,
          equipmentType: about.equipmentType,
          measure: about.measure,
          primaryMuscles: known.get(exerciseId)?.primaryMuscles ?? [],
        },
        planned: {
          planExerciseId: item.id,
          ...(optionRest(slot, exerciseId) != null ? { restSeconds: optionRest(slot, exerciseId) } : {}),
          ...(item.note ? { note: item.note } : {}),
          targets: optionTargets(slot, exerciseId),
          ...(options ? { options } : {}),
        },
        ...(item.superset ? { superset: item.superset } : {}),
      };
    }),
  );
}

export const trainingWrites = {
  /**
   * Starts a workout — the plan's, when the plan and its day are on this device and the day has
   * exercises; otherwise an empty one (as Home's Play always fell back). Resolves with its id once
   * it is stored, connection or not.
   */
  async start(day: string, from?: { planId: string; planWorkoutId: string }): Promise<string> {
    const requestId = crypto.randomUUID();
    const sessionId = newObjectId();
    const startedAt = new Date().toISOString();
    let plan: PlanDetail | undefined;
    if (from) {
      try {
        plan = await getWithOfflineCopy<PlanDetail>(planKey(from.planId));
      } catch (caught) {
        if (caught instanceof NetworkError) throw new Error('This plan is not saved on this device. Start an empty workout instead.');
        // The plan is gone (deleted since this screen loaded): an empty workout, as Play always did.
        if (!(caught instanceof ApiError) || (caught.status !== 404 && caught.status !== 400)) throw caught;
      }
    }
    // Spec 056: slots set to "pick when starting" are asked first; backing out starts nothing.
    const choices: Record<string, string> = {};
    const planDay = plan && from ? plan.workouts.find((item) => item.id === from.planWorkoutId) : undefined;
    const picks = (planDay?.exercises ?? []).filter((item) => item.rotation === 'pick' && item.alternatives?.length);
    if (picks.length && pickPrompt) {
      const answered = await pickPrompt(
        picks.map((item) => ({
          id: item.id,
          options: [{ exerciseId: item.exerciseId, name: item.exercise.name }, ...(item.alternatives ?? []).map((alternative) => ({ exerciseId: alternative.exerciseId, name: alternative.exercise.name }))],
          ...(item.lastDoneExerciseId ? { lastDoneExerciseId: item.lastDoneExerciseId } : {}),
        })),
      );
      if (!answered) throw new StartCancelled();
      Object.assign(choices, answered);
    }
    const rows = plan && from ? await plannedRows(plan, from.planWorkoutId, requestId, choices) : undefined;
    const workout = rows && plan?.workouts.find((item) => item.id === from?.planWorkoutId);
    const usePlan = Boolean(rows && workout && from);
    await write(
      {
        op: 'start',
        sessionId,
        day,
        startedAt,
        rows: rows ?? [],
        ...(usePlan && from && plan && workout
          ? { plan: { planId: from.planId, planWorkoutId: from.planWorkoutId, planName: plan.name, workoutName: workout.name } }
          : {}),
      },
      {
        method: 'POST',
        path: '/training/sessions',
        body: { requestId, day, id: sessionId, startedAt, ...(usePlan && from ? from : {}), ...(usePlan && Object.keys(choices).length ? { choices } : {}) },
      },
      usePlan && workout ? `Start workout · ${workout.name}` : 'Start workout',
      requestId,
    );
    return sessionId;
  },

  addExercise(sessionId: string, exercise: ExerciseListItem): Promise<void> {
    const requestId = crypto.randomUUID();
    const id = newObjectId();
    return write(
      { op: 'exercise.add', sessionId, row: rowFrom(exercise, id) },
      { method: 'POST', path: `${base(sessionId)}/exercises`, body: { requestId, exerciseId: exercise.id, id } },
      `Add exercise · ${exercise.name}`,
      requestId,
    );
  },

  /** Replaces an exercise with no sets in place; planned targets carry over as the server does. */
  swap(sessionId: string, from: SessionExercise, exercise: ExerciseListItem): Promise<void> {
    const requestId = crypto.randomUUID();
    const id = newObjectId();
    // Spec 056: another of the slot's options brings its own planned sets, as the server does.
    const option = from.planned?.options?.find((candidate) => candidate.exerciseId === exercise.id);
    const planned: PlannedExercise | undefined = from.planned
      ? {
          ...from.planned,
          ...(option ? { restSeconds: option.restSeconds } : {}),
          targets: option
            ? option.targets
            : exercise.measure === from.snapshot.measure
              ? from.planned.targets
              : from.planned.targets.map((target) => ({ type: target.type })),
        }
      : undefined;
    return write(
      { op: 'exercise.swap', sessionId, fromId: from.id, row: { ...rowFrom(exercise, id), ...(planned ? { planned } : {}) } },
      { method: 'POST', path: `${base(sessionId)}/exercises/${from.id}/swap`, body: { requestId, exerciseId: exercise.id, id } },
      `Swap ${from.snapshot.name} for ${exercise.name}`,
      requestId,
    );
  },

  removeExercise(sessionId: string, exercise: Pick<SessionExercise, 'id' | 'snapshot'>): Promise<void> {
    return write(
      { op: 'exercise.remove', sessionId, workoutExerciseId: exercise.id },
      { method: 'DELETE', path: `${base(sessionId)}/exercises/${exercise.id}` },
      `Remove ${exercise.snapshot.name}`,
    );
  },

  /** Spec 030: every edit is made against the version shown (`STALE_EDIT` if it moved on). */
  patchExercise(
    sessionId: string,
    exercise: Pick<SessionExercise, 'id' | 'snapshot' | 'version'>,
    patch: { skipped?: boolean; restSeconds?: number | null; superset?: string | null; notes?: string },
  ): Promise<void> {
    const baseVersion = exercise.version ?? 0;
    return write(
      { op: 'exercise.patch', sessionId, workoutExerciseId: exercise.id, patch, baseVersion },
      { method: 'PATCH', path: `${base(sessionId)}/exercises/${exercise.id}`, body: { ...patch, baseVersion } },
      `Change ${exercise.snapshot.name}`,
    );
  },

  reorder(sessionId: string, ids: string[]): Promise<void> {
    return write(
      { op: 'exercise.order', sessionId, ids },
      { method: 'POST', path: `${base(sessionId)}/exercises/order`, body: { ids } },
      'Reorder exercises',
    );
  },

  logSet(
    sessionId: string,
    exercise: Pick<SessionExercise, 'id' | 'snapshot'>,
    value: SetValues & { type?: SetType; rpe?: number; restSeconds?: number },
  ): Promise<void> {
    const requestId = crypto.randomUUID();
    const setId = newObjectId();
    const loggedAt = new Date().toISOString();
    return write(
      { op: 'set.add', sessionId, workoutExerciseId: exercise.id, setId, loggedAt, value },
      {
        method: 'POST',
        path: `${base(sessionId)}/exercises/${exercise.id}/sets`,
        body: { requestId, id: setId, loggedAt, ...value },
      },
      `Set · ${exercise.snapshot.name}`,
      requestId,
    );
  },

  patchSet(sessionId: string, set: Pick<WorkoutSet, 'id' | 'version'>, patch: SetPatch): Promise<void> {
    const baseVersion = set.version ?? 0;
    const { id: _id, version: _version, workoutExerciseId, ...was } = set as WorkoutSet;
    return write(
      {
        op: 'set.patch',
        sessionId,
        setId: set.id,
        patch,
        baseVersion,
        // Spec 030: enough to log the set again if it was deleted on another device meanwhile.
        ...(workoutExerciseId ? { was: { workoutExerciseId, value: setValueOf(was as WorkoutSet) } } : {}),
      },
      { method: 'PATCH', path: `/training/sets/${set.id}`, body: { ...patch, baseVersion } },
      'Correct a set',
    );
  },

  removeSet(sessionId: string, setId: string): Promise<void> {
    return write({ op: 'set.remove', sessionId, setId }, { method: 'DELETE', path: `/training/sets/${setId}` }, 'Remove a set');
  },

  /**
   * Issue #15 offline: the update the person reviewed, sent with the day's revision it was
   * reviewed against. If the day changed since, the server refuses (`PLAN_CHANGED`) and the
   * person reviews it again; nothing is merged.
   */
  planUpdate(sessionId: string, requestId: string, revision: number, workoutName?: string): Promise<void> {
    return write(
      { op: 'plan-update', sessionId },
      { method: 'POST', path: `${base(sessionId)}/plan-update`, body: { requestId, revision } },
      `Update plan day${workoutName ? ` · ${workoutName}` : ''}`,
      requestId,
    );
  },

  patchSession(session: Pick<SessionDetail, 'id' | 'version'>, patch: { notes?: string; day?: string }): Promise<void> {
    const baseVersion = session.version ?? 0;
    return write(
      { op: 'session.patch', sessionId: session.id, patch, baseVersion },
      { method: 'PATCH', path: base(session.id), body: { ...patch, baseVersion } },
      'Workout notes',
    );
  },

  /** Finishes at now, or at the last set. The time is this device's, sent with it. */
  /** The workout paused: its clock stops, and the time does not count. Works offline. */
  pause(sessionId: string): Promise<void> {
    const at = new Date().toISOString();
    return write({ op: 'session.pause', sessionId, at }, { method: 'POST', path: `${base(sessionId)}/pause`, body: { at } }, 'Pause workout');
  },

  resume(sessionId: string): Promise<void> {
    const at = new Date().toISOString();
    return write({ op: 'session.resume', sessionId, at }, { method: 'POST', path: `${base(sessionId)}/resume`, body: { at } }, 'Resume workout');
  },

  finish(session: SessionDetail, at: 'now' | 'lastSet' = 'now'): Promise<void> {
    const endedAt = at === 'lastSet' && session.lastSetAt ? session.lastSetAt : new Date().toISOString();
    return write(
      { op: 'session.finish', sessionId: session.id, endedAt },
      { method: 'POST', path: `${base(session.id)}/finish`, body: { endedAt } },
      'Finish workout',
    ).then(() => clearDrafts(session.id));
  },

  remove(sessionId: string): Promise<void> {
    // Issue #32: rows typed but never ticked are no use once the workout is over.
    return write({ op: 'session.remove', sessionId }, { method: 'DELETE', path: base(sessionId) }, 'Delete workout').then(() =>
      clearDrafts(sessionId),
    );
  },

  /**
   * Issue #25: body weight from the finish sheet, against the day's version the sheet saw (0:
   * none). Never sent unless the person changed it and confirmed; a clash with a weigh-in made
   * elsewhere waits in the sync sheet for them to choose.
   */
  /**
   * LP-138: the finish sheet's workout photo, kept on the device until the workout is on the
   * server (a JSON write of the two re-drawn JPEGs, so it survives the app closing).
   */
  photo(sessionId: string, photo: { photo: string; thumb: string }): Promise<void> {
    return write(
      { op: 'photo.put', sessionId },
      { method: 'PUT', path: `/training/sessions/${sessionId}/photo`, body: { photo: photo.photo, thumb: photo.thumb } },
      'Workout photo',
    );
  },

  /** LP-138: a progress photo for the workout's day, the same way. */
  progressPhoto(sessionId: string, day: string, item: { angle?: string; photo: string; thumb: string; camera?: ProgressPhotoCamera }): Promise<void> {
    return write(
      { op: 'progress.put', sessionId, day },
      {
        method: 'PUT',
        path: `/training/progress/photos?today=${day}`,
        body: { day, ...(item.angle ? { angle: item.angle } : {}), sessionId, photo: item.photo, thumb: item.thumb, ...(item.camera ? { camera: item.camera } : {}) },
      },
      'Progress photo',
    );
  },

  weighIn(sessionId: string, input: { day: string; weightGrams: number }, seen: { version?: number } | undefined): Promise<void> {
    const baseVersion = seen ? (seen.version ?? 0) : 0;
    return write(
      { op: 'weighin.put', sessionId, day: input.day, weightGrams: input.weightGrams, baseVersion },
      { method: 'PUT', path: '/training/weigh-in', body: { ...input, baseVersion } },
      `Weigh-in · ${input.day}`,
    );
  },
};

/** Whether this workout still has writes on the device: its records and ranks are not final. */
export function hasUnsyncedWrites(writes: readonly TrainingWriteMeta[], sessionId: string): boolean {
  return writes.some(
    (meta) =>
      meta.sessionId === sessionId &&
      !['plan-update', 'weighin.put', 'photo.put', 'progress.put', 'session.pause', 'session.resume'].includes(meta.op),
  );
}

/**
 * Home's Play (issue #7): start the plan workout the card names, or an empty one, then open
 * Training. Works offline (spec 028). Taps while a start is being stored are ignored.
 */
export function useStartWorkout() {
  const router = useRouter();
  const workoutDay = useWorkoutDay();
  const [error, setError] = useState<string | null>(null);
  const starting = useRef(false);
  const start = useCallback(
    async (plan?: { planId: string; planWorkoutId: string }) => {
      if (starting.current) return;
      starting.current = true;
      setError(null);
      try {
        await trainingWrites.start(workoutDay(), plan);
        router.push('/training');
      } catch (caught) {
        if (caught instanceof StartCancelled) return;
        setError(caught instanceof Error ? caught.message : 'Could not start the workout.');
      } finally {
        starting.current = false;
      }
    },
    [router, workoutDay],
  );
  return { start, error };
}
