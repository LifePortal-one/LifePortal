'use client';

import clsx from 'clsx';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ImagePlus, X } from 'lucide-react';
import { PROGRESS_ANGLE_INFO, type ProgressAngle } from '@life-portal/shared-types';
import { localDay, PHOTO_HEAD_BYTES, photoDay, sameSlot } from '@life-portal/shared-domain';
import { WORKOUT_PHOTO_EDGE, WORKOUT_THUMB_EDGE } from '../../lib/after-finish';
import { api, ApiError, NetworkError } from '../../lib/api';
import { todayLocal } from '../../lib/local-day';
import { mealPhotoBase64, mealThumbDataUrl } from '../../lib/media';
import { ErrorNote, Input, Modal, Select, Spinner } from '../ui';

/** Photos taken at once; each is opened on the phone, one at a time. */
const MOST = 100;

interface Row {
  id: string;
  file: File;
  preview: string;
  day: string;
  /** The date is a guess (the file's name or its own date), so it is worth a look. */
  guessed: boolean;
  angle?: ProgressAngle;
  /** Why it was not added, after trying. */
  problem?: string;
}

/**
 * LP-505: photos taken before the app. Many are chosen at once; each one's day is read from the file
 * on the phone, and the person checks days and (Plus) angles in one list before anything is sent.
 * It never replaces a photo already kept: that one stays, and the list says so.
 */
