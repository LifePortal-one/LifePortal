import { act, render, screen } from '@testing-library/react';
import { revalidate, useApi } from './hooks';
import { mutate } from './mutate';
import { RefreshScope, resetRefreshScopes, setActiveRefreshScope } from './refresh-scope';

/** LP-364: the same key read by a tab kept mounted out of sight and by the screen in front. */
const answers: Record<string, number> = {};
const asked: string[] = [];
jest.mock('./offline/reads', () => ({
  getWithOfflineCopy: async (path: string) => {
    asked.push(path);
    return (answers[path] = (answers[path] ?? 0) + 1);
  },
  offlineReadKey: () => undefined,
}));

function Reader({ path, name }: { path: string; name: string }) {
  return <p data-testid={name}>{String(useApi<number>(path, { dedupingInterval: 0 }).data)}</p>;
}
const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 30))));

beforeEach(async () => {
  resetRefreshScopes();
  asked.length = 0;
  for (const key of Object.keys(answers)) delete answers[key];
  await mutate(() => true, undefined, { revalidate: false });
});

it('refreshes the screen in front although a hidden tab read the key first', async () => {
  setActiveRefreshScope('/');
  const home = (
    <RefreshScope.Provider value="/">
      <Reader path="/posts/1/engagement" name="home" />
    </RefreshScope.Provider>
  );
  const { rerender } = render(<>{home}</>);
  await settle();
  act(() => void setActiveRefreshScope(null));
  rerender(
    <>
      {home}
      <Reader path="/posts/1/engagement" name="post" />
    </>,
  );
  await settle();
  const before = Number(screen.getByTestId('post').textContent);
  await act(async () => void (await revalidate('/posts/1/engagement')));
  expect(screen.getByTestId('post').textContent).toBe(String(before + 1));
  expect(screen.getByTestId('home').textContent).toBe(String(before + 1));
});

it('owes a hidden tab what was asked for, and reads nothing until it opens', async () => {
  setActiveRefreshScope('/', 0);
  render(
    <RefreshScope.Provider value="/">
      <Reader path="/dashboard" name="home" />
    </RefreshScope.Provider>,
  );
  await settle();
  act(() => void setActiveRefreshScope(null, 1_000));
  asked.length = 0;
  await act(async () => void (await revalidate('/dashboard')));
  expect(asked).toEqual([]);
  // Back within the half minute that otherwise counts as fresh.
  expect(setActiveRefreshScope('/', 2_000).due).toEqual(['/dashboard']);
});

it('does not read the tabs mounted behind a start on another screen', async () => {
  setActiveRefreshScope(null);
  render(
    <RefreshScope.Provider value="/messages">
      <Reader path="/messages/conversations" name="messages" />
    </RefreshScope.Provider>,
  );
  await settle();
  expect(asked).toEqual([]);
});

it('does not take a redraw of a hidden tab for a request', async () => {
  setActiveRefreshScope('/', 0);
  const tab = (
    <RefreshScope.Provider value="/">
      <Reader path="/dashboard" name="home" />
    </RefreshScope.Provider>
  );
  const { rerender } = render(<div>{tab}</div>);
  await settle();
  act(() => void setActiveRefreshScope(null, 1_000));
  rerender(
    <div className="hidden">
      <RefreshScope.Provider value="/">
        <Reader path="/dashboard" name="home" />
      </RefreshScope.Provider>
    </div>,
  );
  await act(async () => void (await mutate('/dashboard', 7, { revalidate: false })));
  expect(screen.getByTestId('home').textContent).toBe('7');
  expect(setActiveRefreshScope('/', 2_000).due).toEqual([]);
});

it('refetches, and does not clear, a key asked for alone', async () => {
  setActiveRefreshScope('/');
  render(
    <RefreshScope.Provider value="/">
      <Reader path="/dashboard" name="home" />
    </RefreshScope.Provider>,
  );
  await settle();
  await act(async () => void (await mutate('/dashboard')));
  expect(asked).toEqual(['/dashboard', '/dashboard']);
  expect(screen.getByTestId('home').textContent).toBe('2');
});
