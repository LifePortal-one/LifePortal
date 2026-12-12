import { act, render, screen } from '@testing-library/react';
import { forgetDeviceCopies, setFromDevice } from '../lib/offline/device-copies';
import { OfflineCopyBar } from './offline-copy-bar';

/** LP-388: the bar does not move what is being read, in a browser without scroll anchoring. */
const scrolls: number[] = [];
let top: number;
const appear = () => act(() => setFromDevice('/posts', Date.now()));
const goAway = () => act(() => forgetDeviceCopies());

beforeEach(() => {
  scrolls.length = 0;
  window.scrollBy = ((_x: number, y: number) => void scrolls.push(y)) as typeof window.scrollBy;
  jest.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(() => ({ top, height: 42 }) as DOMRect);
});
afterEach(() => {
  goAway();
  jest.restoreAllMocks();
  Reflect.deleteProperty(globalThis, 'CSS');
});

it('scrolls by its own height as it comes and goes above what is on screen', () => {
  top = -1350;
  render(<OfflineCopyBar />);
  appear();
  expect(screen.getByRole('status').textContent).toContain('Offline · last updated today');
  expect(scrolls).toEqual([42]);
  goAway();
  expect(screen.queryByRole('status')).toBeNull();
  expect(scrolls).toEqual([42, -42]);
});

it('leaves the scroll alone at the top of the page, where the bar is seen', () => {
  top = 60;
  render(<OfflineCopyBar />);
  appear();
  goAway();
  expect(scrolls).toEqual([]);
});

it('leaves it to the browser where there is scroll anchoring', () => {
  Object.assign(globalThis, { CSS: { supports: () => true } });
  top = -1350;
  render(<OfflineCopyBar />);
  appear();
  goAway();
  expect(scrolls).toEqual([]);
});
