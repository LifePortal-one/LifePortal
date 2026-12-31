'use client';

import { Capacitor, registerPlugin } from '@capacitor/core';
import type { ProgressPhotoCamera } from '@life-portal/shared-types';
import { nativePlatform, nativePluginAvailable, nativePluginMethod } from './native';

/**
 * LP-179: the phone's own camera screen (`LpCameraPlugin.swift`, `LpCameraActivity.kt`), for
 * progress photos. It answers with the photo as a JPEG data URL (taken, or chosen from the library
 * in the camera), or nothing when the person closed it or refused the camera. The photo is turned
 * into a Blob here, without `fetch`, which the page's CSP keeps off `data:` addresses.
 */
interface LpCameraPlugin {
  capture(options: {
    title: string;
    hint: string;
    /** The last photo's link: the camera fetches it itself (builds since LP-568 until it arrives). */
    guideUrl?: string;
    /** LP-568: the last photo itself, when it was fetched ahead. Older builds ignore it. */
    guide?: string;
    overlay?: string;
    facing: 'user' | 'environment';
    timer: number;
    /** LP-501: also take the photo by itself when the person matches the guide. Older builds ignore it. */
    auto?: boolean;
    /** Which way the person faces the camera, so "to your left" is right. */
    pose?: 'front' | 'back' | 'side';
    guideOpacity: number;
  }): Promise<{ result: 'photo' | 'cancel' | 'denied'; dataUrl?: string; camera?: { down: number[]; focal: number } }>;
  /** LP-568: the guide for a camera that opened before it was known. */
  setGuide(options: { guide?: string; guideUrl?: string }): Promise<void>;
  pickPhotos(options: { limit: number; videos?: boolean }): Promise<{
    photos: string[];
    /** LP-181: in order; a video is a file the page reads through Capacitor's file address. */
    items?: { kind: 'image' | 'video'; dataUrl?: string; path?: string; type?: string }[];
  }>;
}

const LpCamera = registerPlugin<LpCameraPlugin>('LpCamera');

export async function openNativeCamera(options: Parameters<LpCameraPlugin['capture']>[0]): Promise<{ photo: Blob; camera?: ProgressPhotoCamera } | null> {
  const answer = await LpCamera.capture(options).catch(() => ({ result: 'cancel' as const, dataUrl: undefined, camera: undefined }));
  if (answer.result !== 'photo' || !answer.dataUrl) return null;
  const camera = heldAs(answer.camera);
  return { photo: dataUrlToBlob(answer.dataUrl), ...(camera ? { camera } : {}) };
}

/** LP-568: this build's camera takes the guide's picture, also after it opened. */
export const cameraTakesGuide = () => nativePluginMethod('LpCamera', 'setGuide');

export async function setNativeGuide(options: { guide?: string; guideUrl?: string }): Promise<void> {
  await LpCamera.setGuide(options).catch(() => undefined);
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('The photo could not be read.'));
    reader.readAsDataURL(blob);
  });
}

/** Only what the server will take: a wrong reading must never cost the person their photo. */
export function heldAs(camera: { down: number[]; focal: number } | undefined): ProgressPhotoCamera | undefined {
  if (!camera || !Array.isArray(camera.down) || camera.down.length !== 3 || ![...camera.down, camera.focal].every(Number.isFinite)) return undefined;
  const length = Math.hypot(...camera.down);
  if (length < 0.9 || length > 1.1 || camera.focal < 0.2 || camera.focal > 10) return undefined;
  const [x, y, z] = camera.down.map((value) => Math.round((value / length) * 10_000) / 10_000);
  return { down: [x, y, z], focal: Math.round(camera.focal * 10_000) / 10_000 };
}

export function dataUrlToBlob(dataUrl: string): Blob {
  const [head, body = ''] = dataUrl.split(',');
  const type = /data:([^;]+)/.exec(head ?? '')?.[1] ?? 'image/jpeg';
  const binary = atob(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return new Blob([bytes], { type });
}

/**
 * LP-180: the iPhone photo library straight from a glass button, without the web file input's
 * "Photo Library / Take Photo / Choose Files" menu (and the glass press left behind under it).
 * Null where the app cannot: then the web input is used, from the same tap.
 */
export function canPickNatively(): boolean {
  return nativePlatform() === 'ios' && nativePluginAvailable('LpCamera');
}

/**
 * A file the app wrote (a recorded or picked video), read through Capacitor's file address. For a
 * video the app's file server answers with a plain response, not an HTTP one, so `fetch` sees
 * status 0 and `ok` false even though the whole file arrived: what counts is that bytes came.
 */
export async function readNativeFile(path: string): Promise<Blob> {
  const response = await fetch(Capacitor.convertFileSrc(path));
  const blob = await response.blob();
  if (!blob.size) throw new Error(`The video could not be read (${response.status}).`);
  return blob;
}

export async function pickNativePhotos(limit: number, options: { videos?: boolean } = {}): Promise<File[]> {
  const answer = await LpCamera.pickPhotos({ limit, ...(options.videos ? { videos: true } : {}) }).catch(() => ({ photos: [] as string[], items: undefined }));
  // An app build from before videos answers only `photos`.
  const items = answer.items ?? answer.photos.map((dataUrl) => ({ kind: 'image' as const, dataUrl }));
  const files = await Promise.all(
    items.map(async (item, index): Promise<File | null> => {
      if (item.kind === 'image' && item.dataUrl) return new File([dataUrlToBlob(item.dataUrl)], `photo-${index + 1}.jpg`, { type: 'image/jpeg' });
      if (item.kind === 'video' && item.path) {
        const blob = await readNativeFile(item.path).catch(() => null);
        const type = item.type ?? 'video/quicktime';
        return blob ? new File([blob], `video-${index + 1}.${type === 'video/mp4' ? 'mp4' : 'mov'}`, { type }) : null;
      }
      return null;
    }),
  );
  return files.filter((file): file is File => file !== null);
}
