import { act, fireEvent, render, screen } from '@testing-library/react';
import { LIKE_AREA, LIKE_WAITS, useDoubleTapLike } from './double-tap-like';

jest.mock('../lib/haptics', () => ({ haptic: jest.fn() }));

const like = jest.fn(() => true);
const open = jest.fn();
const copy = jest.fn();
function Card({ enabled = true }: { enabled?: boolean }) {
  const { handlers, heart } = useDoubleTapLike(like, enabled);
  return (
    <article {...handlers}>
      <p>words</p>
      <div {...LIKE_AREA}>
        <img alt="photo" />
        <button {...LIKE_WAITS} onClick={open}>open</button>
        <button onClick={copy}>copy</button>
      </div>
      {heart}
    </article>
  );
}
const heart = () => document.querySelector('[data-like-burst]');
const pass = (ms: number) => act(() => jest.advanceTimersByTime(ms));

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  like.mockReturnValue(true);
});
afterEach(() => jest.useRealTimers());

it('likes on two quick taps on a photo, with a heart that goes away', () => {
  render(<Card />);
  fireEvent.click(screen.getByAltText('photo'));
  expect(like).not.toHaveBeenCalled();
  pass(100);
  fireEvent.click(screen.getByAltText('photo'));
  expect(like).toHaveBeenCalledTimes(1);
  expect(heart()).not.toBeNull();
  pass(1000);
  expect(heart()).toBeNull();
});

it('does nothing on two slow taps, on the words, or when it is off', () => {
  const view = render(<Card />);
  fireEvent.click(screen.getByAltText('photo'));
  pass(400);
  fireEvent.click(screen.getByAltText('photo'));
  fireEvent.click(screen.getByText('words'));
  fireEvent.click(screen.getByText('words'));
  view.rerender(<Card enabled={false} />);
  fireEvent.click(screen.getByAltText('photo'));
  fireEvent.click(screen.getByAltText('photo'));
  expect(like).not.toHaveBeenCalled();
});

it('opens on one tap after the wait, and likes instead on two', () => {
  render(<Card />);
  fireEvent.click(screen.getByText('open'));
  expect(open).not.toHaveBeenCalled();
  pass(300);
  expect(open).toHaveBeenCalledTimes(1);
  pass(400);
  fireEvent.click(screen.getByText('open'));
  pass(100);
  fireEvent.click(screen.getByText('open'));
  pass(1000);
  expect(open).toHaveBeenCalledTimes(1);
  expect(like).toHaveBeenCalledTimes(1);
});

it('leaves the other buttons alone, however quickly they are tapped', () => {
  render(<Card />);
  fireEvent.click(screen.getByText('copy'));
  fireEvent.click(screen.getByText('copy'));
  expect(copy).toHaveBeenCalledTimes(2);
  expect(like).not.toHaveBeenCalled();
});

it('shows no heart when the post cannot be liked', () => {
  like.mockReturnValue(false);
  render(<Card />);
  fireEvent.click(screen.getByAltText('photo'));
  fireEvent.click(screen.getByAltText('photo'));
  expect(heart()).toBeNull();
});
