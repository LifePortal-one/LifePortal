import {
  isRefreshScopeActive,
  keepsItself,
  markSkipped,
  markStale,
  onScreen,
  readOnScreen,
  registerRefreshKey,
  resetRefreshScopes,
  setActiveRefreshScope,
} from './refresh-scope';

afterEach(resetRefreshScopes);

it('refreshes what the open tab and the shell read, not what only hidden tabs read', () => {
  setActiveRefreshScope('/');
  registerRefreshKey('/', '/dashboard');
  registerRefreshKey('/profile', '/posts/mine');
  registerRefreshKey('/profile', '/dashboard');
  expect(onScreen('/dashboard')).toBe(true);
  expect(onScreen('/posts/mine')).toBe(false);
  // Nobody registered it: the shell's or a page's own read.
  expect(onScreen('/notifications')).toBe(true);
});

it('stops counting a reader once it unmounts, and hands skipped keys to the tab when it opens', () => {
  setActiveRefreshScope('/');
  const stop = registerRefreshKey('/', '/training/summary');
  registerRefreshKey('/profile', '/training/summary');
  expect(onScreen('/training/summary')).toBe(true);
  stop();
  expect(onScreen('/training/summary')).toBe(false);
  markStale('/training/summary');
  expect(setActiveRefreshScope('/profile').due).toEqual(['/training/summary']);
});

it('reads a tab again when it opens after being out of sight a while, and pauses it meanwhile', () => {
  setActiveRefreshScope('/', 0);
  registerRefreshKey('/messages', '/messages/conversations');
  // Opened the first time: its reads waited while it was hidden.
  expect(setActiveRefreshScope('/messages', 1_000).due).toEqual(['/messages/conversations']);
  setActiveRefreshScope('/', 2_000);
  expect(isRefreshScopeActive('/messages')).toBe(false);
  expect(isRefreshScopeActive(null)).toBe(true);
  // Back after five seconds: nothing missed.
  expect(setActiveRefreshScope('/messages', 7_000).due).toEqual([]);
  setActiveRefreshScope('/', 8_000);
  // Back after a minute: read again.
  expect(setActiveRefreshScope('/messages', 68_000).due).toEqual(['/messages/conversations']);
});

it('pauses the tabs behind a start on a screen that is not a tab', () => {
  expect(isRefreshScopeActive('/messages')).toBe(true);
  registerRefreshKey('/messages', '/messages/conversations');
  expect(setActiveRefreshScope(null)).toEqual({ due: [], startOver: false });
  expect(isRefreshScopeActive('/messages')).toBe(false);
  // The first tab opened after that reads what it waited for.
  expect(setActiveRefreshScope('/messages').due).toEqual(['/messages/conversations']);
});

it('counts a reader outside the tabs as on screen, whatever a hidden tab reads', () => {
  setActiveRefreshScope('/');
  registerRefreshKey('/', '/posts/1/engagement', 'keep');
  setActiveRefreshScope(null);
  expect(readOnScreen('/posts/1/engagement')).toBe(false);
  expect(onScreen('/posts/1/engagement')).toBe(false);
  const closed = registerRefreshKey(null, '/posts/1/engagement', 'keep');
  expect(readOnScreen('/posts/1/engagement')).toBe(true);
  expect(onScreen('/posts/1/engagement')).toBe(true);
  closed();
  expect(onScreen('/posts/1/engagement')).toBe(false);
  // Nobody reads it any more: nothing to hold back, and nobody on screen either.
  expect([onScreen('/gone'), readOnScreen('/gone')]).toEqual([true, false]);
});

describe('a feed (LP-364)', () => {
  const minute = 60_000;
  beforeEach(() => {
    setActiveRefreshScope('/', 0);
    registerRefreshKey('/', '/dashboard');
    registerRefreshKey('/', '/posts/for-you', 'feed');
    registerRefreshKey('/', '/posts/1/engagement', 'keep');
    setActiveRefreshScope('/messages', 0);
  });

  it('is where the reader left it for a quarter of an hour', () => {
    expect(setActiveRefreshScope('/', 14 * minute)).toEqual({ due: ['/dashboard'], startOver: false });
  });

  it('starts over after that, without asking for every card', () => {
    expect(setActiveRefreshScope('/', 16 * minute)).toEqual({ due: ['/dashboard', '/posts/for-you'], startOver: true });
  });

  it('is not disturbed by a pull or a live event elsewhere', () => {
    for (const key of ['/dashboard', '/posts/for-you', '/posts/1/engagement']) markSkipped(key);
    expect(setActiveRefreshScope('/', 1_000).due).toEqual(['/dashboard']);
  });

  it('reads again what was asked for by name', () => {
    markStale('/posts/1/engagement');
    expect(setActiveRefreshScope('/', 1_000)).toEqual({ due: ['/posts/1/engagement'], startOver: false });
  });

  it('knows which reads keep themselves up to date', () => {
    expect(['/posts/1/engagement', '/posts/for-you', '/dashboard', '/gone'].map(keepsItself)).toEqual([true, false, false, false]);
  });
});
