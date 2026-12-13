import { act, fireEvent, render, screen } from '@testing-library/react';
import { ApiError, NetworkError } from '../lib/api';
import { forgetDeviceCopies, setFromDevice } from '../lib/offline/device-copies';
import { LoadProblem, LoadProblemBar, LoadProblemBarAbove } from './load-problem';

/** Issue #34: a failed read says what happened and offers a retry, without blanking loaded content. */
describe('LoadProblem', () => {
  it('says offline only when the request never left', () => {
    render(<LoadProblem error={new NetworkError(undefined, true)} onRetry={jest.fn()} />);
    expect(screen.getByRole('alert').textContent).toMatch(/You’re offline/);
  });

  it('calls a server error a server error, and retries on tap', () => {
    const onRetry = jest.fn();
    render(<LoadProblem error={new ApiError('Internal server error', 503)} onRetry={onRetry} />);
    expect(screen.getByRole('alert').textContent).toMatch(/having trouble/);
    expect(screen.getByRole('alert').textContent).not.toMatch(/No connection/);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalled();
  });
});

describe('LoadProblemBar', () => {
  it('keeps the page and says it shows what was last loaded', () => {
    render(<LoadProblemBar error={new NetworkError()} onRetry={jest.fn()} />);
    expect(screen.getByRole('status').textContent).toMatch(/Can’t reach Life Portal right now\. Showing what was last loaded\./);
  });

  /** LP-412: "Offline · last updated …" above the screen already says it. */
  describe.each([
    ['LoadProblemBar', LoadProblemBar],
    ['LoadProblemBarAbove', LoadProblemBarAbove],
  ])('%s beside the offline bar', (_name, Bar) => {
    afterEach(() => act(() => forgetDeviceCopies()));

    it('leaves "offline" to the offline bar, and says it when that bar is gone', () => {
      render(<Bar error={new NetworkError(undefined, true)} onRetry={jest.fn()} />);
      expect(screen.getByRole('status').textContent).toMatch(/You’re offline/);
      act(() => setFromDevice('/posts', Date.now()));
      expect(screen.queryByRole('status')).toBeNull();
      act(() => forgetDeviceCopies());
      expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    });

    it('still says what the offline bar does not', () => {
      act(() => setFromDevice('/posts', Date.now()));
      render(<Bar error={new NetworkError()} onRetry={jest.fn()} />);
      expect(screen.getByRole('status').textContent).toMatch(/Can’t reach/);
    });
  });
});
