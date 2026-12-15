'use client';

import { useMemo, useRef, useState } from 'react';
import { Dumbbell, ImagePlus, Layers, Lock, Repeat, Scale, Send, Timer, Weight, X } from 'lucide-react';
import type { Audience, NutritionProfile, ProgressPhotosView, RecentWeighIns, SessionDetail } from '@life-portal/shared-types';
import { displayToGrams, formatDay, gramsToDisplay, workoutTotals } from '@life-portal/shared-domain';
import { ErrorNote, Input, Modal, Select, Textarea } from '../ui';
import { workoutPhotoDraft, type AfterFinish, type WorkoutPhotoDraft } from '../../lib/after-finish';
import { useCanShareTraining } from './share-training';
import { ProgressSlots, progressSlots, useProgressConsent } from './progress-slots';
import { AnglesChooser } from './progress-photos';
import { todayLocal } from '../../lib/local-day';
import { useApi } from '../../lib/hooks';
import { formatDuration, formatWeight, useTrainingProfile, useWorkoutDay } from '../../lib/training';
import { trainingWrites } from '../../lib/training-offline';
import { sessionPlannedSets } from '../../lib/training-workout';
import { weighInField, weighInWrite } from '../../lib/finish-weigh-in';

export const RECENT_WEIGH_INS_KEY = '/training/weigh-ins/recent';

/**
 * Issue #25: tapping Finish opens this sheet. Nothing is saved until "Confirm & finish workout":
 * the workout's numbers, one optional body weight for the whole workout (never per exercise), and
 * the workout's note. Every write is queued like any other (spec 028), so it works offline, and a
 * retried confirm cannot double anything (each write carries its own idempotency key).
 */
