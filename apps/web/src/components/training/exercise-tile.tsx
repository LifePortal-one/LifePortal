'use client';

import clsx from 'clsx';
import { Dumbbell } from 'lucide-react';
import { MUSCLES, type Measure, type Muscle } from '@life-portal/shared-types';
import female from '../../assets/muscles-female.webp';
import male from '../../assets/muscles-male.webp';
import { useDemoFigure } from '../../lib/demo-figure';
import { GROUP_STYLES, exerciseGroup } from '../../lib/training-colors';

/** The order of the pictures on a sheet (`tools/exercise-demos/muscles.py`): 6 across, 3 down. */
const PICTURES: readonly string[] = [...MUSCLES, 'cardio'];
const ACROSS = 6;
const DOWN = 3;

/** Which picture stands for an exercise: a runner for cardio, else its first main muscle. */
export function exercisePicture(muscles: readonly Muscle[] | undefined, measure?: Measure): Muscle | 'cardio' | undefined {
  return measure === 'distance_duration' ? 'cardio' : muscles?.[0];
}

/**
 * LP-531: the mark of an exercise wherever one is listed: the figure from the exercise clips, up
 * close, with the main muscle lit. One small sheet per figure, so a list loads one file. An
 * exercise with no muscle gets a dumbbell. Decorative: the muscle is always also written.
 */
export function ExerciseTile({ muscles, measure, className }: { muscles: readonly Muscle[] | undefined; measure?: Measure; className?: string }) {
  const figure = useDemoFigure();
  const style = GROUP_STYLES[exerciseGroup(muscles, measure)];
  const picture = exercisePicture(muscles, measure);
  const at = picture ? PICTURES.indexOf(picture) : -1;
  return (
    <span className={clsx('flex shrink-0 items-center justify-center overflow-hidden', style.tint, style.text, className)} aria-hidden data-exercise-tile={picture ?? 'none'}>
      {at < 0 ? (
        <Dumbbell className="h-1/2 w-1/2" />
      ) : (
        figure && (
          <span
            // The figure wears dark clothes: a grey ground keeps it apart from a dark theme's surface.
            className="h-full w-full bg-ink-faint/25"
            style={{
              backgroundImage: `url(${(figure === 'female' ? female : male).src})`,
              backgroundSize: `${ACROSS * 100}% ${DOWN * 100}%`,
              backgroundPosition: `${((at % ACROSS) / (ACROSS - 1)) * 100}% ${(Math.floor(at / ACROSS) / (DOWN - 1)) * 100}%`,
            }}
          />
        )
      )}
    </span>
  );
}
