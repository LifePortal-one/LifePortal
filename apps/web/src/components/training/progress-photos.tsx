'use client';

import clsx from 'clsx';
import { useMemo, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, Columns2, Film, Lightbulb, Lock, Settings2, Sparkles, Trash2 } from 'lucide-react';
import { ProgressCompare } from './progress-compare';
import { AnalysesList } from './progress-analysis';
import { ProgressImport } from './progress-import';
import { ProgressTimelapse } from './progress-timelapse';
import { PROGRESS_ANGLES, PROGRESS_ANGLE_INFO, type ProgressAngle, type ProgressPhoto, type ProgressPhotosView } from '@life-portal/shared-types';
import { formatDay } from '@life-portal/shared-domain';
import { api } from '../../lib/api';
import { useApi } from '../../lib/hooks';
import { todayLocal } from '../../lib/local-day';
import { everyPhoto } from '../../lib/photo-timelapse';
import type { WorkoutPhotoDraft } from '../../lib/after-finish';
import { ErrorNote, Modal, Select, Spinner } from '../ui';
import { ProgressSlots, progressSlots, useProgressConsent } from './progress-slots';

/**
 * Spec 055: progress photos. Today's slots (one in Free; the angles in use in Plus), then every
 * photo in one grid, newest first, its day on it (LP-506). A photo opens full size, and swiping goes through the others in the
 * same view (one angle at a time in Plus, so the same pose is compared). Nothing is required.
 */