export function ProgressImport({ angles, angle, consented, askConsent, onAdded }: { angles: ProgressAngle[]; angle?: ProgressAngle; consented: boolean; askConsent: () => void; onAdded: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [files, setFiles] = useState<File[] | null>(null);
  return (
    <>
      <input
        ref={input}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        aria-label="Older photos"
        onChange={(event) => {
          const chosen = [...(event.target.files ?? [])];
          event.target.value = '';
          if (chosen.length) setFiles(chosen);
        }}
      />
      <button type="button" className="btn-ghost w-full justify-center border border-border" onClick={() => (consented ? input.current?.click() : askConsent())}>
        <ImagePlus size={16} aria-hidden /> Add older photos
      </button>
      {files && <Review files={files} angles={angles} {...(angle ? { angle } : angles.length === 1 ? { angle: angles[0] } : {})} onAdded={onAdded} onClose={() => setFiles(null)} />}
    </>
  );
}

function Review({ files, angles, angle, onAdded, onClose }: { files: File[]; angles: ProgressAngle[]; angle?: ProgressAngle; onAdded: () => void; onClose: () => void }) {
  const today = todayLocal();
  const [rows, setRows] = useState<Row[] | null>(null);
  const [opened, setOpened] = useState(0);
  const [unreadable, setUnreadable] = useState(0);
  const [sending, setSending] = useState<{ done: number; of: number } | null>(null);
  const [added, setAdded] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const stopped = useRef(false);
  const taken = Math.min(files.length, MOST);

  useEffect(() => {
    let gone = false;
    stopped.current = false;
    void (async () => {
      const found: Row[] = [];
      let failed = 0;
      for (const [index, file] of files.slice(0, MOST).entries()) {
        try {
          const head = new Uint8Array(await file.slice(0, PHOTO_HEAD_BYTES).arrayBuffer());
          const when = photoDay(head, file.name, localDay(new Date(file.lastModified), 0), today);
          const preview = await mealThumbDataUrl(file, 200);
          found.push({ id: String(index), file, preview, day: when?.day ?? '', guessed: !!when && !when.sure, ...(angle ? { angle } : {}) });
        } catch {
          failed++;
        }
        if (gone) return;
        setOpened(index + 1);
      }
      // Those that need a date first, then oldest first. Not sorted again: a row must not jump away.
      found.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
      setUnreadable(failed);
      setRows(found);
    })();
    return () => {
      gone = true;
      stopped.current = true;
    };
    // Read once, when chosen.
  }, [files]);

  const change = (id: string, next: Partial<Row>) => setRows((now) => (now ?? []).map((row) => (row.id === id ? { ...row, problem: undefined, ...next } : row)));
  const repeats = useMemo(() => sameSlot(rows ?? []), [rows]);
  const needsAngle = angles.length > 0;
  const validDay = (day: string) => !!day && day >= '1990-01-01' && day <= today;
  const ready = (rows ?? []).filter((row) => validDay(row.day) && (!needsAngle || row.angle) && !repeats.has(row.id));
  const undated = (rows ?? []).filter((row) => !validDay(row.day)).length;
  const angleless = needsAngle ? (rows ?? []).filter((row) => !row.angle).length : 0;
  const shared = rows?.length && rows.every((row) => row.angle === rows[0].angle) ? (rows[0].angle ?? '') : '';

  const send = async () => {
    setError(null);
    setSending({ done: 0, of: ready.length });
    let kept = 0;
    for (const [index, row] of ready.entries()) {
      if (stopped.current) break;
      try {
        const photo = await mealPhotoBase64(row.file, WORKOUT_PHOTO_EDGE);
        const thumb = await mealPhotoBase64(row.file, WORKOUT_THUMB_EDGE);
        await api.put(`/training/progress/photos?today=${today}`, { day: row.day, ...(row.angle ? { angle: row.angle } : {}), photo, thumb, keepExisting: true });
        kept++;
        setAdded((now) => now + 1);
        setRows((now) => (now ?? []).filter((each) => each.id !== row.id));
      } catch (caught) {
        if (caught instanceof NetworkError) {
          setError('The connection was lost. The photos still listed were not added; try again.');
          break;
        }
        const problem = caught instanceof ApiError && caught.code === 'SLOT_TAKEN' ? 'You already have a photo for this day, so it was left as it is.' : caught instanceof Error ? caught.message : 'It could not be added.';
        setRows((now) => (now ?? []).map((each) => (each.id === row.id ? { ...each, problem } : each)));
      }
      setSending({ done: index + 1, of: ready.length });
    }
    setSending(null);
    if (kept) onAdded();
  };
  const close = () => {
    stopped.current = true;
    onClose();
  };

  return (
    <Modal open onClose={close} title="Add older photos">
      {!rows ? (
        <div className="space-y-2 py-6 text-center text-sm text-ink-muted" role="status">
          <Spinner />
          <p>
            Reading dates · {opened} of {taken}
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {added > 0 && (
            <p className="rounded-xl bg-success-solid/10 p-3 text-sm" role="status">
              {added === 1 ? '1 photo added.' : `${added} photos added.`}
            </p>
          )}
          {files.length > MOST && <p className="text-xs text-ink-muted">You chose {files.length}. These are the first {MOST}; add the others after.</p>}
          {unreadable > 0 && <p className="text-xs text-ink-muted">{unreadable === 1 ? 'One photo' : `${unreadable} photos`} could not be opened here.</p>}
          {rows.length > 0 && (
            <>
              <p className="text-xs text-ink-muted">Check the dates{needsAngle ? ' and angles' : ''}. One photo is kept for each day{needsAngle ? ' and angle' : ''}.</p>
              {needsAngle && rows.length > 1 && (
                <Select value={shared} aria-label="Angle of all photos" disabled={!!sending} onChange={(event) => setRows(rows.map((row) => ({ ...row, problem: undefined, angle: event.target.value as ProgressAngle })))}>
                  <option value="" disabled>
                    One angle for all…
                  </option>
                  {angles.map((option) => (
                    <option key={option} value={option}>
                      All: {PROGRESS_ANGLE_INFO[option].label}
                    </option>
                  ))}
                </Select>
              )}
              <ul className="divide-y divide-border">
                {rows.map((row, index) => {
                  const note = row.problem ?? (!validDay(row.day) ? 'When was this taken?' : repeats.has(row.id) ? 'Same day as another photo here, so it will not be added.' : row.guessed ? 'This date is a guess. Is it right?' : null);
                  return (
                    <li key={row.id} className="flex gap-3 py-3" aria-label={`Photo ${index + 1}`}>
                      {/* eslint-disable-next-line @next/next/no-img-element -- a small local copy. */}
                      <img src={row.preview} alt="" className={clsx('h-24 w-[4.5rem] shrink-0 rounded-lg object-cover', repeats.has(row.id) && 'opacity-50')} />
                      <div className="min-w-0 flex-1 space-y-1.5">
                        <Input type="date" aria-label="Date taken" min="1990-01-01" max={today} value={row.day} disabled={!!sending} onChange={(event) => change(row.id, { day: event.target.value, guessed: false })} />
                        {needsAngle && (
                          <Select aria-label="Angle" value={row.angle ?? ''} disabled={!!sending} onChange={(event) => change(row.id, { angle: event.target.value as ProgressAngle })}>
                            <option value="" disabled>
                              Which angle?
                            </option>
                            {angles.map((option) => (
                              <option key={option} value={option}>
                                {PROGRESS_ANGLE_INFO[option].label}
                              </option>
                            ))}
                          </Select>
                        )}
                        {note && <p className="text-xs text-warning">{note}</p>}
                      </div>
                      <button type="button" aria-label="Leave this photo out" disabled={!!sending} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-ink-muted" onClick={() => setRows(rows.filter((each) => each.id !== row.id))}>
                        <X size={16} />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
          {error && <ErrorNote message={error} />}
          {rows.length > 0 ? (
            <div className="space-y-1.5">
              <button type="button" className="btn-primary w-full justify-center" disabled={!ready.length || !!sending} onClick={() => void send()}>
                {sending ? `Adding · ${sending.done} of ${sending.of}` : ready.length === 1 ? 'Add 1 photo' : `Add ${ready.length} photos`}
              </button>
              {!sending && undated + angleless > 0 && (
                <p className="text-center text-xs text-ink-muted">{[undated && `${undated} without a date`, angleless && `${angleless} without an angle`].filter(Boolean).join(', ')} will wait here.</p>
              )}
            </div>
          ) : (
            <button type="button" className="btn-primary w-full justify-center" onClick={close}>
              Done
            </button>
          )}
        </div>
      )}
    </Modal>
  );
}
