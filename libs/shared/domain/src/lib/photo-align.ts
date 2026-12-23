import { PROGRESS_POSE_POINTS, type ProgressPhotoCamera, type ProgressPosePoint } from '@life-portal/shared-types';

/**
 * LP-501: lining up two progress photos so they can be compared. Everything here moves, turns,
 * scales or relights a *whole* photo; nothing stretches part of a body and nothing is generated.
 *
 * Tilt is corrected only from how the phone was really held (`camera`), never guessed from the
 * body: a guess could make legs longer or a waist narrower. The rest is one similarity transform
 * (turn, one scale for both directions, move) fitted to the middle of the ears, shoulders, hips,
 * knees and ankles: joints along the body's length, which do not change as a person gains or loses.
 */
export interface Size {
  width: number;
  height: number;
}
export interface Pixels extends Size {
  data: Uint8ClampedArray;
}
/** Row-major 3 × 3: maps a pixel (x, y, 1) to another picture's pixels, after dividing by the third. */
export type Matrix3 = readonly [number, number, number, number, number, number, number, number, number];
type Point = readonly [number, number];
type Vector3 = readonly [number, number, number];

export const IDENTITY: Matrix3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

export function multiply(a: Matrix3, b: Matrix3): Matrix3 {
  const at = (row: number, column: number) => a[row * 3] * b[column] + a[row * 3 + 1] * b[column + 3] + a[row * 3 + 2] * b[column + 6];
  return [at(0, 0), at(0, 1), at(0, 2), at(1, 0), at(1, 1), at(1, 2), at(2, 0), at(2, 1), at(2, 2)];
}

export function invert(m: Matrix3): Matrix3 {
  const [a, b, c, d, e, f, g, h, i] = m;
  const A = e * i - f * h;
  const B = f * g - d * i;
  const C = d * h - e * g;
  const det = a * A + b * B + c * C;
  return [A / det, (c * h - b * i) / det, (b * f - c * e) / det, B / det, (a * i - c * g) / det, (c * d - a * f) / det, C / det, (b * g - a * h) / det, (a * e - b * d) / det];
}

export function mapPoint(m: Matrix3, [x, y]: Point): [number, number] {
  const w = m[6] * x + m[7] * y + m[8];
  return [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w];
}

/** Beyond this the phone was somewhere else, not just tilted, and turning the picture cannot help. */
const MAX_TILT_DEGREES = 20;

/**
 * The photo as the same camera would have taken it held as `to` was. Turning a camera on the spot
 * is exactly a homography, so this is real geometry and not a guess. Null when there is no need or
 * it is too far.
 */
export function tiltMatrix(size: Size, from: ProgressPhotoCamera, to: ProgressPhotoCamera): Matrix3 | null {
  const a = unit(from.down);
  const b = unit(to.down);
  if (!a || !b || !(from.focal > 0.2 && from.focal < 10)) return null;
  const cos = a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  if (cos < Math.cos((MAX_TILT_DEGREES * Math.PI) / 180)) return null;
  // The smallest turn that takes one "down" to the other (Rodrigues).
  const v: Vector3 = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const cross: Matrix3 = [0, -v[2], v[1], v[2], 0, -v[0], -v[1], v[0], 0];
  const square = multiply(cross, cross);
  const turn = IDENTITY.map((value, index) => value + cross[index] + square[index] / (1 + cos)) as unknown as Matrix3;
  const f = from.focal * Math.max(size.width, size.height);
  const cx = size.width / 2;
  const cy = size.height / 2;
  return multiply([f, 0, cx, 0, f, cy, 0, 0, 1], multiply(turn, [1 / f, 0, -cx / f, 0, 1 / f, -cy / f, 0, 0, 1]));
}

function unit(v: readonly number[]): Vector3 | null {
  const length = Math.hypot(v[0], v[1], v[2]);
  return length > 0.5 && length < 2 ? [v[0] / length, v[1] / length, v[2] / length] : null;
}

const VISIBLE = 0.5;
/** Left and right of each level of the body, and how much it counts (a head nods; hips do not). */
const LEVELS: readonly { left: ProgressPosePoint; right: ProgressPosePoint; weight: number }[] = [
  { left: 'leftEar', right: 'rightEar', weight: 0.4 },
  { left: 'leftShoulder', right: 'rightShoulder', weight: 1 },
  { left: 'leftHip', right: 'rightHip', weight: 1 },
  { left: 'leftKnee', right: 'rightKnee', weight: 0.8 },
  { left: 'leftAnkle', right: 'rightAnkle', weight: 1 },
];

