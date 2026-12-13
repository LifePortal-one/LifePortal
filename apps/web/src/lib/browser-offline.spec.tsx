import { act, render, screen } from '@testing-library/react';
import { useBrowserOffline } from './browser-offline';

function Probe() {
  return <p>{useBrowserOffline() ? 'offline' : 'online'}</p>;
}

describe('useBrowserOffline (LP-411)', () => {
  let online: jest.SpyInstance;
  beforeEach(() => {
    online = jest.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true);
  });
  afterEach(() => online.mockRestore());

  it('changes when the connection drops and comes back, with nothing else redrawing it', () => {
    render(<Probe />);
    expect(screen.getByText('online')).toBeTruthy();

    online.mockReturnValue(false);
    act(() => void window.dispatchEvent(new Event('offline')));
    expect(screen.getByText('offline')).toBeTruthy();

    online.mockReturnValue(true);
    act(() => void window.dispatchEvent(new Event('online')));
    expect(screen.getByText('online')).toBeTruthy();
  });

  it('says offline at once when opened without a connection', () => {
    online.mockReturnValue(false);
    render(<Probe />);
    expect(screen.getByText('offline')).toBeTruthy();
  });
});
