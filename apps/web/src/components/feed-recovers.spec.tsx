import { act, fireEvent, render, screen } from '@testing-library/react';
import { SWRConfig, useSWRConfig } from 'swr';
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
/** What a pull-to-refresh does, in this test's own cache. */
let pull: () => Promise<unknown>;
function Pull() {
  const { mutate } = useSWRConfig();
  pull = () => mutate(() => true);
  return null;
}
const show = (feed: (typeof feeds)[number]) =>
  render(
    <SWRConfig value={{ provider: () => new Map() }}>
      <Pull />
      <PostsList feed={feed} empty={<p>Nothing here yet</p>} />
    </SWRConfig>,
  );
const loadedPost = {
  id: 'p1',
  author: { userId: 'u1', displayName: 'Ana', username: 'ana' },
  caption: 'Still here',
  audience: 'public',
  media: [],
  createdAt: '2026-12-12T10:00:00.000Z',
};
const focus = async () => {
  act(() => void window.dispatchEvent(new Event('focus')));
  await pass(6_000);
};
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
  await focus();
  expect(screen.getByText('Nothing here yet')).toBeTruthy();
  const read = feedReads();
  await focus();
  expect(feedReads()).toBe(read);
});

/** LP-387: what was loaded stays when a later read fails. */
it('keeps the posts, with a bar, when the read on return fails, and drops the bar once one works', async () => {
  answer = () => Promise.resolve({ posts: [loadedPost] });
  show('wall');
  await pass(6_000);
  expect(screen.getByText('Still here')).toBeTruthy();
  answer = () => Promise.reject(new NetworkError());
  act(() => void window.dispatchEvent(new Event('focus')));
  await pass(100);
  expect(screen.getByText('Still here')).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.getByText(/Showing what was last loaded/)).toBeTruthy();
  answer = () => Promise.resolve({ posts: [loadedPost] });
  await pass(40_000);
  expect(screen.queryByText(/Showing what was last loaded/)).toBeNull();
});

it('takes the posts away when the server refuses them', async () => {
  answer = () => Promise.resolve({ posts: [loadedPost] });
  show('wall');
  await pass(6_000);
  answer = () => Promise.reject(new ApiError('Not yours', 403));
  await focus();
  expect(screen.queryByText('Still here')).toBeNull();
  expect(screen.getByRole('alert').textContent).toContain('Not yours');
});

it('a For You on screen is not reordered by a retry after a failed refresh', async () => {
  answer = () => Promise.resolve({ posts: [loadedPost] });
  show('forYou');
  await pass(6_000);
  answer = () => Promise.reject(new NetworkError());
  // LP-377: the small reads of a pull wait a moment for each other, so the clock has to move.
  act(() => void pull().catch(() => undefined));
  await pass(100);
  expect(screen.getByText(/Showing what was last loaded/)).toBeTruthy();
  const read = feedReads();
  await pass(120_000);
  expect(feedReads()).toBe(read);
  answer = () => Promise.resolve({ posts: [loadedPost] });
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  await pass(100);
  expect(screen.queryByText(/Showing what was last loaded/)).toBeNull();
  expect(screen.getByText('Still here')).toBeTruthy();
});
