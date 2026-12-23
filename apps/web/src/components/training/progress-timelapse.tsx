'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Pause, Play } from 'lucide-react';
import { PROGRESS_ANGLE_INFO, type ProgressAngle } from '@life-portal/shared-types';
import { formatDay, TIMELAPSE_SPEEDS, timelapseFrame, timelapseOffsets, timelapseSpeed } from '@life-portal/shared-domain';
import { chooseEnhance, enhanceChosen } from '../../lib/photo-enhance';
import { makeTimelapse, timelapsePhotos, type TimelapseFilm } from '../../lib/photo-timelapse';
import { ErrorNote, Modal, Select } from '../ui';
import { EnhanceSwitch } from './progress-enhance';

/**
 * LP-501, Plus: every photo of one angle played in order, paced by real days: a month without a
 * photo holds the last one for a month's worth. Photos change with a cut, never a fade, which would
 * show a body that never was. Played on the device; there is no file to save or share.
 */
export function ProgressTimelapse({ angle, onClose }: { angle?: ProgressAngle; onClose: () => void }) {
  const [enhance, setEnhance] = useState(enhanceChosen);
  const [film, setFilm] = useState<TimelapseFilm | null>(null);
  const [progress, setProgress] = useState<{ done: number; of: number } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let stopped = false;
    setFilm(null);
    setProgress(null);
    setError(null);
    void timelapsePhotos(angle)
      .then((photos) => {
        if (photos.length < 2) throw new Error('A timelapse needs at least two photos of this angle.');
        return makeTimelapse(photos, enhance, (done, of) => !stopped && setProgress({ done, of }), () => stopped);
      })
      .then((made) => !stopped && setFilm(made))
      .catch((caught: unknown) => !stopped && setError(caught instanceof Error ? caught.message : 'The photos could not be loaded.'));
    return () => {
      stopped = true;
    };
  }, [angle, enhance]);

  return (
    <Modal open onClose={onClose} title={`Timelapse · ${angle ? PROGRESS_ANGLE_INFO[angle].label : 'Progress photos'}`}>
      {error ? (
        <ErrorNote message={error} />
      ) : film ? (
        <Player film={film} />
      ) : (
        <div className="flex aspect-[3/4] w-full items-center justify-center rounded-xl bg-surface-raised text-sm text-ink-muted" role="status">
          {progress ? `Getting your photos ready: ${progress.done} of ${progress.of}` : 'Getting your photos ready…'}
        </div>
      )}
      <EnhanceSwitch
        className="mt-3"
        checked={enhance}
        onChange={(on) => {
          chooseEnhance(on);
          setEnhance(on);
        }}
      />
      {film && film.loose > 0 && (
        <p className="mt-2 text-xs text-ink-faint">
          {film.loose} {film.loose === 1 ? 'photo' : 'photos'} could not be lined up and {film.loose === 1 ? 'is' : 'are'} shown as taken.
        </p>
      )}
    </Modal>
  );
}

function Player({ film }: { film: TimelapseFilm }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const offsets = useMemo(() => timelapseOffsets(film.frames.map((frame) => frame.day)), [film]);
  const length = offsets[offsets.length - 1];
  const [position, setPosition] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(() => timelapseSpeed(length));
  const shown = timelapseFrame(offsets, position);

  useEffect(() => {
    if (!playing) return;
    let last = performance.now();
    let request = requestAnimationFrame(function step(now) {
      const passed = Math.min(0.25, (now - last) / 1000);
      last = now;
      setPosition((at) => Math.min(length, at + passed * speed));
      request = requestAnimationFrame(step);
    });
    return () => cancelAnimationFrame(request);
  }, [playing, speed, length]);
  useEffect(() => {
    if (position >= length) setPlaying(false);
  }, [position, length]);
  useEffect(() => {
    canvas.current?.getContext('2d')?.putImageData(film.frames[shown].pixels, 0, 0);
  }, [film, shown]);

  const day = film.frames[shown].day;
  return (
    <div>
      <div className="relative">
        <canvas ref={canvas} width={film.size.width} height={film.size.height} className="block max-h-[60vh] w-full rounded-xl object-contain" role="img" aria-label={`Photo from ${formatDay(day)}`} />
        <span className="absolute left-2 top-2 rounded bg-surface/80 px-2 py-0.5 text-sm font-semibold tabular-nums text-ink">{formatDay(day)}</span>
      </div>
      <div className="mt-3 flex items-center gap-3">
        <button
          type="button"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-ink text-surface"
          aria-label={playing ? 'Pause' : 'Play'}
          onClick={() => {
            if (!playing && position >= length) setPosition(0);
            setPlaying((now) => !now);
          }}
        >
          {playing ? <Pause size={18} /> : <Play size={18} />}
        </button>
        <input
          type="range"
          min={0}
          max={length}
          step="any"
          value={position}
          className="min-w-0 flex-1 accent-accent-solid"
          aria-label="Move through time"
          aria-valuetext={formatDay(day)}
          data-no-tab-swipe
          onChange={(event) => {
            setPlaying(false);
            setPosition(Number(event.target.value));
          }}
        />
      </div>
      <div className="mt-2 flex items-center justify-between gap-3">
        <p className="text-xs text-ink-faint">
          Photo {shown + 1} of {film.frames.length}
          {film.total > film.frames.length && ` (picked from ${film.total})`}
        </p>
        <Select className="w-auto" value={speed} onChange={(event) => setSpeed(Number(event.target.value))} aria-label="Speed">
          {TIMELAPSE_SPEEDS.map((option) => (
            <option key={option.daysPerSecond} value={option.daysPerSecond}>
              {option.label}
            </option>
          ))}
        </Select>
      </div>
    </div>
  );
}
