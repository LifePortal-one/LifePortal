'use client';

import { useEffect, useRef, useState } from 'react';
import { Camera, X } from 'lucide-react';
import { PROGRESS_ANGLE_INFO, type ProgressAngle, type ProgressPhotosView } from '@life-portal/shared-types';
import { api } from '../../lib/api';
import { workoutPhotoDraft, type WorkoutPhotoDraft } from '../../lib/after-finish';
import { nativePluginAvailable } from '../../lib/native';
import { cameraTakesGuide } from '../../lib/native-camera';
import { prepareGuides } from '../../lib/progress-guide';
import { Modal } from '../ui';
import { OUTLINE, PoseOutline, ProgressCamera } from './progress-camera';

/** One slot: the free single one (`angle` absent), or one of the angles in use (Plus). */
export interface ProgressSlot {
  key: string;
  angle?: ProgressAngle;
  label: string;
}

/** Spec 055: the slots a person fills on a day. Nothing is required. */
export function progressSlots(view: Pick<ProgressPhotosView, 'plus' | 'angles'> | undefined): ProgressSlot[] {
  if (view?.plus && view.angles.length) return view.angles.map((angle) => ({ key: angle, angle, label: PROGRESS_ANGLE_INFO[angle].label }));
  return [{ key: 'single', label: 'Progress photo' }];
}

/**
 * Asks once, before the first progress photo, whether body photos may be kept (spec 055). They are
 * sensitive: private, never shared, deleted with the account. After agreeing, the person taps the
 * slot again: a photo picker opened after a dialog is no longer a tap, and iOS would block it.
 */
export function useProgressConsent(onAgreed: () => void) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const ask = () => setAsking(true);
  const dialog = (
    <Modal open={asking} onClose={() => setAsking(false)} title="Keep progress photos?">
      <div className="space-y-3 text-sm">
        <p>Progress photos are photos of your body, so they are treated as health information.</p>
        <ul className="list-disc space-y-1 pl-5 text-ink-muted">
          <li>Kept in private storage only you can open. Never shown to anyone, never on your portal, never in a post.</li>
          <li>Re-drawn on your phone first, so they carry no location.</li>
          <li>Delete any of them at any time; deleting your account deletes all of them.</li>
        </ul>
        <p className="text-xs text-ink-faint">Then tap a slot to add your first photo.</p>
        <button
          type="button"
          className="btn-primary w-full justify-center"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void api
              .post('/training/progress/consent')
              .then(() => {
                onAgreed();
                setAsking(false);
              })
              .finally(() => setBusy(false));
          }}
        >
          {busy ? 'Saving…' : 'Agree and continue'}
        </button>
      </div>
    </Modal>
  );
  return { ask, dialog };
}

/**
 * The day's progress photo slots: tap an empty one to choose a photo, a full one to clear it.
 * `onPick` receives the photo re-drawn on the phone (1600 px and a 400 px copy, no location).
 */
export function ProgressSlots({
  slots,
  drafts,
  busyKey,
  onPick,
  onClear,
  consented,
  askConsent,
  guided = false,
}: {
  slots: ProgressSlot[];
  drafts: Record<string, { previewUrl: string } | undefined>;
  busyKey?: string | null;
  onPick: (slot: ProgressSlot, draft: WorkoutPhotoDraft) => void;
  onClear: (slot: ProgressSlot) => void;
  consented: boolean;
  askConsent: () => void;
  /** Plus: an angle's slot opens the camera with the last photo (or an outline) as a guide. */
  guided?: boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const target = useRef<ProgressSlot | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [camera, setCamera] = useState<ProgressSlot | null>(null);
  // LP-568: the last photo of each slot still empty is on its way before the camera is opened.
  const empty = guided && consented ? slots.filter((slot) => !drafts[slot.key]).map((slot) => slot.angle ?? 'none').join() : '';
  useEffect(() => {
    if (!empty) return;
    let live = true;
    const angles = empty.split(',').map((angle) => (angle === 'none' ? undefined : (angle as ProgressAngle)));
    void prepareGuides(angles, !nativePluginAvailable('LpCamera') || cameraTakesGuide(), () => live);
    return () => {
      live = false;
    };
  }, [empty]);
  return (
    <div>
      <input
        ref={input}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          const slot = target.current;
          event.target.value = '';
          if (!file || !slot) return;
          setError(null);
          void workoutPhotoDraft(file)
            .then((draft) => onPick(slot, draft))
            .catch(() => setError('That photo could not be opened.'));
        }}
      />
      <ul className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1 pb-1" data-no-tab-swipe>
        {slots.map((slot) => {
          const draft = drafts[slot.key];
          return (
            <li key={slot.key} className="w-24 shrink-0">
              {draft ? (
                <div className="relative h-32 w-24 overflow-hidden rounded-xl">
                  {/* eslint-disable-next-line @next/next/no-img-element -- a local object URL. */}
                  <img src={draft.previewUrl} alt={slot.label} className="h-full w-full object-cover" />
                  {busyKey !== slot.key && (
                    <button
                      type="button"
                      aria-label={`Remove ${slot.label}`}
                      className="absolute right-1 top-1 flex h-7 w-7 items-center justify-center rounded-full bg-surface/80 text-ink backdrop-blur"
                      onClick={() => onClear(slot)}
                    >
                      <X size={14} />
                    </button>
                  )}
                  {busyKey === slot.key && <span className="absolute inset-0 flex items-center justify-center bg-surface/60 text-xs font-medium">Saving…</span>}
                </div>
              ) : (
                <button
                  type="button"
                  aria-label={`Add ${slot.label}`}
                  className="relative flex h-32 w-24 flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-border px-1 text-center text-ink-muted hover:border-accent/50 hover:text-accent"
                  onClick={() => {
                    if (!consented) return askConsent();
                    target.current = slot;
                    // Plus: every slot opens the guided camera, the single one too (framed like the
                    // front, guided by the last photo without an angle). Free: the phone's picker.
                    if (guided) setCamera(slot);
                    else input.current?.click();
                  }}
                >
                  {/* The pose this slot is for (the front for the single slot), and a small camera. */}
                  <PoseOutline outline={OUTLINE[slot.angle ?? 'front']} className="h-24 w-full text-ink-faint" />
                  <span className="absolute bottom-1.5 right-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-surface-raised text-ink-muted">
                    <Camera size={13} aria-hidden />
                  </span>
                </button>
              )}
              <p className="mt-1 truncate text-center text-[11px] text-ink-muted">{slot.label}</p>
            </li>
          );
        })}
      </ul>
      {error && <p className="mt-1 text-xs text-danger">{error}</p>}
      {camera && (
        <ProgressCamera
          {...(camera.angle ? { angle: camera.angle } : {})}
          onClose={() => setCamera(null)}
          onLibrary={() => {
            target.current = camera;
            input.current?.click();
            setCamera(null);
          }}
          onCapture={(blob, held) => {
            const slot = camera;
            setCamera(null);
            void workoutPhotoDraft(blob)
              .then((draft) => onPick(slot, { ...draft, ...(held ? { camera: held } : {}) }))
              .catch(() => setError('That photo could not be used.'));
          }}
        />
      )}
    </div>
  );
}