export function ProgressPhotos() {
  const today = todayLocal();
  const [angle, setAngle] = useState<ProgressAngle | 'all'>('all');
  const view = useApi<ProgressPhotosView>(`/training/progress?today=${today}${angle !== 'all' ? `&angle=${angle}` : ''}`, { keepPreviousData: true });
  const [older, setOlder] = useState<{ photos: ProgressPhoto[]; nextCursor?: string } | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [film, setFilm] = useState<{ angle?: ProgressAngle } | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const consent = useProgressConsent(() => void view.mutate());

  const data = view.data;
  // Newest day first; a day's angles in the list's order, so front, side and back line up in the grid.
  const photos = useMemo(
    () =>
      [...(data?.photos ?? []), ...(older?.photos ?? [])].sort((a, b) =>
        a.day !== b.day ? (a.day < b.day ? 1 : -1) : (a.angle ? PROGRESS_ANGLES.indexOf(a.angle) : -1) - (b.angle ? PROGRESS_ANGLES.indexOf(b.angle) : -1),
      ),
    [data, older],
  );
  const nextCursor = older ? older.nextCursor : data?.nextCursor;
  const slots = progressSlots(data);
  const todays = useMemo(() => Object.fromEntries(photos.filter((photo) => photo.day === today && photo.thumbUrl).map((photo) => [photo.angle ?? 'single', { previewUrl: photo.thumbUrl! }])), [photos, today]);

  if (view.error) return <ErrorNote message={(view.error as Error).message} />;
  if (!data) return <Spinner />;

  const reload = () => {
    setOlder(null);
    return view.mutate();
  };
  const put = (slot: { key: string; angle?: ProgressAngle }, draft: WorkoutPhotoDraft) => {
    setSaving(slot.key);
    setError(null);
    void api
      .put(`/training/progress/photos?today=${today}`, { day: today, ...(slot.angle ? { angle: slot.angle } : {}), photo: draft.photo, thumb: draft.thumb, ...(draft.camera ? { camera: draft.camera } : {}) })
      .then(reload)
      .catch((caught: unknown) => setError(caught instanceof Error ? caught.message : 'The photo could not be kept.'))
      .finally(() => setSaving(null));
  };
  const loadOlder = () => {
    if (!nextCursor) return;
    setLoadingOlder(true);
    api
      .get<ProgressPhotosView>(`/training/progress?today=${today}&before=${nextCursor}${angle !== 'all' ? `&angle=${angle}` : ''}`)
      .then((page) => setOlder((now) => ({ photos: [...(now?.photos ?? []), ...page.photos], nextCursor: page.nextCursor })))
      .finally(() => setLoadingOlder(false));
  };
  // The angle is written on a photo only where it tells photos apart.
  const mixed = new Set(photos.map((photo) => photo.angle)).size > 1;
  // LP-501: the angle on screen, or with all of them shown the first in use that has two photos.
  const several = (each?: ProgressAngle) => photos.filter((photo) => photo.angle === each).length > 1;
  const filmAngle = angle !== 'all' ? (several(angle) ? { angle } : null) : (data.angles.filter(several).map((each) => ({ angle: each }))[0] ?? (several() ? {} : null));

  return (
    <div className="mx-auto max-w-2xl space-y-5 px-4 pb-10 pt-2">
      <div>
        <h1 className="text-xl font-bold">Progress photos</h1>
        <p className="flex items-center gap-1.5 text-xs text-ink-faint">
          <Lock size={12} aria-hidden /> Only you can see these. Never shared, never on your portal.
        </p>
      </div>

      <section className="space-y-2" aria-label="Today">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold">Today · {formatDay(today)}</h2>
          {data.plus && (
            <button type="button" className="btn-ghost px-2 text-xs" onClick={() => setChoosing(true)}>
              <Settings2 size={14} aria-hidden /> Angles
            </button>
          )}
        </div>
        <ProgressSlots
          slots={slots}
          drafts={todays}
          busyKey={saving}
          consented={data.consented}
          guided={data.plus}
          askConsent={consent.ask}
          onPick={put}
          onClear={(slot) => {
            const photo = photos.find((each) => each.day === today && (each.angle ?? 'single') === slot.key);
            if (photo) void api.delete(`/training/progress/photos/${photo.id}`).then(reload);
          }}
        />
        {error && <ErrorNote message={error} />}
        {!data.plus && (
          <p className="flex items-start gap-1.5 rounded-xl bg-accent-solid/10 p-3 text-xs text-ink-muted">
            <Sparkles size={14} className="mt-0.5 shrink-0 text-accent" aria-hidden />
            With Plus, choose up to ten angles (front, side, back, flexed poses and more) and swipe through each one on its own.
          </p>
        )}
        <Tip />
        <ProgressImport
          angles={data.plus ? data.angles : []}
          {...(angle !== 'all' ? { angle } : {})}
          consented={data.consented}
          askConsent={consent.ask}
          onAdded={() => void reload()}
        />
      </section>

      {/* Moving to Plus: photos from the single slot are given the angle they were taken from. */}
      {data.plus && data.angles.length > 0 && data.unassigned > 0 && <AssignOld count={data.unassigned} angles={data.angles} onDone={reload} />}
      {data.plus && data.angles.length === 0 && (
        <button type="button" className="btn-primary w-full justify-center" onClick={() => setChoosing(true)}>
          Choose your angles
        </button>
      )}

      {data.plus && data.angles.length > 0 && (
        <div className="no-scrollbar -mx-4 flex gap-1.5 overflow-x-auto px-4" role="group" aria-label="Angle" data-no-tab-swipe>
          {(['all', ...data.angles] as const).map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={angle === option}
              onClick={() => {
                setAngle(option);
                setOlder(null);
              }}
              className={clsx('shrink-0 rounded-full px-3 py-1.5 text-sm', angle === option ? 'bg-ink text-surface' : 'border border-border text-ink-muted')}
            >
              {option === 'all' ? 'All' : PROGRESS_ANGLE_INFO[option].label}
            </button>
          ))}
        </div>
      )}

      {data.plus && filmAngle && (
        <button type="button" className="btn-ghost w-full justify-center border border-border" onClick={() => setFilm(filmAngle)}>
          <Film size={16} aria-hidden /> Play timelapse{'angle' in filmAngle && filmAngle.angle ? ` · ${PROGRESS_ANGLE_INFO[filmAngle.angle].label}` : ''}
        </button>
      )}

      {data.plus && <AnalysesList />}

      {photos.length === 0 ? (
        <p className="py-8 text-center text-sm text-ink-muted">No progress photos yet. Add one above, or when you finish a workout.</p>
      ) : (
        <div className="space-y-4">
          <ul className="grid grid-cols-3 gap-1.5" aria-label="Photos">
            {photos.map((photo, index) => (
              <li key={photo.id}>
                <button
                  type="button"
                  className="relative block aspect-[3/4] w-full overflow-hidden rounded-xl bg-surface-raised"
                  aria-label={`${photo.angle ? PROGRESS_ANGLE_INFO[photo.angle].label : 'Progress photo'}, ${formatDay(photo.day)}`}
                  onClick={() => setOpen(index)}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element -- a signed, expiring link. */}
                  {photo.thumbUrl && <img src={photo.thumbUrl} alt="" loading="lazy" className="h-full w-full object-cover" />}
                  <span className="absolute inset-x-0 bottom-0 bg-surface/85 px-1.5 py-0.5 text-center text-[11px] font-medium leading-tight text-ink">
                    {formatDay(photo.day)}
                    {mixed && photo.angle && <span className="block truncate text-[10px] font-normal text-ink-muted">{PROGRESS_ANGLE_INFO[photo.angle].label}</span>}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {nextCursor && (
            <button type="button" className="btn-ghost w-full" disabled={loadingOlder} onClick={loadOlder}>
              {loadingOlder ? 'Loading…' : 'Older photos'}
            </button>
          )}
        </div>
      )}

      {open !== null && photos[open] && (
        <Viewer
          photos={photos}
          index={open}
          plus={data.plus}
          angles={data.angles}
          onIndex={setOpen}
          onClose={() => setOpen(null)}
          onChanged={() => {
            setOpen(null);
            void reload();
          }}
        />
      )}
      {film && <ProgressTimelapse {...film} onClose={() => setFilm(null)} />}
      {choosing && <AnglesChooser current={data.angles} onClose={() => setChoosing(false)} onSaved={() => void reload()} />}
      {consent.dialog}
    </div>
  );
}

