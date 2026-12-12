import { act, fireEvent, render, screen } from '@testing-library/react';
import { SWRConfig } from 'swr';
import { PostsList } from './posts';
import { api, ApiError, NetworkError } from '../lib/api';

jest.mock('../lib/api', () => {
  const actual = jest.requireActual('../lib/api');
  return { ...actual, api: { get: jest.fn() } };
});
jest.mock('./post-engagement', () => ({ PostEngagement: () => null }));
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn(), replace: jest.fn() }), usePathname: () => '/' }));

/** LP-386: a feed that could not be read comes back, by itself and when asked. */
const feeds = ['forYou', 'wall'] as const;
let answer: () => Promise<unknown>;
const feedReads = () => (api.get as jest.Mock).mock.calls.filter(([path]) => /^\/posts(\/for-you)?(\?|$)/.test(path)).length;
const show = (feed: (typeof feeds)[number]) =>
  render(
    <SWRConfig value={{ provider: () => new Map() }}>
      <PostsList feed={feed} empty={<p>Nothing here yet</p>} />
    </SWRConfig>,
  );
const pass = (ms: number) => act(() => jest.advanceTimersByTimeAsync(ms));

beforeEach(() => {
  jest.useFakeTimers();
  (api.get as jest.Mock).mockReset().mockImplementation((path: string) => (path.includes('metrics') ? Promise.resolve({ active: false }) : answer()));
});
afterEach(() => jest.useRealTimers());

it.each(feeds)('%s reads again by itself once the server answers', async (feed) => {
  answer = () => Promise.reject(new NetworkError());
  show(feed);
  await pass(100);
  expect(screen.getByRole('alert').textContent).toContain('Can’t reach');
  answer = () => Promise.resolve({ posts: [] });
  await pass(10_000);
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByText('Nothing here yet')).toBeTruthy();
});

it.each(feeds)('%s offers Try again for an error it does not retry', async (feed) => {
  answer = () => Promise.reject(new ApiError('Not now', 429));
  show(feed);
  await pass(100);
  await pass(60_000);
  expect(feedReads()).toBe(1);
  answer = () => Promise.resolve({ posts: [] });
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await pass(100);
  expect(screen.getByText('Nothing here yet')).toBeTruthy();
});

it('For You reads on focus only while its last read failed', async () => {
  answer = () => Promise.reject(new ApiError('Not now', 429));
  show('forYou');
  await pass(6_000);
  answer = () => Promise.resolve({ posts: [] });
  const focus = async () => {
    act(() => void window.dispatchEvent(new Event('focus')));
    await pass(6_000);
  };
  await focus();
  expect(screen.getByText('Nothing here yet')).toBeTruthy();
  const read = feedReads();
  await focus();
  expect(feedReads()).toBe(read);
});
