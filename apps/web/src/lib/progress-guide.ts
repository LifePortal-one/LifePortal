'use client';

import type { ProgressAngle, ProgressPhotosView } from '@life-portal/shared-types';
import { api } from './api';
import { todayLocal } from './local-day';
import { fetchStoredFile } from './stored-file';

/**
 * LP-568: the last photo of an angle, which the progress camera shows as a guide, got ready before
 * the camera opens and asked for again until it is there.
 *
 * Its links are read here and never through `useApi`: the app keeps a copy of what `useApi` read on
 * the phone, link included, and a signed link stops working after two hours. The camera was given
 * the dead link of an earlier day and showed no photo. The pictures stay in memory only.
 */
export interface ProgressGuide {
  photoId: string;
  url: string;
  thumbUrl?: string;
}

/** Well inside the two hours a link works. */
const LINK_MS = 60 * 60 * 1000;
export const GUIDE_RETRY_MS = 3000;

const guides = new Map<string, { at: number; guide: Promise<ProgressGuide | null> }>();
const pictures = new Map<string, Promise<Blob>>();
/** What has arrived, for a camera that opens now and must not wait. */
const arrived = new Map<string, Blob>();
let round = 0;

const keyOf = (angle?: ProgressAngle) => angle ?? 'none';

/** The last photo of an angle (none: without an angle), with fresh links. `null`: there is none. */
export function guideFor(angle?: ProgressAngle): Promise<ProgressGuide | null> {
  const key = keyOf(angle);
  const known = guides.get(key);
  if (known && Date.now() - known.at < LINK_MS) return known.guide;
  const guide = api.get<ProgressPhotosView>(`/training/progress?angle=${key}&today=${todayLocal()}&full=1`).then((view): ProgressGuide | null => {
    const last = view.photos[0];
    const url = last?.photoUrl ?? last?.thumbUrl;
    return last && url ? { photoId: last.id, url, ...(last.thumbUrl ? { thumbUrl: last.thumbUrl } : {}) } : null;
  });
  const entry = { at: Date.now(), guide };
  guides.set(key, entry);
  // A failed read is not an answer: the next one asks again.
  guide.catch(() => guides.get(key) === entry && guides.delete(key));
  return guide;
}

/** The guide's picture itself. A failure forgets the link too, so asking again starts fresh. */
export function guidePicture(guide: ProgressGuide, angle?: ProgressAngle): Promise<Blob> {
  const known = pictures.get(guide.photoId);
  if (known) return known;
  const started = round;
  const picture = fetchStoredFile(guide.url).then((blob) => {
    if (!blob) throw new Error('The last photo could not be loaded.');
    // Signed out meanwhile: the last account's photo is not kept.
    if (started === round) arrived.set(guide.photoId, blob);
    return blob;
  });
  pictures.set(guide.photoId, picture);
  picture.catch(() => {
    pictures.delete(guide.photoId);
    guides.delete(keyOf(angle));
  });
  return picture;
}

export const guidePictureNow = (guide: ProgressGuide): Blob | undefined => arrived.get(guide.photoId);

/**
 * Called where the photo slots show (the finish sheet, Progress photos): the empty slots' guides
 * one after another, so a slow connection is not split between them. `withPictures` is false for an
 * app build that fetches the picture itself: there only the links help.
 */
export async function prepareGuides(angles: (ProgressAngle | undefined)[], withPictures: boolean, live: () => boolean = () => true): Promise<void> {
  // A photo may have been added or deleted since: the last one is asked for anew.
  for (const angle of angles) guides.delete(keyOf(angle));
  for (const angle of angles) {
    if (!live()) return;
    try {
      const guide = await guideFor(angle);
      if (guide && withPictures && live()) await guidePicture(guide, angle);
    } catch {
      // Only a head start: the camera asks again itself.
    }
  }
}

/** Sign-out: nothing of the last account's photos stays in memory. */
export function forgetGuides() {
  round += 1;
  guides.clear();
  pictures.clear();
  arrived.clear();
}