/** How to take them so they compare well. A suggestion, nothing more. */
function Tip() {
  const [openTip, setOpenTip] = useState(false);
  return (
    <div className="rounded-xl border border-border p-3 text-xs text-ink-muted">
      <button type="button" className="flex w-full items-center gap-1.5 text-left font-medium text-ink" onClick={() => setOpenTip((now) => !now)} aria-expanded={openTip}>
        <Lightbulb size={14} className="shrink-0 text-accent" aria-hidden /> How to take photos you can compare
      </button>
      {openTip && (
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>Every 2 to 4 weeks is plenty: change shows over weeks, not days.</li>
          <li>Same place, same light, same time of day (mornings work best).</li>
          <li>Phone at hip height, about 2 m away, on a timer, the same pose each time.</li>
          <li>Similar clothes, so the shape is what changes.</li>
        </ul>
      )}
    </div>
  );
}

function AssignOld({ count, angles, onDone }: { count: number; angles: ProgressAngle[]; onDone: () => void }) {
  const [angle, setAngle] = useState<ProgressAngle>(angles[0]);
  const [busy, setBusy] = useState(false);
  return (
    <section className="space-y-2 rounded-xl border border-accent-solid/40 bg-accent-solid/5 p-3" aria-label="Photos without an angle">
      <p className="text-sm">
        {count === 1 ? 'One photo was' : `${count} photos were`} taken before you chose angles. Which angle {count === 1 ? 'was it' : 'were they'}?
      </p>
      <div className="flex gap-2">
        <Select value={angle} onChange={(event) => setAngle(event.target.value as ProgressAngle)} aria-label="Angle of earlier photos">
          {angles.map((option) => (
            <option key={option} value={option}>
              {PROGRESS_ANGLE_INFO[option].label}
            </option>
          ))}
        </Select>
        <button
          type="button"
          className="btn-primary shrink-0"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void api
              .post(`/training/progress/assign?today=${todayLocal()}`, { angle })
              .then(onDone)
              .finally(() => setBusy(false));
          }}
        >
          Set
        </button>
      </div>
    </section>
  );
}

/** Plus: which of the ten angles to use, in the list's order. */
export function AnglesChooser({ current, onClose, onSaved }: { current: ProgressAngle[]; onClose: () => void; onSaved: () => void }) {
  // Exactly what is in use: Plus starts with front, side and back already (spec 055).
  const [chosen, setChosen] = useState<Set<ProgressAngle>>(new Set(current));
  const [busy, setBusy] = useState(false);
  return (
    <Modal open onClose={onClose} title="Your angles">
      <p className="mb-2 text-xs text-ink-muted">Choose the angles you want to track. You can skip any of them on any day; removing one keeps its photos.</p>
      <ul className="divide-y divide-border">
        {PROGRESS_ANGLES.map((option) => (
          <li key={option}>
            <label className="flex cursor-pointer items-start gap-3 py-2.5">
              <input
                type="checkbox"
                className="mt-0.5 h-5 w-5 shrink-0 accent-accent-solid"
                checked={chosen.has(option)}
                onChange={(event) =>
                  setChosen((now) => {
                    const next = new Set(now);
                    if (event.target.checked) next.add(option);
                    else next.delete(option);
                    return next;
                  })
                }
              />
              <span className="min-w-0">
                <span className="block text-sm font-medium">{PROGRESS_ANGLE_INFO[option].label}</span>
                <span className="block text-xs text-ink-faint">{PROGRESS_ANGLE_INFO[option].hint}</span>
              </span>
            </label>
          </li>
        ))}
      </ul>
      <button
        type="button"
        className="btn-primary mt-3 w-full justify-center"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          void api
            .put(`/training/progress/angles?today=${todayLocal()}`, { angles: PROGRESS_ANGLES.filter((option) => chosen.has(option)) })
            .then(() => {
              onSaved();
              onClose();
            })
            .finally(() => setBusy(false));
        }}
      >
        {busy ? 'Saving…' : 'Save'}
      </button>
    </Modal>
  );
}

