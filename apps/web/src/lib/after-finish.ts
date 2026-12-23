'use client';

import type { Audience, ProgressAngle, ProgressPhotoCamera, TrainingPostPreview, TrainingPostSelection, WorkoutPhoto } from '@life-portal/shared-types';
import { api } from './api';
import { revalidate } from './hooks';
import { mealPhotoBase64, prepareImage, uploadMedia } from './media';

/** LP-116: the photo kept with a workout: 1600 px, re-drawn on the phone (no location). */
export const WORKOUT_PHOTO_EDGE = 1600;
export const WORKOUT_THUMB_EDGE = 400;

/** A photo chosen for a workout, ready to send: the two JPEGs and a preview. */
export interface WorkoutPhotoDraft {
  file: Blob;
  photo: string;
  thumb: string;
  previewUrl: string;
  /** LP-501: how the phone was held, for a progress photo taken with the app's camera. */
  camera?: ProgressPhotoCamera;
}

export async function workoutPhotoDraft(file: Blob): Promise<WorkoutPhotoDraft> {
  const [photo, thumb] = await Promise.all([mealPhotoBase64(file, WORKOUT_PHOTO_EDGE), mealPhotoBase64(file, WORKOUT_THUMB_EDGE)]);
  return { file, photo, thumb, previewUrl: URL.createObjectURL(file) };
}

/** Keeps a photo with a workout (replacing any). */
export async function putWorkoutPhoto(sessionId: string, draft: WorkoutPhotoDraft): Promise<WorkoutPhoto> {
  return api.put<WorkoutPhoto>(`/training/sessions/${sessionId}/photo`, { photo: draft.photo, thumb: draft.thumb });
}

/**
 * What the finish sheet asked for, done once the workout is on the server (its recap has loaded):
 * the photo kept with the workout, and the workout posted. A post is the person's own choice and
 * goes out with the default audience they could change in the sheet; weights only if they said
 * so. Its photo travels the post media path (its own copy, like any post photo).
 */
export interface AfterFinish {
  photo?: WorkoutPhotoDraft;
  /** Spec 055: progress photos for the workout's day, each in its slot (an angle in Plus). */
  progress?: { angle?: ProgressAngle; label: string; draft: WorkoutPhotoDraft }[];
  /** `includePhoto`: the workout photo goes with the post (the person's choice; on by default). */
  post?: { audience: Audience; includeSets: boolean; includePhoto: boolean; caption: string; requestId: string };
}

export type AfterFinishStep = 'photo' | 'progress' | 'post';

export async function runAfterFinish(
  sessionId: string,
  /** The workout's day: progress photos belong to it. */
  day: string,
  after: AfterFinish,
  report: (step: AfterFinishStep, state: 'working' | 'done' | 'failed', detail?: string) => void,
  /** Only these steps (a retry); all that were asked for when absent. */
  only?: AfterFinishStep[],
): Promise<void> {
  if (after.photo && (!only || only.includes('photo'))) {
    report('photo', 'working');
    try {
      await putWorkoutPhoto(sessionId, after.photo);
      report('photo', 'done');
      void revalidate('/training/sessions');
    } catch (caught) {
      report('photo', 'failed', caught instanceof Error ? caught.message : undefined);
    }
  }
  if (after.progress?.length && (!only || only.includes('progress'))) {
    report('progress', 'working');
    try {
      for (const item of after.progress) {
        await api.put(`/training/progress/photos?today=${day}`, {
          day,
          ...(item.angle ? { angle: item.angle } : {}),
          sessionId,
          photo: item.draft.photo,
          thumb: item.draft.thumb,
          ...(item.draft.camera ? { camera: item.draft.camera } : {}),
        });
      }
      report('progress', 'done');
      void revalidate('/training/progress');
    } catch (caught) {
      report('progress', 'failed', caught instanceof Error ? caught.message : undefined);
    }
  }
  if (after.post && (!only || only.includes('post'))) {
    report('post', 'working');
    try {
      const training: TrainingPostSelection = { kind: 'workout', sessionId, ...(after.post.includeSets ? { includeSets: true } : {}) };
      const preview = await api.post<TrainingPostPreview>('/posts/preview', { training });
      // The photo goes with the post when it can; a post without it is still the post asked for.
      let mediaIds: string[] = [];
      let withoutPhoto = false;
      if (after.photo && after.post.includePhoto) {
        try {
          mediaIds = [await uploadMedia(await prepareImage(after.photo.file), () => undefined, new AbortController().signal, { sizes: true })];
        } catch {
          withoutPhoto = true;
        }
      }
      const post = await api.post<{ id: string }>('/posts', {
        training,
        trainingHash: preview.trainingHash,
        allowCopy: true,
        ...(mediaIds.length ? { mediaIds } : {}),
        title: '',
        caption: after.post.caption.trim().slice(0, 1000),
        audience: after.post.audience,
        requestId: after.post.requestId,
      });
      void revalidate('/posts');
      report('post', 'done', withoutPhoto ? `${post.id}:nophoto` : post.id);
    } catch (caught) {
      report('post', 'failed', caught instanceof Error ? caught.message : undefined);
    }
  }
}
