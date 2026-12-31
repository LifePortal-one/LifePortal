'use client';

import { useHardwareShutter } from '../../lib/hardware-shutter';
import clsx from 'clsx';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Images, RefreshCw, Timer, X } from 'lucide-react';
import { PROGRESS_ANGLE_INFO, type ProgressAngle, type ProgressPhotoCamera } from '@life-portal/shared-types';
import { acquireCamera, releaseCamera } from '../../lib/camera-stream';
import { nativePluginAvailable } from '../../lib/native';
import { blobToDataUrl, cameraTakesGuide, openNativeCamera, setNativeGuide } from '../../lib/native-camera';
import { GUIDE_RETRY_MS, guideFor, guidePicture, guidePictureNow, type ProgressGuide } from '../../lib/progress-guide';

type Facing = 'environment' | 'user';
type Outline = 'front' | 'back' | 'side' | 'arms_up' | 'arms_up_back' | 'hands_head' | 'lower' | 'lower_back' | 'upper';

/** Which example outline shows for an angle with no earlier photo. */
export const OUTLINE: Record<ProgressAngle, Outline> = {
  front: 'front',
  back: 'back',
  side: 'side',
  side_chest: 'side',
  front_double_biceps: 'arms_up',
  back_double_biceps: 'arms_up_back',
  abs_thighs: 'hands_head',
  legs_front: 'lower',
  glutes_hamstrings: 'lower_back',
  upper_close: 'upper',
};

const FACING: Record<Outline, 'front' | 'back' | 'side'> = {
  front: 'front',
  arms_up: 'front',
  hands_head: 'front',
  lower: 'front',
  upper: 'front',
  back: 'back',
  arms_up_back: 'back',
  lower_back: 'back',
  side: 'side',
};

/** The single slot's name (no angles chosen): it is framed like the front. */
const SINGLE_LABEL = 'Progress photo';

/**
 * Spec 055, Plus: the camera for a progress photo, with a guide to stand the same way every time.
 * The guide is the last photo of this angle, faded over the live picture (mirrored with the front
 * camera, like the preview), or an example outline when there is none yet. A timer gives time to
 * step back. The captured frame is the camera's own (never mirrored) and is re-drawn like any
 * other photo before it is sent (`workoutPhotoDraft`).
 */
export function ProgressCamera({
  angle,
  onCapture,
  onLibrary,
  onClose,
}: {
  /** The angle's slot; absent for the single "Progress photo" slot (no angles chosen). */
  angle?: ProgressAngle;
  /** `held`: how the phone was held (LP-501), from the app's own camera only. */
  onCapture: (photo: Blob, held?: ProgressPhotoCamera) => void;
  /** The library instead: opened from this tap, so iOS allows it. */
  onLibrary: () => void;
  onClose: () => void;
}) {
  // LP-179: in the app, the phone's own camera (real photos, focus, zoom, the Camera Control).
  if (nativePluginAvailable('LpCamera')) return <NativeProgressCamera angle={angle} onCapture={onCapture} onClose={onClose} />;
  return <WebProgressCamera angle={angle} onCapture={onCapture} onLibrary={onLibrary} onClose={onClose} />;
}

/** How long the native camera waits for the last photo's link before it opens. */
const OPEN_WAIT_MS = 1500;
const pause = (ms: number) => new Promise<'late'>((resolve) => setTimeout(() => resolve('late'), ms));

/**
 * LP-179: the native camera, with the last photo of this angle as the guide, or the example outline
 * drawn as an image. It shows itself over the app and answers with the photo, taken or chosen from
 * the library there, which goes on like a photo from the web camera. LP-568: it does not wait long
 * for the last photo; one that comes later is handed to the open camera (`setNativeGuide`), which
 * then turns Auto on. An older build cannot take it later, so there the link is waited for.
 */
function NativeProgressCamera({ angle, onCapture, onClose }: { angle?: ProgressAngle; onCapture: (photo: Blob, held?: ProgressPhotoCamera) => void; onClose: () => void }) {
  const opened = useRef(false);
  const handlers = useRef({ onCapture, onClose });
  handlers.current = { onCapture, onClose };
  useEffect(() => {
    if (opened.current) return;
    opened.current = true;
    void nativeCapture(angle).then((taken) => (taken ? handlers.current.onCapture(taken.photo, taken.camera) : handlers.current.onClose()));
  }, [angle]);
  return null;
}

/** The guide for the bridge: the picture when it is here, else its link for the camera to fetch. */
async function guideOptions(guide: ProgressGuide): Promise<{ guide?: string; guideUrl: string }> {
  const picture = cameraTakesGuide() ? guidePictureNow(guide) : undefined;
  const data = picture && (await blobToDataUrl(picture).catch(() => undefined));
  return { guideUrl: guide.url, ...(data ? { guide: data } : {}) };
}