/**
 * A photo full size. Swiping (or the arrows) goes to the next or previous photo in what is shown,
 * so with one angle chosen it walks through that pose over time.
 */
function Viewer({
  photos,
  index,
  plus,
  angles,
  onIndex,
  onClose,
  onChanged,
}: {
  photos: ProgressPhoto[];
  index: number;
  plus: boolean;
  angles: ProgressAngle[];
  onIndex: (index: number) => void;
  onClose: () => void;
  onChanged: () => void;
}) {
  const photo = photos[index];
  const full = useApi<ProgressPhoto>(`/training/progress/photos/${photo.id}`);
  const start = useRef<number | null>(null);
  const [busy, setBusy] = useState(false);
  // Plus: compare with another day of the same angle (the earliest, to start with).
  const sameAngle = photos.filter((each) => each.id !== photo.id && each.angle === photo.angle);
  const [comparing, setComparing] = useState<ProgressPhoto[] | null>(null);
  if (comparing) return <ProgressCompare photo={photo} others={comparing} onClose={() => setComparing(null)} />;
  // LP-505: every photo of the angle, not only those the page has loaded, or "then" is not the first.
  const compare = () => {
    setBusy(true);
    void everyPhoto(photo.angle, false)
      .then((all) => all.filter((each) => each.id !== photo.id))
      .catch(() => sameAngle)
      .then((others) => setComparing(others.length ? others : sameAngle))
      .finally(() => setBusy(false));
  };
  // Newest first on the page, so "older" is the next index.
  const older = index < photos.length - 1 ? () => onIndex(index + 1) : undefined;
  const newer = index > 0 ? () => onIndex(index - 1) : undefined;
  const label = photo.angle ? PROGRESS_ANGLE_INFO[photo.angle].label : 'Progress photo';
  const src = full.data?.photoUrl ?? photo.thumbUrl;
  return (
    <Modal open onClose={onClose} title={`${label} · ${formatDay(photo.day)}`}>
      <div
        className="relative select-none"
        onTouchStart={(event) => {
          start.current = event.touches[0]?.clientX ?? null;
        }}
        onTouchEnd={(event) => {
          const from = start.current;
          const to = event.changedTouches[0]?.clientX;
          start.current = null;
          if (from === null || to === undefined || Math.abs(to - from) < 50) return;
          // Swiping left goes back in time, like turning pages.
          (to < from ? older : newer)?.();
        }}
        data-no-tab-swipe
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- a signed, expiring link. */}
        {src && <img src={src} alt={label} className="max-h-[65vh] w-full rounded-2xl object-contain" />}
        {newer && (
          <button type="button" aria-label="Newer photo" className="absolute left-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-surface/80 text-ink" onClick={newer}>
            <ChevronLeft size={18} />
          </button>
        )}
        {older && (
          <button type="button" aria-label="Older photo" className="absolute right-1 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full bg-surface/80 text-ink" onClick={older}>
            <ChevronRight size={18} />
          </button>
        )}
      </div>
      <p className="mt-2 text-center text-xs text-ink-faint">
        {index + 1} of {photos.length} · swipe for {photo.angle ? 'the same angle on other days' : 'other days'}
      </p>
      <div className="mt-3 flex items-center gap-2">
        {plus && angles.length > 0 && (
          <Select
            value={photo.angle ?? ''}
            aria-label="Angle of this photo"
            onChange={(event) => {
              setBusy(true);
              void api
                .patch(`/training/progress/photos/${photo.id}?today=${todayLocal()}`, { angle: event.target.value })
                .then(onChanged)
                .finally(() => setBusy(false));
            }}
          >
            {!photo.angle && <option value="">No angle</option>}
            {angles.map((option) => (
              <option key={option} value={option}>
                {PROGRESS_ANGLE_INFO[option].label}
              </option>
            ))}
          </Select>
        )}
        {plus && sameAngle.length > 0 && (
          <button type="button" className="btn-ghost shrink-0" disabled={busy} onClick={compare}>
            <Columns2 size={15} aria-hidden /> Compare
          </button>
        )}
        <button
          type="button"
          className="btn-ghost ml-auto shrink-0 text-danger"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void api
              .delete(`/training/progress/photos/${photo.id}`)
              .then(onChanged)
              .finally(() => setBusy(false));
          }}
        >
          <Trash2 size={15} aria-hidden /> Delete
        </button>
      </div>
    </Modal>
  );
}
