'use client';

import { PROGRESS_POSE_POINTS } from '@life-portal/shared-types';
import { NATIVE_BUILD, SITE_URL } from './native-build';

/**
 * LP-501: finds the joints and the outline of a person in a photo, on this device. The model and
 * its WebAssembly come from this site (`/pose/`), never a CDN, and no photo leaves the device.
 *
 * The package is pinned: from 1.0 it reports its use to Google (`odml.pa.googleapis.com`), which
 * the website's CSP would stop but the apps have none (`photo-pose.spec.ts` refuses such a version).
 * About 13 MB, fetched the first time it is needed; the apps fetch the two large files from the
 * website instead of carrying them in every live update (`build-native-bundle.mjs`).
 */
export const POSE_PACKAGE_VERSION = '0.10.35';
const LARGE_FILES = NATIVE_BUILD ? SITE_URL : '';
const MODEL = `${LARGE_FILES}/pose/pose_landmarker_full-1.task`;
/** The model's own numbering of `PROGRESS_POSE_POINTS`. */
const MODEL_INDEX = [0, 7, 8, 11, 12, 23, 24, 25, 26, 27, 28];

export interface FoundPerson {
  /** `ProgressPhoto.pose`; empty when nobody was found. */
  pose: number[];
  /** One byte a pixel of the picture given: 255 is the person. Only when asked for. */
  mask?: Uint8ClampedArray;
}

type Landmarker = import('@mediapipe/tasks-vision').PoseLandmarker;
let landmarker: Promise<Landmarker> | null = null;

async function load(): Promise<Landmarker> {
  const [{ PoseLandmarker }, model] = await Promise.all([
    import('@mediapipe/tasks-vision'),
    fetch(MODEL).then(async (response) => {
      if (!response.ok) throw new Error(`The pose model answered ${response.status}.`);
      return new Uint8Array(await response.arrayBuffer());
    }),
  ]);
  return PoseLandmarker.createFromOptions(
    { wasmLoaderPath: `/pose/vision-${POSE_PACKAGE_VERSION}.js`, wasmBinaryPath: `${LARGE_FILES}/pose/vision-${POSE_PACKAGE_VERSION}.wasm` },
    { baseOptions: { modelAssetBuffer: model, delegate: 'CPU' }, runningMode: 'IMAGE', numPoses: 1, outputSegmentationMasks: true },
  );
}

export async function findPerson(picture: ImageData, wantMask: boolean): Promise<FoundPerson> {
  // A failed download is tried again next time.
  landmarker ??= load().catch((error: unknown) => {
    landmarker = null;
    throw error;
  });
  const result = (await landmarker).detect(picture);
  try {
    const points = result.landmarks[0];
    if (!points) return { pose: [] };
    const round = (value: number) => Math.round(Math.min(4, Math.max(-3, value)) * 10_000) / 10_000;
    const pose = PROGRESS_POSE_POINTS.flatMap((_, index) => {
      const point = points[MODEL_INDEX[index]];
      return [round(point.x), round(point.y), round(point.visibility ?? 0)];
    });
    const found = wantMask ? result.segmentationMasks?.[0] : undefined;
    if (!found || found.width !== picture.width || found.height !== picture.height) return { pose };
    return { pose, mask: Uint8ClampedArray.from(found.getAsFloat32Array(), (value) => value * 255) };
  } finally {
    result.close();
  }
}
