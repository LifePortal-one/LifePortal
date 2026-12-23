import { PROGRESS_POSE_POINTS, type ProgressPhotoCamera } from '@life-portal/shared-types';
import { alignPhoto, applyGain, bodyBox, commonCrop, emptyBackground, IDENTITY, invert, mapPoint, multiply, overBackground, sampling, tiltMatrix, toneGain, warp, warpMask, type Matrix3, type Pixels, type Size } from './photo-align';

const FRAME: Size = { width: 900, height: 1200 };
/** A person 1.7 m tall, 2.5 m away, in metres: x right, y down from the lens, z into the scene. */
const BODY: Record<(typeof PROGRESS_POSE_POINTS)[number], [number, number, number]> = {
  nose: [0, -0.62, 2.45],
  leftEar: [0.08, -0.63, 2.5],
  rightEar: [-0.08, -0.63, 2.5],
  leftShoulder: [0.19, -0.4, 2.5],
  rightShoulder: [-0.19, -0.4, 2.5],
  leftHip: [0.11, 0.1, 2.5],
  rightHip: [-0.11, 0.1, 2.5],
  leftKnee: [0.11, 0.5, 2.5],
  rightKnee: [-0.11, 0.5, 2.5],
  leftAnkle: [0.12, 0.88, 2.5],
  rightAnkle: [-0.12, 0.88, 2.5],
};
const FOCAL = 0.75;
const rad = (degrees: number) => (degrees * Math.PI) / 180;

/** The joints as a camera sees them, pitched (looking down is positive) and rolled, in degrees. */
function shoot(pitch: number, roll: number, move: [number, number, number] = [0, 0, 0]): { pose: number[]; camera: ProgressPhotoCamera } {
  const see = ([x, y, z]: [number, number, number]): [number, number, number] => {
    const [cp, sp, cr, sr] = [Math.cos(rad(pitch)), Math.sin(rad(pitch)), Math.cos(rad(roll)), Math.sin(rad(roll))];
    const [y1, z1] = [y * cp - z * sp, y * sp + z * cp];
    return [x * cr - y1 * sr, x * sr + y1 * cr, z1];
  };
  const pose = PROGRESS_POSE_POINTS.flatMap((name) => {
    const [x, y, z] = see([BODY[name][0] + move[0], BODY[name][1] + move[1], BODY[name][2] + move[2]]);
    const f = FOCAL * FRAME.height;
    return [((x / z) * f + FRAME.width / 2) / FRAME.width, ((y / z) * f + FRAME.height / 2) / FRAME.height, 0.99];
  });
  return { pose, camera: { down: see([0, 1, 0]), focal: FOCAL } };
}

function worst(reference: number[], photo: number[], matrix: Matrix3): number {
  return Math.max(
    ...PROGRESS_POSE_POINTS.map((_, index) => {
      const at = (pose: number[]): [number, number] => [pose[index * 3] * FRAME.width, pose[index * 3 + 1] * FRAME.height];
      const [x, y] = mapPoint(matrix, at(photo));
      return Math.hypot(x - at(reference)[0], y - at(reference)[1]);
    }),
  );
}

function picture(size: Size, colour: (x: number, y: number) => [number, number, number]): Pixels {
  const data = new Uint8ClampedArray(size.width * size.height * 4);
  for (let y = 0; y < size.height; y++) for (let x = 0; x < size.width; x++) data.set([...colour(x, y), 255], (y * size.width + x) * 4);
  return { ...size, data };
}