export async function nativeCapture(angle?: ProgressAngle) {
  const later = cameraTakesGuide();
  const answer = guideFor(angle).catch(() => 'late' as const);
  const first = await Promise.race([answer, pause(later ? OPEN_WAIT_MS : OPEN_WAIT_MS * 4)]);
  let closed = false;
  const camera = openNativeCamera({
    title: angle ? PROGRESS_ANGLE_INFO[angle].label : SINGLE_LABEL,
    hint: PROGRESS_ANGLE_INFO[angle ?? 'front'].hint,
    ...(first && first !== 'late' ? await guideOptions(first) : {}),
    // An older build shows no outline beside a guide it is still fetching, or never gets.
    overlay: outlinePng(OUTLINE[angle ?? 'front']),
    facing: 'user',
    timer: 3,
    // LP-501: takes the photo itself once the person stands as in the last one and holds still.
    auto: first !== null,
    pose: FACING[OUTLINE[angle ?? 'front']],
    guideOpacity: 0.35,
  }).finally(() => {
    closed = true;
  });
  if (first === 'late' && later) {
    void (async () => {
      while (!closed) {
        const guide = await guideFor(angle).catch(() => 'late' as const);
        if (closed || guide === null) return;
        if (guide !== 'late') return setNativeGuide(await guideOptions(guide));
        await pause(GUIDE_RETRY_MS);
      }
    })();
  }
  return camera;
}

