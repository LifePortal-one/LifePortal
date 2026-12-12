'use client';

import { ChevronLeft, ChevronRight, Film, Volume2, VolumeX } from 'lucide-react';
import { useCallback, useEffect, useRef, useState, type TouchEvent } from 'react';
import type { CreatorMoney, CreatorRetention, CreatorVideoMedia, MyCreatorCounts } from '@life-portal/shared-types';
import { api } from '../lib/api';
import { recentTapOrigin } from '../lib/tap-origin';
import { platformName } from '../lib/trybe';
import { stepIndex, stepShare, swipeStep } from '../lib/video-viewer';
import { ShareLink } from './creator-checklist';
import { CANT_PLAY, type CreatorVideoFacts } from './creator-video';
import { FolderSheet } from './folder-sheet';
import { Spinner } from './ui';

/**
 * LP-358: one viewer for a creator's videos, modelled on Trybe's own: the video in phone
 * proportions beside (on `desk:`) or above (on a phone) its own numbers, with previous and next
 * through the list in the page's order (arrows, the keyboard's left and right, or a sideways swipe
 * on a phone). Each video shown gets a fresh link from the API (LP-354), never kept. The panel is
 * the same whether or not the video plays. Developer-only figures come only from the developer's
 * page (`extra`).
 */
export interface ViewerVideo extends CreatorVideoFacts {
  key: string;
  shareUrl?: string;
  counts: MyCreatorCounts;
  /** The posted video, when Trybe gave its link (`https://` only): the way on when it can't play here (LP-356). */
  videoUrl?: string;
  /** Where to ask for a fresh link to play it; absent: no player, just the poster. */
  mediaPath?: string;
  /** The developer's Performance page only. */
  extra?: { revenue: CreatorMoney[]; month2: CreatorRetention; month3: CreatorRetention; views?: number };
}

