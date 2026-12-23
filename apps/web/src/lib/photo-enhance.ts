'use client';

import type { ProgressPhoto } from '@life-portal/shared-types';
import {
  alignPhoto,
  applyGain,
  bodyBox,
  commonCrop,
  emptyBackground,
  IDENTITY,
  overBackground,
  sampling,
  toneGain,
  warp,
  warpMask,
  type Matrix3,
  type Pixels,
  type Rect,
  type Size,
} from '@life-portal/shared-domain';
import { api } from './api';
import { findPerson } from './photo-pose';
import { fetchStoredFile } from './stored-file';

/**
 * LP-501: Enhance. Photos are moved, turned, scaled and relit as a whole so they lie over each
 * other; the maths is `shared-domain/photo-align`. Everything happens on this device and only on
 * screen: the photos kept are never changed, and nothing made here is stored.
 */
export type CompareBackground = 'original' | 'plain' | 'before' | 'after' | 'own';

const COMPARE_EDGE = 1200;

function draw(source: CanvasImageSource, from: Rect, to: Size): ImageData {
  const canvas = document.createElement('canvas');
  canvas.width = to.width;
  canvas.height = to.height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('This device could not draw the photo.');
  context.imageSmoothingQuality = 'high';
  context.drawImage(source, from.x, from.y, from.width, from.height, 0, 0, to.width, to.height);
  return context.getImageData(0, 0, to.width, to.height);
}

async function open(blob: Blob): Promise<{ image: HTMLImageElement; done: () => void }> {
  const url = URL.createObjectURL(blob);
  const image = new Image();
  image.src = url;
  try {
    await image.decode();
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
  return { image, done: () => URL.revokeObjectURL(url) };
}

/** A stored photo's pixels, at most `edge` on its longer side. */
export async function photoPixels(url: string, edge: number): Promise<ImageData> {
  const blob = await fetchStoredFile(url);
  if (!blob) throw new Error('A photo could not be loaded.');
  const { image, done } = await open(blob);
  try {
    const size = { width: image.naturalWidth, height: image.naturalHeight };
    const scale = Math.min(1, edge / Math.max(size.width, size.height));
    return draw(image, { x: 0, y: 0, ...size }, { width: Math.round(size.width * scale), height: Math.round(size.height * scale) });
  } finally {
    done();
  }
}

/** The joints kept with the photo, or found now and kept for next time. */
export async function poseOf(photo: ProgressPhoto, pixels: ImageData): Promise<number[]> {
  if (photo.pose) return photo.pose;
  return keepPose(photo, (await findPerson(pixels, false)).pose);
}

function keepPose(photo: ProgressPhoto, pose: number[]): number[] {
  // Only saves the next look: without it nothing is lost.
  if (!photo.pose) void api.put(`/training/progress/photos/${photo.id}/pose`, { pose }).catch(() => undefined);
  return pose;
}

/** The photo filling the frame, for one that cannot be lined up. */
export function coverMatrix(size: Size, frame: Size): Matrix3 {
  const scale = Math.max(frame.width / size.width, frame.height / size.height);
  return [scale, 0, (frame.width - size.width * scale) / 2, 0, scale, (frame.height - size.height * scale) / 2, 0, 0, 1];
}

/** The theme's own surface colour, behind a corner no photo covers and as the plain background. */
function surface(size: Size): Pixels {
  const [r, g, b] = getComputedStyle(document.documentElement).getPropertyValue('--surface-raised').trim().split(/\s+/).map(Number);
  const data = new Uint8ClampedArray(size.width * size.height * 4);
  for (let at = 0; at < data.length; at += 4) {
    data[at] = r;
    data[at + 1] = g;
    data[at + 2] = b;
    data[at + 3] = 255;
  }
  return { ...size, data };
}

/** Over the surface colour where the photo does not reach. */
export function solid(photo: Pixels, under = surface(photo)): Pixels {
  const data = new Uint8ClampedArray(photo.data);
  for (let at = 0; at < data.length; at += 4) {
    const part = data[at + 3] / 255;
    if (part === 1) continue;
    for (let channel = 0; channel < 3; channel++) data[at + channel] = data[at + channel] * part + under.data[at + channel] * (1 - part);
    data[at + 3] = 255;
  }
  return { width: photo.width, height: photo.height, data };
}

function toUrl(photo: Pixels): Promise<string> {
  const canvas = document.createElement('canvas');
  canvas.width = photo.width;
  canvas.height = photo.height;
  canvas.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(photo.data), photo.width, photo.height), 0, 0);
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(URL.createObjectURL(blob)) : reject(new Error('The photo could not be drawn.'))), 'image/jpeg', 0.92));
}