/** LP-568, the web camera: the small copy first, then the photo, asked for until it is there. */
function useGuide(angle?: ProgressAngle): string | undefined {
  const [shown, setShown] = useState<string>();
  useEffect(() => {
    let live = true;
    let made: string | undefined;
    void (async () => {
      while (live) {
        try {
          const guide = await guideFor(angle);
          if (!live || !guide) return;
          const ready = guidePictureNow(guide);
          if (!ready && guide.thumbUrl) setShown(guide.thumbUrl);
          const picture = ready ?? (await guidePicture(guide, angle));
          if (!live) return;
          made = URL.createObjectURL(picture);
          setShown(made);
          return;
        } catch {
          await pause(GUIDE_RETRY_MS);
        }
      }
    })();
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [angle]);
  return shown;
}

/** The example outline as a PNG for the native camera: the same shapes, dashed white, on clear. */
function outlinePng(outline: Outline): string {
  const scale = 6;
  const canvas = document.createElement('canvas');
  canvas.width = 100 * scale;
  canvas.height = 130 * scale;
  const context = canvas.getContext('2d');
  if (!context) return '';
  context.scale(scale, scale);
  // Drawn for the native camera, over a live picture: white, like the web camera's outline.
  context.strokeStyle = 'white';
  context.fillStyle = 'white';
  context.lineWidth = 0.8;
  context.setLineDash([2.5, 2]);
  context.lineCap = 'round';
  context.lineJoin = 'round';
  const shape = OUTLINES[outline];
  if (shape.head) {
    context.beginPath();
    context.ellipse(shape.head.cx, shape.head.cy, shape.head.rx, shape.head.ry, 0, 0, Math.PI * 2);
    context.globalAlpha = 0.06;
    context.fill();
    context.globalAlpha = 1;
    context.stroke();
  }
  const body = new Path2D(shape.body);
  if (outline !== 'upper') {
    context.globalAlpha = 0.06;
    context.fill(body);
    context.globalAlpha = 1;
  }
  context.stroke(body);
  if (shape.extra) context.stroke(new Path2D(shape.extra));
  return canvas.toDataURL('image/png');
}

function WebProgressCamera({
  angle,
  onCapture,
  onLibrary,
  onClose,
}: {
  angle?: ProgressAngle;
  onCapture: (photo: Blob) => void;
  onLibrary: () => void;
  onClose: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [facing, setFacing] = useState<Facing>('user');
  const [error, setError] = useState<string | null>(null);
  const [opacity, setOpacity] = useState(0.35);
  const [timer, setTimer] = useState<0 | 3 | 10>(3);
  const [count, setCount] = useState<number | null>(null);
  const ghost = useGuide(angle);

  useEffect(() => {
    let active = true;
    setError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('This browser cannot open the camera. Choose a photo instead.');
      return;
    }
    acquireCamera(facing)
      .then((stream) => {
        if (!active || !video.current) return;
        video.current.srcObject = stream;
        void video.current.play().catch(() => undefined);
      })
      .catch(() => active && setError('The camera could not be opened. Allow it in your settings, or choose a photo instead.'));
    return () => {
      active = false;
    };
  }, [facing]);
  useEffect(() => () => releaseCamera(), []);

  const capture = () => {
    const el = video.current;
    if (!el || !el.videoWidth) return;
    const canvas = document.createElement('canvas');
    canvas.width = el.videoWidth;
    canvas.height = el.videoHeight;
    canvas.getContext('2d')?.drawImage(el, 0, 0);
    canvas.toBlob((blob) => blob && onCapture(blob), 'image/jpeg', 0.92);
  };
  useHardwareShutter(!error, () => {
    if (count === null) shoot();
  });
  const shoot = () => {
    if (!timer) return capture();
    let left = timer;
    setCount(left);
    const tick = window.setInterval(() => {
      left -= 1;
      if (left <= 0) {
        window.clearInterval(tick);
        setCount(null);
        capture();
      } else setCount(left);
    }, 1000);
  };
  const mirrored = facing === 'user';

  return createPortal(
    <div className="fixed inset-0 z-[80] flex flex-col bg-black text-white" role="dialog" aria-modal="true" aria-label={`Camera: ${angle ? PROGRESS_ANGLE_INFO[angle].label : SINGLE_LABEL}`} data-no-tab-swipe>
      <header className="flex items-center gap-2 px-3 pb-2 pt-[calc(var(--top-chrome)+0.5rem)]">
        <button type="button" aria-label="Close the camera" className="flex h-10 w-10 items-center justify-center rounded-full bg-white/15" onClick={onClose}>
          <X size={20} />
        </button>
        <p className="min-w-0 flex-1 truncate text-center text-sm font-semibold">{angle ? PROGRESS_ANGLE_INFO[angle].label : SINGLE_LABEL}</p>
        <button type="button" aria-label="Flip the camera" className="flex h-10 w-10 items-center justify-center rounded-full bg-white/15" onClick={() => setFacing((now) => (now === 'user' ? 'environment' : 'user'))}>
          <RefreshCw size={18} />
        </button>
      </header>
      <div className="relative min-h-0 flex-1 overflow-hidden">
        <video ref={video} playsInline muted className={clsx('absolute inset-0 h-full w-full object-cover', mirrored && '-scale-x-100')} />
        {ghost ? (
          // eslint-disable-next-line @next/next/no-img-element -- made here, or a signed link.
          <img src={ghost} alt="" aria-hidden className={clsx('pointer-events-none absolute inset-0 h-full w-full object-cover', mirrored && '-scale-x-100')} style={{ opacity }} />
        ) : (
          <ExampleOutline outline={OUTLINE[angle ?? 'front']} />
        )}
        {count !== null && <span className="absolute inset-0 flex items-center justify-center text-8xl font-bold drop-shadow-lg" aria-live="assertive">{count}</span>}
        {error && <p className="absolute inset-x-4 top-4 rounded-xl bg-black/70 p-3 text-center text-sm">{error}</p>}
        <p className="absolute inset-x-4 bottom-3 text-center text-xs text-white/85 drop-shadow">
          {ghost ? 'Line yourself up with your last photo.' : PROGRESS_ANGLE_INFO[angle ?? 'front'].hint}
        </p>
      </div>
      <div className="space-y-3 px-4 pb-[calc(env(safe-area-inset-bottom)+1rem)] pt-3">
        {ghost && (
          <label className="flex items-center gap-3 text-xs text-white/80">
            Guide
            <input type="range" min={0} max={0.7} step={0.05} value={opacity} onChange={(event) => setOpacity(Number(event.target.value))} className="flex-1" aria-label="How strongly the last photo shows" />
          </label>
        )}
        <div className="flex items-center justify-between">
          <button type="button" className="flex h-11 w-11 items-center justify-center rounded-full bg-white/15" aria-label="Choose from your photos" onClick={onLibrary}>
            <Images size={20} />
          </button>
          <button
            type="button"
            aria-label="Take the photo"
            data-haptic
            className="h-16 w-16 rounded-full border-4 border-white bg-white/30 disabled:opacity-50"
            disabled={count !== null || !!error}
            onClick={shoot}
          />
          <button
            type="button"
            className="flex h-11 min-w-11 items-center justify-center gap-1 rounded-full bg-white/15 px-3 text-xs font-semibold"
            aria-label={`Timer: ${timer ? `${timer} seconds` : 'off'}`}
            onClick={() => setTimer((now) => (now === 0 ? 3 : now === 3 ? 10 : 0))}
          >
            <Timer size={16} aria-hidden /> {timer ? `${timer}s` : 'Off'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/**
 * A body outline to stand in, for an angle with no photo yet: drawn here (nothing is shipped), in
 * a 100 × 130 box, centred where a person standing 2 m away fills the frame.
 */
const HEAD = { cx: 50, cy: 12, rx: 7, ry: 8.5 };
const LEGS = 'L39 40 L40 52 L38 66 L41 122 L47 124 L49 76 L50 72 L51 76 L53 124 L59 122 L62 66 L60 52 L61 40';
/** Seen from behind: the spine and the shoulder blades, so a back pose never reads as a front one. */
const BACK_MARKS = 'M50 24 L50 64 M43 31 Q41 37 45 40 M57 31 Q59 37 55 40';
const OUTLINES: Record<Outline, { head?: typeof HEAD; body: string; extra?: string }> = {
  front: {
    head: HEAD,
    body: `M46 20 L46 23 Q40 24 36 26 Q33 28 33 33 L31 58 L33 63 L35 59 L37 36 ${LEGS} L63 36 L65 59 L67 63 L69 58 L67 33 Q67 28 64 26 Q60 24 54 23 L54 20 Z`,
  },
  arms_up: {
    head: HEAD,
    body: `M46 20 L46 23 Q40 24 36 26 L22 26 L20 22 L22 10 L27 10 L27 21 L36 31 ${LEGS} L64 31 L73 21 L73 10 L78 10 L80 22 L78 26 L64 26 Q60 24 54 23 L54 20 Z`,
  },
  hands_head: {
    head: HEAD,
    body: `M46 20 L46 23 Q41 24 37 26 L27 14 L30 9 L43 9 L43 12 L33 13 L38 23 ${LEGS} L62 23 L67 13 L57 12 L57 9 L70 9 L73 14 L63 26 Q59 24 54 23 L54 20 Z`,
  },
  back: {
    head: HEAD,
    body: `M46 20 L46 23 Q40 24 36 26 Q33 28 33 33 L31 58 L33 63 L35 59 L37 36 ${LEGS} L63 36 L65 59 L67 63 L69 58 L67 33 Q67 28 64 26 Q60 24 54 23 L54 20 Z`,
    extra: BACK_MARKS,
  },
  arms_up_back: {
    head: HEAD,
    body: `M46 20 L46 23 Q40 24 36 26 L22 26 L20 22 L22 10 L27 10 L27 21 L36 31 ${LEGS} L64 31 L73 21 L73 10 L78 10 L80 22 L78 26 L64 26 Q60 24 54 23 L54 20 Z`,
    extra: BACK_MARKS,
  },
  side: {
    head: HEAD,
    body: 'M48 20 L47 23 Q43 26 44 32 L45 44 Q47 52 46 56 Q41 62 44 70 L46 90 L45 104 L46 122 L57 124 L56 120 L54 104 L55 88 L55 72 Q57 64 56 56 Q58 46 57 36 Q57 26 53 23 L53 20 Z',
    extra: 'M50 27 Q48 44 51 62',
  },
  lower: { body: 'M30 10 L70 10 L72 30 L68 60 L64 122 L54 124 L52 70 L50 64 L48 70 L46 124 L36 122 L32 60 L28 30 Z' },
  // From behind: the line between the glutes and under them.
  lower_back: {
    body: 'M30 10 L70 10 L72 30 L68 60 L64 122 L54 124 L52 70 L50 64 L48 70 L46 124 L36 122 L32 60 L28 30 Z',
    extra: 'M50 14 L50 52 M33 52 Q41 58 49 52 M51 52 Q59 58 67 52',
  },
  upper: { head: { cx: 50, cy: 40, rx: 16, ry: 20 }, body: 'M42 58 L42 66 Q24 70 14 80 L10 130 M58 58 L58 66 Q76 70 86 80 L90 130' },
};

function ExampleOutline({ outline }: { outline: Outline }) {
  return <PoseOutline outline={outline} color="white" className="pointer-events-none absolute inset-0 h-full w-full opacity-80 drop-shadow" />;
}

/**
 * The pose's outline: over the camera (white), and in an empty progress-photo slot (the theme's
 * own colour via `currentColor`), so a slot shows which pose it is for.
 */
export function PoseOutline({ outline, color = 'currentColor', className }: { outline: Outline; color?: string; className?: string }) {
  const shape = OUTLINES[outline];
  const line = { stroke: color, strokeWidth: 0.8, strokeDasharray: '2.5 2', strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
  return (
    <svg viewBox="0 0 100 130" className={className} preserveAspectRatio="xMidYMid meet" aria-hidden>
      {shape.head && <ellipse {...shape.head} fill={color} fillOpacity={0.06} {...line} />}
      <path d={shape.body} fill={color} fillOpacity={outline === 'upper' ? 0 : 0.06} {...line} />
      {shape.extra && <path d={shape.extra} fill="none" {...line} />}
    </svg>
  );
}