describe('lining up two progress photos', () => {
  it('inverts and multiplies', () => {
    const m: Matrix3 = [1.1, 0.2, 30, -0.1, 0.9, 12, 0.0001, 0.0002, 1];
    multiply(m, invert(m)).forEach((value, index) => expect(value).toBeCloseTo(IDENTITY[index], 8));
  });

  it('undoes a phone that leaned and turned, from how it was held', () => {
    const level = shoot(0, 0);
    const leaning = shoot(9, 5);
    const matrix = tiltMatrix(FRAME, leaning.camera, level.camera) as Matrix3;
    // Gravity cannot tell a slight turn sideways, which is left for the body fit below.
    expect(worst(level.pose, leaning.pose, matrix)).toBeLessThan(10);
    expect(worst(level.pose, leaning.pose, IDENTITY)).toBeGreaterThan(80);
    const aligned = alignPhoto({ ...FRAME, ...level }, { ...FRAME, ...leaning });
    expect(aligned?.tilt).toBe(true);
    expect(worst(level.pose, leaning.pose, aligned!.matrix)).toBeLessThan(1.5);
  });

  it('without the tilt only turns, scales by one number and moves', () => {
    const level = shoot(0, 0);
    const other = shoot(0, 6, [0.15, 0.05, 0.4]);
    const aligned = alignPhoto({ ...FRAME, pose: level.pose }, { ...FRAME, pose: other.pose });
    expect(aligned?.tilt).toBe(false);
    const [a, b, , c, d, , g, h] = aligned!.matrix;
    expect(a).toBeCloseTo(d, 9);
    expect(b).toBeCloseTo(-c, 9);
    expect([g, h]).toEqual([0, 0]);
    expect(worst(level.pose, other.pose, aligned!.matrix)).toBeLessThan(6);
  });

  it('is not moved by a body getting wider or narrower', () => {
    const level = shoot(0, 0);
    const wider = level.pose.map((value, index) => (index % 3 === 0 ? 0.5 + (value - 0.5) * 1.2 : value));
    const { matrix } = alignPhoto({ ...FRAME, pose: level.pose }, { ...FRAME, pose: wider })!;
    matrix.forEach((value, index) => expect(value).toBeCloseTo(IDENTITY[index], 6));
  });

  it('uses the side that shows in both when the other is hidden', () => {
    const level = shoot(0, 0);
    const hidden = shoot(0, 0).pose.map((value, index) => (index % 3 === 2 && PROGRESS_POSE_POINTS[Math.floor(index / 3)].startsWith('right') ? 0.1 : value));
    const { matrix } = alignPhoto({ ...FRAME, pose: level.pose }, { ...FRAME, pose: hidden })!;
    matrix.forEach((value, index) => expect(value).toBeCloseTo(IDENTITY[index], 6));
  });

  it('says so rather than mislead: nobody found, another pose, or a phone held quite differently', () => {
    const level = shoot(0, 0);
    expect(alignPhoto({ ...FRAME, pose: level.pose }, { ...FRAME, pose: [] })).toBeNull();
    expect(alignPhoto({ ...FRAME, pose: level.pose }, FRAME)).toBeNull();
    const bent = [...level.pose];
    for (const name of ['leftHip', 'rightHip'] as const) bent[PROGRESS_POSE_POINTS.indexOf(name) * 3] += 0.4;
    expect(alignPhoto({ ...FRAME, pose: level.pose }, { ...FRAME, pose: bent })).toBeNull();
    expect(tiltMatrix(FRAME, shoot(30, 0).camera, level.camera)).toBeNull();
  });

  it('crops to what both photos cover, but never into the body', () => {
    const moved: Matrix3 = [1, 0, 60, 0, 1, 0, 0, 0, 1];
    const photos = [{ size: FRAME, matrix: IDENTITY }, { size: FRAME, matrix: moved }];
    const crop = commonCrop(FRAME, photos, bodyBox({ ...FRAME, pose: shoot(0, 0).pose }));
    expect(crop.x).toBeGreaterThanOrEqual(59);
    expect(crop.width / crop.height).toBeCloseTo(0.75, 6);
    expect(commonCrop(FRAME, photos, { x: 0, y: 0, ...FRAME })).toEqual({ x: 0, y: 0, ...FRAME });
  });

  it('draws the moved photo, clear where there is nothing, and its mask the same way', () => {
    const size = { width: 40, height: 40 };
    const photo = picture(size, (x) => (x < 20 ? [200, 0, 0] : [0, 0, 200]));
    const sample = sampling([1, 0, 10, 0, 1, 0, 0, 0, 1], { x: 0, y: 0, ...size }, size);
    const drawn = warp(photo, sample, size);
    const at = (x: number, y: number) => [...drawn.data.slice((y * 40 + x) * 4, (y * 40 + x) * 4 + 4)];
    expect(at(2, 20)[3]).toBe(0);
    expect(at(20, 20)).toEqual([200, 0, 0, 255]);
    expect(at(35, 20)).toEqual([0, 0, 200, 255]);
    const mask = warpMask(new Uint8ClampedArray(1600).map((_, index) => (index % 40 < 20 ? 255 : 0)), size, sample, size);
    expect([mask[20 * 40 + 2], mask[20 * 40 + 20], mask[20 * 40 + 35]]).toEqual([0, 255, 0]);
  });

  it('evens the light gently', () => {
    const size = { width: 40, height: 40 };
    const reference = picture(size, () => [150, 140, 130]);
    const dark = picture(size, () => [120, 112, 104]);
    const lit = applyGain(dark, toneGain(reference, dark));
    expect(lit.data[0]).toBeGreaterThan(138);
    expect(lit.data[0]).toBeLessThanOrEqual(150);
    // A photo in the dark is not blown up to match.
    expect(Math.max(...toneGain(reference, picture(size, () => [20, 19, 18])))).toBeLessThan(1.6);
  });

  it('changes the background and never the person', () => {
    const size = { width: 60, height: 60 };
    const inside = (x: number, y: number) => x > 20 && x < 40 && y > 10;
    const photo = picture(size, (x, y) => (inside(x, y) ? [180, 120, 90] : [90, 100, 110]));
    const mask = new Uint8ClampedArray(3600).map((_, index) => (inside(index % 60, Math.floor(index / 60)) ? 255 : 0));
    const empty = emptyBackground(photo, mask);
    for (const [x, y] of [[30, 30], [30, 59], [5, 5]]) [90, 100, 110].forEach((value, channel) => expect(Math.abs(empty.data[(y * 60 + x) * 4 + channel] - value)).toBeLessThan(2));
    const placed = overBackground(photo, mask, picture(size, () => [10, 200, 10]));
    expect([...placed.data.slice((30 * 60 + 30) * 4, (30 * 60 + 30) * 4 + 3)]).toEqual([180, 120, 90]);
    expect([...placed.data.slice(0, 3)]).toEqual([10, 200, 10]);
  });
});
