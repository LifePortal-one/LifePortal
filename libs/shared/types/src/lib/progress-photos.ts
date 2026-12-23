/**
 * Spec 055: progress photos. Private photos of the body over time; never shared. Free has one
 * slot a day (no angle); Plus chooses angles from this list and has one slot per angle a day.
 */
export const PROGRESS_ANGLES = [
  'front',
  'side',
  'back',
  'front_double_biceps',
  'back_double_biceps',
  'side_chest',
  'abs_thighs',
  'legs_front',
  'glutes_hamstrings',
  'upper_close',
] as const;
export type ProgressAngle = (typeof PROGRESS_ANGLES)[number];

export const PROGRESS_ANGLE_INFO: Record<ProgressAngle, { label: string; hint: string }> = {
  front: { label: 'Front, relaxed', hint: 'Facing the camera, arms by your sides. Overall shape, waist, shoulders.' },
  side: { label: 'Side, relaxed', hint: 'Side on, arms relaxed. Belly, posture, chest and glute depth.' },
  back: { label: 'Back, relaxed', hint: 'Back to the camera, arms by your sides. Back width, love handles.' },
  front_double_biceps: { label: 'Front double biceps', hint: 'Arms up and flexed. Arms, shoulders, upper-body definition.' },
  back_double_biceps: { label: 'Back double biceps', hint: 'From behind, arms up and flexed. Lats and upper back.' },
  side_chest: { label: 'Side chest', hint: 'Side on, chest and arm flexed. Chest, arm and shoulder.' },
  abs_thighs: { label: 'Abs and thighs', hint: 'Facing the camera, hands behind your head. Abs and quads.' },
  legs_front: { label: 'Legs, front', hint: 'Legs only, facing the camera. Quads, inner thighs, calves.' },
  glutes_hamstrings: { label: 'Glutes and hamstrings', hint: 'Lower body from behind.' },
  upper_close: { label: 'Upper body close-up', hint: 'Head to chest. Face, neck and shoulders.' },
};

/** Plus before choosing: the three that show most change. */
export const DEFAULT_PROGRESS_ANGLES: readonly ProgressAngle[] = ['front', 'side', 'back'];

/** At most this many angles in use at once (all of them). */
export const PROGRESS_ANGLES_MAX = PROGRESS_ANGLES.length;

export interface ProgressPhoto {
  id: string;
  /** The day it belongs to (the person's day). */
  day: string;
  /** Absent: the free slot, or taken before Plus. */
  angle?: ProgressAngle;
  /** The workout it was taken after, if any. */
  sessionId?: string;
  width: number;
  height: number;
  /** Signed, expiring. */
  thumbUrl?: string;
  /** When one photo is read, or a list asked for with `full=1`. */
  photoUrl?: string;
  /** LP-501: the joints found in it (`PROGRESS_POSE_POINTS`); absent until looked for. */
  pose?: number[];
  /** LP-501: how the phone was held; absent for older photos, chosen ones and the web camera. */
  camera?: ProgressPhotoCamera;
  createdAt: string;
}

export interface ProgressPhotosView {
  /** Agreed to body photos being kept (spec 055); nothing is taken before this. */
  consented: boolean;
  /** Plus (or the free week): angles can be chosen and used. */
  plus: boolean;
  /** The angles in use, in order. Empty: the single slot. */
  angles: ProgressAngle[];
  /** How many photos have no angle (asked about once angles are chosen). */
  unassigned: number;
  photos: ProgressPhoto[];
  nextCursor?: string;
}

/**
 * Spec 055, paid Plus only: what the AI saw between two photos of the same angle. Estimates in
 * words, never numbers (no body-fat percentage, no weight), and never a rating of a body.
 */
export const PROGRESS_PHOTO_TRENDS = ['lower', 'similar', 'higher', 'unclear'] as const;
export type ProgressPhotoTrend = (typeof PROGRESS_PHOTO_TRENDS)[number];
export interface ProgressAnalysis {
  id: string;
  angle?: ProgressAngle;
  beforeId: string;
  afterId: string;
  beforeDay: string;
  afterDay: string;
  /** Two or three sentences on what changed. */
  summary: string;
  /** How body fat looks in the later photo compared with the earlier one. */
  bodyFat: ProgressPhotoTrend;
  /** How muscle looks (more is `higher`). */
  muscle: ProgressPhotoTrend;
  /** Up to five areas and what changed there, in words. */
  areas: { area: string; change: string }[];
  /** Differences in light, pose or distance that make the comparison less sure. */
  photoNotes?: string;
  createdAt: string;
}

/** Whether this person may ask for an analysis now, and which company would see the photos. */
export interface ProgressAnalysisAccess {
  available: boolean;
  provider?: 'anthropic' | 'openai';
  /** Why not, in words, when unavailable. */
  message?: string;
}

/**
 * LP-501: where the body's joints are in a progress photo, found on the person's own device, so two
 * photos can be lined up. One `x, y, visibility` triple per name here, in this order; x and y are
 * fractions of the photo's width and height. Empty: looked for, and nobody was found.
 */
export const PROGRESS_POSE_POINTS = [
  'nose',
  'leftEar',
  'rightEar',
  'leftShoulder',
  'rightShoulder',
  'leftHip',
  'rightHip',
  'leftKnee',
  'rightKnee',
  'leftAnkle',
  'rightAnkle',
] as const;
export type ProgressPosePoint = (typeof PROGRESS_POSE_POINTS)[number];

/** LP-501: how the phone was held for a photo taken in the app; what tilt is corrected from. */
export interface ProgressPhotoCamera {
  /** Which way is down, in the photo's own axes: x right, y down, z into the scene. Length 1. */
  down: [number, number, number];
  /** The lens's focal length as a fraction of the photo's longer edge. */
  focal: number;
}