/** A joint in pixels, or null when it is hidden or outside the photo. */
function joint(pose: readonly number[], name: ProgressPosePoint, size: Size): Point | null {
  const at = PROGRESS_POSE_POINTS.indexOf(name) * 3;
  const [x, y, visibility] = [pose[at], pose[at + 1], pose[at + 2]];
  if (x === undefined || y === undefined || !(visibility >= VISIBLE)) return null;
  if (x < -0.02 || x > 1.02 || y < -0.02 || y > 1.02) return null;
  return [x * size.width, y * size.height];
}

const middle = (a: Point, b: Point): Point => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

export interface AlignInput extends Size {
  pose?: readonly number[];
  camera?: ProgressPhotoCamera;
}
export interface Alignment {
  /** The photo's pixels to the reference's pixels. */
  matrix: Matrix3;
  /** Whether the phone's tilt was corrected too. */
  tilt: boolean;
}

/** How `photo` must be moved to lie over `reference`; null when the bodies cannot be matched. */
export function alignPhoto(reference: AlignInput, photo: AlignInput): Alignment | null {
  if (!reference.pose?.length || !photo.pose?.length) return null;
  const tilt = reference.camera && photo.camera ? tiltMatrix(photo, photo.camera, reference.camera) : null;
  const from: Point[] = [];
  const to: Point[] = [];
  const weights: number[] = [];
  for (const level of LEVELS) {
    const [rl, rr] = [joint(reference.pose, level.left, reference), joint(reference.pose, level.right, reference)];
    const [pl, pr] = [joint(photo.pose, level.left, photo), joint(photo.pose, level.right, photo)];
    // From the side one half hides the other: then the same visible joint is used in both.
    const pair: [Point, Point] | null = rl && rr && pl && pr ? [middle(rl, rr), middle(pl, pr)] : rl && pl ? [rl, pl] : rr && pr ? [rr, pr] : null;
    if (!pair) continue;
    to.push(pair[0]);
    from.push(tilt ? mapPoint(tilt, pair[1]) : pair[1]);
    weights.push(level.weight);
  }
  if (from.length < 2) return null;
  const length = spread(to);
  if (length < reference.height * 0.15 || spread(from) < photo.height * 0.1) return null;
  const fit = similarity(from, to, weights);
  if (!fit) return null;
  const scale = Math.hypot(fit[0], fit[3]) * (Math.max(photo.width, photo.height) / Math.max(reference.width, reference.height));
  const turned = Math.abs(Math.atan2(fit[3], fit[0]));
  if (scale < 0.4 || scale > 2.5 || turned > (25 * Math.PI) / 180) return null;
  // Joints that still lie far apart are two different poses: moving the picture would mislead.
  const off = Math.max(...from.map((point, index) => distance(mapPoint(fit, point), to[index])));
  if (off > length * 0.15) return null;
  return { matrix: tilt ? multiply(fit, tilt) : fit, tilt: !!tilt };
}

const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const spread = (points: readonly Point[]) => Math.max(...points.map((a) => Math.max(...points.map((b) => distance(a, b)))));

/** Least squares: the turn, single scale and move that best take `from` to `to`. */
export function similarity(from: readonly Point[], to: readonly Point[], weights: readonly number[]): Matrix3 | null {
  const total = weights.reduce((sum, weight) => sum + weight, 0);
  const mean = (points: readonly Point[], axis: 0 | 1) => points.reduce((sum, point, index) => sum + point[axis] * weights[index], 0) / total;
  const [fx, fy, tx, ty] = [mean(from, 0), mean(from, 1), mean(to, 0), mean(to, 1)];
  let size = 0;
  let along = 0;
  let across = 0;
  from.forEach((point, index) => {
    const [x, y] = [point[0] - fx, point[1] - fy];
    const [u, v] = [to[index][0] - tx, to[index][1] - ty];
    size += weights[index] * (x * x + y * y);
    along += weights[index] * (x * u + y * v);
    across += weights[index] * (x * v - y * u);
  });
  if (!(size > 0)) return null;
  const a = along / size;
  const b = across / size;
  return [a, -b, tx - a * fx + b * fy, b, a, ty - b * fx - a * fy, 0, 0, 1];
}

