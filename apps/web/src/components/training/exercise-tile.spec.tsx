import { render } from '@testing-library/react';
import { MUSCLES } from '@life-portal/shared-types';
import { useDemoFigure } from '../../lib/demo-figure';
import { ExerciseTile, exercisePicture } from './exercise-tile';

jest.mock('../../lib/demo-figure', () => ({ useDemoFigure: jest.fn(() => 'male') }));

const place = (container: HTMLElement) => (container.querySelector('[style]') as HTMLElement | null)?.style.backgroundPosition;

describe('ExerciseTile', () => {
  it('has its own picture for every muscle and for cardio', () => {
    const places = MUSCLES.map((muscle) => place(render(<ExerciseTile muscles={[muscle]} />).container));
    places.push(place(render(<ExerciseTile muscles={['quadriceps']} measure="distance_duration" />).container));
    expect(places.every(Boolean)).toBe(true);
    expect(new Set(places).size).toBe(MUSCLES.length + 1);
  });

  it('shows the first main muscle, the runner for cardio, and a dumbbell without a muscle', () => {
    expect(exercisePicture(['lats', 'biceps'], 'weight_reps')).toBe('lats');
    expect(exercisePicture(['quadriceps'], 'distance_duration')).toBe('cardio');
    const none = render(<ExerciseTile muscles={[]} />).container;
    expect(place(none)).toBeUndefined();
    expect(none.querySelector('svg')).toBeTruthy();
  });

  it('waits for whose figure it is instead of showing the wrong one first', () => {
    (useDemoFigure as jest.Mock).mockReturnValueOnce(undefined);
    expect(place(render(<ExerciseTile muscles={['chest']} />).container)).toBeUndefined();
  });
});