interface Side {
  photo: ProgressPhoto;
  pixels: ImageData;
  /** Lined up and relit. */
  drawn: Pixels;
  sample: Matrix3;
  mask?: Uint8ClampedArray;
}

export interface EnhancedPair {
  beforeUrl: string;
  afterUrl: string;
}

/** Thrown when the two photos cannot be lined up honestly: they are shown as they are. */
export class NotAlignable extends Error {}

/**
 * Two photos being compared. The later one stays where it is and the earlier one is moved to it.
 * What was worked out is kept, so choosing another background only redraws.
 */
export class PhotoPair {
  private sides: Promise<[Side, Side]> | null = null;

  constructor(
    private readonly before: ProgressPhoto & { photoUrl: string },
    private readonly after: ProgressPhoto & { photoUrl: string },
  ) {}

  private async lineUp(): Promise<[Side, Side]> {
    const [first, second] = await Promise.all([photoPixels(this.before.photoUrl, COMPARE_EDGE), photoPixels(this.after.photoUrl, COMPARE_EDGE)]);
    const frame = { width: second.width, height: second.height };
    const reference = { ...frame, pose: await poseOf(this.after, second), camera: this.after.camera };
    const moved = alignPhoto(reference, { width: first.width, height: first.height, pose: await poseOf(this.before, first), camera: this.before.camera });
    if (!moved) throw new NotAlignable();
    const crop = commonCrop(frame, [{ size: first, matrix: moved.matrix }], bodyBox(reference));
    const out = { width: Math.round(crop.width), height: Math.round(crop.height) };
    const side = (photo: ProgressPhoto, pixels: ImageData, matrix: Matrix3): Side => {
      const sample = sampling(matrix, crop, out);
      return { photo, pixels, sample, drawn: warp(pixels, sample, out) };
    };
    const [a, b] = [side(this.before, first, moved.matrix), side(this.after, second, IDENTITY)];
    a.drawn = applyGain(a.drawn, toneGain(b.drawn, a.drawn));
    return [a, b];
  }

  private async cutOut(side: Side): Promise<Uint8ClampedArray> {
    if (!side.mask) {
      const { mask } = await findPerson(side.pixels, true);
      if (!mask) throw new Error('The background could not be told apart in one of the photos.');
      side.mask = warpMask(mask, side.pixels, side.sample, side.drawn);
    }
    return side.mask;
  }

  async show(background: CompareBackground, own?: Blob): Promise<EnhancedPair> {
    this.sides ??= this.lineUp().catch((error: unknown) => {
      this.sides = null;
      throw error;
    });
    const [a, b] = await this.sides;
    let [first, second] = [solid(a.drawn), solid(b.drawn)];
    if (background !== 'original') {
      const [maskA, maskB] = [await this.cutOut(a), await this.cutOut(b)];
      if (background === 'before') second = overBackground(b.drawn, maskB, emptyBackground(first, maskA));
      else if (background === 'after') first = overBackground(a.drawn, maskA, emptyBackground(second, maskB));
      else {
        const behind = background === 'own' && own ? await ownBackground(own, a.drawn) : surface(a.drawn);
        [first, second] = [overBackground(a.drawn, maskA, behind), overBackground(b.drawn, maskB, behind)];
      }
    }
    const [beforeUrl, afterUrl] = await Promise.all([toUrl(first), toUrl(second)]);
    return { beforeUrl, afterUrl };
  }
}

/** The person's own picture filling the frame. It is only read here: never sent or kept. */
async function ownBackground(blob: Blob, frame: Size): Promise<Pixels> {
  const { image, done } = await open(blob);
  try {
    const scale = Math.max(frame.width / image.naturalWidth, frame.height / image.naturalHeight);
    const [width, height] = [frame.width / scale, frame.height / scale];
    return draw(image, { x: (image.naturalWidth - width) / 2, y: (image.naturalHeight - height) / 2, width, height }, { width: frame.width, height: frame.height });
  } finally {
    done();
  }
}

const KEY = 'lp.progress.enhance';
/** Remembered on the device; off until chosen, since the first use downloads the pose reader. */
export function enhanceChosen(): boolean {
  try {
    return window.localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}
export function chooseEnhance(on: boolean): void {
  try {
    window.localStorage.setItem(KEY, on ? '1' : '0');
  } catch {
    // Private browsing: it lasts as long as the screen.
  }
}