export interface Rect extends Size {
  x: number;
  y: number;
}

/** The part of the photo the body's visible joints are in, with room for the head, hands and feet. */
export function bodyBox(photo: AlignInput): Rect | null {
  const points = PROGRESS_POSE_POINTS.map((name) => joint(photo.pose ?? [], name, photo)).filter((point): point is Point => point !== null);
  if (points.length < 3) return null;
  const [xs, ys] = [points.map((point) => point[0]), points.map((point) => point[1])];
  const margin = (Math.max(...ys) - Math.min(...ys)) * 0.12;
  const x = Math.max(0, Math.min(...xs) - margin);
  const y = Math.max(0, Math.min(...ys) - margin);
  return { x, y, width: Math.min(photo.width, Math.max(...xs) + margin) - x, height: Math.min(photo.height, Math.max(...ys) + margin) - y };
}

/**
 * The largest part of the reference's frame, same shape, that every moved photo covers, so no empty
 * corners show. Never cuts into `keep` (the body) and never closer than 1.35×; when neither is
 * possible the whole frame is used and an uncovered corner stays clear.
 */
export function commonCrop(frame: Size, photos: readonly { size: Size; matrix: Matrix3 }[], keep: Rect | null): Rect {
  const inverses = photos.map((photo) => ({ size: photo.size, inverse: invert(photo.matrix) }));
  const covered = (rect: Rect) =>
    inverses.every(({ size, inverse }) =>
      [
        [rect.x, rect.y],
        [rect.x + rect.width, rect.y],
        [rect.x, rect.y + rect.height],
        [rect.x + rect.width, rect.y + rect.height],
      ].every((corner) => {
        const [x, y] = mapPoint(inverse, corner as unknown as Point);
        return x >= -1 && y >= -1 && x <= size.width + 1 && y <= size.height + 1;
      }),
    );
  const steps = 8;
  for (let part = 1; part >= 1 / 1.35; part -= 0.01) {
    const [width, height] = [frame.width * part, frame.height * part];
    let best: { rect: Rect; away: number } | null = null;
    for (let i = 0; i <= steps; i++) {
      for (let j = 0; j <= steps; j++) {
        const rect = { x: ((frame.width - width) * i) / steps, y: ((frame.height - height) * j) / steps, width, height };
        if (keep && (keep.x < rect.x - 1 || keep.y < rect.y - 1 || keep.x + keep.width > rect.x + width + 1 || keep.y + keep.height > rect.y + height + 1)) continue;
        if (!covered(rect)) continue;
        const away = Math.hypot(i - steps / 2, j - steps / 2);
        if (!best || away < best.away) best = { rect, away };
      }
    }
    if (best) return best.rect;
  }
  return { x: 0, y: 0, width: frame.width, height: frame.height };
}

/** From a pixel of an `out`-sized picture of `crop` back to the photo's own pixel. */
export function sampling(matrix: Matrix3, crop: Rect, out: Size): Matrix3 {
  return multiply(invert(matrix), [crop.width / out.width, 0, crop.x, 0, crop.height / out.height, crop.y, 0, 0, 1]);
}

/** Draws a photo through `sample` (see `sampling`), smoothly; what it does not cover stays clear. */
export function warp(photo: Pixels, sample: Matrix3, out: Size): Pixels {
  const data = new Uint8ClampedArray(out.width * out.height * 4);
  eachSample(photo, sample, out, (at, i00, i10, i01, i11, fx, fy) => {
    for (let channel = 0; channel < 4; channel++) {
      const top = photo.data[i00 * 4 + channel] * (1 - fx) + photo.data[i10 * 4 + channel] * fx;
      const bottom = photo.data[i01 * 4 + channel] * (1 - fx) + photo.data[i11 * 4 + channel] * fx;
      data[at * 4 + channel] = top * (1 - fy) + bottom * fy;
    }
  });
  return { ...out, data };
}

/** The same for a person mask (one byte a pixel: 255 is the person). */
export function warpMask(mask: Uint8ClampedArray, size: Size, sample: Matrix3, out: Size): Uint8ClampedArray {
  const data = new Uint8ClampedArray(out.width * out.height);
  eachSample(size, sample, out, (at, i00, i10, i01, i11, fx, fy) => {
    data[at] = (mask[i00] * (1 - fx) + mask[i10] * fx) * (1 - fy) + (mask[i01] * (1 - fx) + mask[i11] * fx) * fy;
  });
  return data;
}

