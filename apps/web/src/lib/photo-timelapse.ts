'use client';

import type { ProgressAngle, ProgressPhoto, ProgressPhotosView } from '@life-portal/shared-types';
import { alignPhoto, applyGain, bodyBox, commonCrop, IDENTITY, sampling, timelapsePick, toneGain, warp, type Alignment, type Size } from '@life-portal/shared-domain';
import { api } from './api';
import { todayLocal } from './local-day';
import { coverMatrix, photoPixels, poseOf, solid } from './photo-enhance';

/** More than this many photos are thinned out: a phone holds every frame in memory to play smoothly. */
const MAX_FRAMES = 120;

export interface TimelapseFilm {
  size: Size;
  frames: { day: string; pixels: ImageData }[];
  /** All the photos of this angle; `frames` may be fewer. */
  total: number;
  /** Photos that could not be lined up and are shown as they are. */
  loose: number;
}

/** Every photo of an angle (or of the single slot), oldest first; `full` with links to the full photos. */
export async function everyPhoto(angle: ProgressAngle | undefined, full: boolean): Promise<ProgressPhoto[]> {
  const photos = new Map<string, ProgressPhoto>();
  let before: string | undefined;
  do {
    const page: ProgressPhotosView = await api.get(`/training/progress?angle=${angle ?? 'none'}&today=${todayLocal()}${full ? '&full=1' : ''}${before ? `&before=${before}` : ''}`);
    page.photos.forEach((photo) => photos.set(photo.id, photo));
    before = page.nextCursor;
  } while (before);
  return [...photos.values()].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
}

export async function timelapsePhotos(angle: ProgressAngle | undefined): Promise<ProgressPhoto[]> {
  return (await everyPhoto(angle, true)).filter((photo) => photo.photoUrl);
}

/** Loads the frames, lined up on the newest photo when `enhance`. */
export async function makeTimelapse(all: ProgressPhoto[], enhance: boolean, onProgress: (done: number, of: number) => void, stopped: () => boolean): Promise<TimelapseFilm | null> {
  const photos = timelapsePick(all.map((photo) => photo.day), MAX_FRAMES).map((index) => all[index]);
  const edge = photos.length <= 40 ? 960 : 640;
  const loaded: { photo: ProgressPhoto; pixels: ImageData; pose?: number[] }[] = [];
  for (let start = 0; start < photos.length; start += 4) {
    if (stopped()) return null;
    const batch = photos.slice(start, start + 4);
    const pictures = await Promise.all(batch.map((photo) => photoPixels(photo.photoUrl as string, edge)));
    for (const [index, photo] of batch.entries()) {
      loaded.push({ photo, pixels: pictures[index], ...(enhance ? { pose: await poseOf(photo, pictures[index]) } : {}) });
      onProgress(loaded.length, photos.length);
      await breathe();
      if (stopped()) return null;
    }
  }
  const newest = [...loaded].reverse().find((each) => each.pose?.length) ?? loaded[loaded.length - 1];
  const frame: Size = { width: newest.pixels.width, height: newest.pixels.height };
  const reference = { ...frame, pose: newest.pose, camera: newest.photo.camera };
  const moves = loaded.map(({ photo, pixels, pose }): Alignment | null =>
    !enhance ? null : photo === newest.photo ? { matrix: IDENTITY, tilt: false } : alignPhoto(reference, { width: pixels.width, height: pixels.height, pose, camera: photo.camera }),
  );
  const crop = commonCrop(
    frame,
    loaded.flatMap(({ pixels }, index) => (moves[index] ? [{ size: pixels, matrix: moves[index].matrix }] : [])),
    bodyBox(reference),
  );
  const size = { width: Math.round(crop.width), height: Math.round(crop.height) };
  const model = warp(newest.pixels, sampling(IDENTITY, crop, size), size);
  const frames: TimelapseFilm['frames'] = [];
  for (const [index, each] of loaded.entries()) {
    if (stopped()) return null;
    const matrix = moves[index]?.matrix ?? coverMatrix(each.pixels, frame);
    let drawn = warp(each.pixels, sampling(matrix, crop, size), size);
    if (enhance && each !== newest) drawn = applyGain(drawn, toneGain(model, drawn));
    const { data } = solid(drawn);
    frames.push({ day: each.photo.day, pixels: new ImageData(new Uint8ClampedArray(data), size.width, size.height) });
    await breathe();
  }
  return { size, frames, total: all.length, loose: enhance ? moves.filter((move) => !move).length : 0 };
}

/** Lets the screen draw between photos. */
const breathe = () => new Promise((resolve) => setTimeout(resolve, 0));
