import { renderHook } from '@testing-library/react';
import type { SocialProfile } from '@life-portal/shared-types';
import { forgetDeviceCopies, setFromDevice } from './offline/device-copies';
import { keptOwnProfile } from './offline/own-posts';
import { useShownProfile } from './shown-profile';

let userId = 'u1';
let day = '2026-12-12';
jest.mock('./auth-context', () => ({ useAuth: () => ({ user: { id: userId } }) }));
jest.mock('./identity', () => ({ actingPageId: () => undefined }));
jest.mock('./local-day', () => ({ mealContextNow: () => ({ day }) }));
jest.mock('./mutate', () => ({ mutate: jest.fn() }));

const PATH = '/social/me?preview=normal';
const full = { userId: 'u1', displayName: 'Ana', bio: '', wallpaper: { id: 'aurora' }, widgets: [{ module: 'nutrition' }] } as unknown as SocialProfile;
const copy = keptOwnProfile(full) as SocialProfile;
const unanswered = () => setFromDevice(`${PATH}&today=${day}`, Date.now());
const show = (data: SocialProfile | undefined) =>
  renderHook((props: { path: string; data?: SocialProfile; refused?: boolean }) => useShownProfile(props.path, props.data, !!props.refused), {
    initialProps: { path: PATH, data },
  });

beforeEach(() => {
  userId = 'u1';
  day = '2026-12-12';
  forgetDeviceCopies();
});

it('keeps the full profile when a later read gets no answer, and takes the next answer', () => {
  const { result, rerender } = show(full);
  unanswered();
  rerender({ path: PATH, data: copy });
  expect(result.current).toEqual({ data: full, widgetsUnanswered: false });
  const fresh = { ...full, widgets: [] } as SocialProfile;
  rerender({ path: PATH, data: fresh });
  expect(result.current.data).toBe(fresh);
});

it('waits for widgets on their way, and says so once the server did not answer', () => {
  const { result, rerender } = show(copy);
  expect(result.current).toEqual({ data: copy, widgetsUnanswered: false });
  unanswered();
  rerender({ path: PATH, data: { ...copy } });
  expect(result.current.widgetsUnanswered).toBe(true);
  // Another read was answered, so the marks are cleared while this one is asked again.
  forgetDeviceCopies();
  rerender({ path: PATH, data: copy });
  expect(result.current.widgetsUnanswered).toBe(true);
  rerender({ path: PATH, data: full });
  expect(result.current).toEqual({ data: full, widgetsUnanswered: false });
});

it.each([
  ['another view', () => undefined, '/social/me?preview=friend'],
  ['another account', () => void (userId = 'u2'), PATH],
  ['another day', () => void (day = '2026-12-13'), PATH],
])('does not carry the widgets over to %s', (_name, change, path) => {
  const { result, rerender } = show(full);
  change();
  rerender({ path, data: copy });
  expect(result.current.data).toBe(copy);
});

it('forgets the profile once a read is refused', () => {
  const { result, rerender } = show(full);
  rerender({ path: PATH, data: full, refused: true });
  expect(result.current.data).toBe(full);
  rerender({ path: PATH, data: copy });
  expect(result.current.data).toBe(copy);
});