function eachSample(size: Size, m: Matrix3, out: Size, draw: (at: number, i00: number, i10: number, i01: number, i11: number, fx: number, fy: number) => void) {
  for (let v = 0; v < out.height; v++) {
    for (let u = 0; u < out.width; u++) {
      const [px, py] = [u + 0.5, v + 0.5];
      const w = m[6] * px + m[7] * py + m[8];
      const x = (m[0] * px + m[1] * py + m[2]) / w - 0.5;
      const y = (m[3] * px + m[4] * py + m[5]) / w - 0.5;
      if (!(x >= -1 && y >= -1 && x <= size.width && y <= size.height)) continue;
      const x0 = Math.min(size.width - 1, Math.max(0, Math.floor(x)));
      const y0 = Math.min(size.height - 1, Math.max(0, Math.floor(y)));
      const x1 = Math.min(size.width - 1, x0 + 1);
      const y1 = Math.min(size.height - 1, y0 + 1);
      const fx = Math.min(1, Math.max(0, x - x0));
      const fy = Math.min(1, Math.max(0, y - y0));
      draw(v * out.width + u, y0 * size.width + x0, y0 * size.width + x1, y1 * size.width + x0, y1 * size.width + x1, fx, fy);
    }
  }
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));

/**
 * Brings a photo's light and white balance towards the reference's: one gentle multiplier per
 * colour over the whole photo, from what both show in the same place. Shadows on the body, which
 * make muscle look sharper, are not touched and cannot be evened out.
 */
export function toneGain(reference: Pixels, photo: Pixels): [number, number, number] {
  const [ours, theirs] = [
    [0, 0, 0],
    [0, 0, 0],
  ];
  let count = 0;
  const pixels = Math.min(reference.data.length, photo.data.length) / 4;
  for (let i = 0; i < pixels; i += 7) {
    const at = i * 4;
    if (reference.data[at + 3] < 250 || photo.data[at + 3] < 250) continue;
    count++;
    for (let channel = 0; channel < 3; channel++) {
      theirs[channel] += reference.data[at + channel];
      ours[channel] += photo.data[at + channel];
    }
  }
  if (count < 50) return [1, 1, 1];
  const light = (rgb: number[]) => Math.max(1, 0.299 * rgb[0] + 0.587 * rgb[1] + 0.114 * rgb[2]);
  const [a, b] = [light(theirs), light(ours)];
  const brighter = clamp((a / b) ** 0.8, 0.7, 1.45);
  return [0, 1, 2].map((channel) => brighter * clamp((Math.max(1, theirs[channel]) / a / (Math.max(1, ours[channel]) / b)) ** 0.7, 0.9, 1.1)) as [number, number, number];
}

export function applyGain(photo: Pixels, gain: readonly [number, number, number]): Pixels {
  const data = new Uint8ClampedArray(photo.data);
  for (let at = 0; at < data.length; at += 4) {
    data[at] *= gain[0];
    data[at + 1] *= gain[1];
    data[at + 2] *= gain[2];
  }
  return { width: photo.width, height: photo.height, data };
}

/** Puts the person (their own pixels, unchanged) over another background of the same size. */
export function overBackground(photo: Pixels, mask: Uint8ClampedArray, background: Pixels): Pixels {
  const data = new Uint8ClampedArray(photo.data.length);
  for (let i = 0; i < mask.length; i++) {
    const at = i * 4;
    const edge = clamp((mask[i] / 255 - 0.3) / 0.4, 0, 1);
    const person = edge * edge * (3 - 2 * edge) * (photo.data[at + 3] / 255);
    for (let channel = 0; channel < 3; channel++) data[at + channel] = photo.data[at + channel] * person + background.data[at + channel] * (1 - person);
    data[at + 3] = 255;
  }
  return { width: photo.width, height: photo.height, data };
}

/**
 * A photo's background without the person: where they stood is filled in from the wall and floor
 * around them, softly. Only background is made up here, and most of it is behind the other body.
 */