const longDate = (value: string) => new Date(`${value.slice(0, 10)}T12:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });
const money = (list: CreatorMoney[]) =>
  list.length
    ? list
        .map((item) => {
          try {
            const format = new Intl.NumberFormat(undefined, { style: 'currency', currency: item.currency });
            return format.format(item.cents / 10 ** (format.resolvedOptions().maximumFractionDigits ?? 2));
          } catch {
            return `${(item.cents / 100).toFixed(2)} ${item.currency}`;
          }
        })
        .join(' + ')
    : '–';
const retention = (value: CreatorRetention) => (value.eligible > 0 ? `${stepShare(value.retained, value.eligible)} of ${value.eligible}` : '–');

/** A centred rect to grow from when the viewer was not opened by a tap. */
function centre(): DOMRect {
  const width = typeof window === 'undefined' ? 0 : window.innerWidth;
  const height = typeof window === 'undefined' ? 0 : window.innerHeight;
  return new DOMRect(width / 2 - 40, height / 2 - 70, 80, 140);
}

export function CreatorVideoViewer({ videos, start, onClose }: { videos: ViewerVideo[]; start: number; onClose: () => void }) {
  const [index, setIndex] = useState(Math.min(Math.max(start, 0), Math.max(videos.length - 1, 0)));
  const [from] = useState(() => recentTapOrigin() ?? centre());
  const video = videos[index];
  const step = useCallback(
    (delta: -1 | 1) => {
      const next = stepIndex(index, delta, videos.length);
      if (next !== undefined) setIndex(next);
    },
    [index, videos.length],
  );
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return;
      if (event.key === 'ArrowLeft') step(-1);
      else if (event.key === 'ArrowRight') step(1);
    };
    document.addEventListener('keydown', keys);
    return () => document.removeEventListener('keydown', keys);
  }, [step]);

  // A sideways swipe on a phone, never one that starts on the video's own controls bar.
  const touch = useRef<{ x: number; y: number } | null>(null);
  const onTouchStart = (event: TouchEvent) => {
    const point = event.touches[0];
    const target = event.target as HTMLElement;
    if (target.tagName === 'VIDEO') {
      const box = target.getBoundingClientRect();
      if (point.clientY > box.bottom - 64) return;
    }
    touch.current = { x: point.clientX, y: point.clientY };
  };
  const onTouchEnd = (event: TouchEvent) => {
    const began = touch.current;
    touch.current = null;
    const point = event.changedTouches[0];
    if (!began || !point || event.defaultPrevented) return;
    const delta = swipeStep(point.clientX - began.x, point.clientY - began.y);
    if (delta) step(delta);
  };

  if (!video) return null;
  const previous = stepIndex(index, -1, videos.length) !== undefined;
  const next = stepIndex(index, 1, videos.length) !== undefined;
  return (
    <FolderSheet from={from} label={videos.length > 1 ? `Video ${index + 1} of ${videos.length}` : 'Video'} layout="viewer" onClose={onClose}>
      <div className="absolute inset-0 overflow-y-auto overscroll-contain desk:flex desk:overflow-hidden" onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
        <div className="relative flex shrink-0 items-center justify-center px-4 pb-3 desk:h-full desk:px-14 desk:pb-6">
          <Player key={video.key} video={video} />
          <Arrow side="left" disabled={!previous} onClick={() => step(-1)} />
          <Arrow side="right" disabled={!next} onClick={() => step(1)} />
        </div>
        <Panel video={video} />
      </div>
    </FolderSheet>
  );
}

function Arrow({ side, disabled, onClick }: { side: 'left' | 'right'; disabled: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={side === 'left' ? 'Previous video' : 'Next video'}
      disabled={disabled}
      onClick={onClick}
      className={`absolute top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-full bg-surface/90 text-ink shadow-lg ring-1 ring-border disabled:opacity-0 ${side === 'left' ? 'left-2' : 'right-2'}`}
    >
      {side === 'left' ? <ChevronLeft size={20} /> : <ChevronRight size={20} />}
    </button>
  );
}

/**
 * The video, 9:16 and rounded, from a link asked for when it is shown; the poster until then.
 * A landscape video is cropped to fill the frame (centre), as Trybe and the phone apps show it (owner).
 */
function Player({ video }: { video: ViewerVideo }) {
  const [media, setMedia] = useState<CreatorVideoMedia | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [muted, setMuted] = useState(false);
  useEffect(() => {
    if (!video.mediaPath) return;
    let live = true;
    api
      .get<CreatorVideoMedia>(video.mediaPath)
      .then((answer) => live && setMedia(answer))
      .catch((error: unknown) => live && setFailed(error instanceof Error && error.message ? error.message : CANT_PLAY));
    return () => {
      live = false;
    };
  }, [video.mediaPath]);
  const frame = 'relative aspect-[9/16] h-[min(62vh,36rem)] max-w-full overflow-hidden rounded-2xl bg-ink/10 desk:h-full';
  return (
    <div className={frame}>
      {media && !failed ? (
        <>
          <video
            src={media.url}
            poster={video.thumbnailUrl}
            controls
            playsInline
            autoPlay
            muted={muted}
            preload="metadata"
            className="h-full w-full bg-ink/10 object-cover"
            onError={() => setFailed(CANT_PLAY)}
          />
          <button
            type="button"
            aria-label={muted ? 'Sound on' : 'Sound off'}
            aria-pressed={muted}
            onClick={() => setMuted((value) => !value)}
            className="absolute right-2 top-2 flex h-9 w-9 items-center justify-center rounded-full bg-surface/90 text-ink shadow ring-1 ring-border"
          >
            {muted ? <VolumeX size={16} /> : <Volume2 size={16} />}
          </button>
        </>
      ) : (
        <>
          {video.thumbnailUrl ? (
            // Trybe's public CDN (in the CSP's img-src); never stored by us.
            <img src={video.thumbnailUrl} alt="" referrerPolicy="no-referrer" className="h-full w-full object-cover" />
          ) : (
            <span className="flex h-full w-full items-center justify-center text-ink-faint" aria-hidden>
              <Film size={28} />
            </span>
          )}
          {failed ? (
            <div className="absolute inset-x-3 bottom-3 space-y-1 rounded-xl bg-surface/95 px-3 py-2 text-center text-sm text-ink shadow" role="status">
              <p>{failed}</p>
              {/* LP-356: a way on from here: the posted video when Trybe gave its link, else where to look. */}
              {video.videoUrl ? (
                <a href={video.videoUrl} target="_blank" rel="noopener noreferrer" className="inline-block font-medium text-accent hover:underline">
                  Open the video
                </a>
              ) : (
                <p className="text-xs text-ink-muted">Trybe gave no link to open it from here, so look for it in Trybe itself.</p>
              )}
            </div>
          ) : (
            video.mediaPath && (
              <span className="absolute inset-0 flex items-center justify-center">
                <Spinner label="Asking Trybe…" />
              </span>
            )
          )}
        </>
      )}
    </div>
  );
}

function Panel({ video }: { video: ViewerVideo }) {
  const steps: [string, number, string | undefined][] = [
    ['Link visits', video.counts.visits, undefined],
    ['Sign-ups', video.counts.signups, stepShare(video.counts.signups, video.counts.visits)],
    ['Trials', video.counts.trials, stepShare(video.counts.trials, video.counts.signups)],
    ['Paying', video.counts.paying, stepShare(video.counts.paying, video.counts.signups)],
  ];
  const meta = [platformName(video.platform), video.submittedAt ? longDate(video.submittedAt) : undefined].filter(Boolean).join(' · ');
  return (
    <section aria-label="This video" className="space-y-4 px-4 pb-6 desk:min-w-[20rem] desk:flex-1 desk:overflow-y-auto desk:overscroll-contain desk:border-l desk:border-border desk:px-5 desk:pt-1">
      <div className="space-y-1">
        {video.firstLine ? (
          <p className="break-words text-base font-medium">&ldquo;{video.firstLine}&rdquo;</p>
        ) : (
          <p className="text-base font-medium">{video.title || 'Your video'}</p>
        )}
        {(meta || video.code) && (
          <p className="text-xs text-ink-faint">
            {meta}
            {meta && video.code ? ' · ' : ''}
            {video.code && <span className="font-mono">{video.code}</span>}
          </p>
        )}
      </div>
      {video.code ? (
        <dl className="grid grid-cols-2 gap-2">
          {steps.map(([label, value, note]) => (
            <div key={label} className="rounded-xl bg-ink/5 px-3 py-2">
              <dt className="text-[11px] text-ink-faint">{label}</dt>
              <dd className="tabular text-lg font-semibold">
                {value.toLocaleString()}
                {note && <span className="ml-1.5 text-xs font-normal text-ink-muted">{note}</span>}
              </dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="text-sm text-ink-muted">Trybe hasn&rsquo;t given this video its code yet.</p>
      )}
      {video.code && <p className="text-[11px] text-ink-faint">Beside each count, the step&rsquo;s conversion: sign-ups of visits, trials and paying of sign-ups.</p>}
      {video.shareUrl && (
        <div className="space-y-1.5">
          <h3 className="text-sm font-semibold">Its link</h3>
          <ShareLink url={video.shareUrl} />
        </div>
      )}
      {video.extra && (
        <div className="space-y-1.5 border-t border-border pt-3">
          <h3 className="text-sm font-semibold">Developer only</h3>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-sm">
            <dt className="text-ink-muted">Revenue</dt>
            <dd className="tabular text-right">{money(video.extra.revenue)}</dd>
            <dt className="text-ink-muted">Month 2</dt>
            <dd className="tabular text-right">{retention(video.extra.month2)}</dd>
            <dt className="text-ink-muted">Month 3</dt>
            <dd className="tabular text-right">{retention(video.extra.month3)}</dd>
            <dt className="text-ink-muted">Views</dt>
            <dd className="tabular text-right">{video.extra.views !== undefined ? video.extra.views.toLocaleString() : 'not available'}</dd>
          </dl>
        </div>
      )}
    </section>
  );
}
