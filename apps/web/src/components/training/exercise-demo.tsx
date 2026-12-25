'use client';

import clsx from 'clsx';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { Pause, Play } from 'lucide-react';
import { DEMO_FIGURES, type DemoFigure, type ExerciseDemo as Demo } from '@life-portal/shared-types';

const FIGURE_KEY = 'lp.demo.figure';
const FIGURE_LABELS: Record<DemoFigure, string> = { male: 'Man', female: 'Woman' };

/** The clips are drawn on a light or a dark backdrop, so they follow the theme on screen. */
function useDarkTheme() {
  return useSyncExternalStore(
    (changed) => {
      const watcher = new MutationObserver(changed);
      watcher.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
      return () => watcher.disconnect();
    },
    () => document.documentElement.dataset.theme === 'dark',
    () => false,
  );
}

function savedFigure(): DemoFigure {
  try {
    return localStorage.getItem(FIGURE_KEY) === 'female' ? 'female' : 'male';
  } catch {
    return 'male';
  }
}

/**
 * LP-259 (spec 064): a silent loop of how the exercise is done, with the working muscles lit. The
 * figure is the person's own (`demo.figure`, from their Food profile). Only when we do not know it
 * can they choose one here, kept on this device. With reduced motion on, it waits on its first
 * frame until Play is pressed.
 */
export function ExerciseDemo({ demo, name }: { demo: Demo; name: string }) {
  const dark = useDarkTheme();
  const [chosen, setChosen] = useState<DemoFigure>(savedFigure);
  const figure = demo.figure ?? chosen;
  const [playing, setPlaying] = useState(() => !window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const [failed, setFailed] = useState(false);
  const video = useRef<HTMLVideoElement>(null);
  const src = demo[figure][dark ? 'dark' : 'light'];

  // A new address means a new file (a fresh link, the other figure): it gets its own chance.
  useEffect(() => setFailed(false), [src]);
  useEffect(() => {
    const element = video.current;
    if (!element) return;
    // Refused by the phone (low power mode): say so on the button instead of showing a dead picture.
    if (playing) element.play().catch((error: Error) => error.name === 'NotAllowedError' && setPlaying(false));
    else element.pause();
  }, [playing, src, failed]);

  const choose = (next: DemoFigure) => {
    setChosen(next);
    try {
      localStorage.setItem(FIGURE_KEY, next);
    } catch {
      // Private browsing: the choice lasts for this screen.
    }
  };

  // Offline or an expired link: the rest of the tab still says how it is measured and what works.
  if (failed) return null;
  return (
    <div className="space-y-2">
      <div className="relative mx-auto aspect-square w-full max-w-sm overflow-hidden rounded-xl bg-surface">
        <video
          ref={video}
          // The fragment makes iOS draw the first frame of a clip that is not playing.
          src={`${src}#t=0.001`}
          aria-label={`${name}, shown by a ${figure === 'male' ? 'man' : 'woman'}`}
          className="h-full w-full object-cover"
          muted
          loop
          playsInline
          disableRemotePlayback
          preload="auto"
          onError={() => setFailed(true)}
        />
        <button
          type="button"
          aria-label={playing ? 'Pause' : 'Play'}
          onClick={() => setPlaying(!playing)}
          className="absolute bottom-2 right-2 flex h-11 w-11 items-center justify-center rounded-full bg-surface/80 text-ink"
        >
          {playing ? <Pause className="h-5 w-5" /> : <Play className="h-5 w-5" />}
        </button>
      </div>
      {!demo.figure && (
        <div className="mx-auto flex w-full max-w-sm gap-1 rounded-xl bg-surface p-1" role="group" aria-label="Who shows it">
          {DEMO_FIGURES.map((each) => (
            <button
              key={each}
              type="button"
              aria-pressed={figure === each}
              onClick={() => choose(each)}
              className={clsx('min-h-11 flex-1 rounded-lg px-1 font-semibold transition-colors', figure === each ? 'bg-surface-raised text-ink shadow-sm' : 'text-ink-muted hover:text-ink')}
            >
              {FIGURE_LABELS[each]}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