export function emptyBackground(photo: Pixels, mask: Uint8ClampedArray): Pixels {
  // Shrink, averaging only known pixels, until nothing is unknown; then grow back into the gaps.
  interface Level extends Size {
    rgb: Float32Array;
    known: Float32Array;
  }
  const grown = spreadMask(mask, photo, Math.max(2, Math.round(photo.width / 60)));
  const first: Level = { width: photo.width, height: photo.height, rgb: new Float32Array(mask.length * 3), known: new Float32Array(mask.length) };
  for (let i = 0; i < mask.length; i++) {
    if (grown[i] || photo.data[i * 4 + 3] < 250) continue;
    first.known[i] = 1;
    for (let channel = 0; channel < 3; channel++) first.rgb[i * 3 + channel] = photo.data[i * 4 + channel];
  }
  const levels = [first];
  while (levels[levels.length - 1].width > 1 || levels[levels.length - 1].height > 1) {
    const big = levels[levels.length - 1];
    const small: Level = { width: Math.ceil(big.width / 2), height: Math.ceil(big.height / 2), rgb: new Float32Array(0), known: new Float32Array(0) };
    small.rgb = new Float32Array(small.width * small.height * 3);
    small.known = new Float32Array(small.width * small.height);
    for (let y = 0; y < big.height; y++) {
      for (let x = 0; x < big.width; x++) {
        const from = y * big.width + x;
        if (!big.known[from]) continue;
        const to = (y >> 1) * small.width + (x >> 1);
        small.known[to] += big.known[from];
        for (let channel = 0; channel < 3; channel++) small.rgb[to * 3 + channel] += big.rgb[from * 3 + channel] * big.known[from];
      }
    }
    for (let i = 0; i < small.known.length; i++) {
      if (!small.known[i]) continue;
      for (let channel = 0; channel < 3; channel++) small.rgb[i * 3 + channel] /= small.known[i];
      small.known[i] = 1;
    }
    levels.push(small);
  }
  for (let level = levels.length - 2; level >= 0; level--) {
    const [big, small] = [levels[level], levels[level + 1]];
    for (let y = 0; y < big.height; y++) {
      for (let x = 0; x < big.width; x++) {
        const at = y * big.width + x;
        if (big.known[at]) continue;
        const [sx, sy] = [clamp((x - 0.5) / 2, 0, small.width - 1), clamp((y - 0.5) / 2, 0, small.height - 1)];
        const [x0, y0] = [Math.floor(sx), Math.floor(sy)];
        const [x1, y1] = [Math.min(small.width - 1, x0 + 1), Math.min(small.height - 1, y0 + 1)];
        const [fx, fy] = [sx - x0, sy - y0];
        for (let channel = 0; channel < 3; channel++) {
          const pick = (px: number, py: number) => small.rgb[(py * small.width + px) * 3 + channel];
          big.rgb[at * 3 + channel] = (pick(x0, y0) * (1 - fx) + pick(x1, y0) * fx) * (1 - fy) + (pick(x0, y1) * (1 - fx) + pick(x1, y1) * fx) * fy;
        }
      }
    }
  }
  const data = new Uint8ClampedArray(photo.data.length);
  for (let i = 0; i < mask.length; i++) {
    for (let channel = 0; channel < 3; channel++) data[i * 4 + channel] = first.rgb[i * 3 + channel];
    data[i * 4 + 3] = 255;
  }
  return { width: photo.width, height: photo.height, data };
}

/** Where the person is or nearly is, `by` pixels wider all round, so no edge of them is left behind. */
function spreadMask(mask: Uint8ClampedArray, size: Size, by: number): Uint8Array {
  const pass = (source: Uint8Array, along: number, across: number, step: number, stride: number) => {
    const out = new Uint8Array(source.length);
    for (let line = 0; line < across; line++) {
      let last = -Infinity;
      for (let i = 0; i < along; i++) {
        if (source[line * stride + i * step]) last = i;
        if (i - last <= by) out[line * stride + i * step] = 1;
      }
      last = Infinity;
      for (let i = along - 1; i >= 0; i--) {
        if (source[line * stride + i * step]) last = i;
        if (last - i <= by) out[line * stride + i * step] = 1;
      }
    }
    return out;
  };
  const person = Uint8Array.from(mask, (value) => (value > 40 ? 1 : 0));
  return pass(pass(person, size.width, size.height, 1, size.width), size.height, size.width, size.width, 1);
}