export function FinishSheet({
  session,
  elapsedSeconds,
  onClose,
  onFinished,
}: {
  session: SessionDetail;
  elapsedSeconds: number;
  onClose: () => void;
  /** LP-116: `after` is the photo and the post asked for, done once the workout is on the server. */
  onFinished: (session: SessionDetail, after?: AfterFinish) => void;
}) {
  const profile = useTrainingProfile();
  const workoutDay = useWorkoutDay();
  const day = useMemo(() => workoutDay(), [workoutDay]);
  const recent = useApi<RecentWeighIns>(RECENT_WEIGH_INS_KEY, { revalidateOnMount: true });
  const field = weighInField(recent.data?.weighIns, day);
  const unit = profile.weightUnit;
  const prefillText = field.prefill ? String(gramsToDisplay(field.prefill.weightGrams, unit)) : '';

  const [weight, setWeight] = useState<string | null>(null);
  const [save, setSave] = useState(false);
  const [notes, setNotes] = useState(session.notes ?? '');
  // LP-461: the post's caption is its own text; the workout's note stays private.
  const [caption, setCaption] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // LP-116: a photo to remember it by, and posting it, both optional.
  const [photo, setPhoto] = useState<WorkoutPhotoDraft | null>(null);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const photoInput = useRef<HTMLInputElement>(null);
  const canPost = useCanShareTraining();
  const nutritionProfile = useApi<{ profile: NutritionProfile }>(canPost ? '/nutrition/profile' : null);
  const [post, setPost] = useState(false);
  const [audience, setAudience] = useState<Audience | null>(null);
  const [includeSets, setIncludeSets] = useState(false);
  // The workout photo goes with the post unless the person turns it off. Progress photos never do.
  const [includePhoto, setIncludePhoto] = useState(true);
  const shownAudience: Audience = audience ?? nutritionProfile.data?.profile.defaultFoodVisibility ?? 'friends';
  const [requestId] = useState(() => crypto.randomUUID());
  // Spec 055: progress photos, each in its slot. None are required.
  const progressView = useApi<ProgressPhotosView>(`/training/progress?summary=1&today=${todayLocal()}`);
  const slots = progressSlots(progressView.data);
  const [progress, setProgress] = useState<Record<string, WorkoutPhotoDraft | undefined>>({});
  const consent = useProgressConsent(() => void progressView.mutate());
  const [choosingAngles, setChoosingAngles] = useState(false);

  const weightText = weight ?? prefillText;
  // The prefilled text, untouched, is exactly the stored grams (no unit round trip).
  const enteredGrams =
    weightText === prefillText && field.prefill
      ? field.prefill.weightGrams
      : weightText.trim() && Number.isFinite(Number(weightText))
        ? displayToGrams(Number(weightText), unit)
        : undefined;
  const planned = weighInWrite(field, enteredGrams, save);

  const totals = workoutTotals({ ...session, durationSeconds: elapsedSeconds });
  // LP-232: the same count as the workout's "x of y planned sets" (the rows, not the plan's targets).
  const unlogged = sessionPlannedSets(session).open;

  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      if (notes !== (session.notes ?? '')) await trainingWrites.patchSession(session, { notes });
      if (planned) await trainingWrites.weighIn(session.id, { day, weightGrams: planned.weightGrams }, field.today);
      await trainingWrites.finish(session, 'now');
      const progressItems = slots.flatMap((slot) => {
        const draft = progress[slot.key];
        return draft ? [{ ...(slot.angle ? { angle: slot.angle } : {}), label: slot.label, draft }] : [];
      });
      const after: AfterFinish = {
        ...(photo ? { photo } : {}),
        ...(progressItems.length ? { progress: progressItems } : {}),
        ...(post && canPost ? { post: { audience: shownAudience, includeSets, includePhoto: !!photo && includePhoto, caption, requestId } } : {}),
      };
      onFinished(session, after.photo || after.post || after.progress ? after : undefined);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not finish the workout.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} title="Finish workout">
      <div className="space-y-4">
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          <Stat icon={Timer} label="Time" value={formatDuration(totals.durationSeconds)} />
          <Stat icon={Weight} label="Volume" value={totals.volumeGrams ? formatWeight(totals.volumeGrams, unit) : '—'} />
          <Stat icon={Layers} label="Working sets" value={String(totals.workingSets)} />
          <Stat icon={Repeat} label="Reps" value={String(totals.reps)} />
          <Stat icon={Dumbbell} label="Exercises" value={String(totals.exercises)} />
        </dl>
        {unlogged > 0 && (
          <p className="text-xs text-ink-faint">
            {unlogged} planned {unlogged === 1 ? 'set is' : 'sets are'} not logged. Exercises with nothing logged are left out of
            the workout.
          </p>
        )}

        <section className="space-y-2 rounded-xl border border-border p-3" aria-labelledby="finish-weight">
          <div className="flex items-center gap-2">
            <Scale className="h-4 w-4 text-ink-faint" aria-hidden />
            <h4 id="finish-weight" className="text-sm font-semibold">
              Body weight <span className="font-normal text-ink-faint">· optional</span>
            </h4>
          </div>
          <p className="text-xs text-ink-faint">
            {field.today
              ? `Today's weigh-in: ${formatWeight(field.today.weightGrams, unit)}.`
              : field.prefill
                ? `Last weigh-in: ${formatWeight(field.prefill.weightGrams, unit)} on ${formatDay(field.prefill.day)}.`
                : 'No weigh-ins yet.'}{' '}
            Your own weight, not a lifting weight.
          </p>
          <div className="flex items-center gap-2">
            <Input
              inputMode="decimal"
              aria-label={`Body weight in ${unit}`}
              className="max-w-[8rem]"
              value={weightText}
              placeholder={unit}
              onChange={(event) => {
                setWeight(event.target.value);
                // Typing a number is asking to save it; the box can still be unticked.
                if (!field.today) setSave(true);
              }}
            />
            <span className="text-sm text-ink-faint">{unit}</span>
          </div>
          {field.today ? (
            planned?.replaces !== undefined && (
              <p className="text-xs font-medium text-warning" role="status">
                Replaces today's measurement of {formatWeight(planned.replaces, unit)}.
              </p>
            )
          ) : (
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={save} onChange={(event) => setSave(event.target.checked)} />
              Save as today's weigh-in
            </label>
          )}
        </section>

        {/* LP-116: a photo kept with the workout, to look back on in History. */}
        <section aria-label="Workout photo">
          <input
            ref={photoInput}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = '';
              if (!file) return;
              setPhotoError(null);
              void workoutPhotoDraft(file)
                .then(setPhoto)
                .catch(() => setPhotoError('That photo could not be opened.'));
            }}
          />
          {photo ? (
            <div className="relative overflow-hidden rounded-xl">
              {/* eslint-disable-next-line @next/next/no-img-element -- a local object URL. */}
              <img src={photo.previewUrl} alt="Workout photo" className="max-h-56 w-full object-cover" />
              <button
                type="button"
                aria-label="Remove the photo"
                className="absolute right-2 top-2 flex h-8 w-8 items-center justify-center rounded-full bg-surface/80 text-ink backdrop-blur"
                onClick={() => setPhoto(null)}
              >
                <X size={16} />
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="flex h-28 w-full flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed border-border text-ink-muted hover:border-accent/50 hover:text-accent"
              onClick={() => photoInput.current?.click()}
            >
              <ImagePlus size={22} aria-hidden />
              <span className="text-sm font-medium">Add a photo</span>
              <span className="text-[11px] text-ink-faint">Kept with this workout; you can post it with the workout</span>
            </button>
          )}
          {photoError && <p className="mt-1 text-xs text-danger">{photoError}</p>}
        </section>

        {/* Spec 055: private progress photos, separate from the workout's photo. */}
        {progressView.data && (
          <section className="space-y-2" aria-label="Progress photos">
            <div className="flex items-baseline justify-between gap-2">
              <h4 className="text-sm font-semibold">
                Progress photos <span className="font-normal text-ink-faint">· optional, only for you</span>
              </h4>
              {/* Plus: angles are chosen once; until then there is the one plain slot. */}
              {progressView.data.plus && (
                <button type="button" className="shrink-0 text-xs font-medium text-accent" onClick={() => setChoosingAngles(true)}>
                  {progressView.data.angles.length ? 'Angles' : 'Choose angles'}
                </button>
              )}
            </div>
            {progressView.data.plus && progressView.data.angles.length === 0 && (
              <p className="text-xs text-ink-faint">With Plus, choose the angles you track (front, side, back…) to get a slot for each and a camera that lines you up with your last photo.</p>
            )}
            <ProgressSlots
              slots={slots}
              drafts={progress}
              consented={progressView.data.consented}
              guided={progressView.data.plus}
              askConsent={consent.ask}
              onPick={(slot, draft) => setProgress((now) => ({ ...now, [slot.key]: draft }))}
              onClear={(slot) => setProgress((now) => ({ ...now, [slot.key]: undefined }))}
            />
            {consent.dialog}
            {choosingAngles && <AnglesChooser current={progressView.data.angles} onClose={() => setChoosingAngles(false)} onSaved={() => void progressView.mutate()} />}
          </section>
        )}

        <label className="block space-y-1">
          <span className="flex items-center gap-1.5 text-xs text-ink-faint">
            <Lock className="h-3.5 w-3.5" aria-hidden />
            Private note · only you see it, in your history
          </span>
          <Textarea
            value={notes}
            onChange={(event) => setNotes(event.target.value)}
            placeholder="How did it go? (optional)"
            rows={2}
            maxLength={2000}
            aria-label="Private workout note"
          />
        </label>

        {canPost && (
          <section className="space-y-2 rounded-xl border border-border p-3" aria-label="Post this workout">
            <label className="flex items-center gap-3">
              <Send className="h-4 w-4 shrink-0 text-ink-faint" aria-hidden />
              <span className="min-w-0 flex-1 text-sm font-semibold">Post this workout</span>
              <input type="checkbox" className="h-5 w-5 shrink-0 accent-accent-solid" checked={post} onChange={(event) => setPost(event.target.checked)} />
            </label>
            {post && (
              <div className="space-y-2 pl-7">
                <Select value={shownAudience} onChange={(event) => setAudience(event.target.value as Audience)} aria-label="Who sees the post">
                  <option value="private">Only me</option>
                  <option value="friends">Friends</option>
                  <option value="public">Everyone</option>
                </Select>
                {photo && (
                  <label className="flex items-center gap-3 text-sm">
                    <span className="min-w-0 flex-1">Include the photo</span>
                    <input type="checkbox" className="h-5 w-5 shrink-0 accent-accent-solid" checked={includePhoto} onChange={(event) => setIncludePhoto(event.target.checked)} />
                  </label>
                )}
                <label className="flex items-center gap-3 text-sm">
                  <span className="min-w-0 flex-1">Show weights and reps</span>
                  <input type="checkbox" className="h-5 w-5 shrink-0 accent-accent-solid" checked={includeSets} onChange={(event) => setIncludeSets(event.target.checked)} />
                </label>
                <Textarea
                  value={caption}
                  onChange={(event) => setCaption(event.target.value)}
                  placeholder="Caption for your post (optional)"
                  rows={2}
                  maxLength={1000}
                  aria-label="Post caption"
                />
                <p className="text-xs text-ink-faint">
                  {photo && includePhoto ? 'Your workout photo and this caption are' : 'This caption is'} shown on the post. Your private
                  note, body weight and progress photos never are.
                </p>
              </div>
            )}
          </section>
        )}

        {error && <ErrorNote message={error} />}
        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button type="button" className="btn-ghost justify-center" onClick={onClose} disabled={busy}>
            Keep going
          </button>
          <button type="button" className="btn-primary justify-center" onClick={() => void confirm()} disabled={busy}>
            {busy ? 'Finishing…' : 'Confirm & finish workout'}
          </button>
        </div>
      </div>
    </Modal>
  );
}

function Stat({ icon: Icon, label, value }: { icon: typeof Timer; label: string; value: string }) {
  return (
    <div className="rounded-xl bg-surface px-3 py-2">
      <dt className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-ink-faint">
        <Icon className="h-3.5 w-3.5" aria-hidden /> {label}
      </dt>
      <dd className="text-base font-bold tabular-nums">{value}</dd>
    </div>
  );
}
