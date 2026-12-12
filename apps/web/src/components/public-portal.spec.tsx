import { render } from '@testing-library/react';
import { PublicPortalView } from './public-portal';

const asked: string[] = [];
jest.mock('../lib/hooks', () => ({
  useApi: (path: string) => {
    asked.push(path);
    return {};
  },
}));

afterEach(() => jest.useRealTimers());

/** LP-393: signed out, the portal's day starts at 4 a.m., as it does for everyone signed in. */
it.each([
  [new Date(2026, 11, 13, 1, 10), '2026-12-12'],
  [new Date(2026, 11, 13, 4, 0), '2026-12-13'],
])('at %s asks for %s', (now, day) => {
  jest.useFakeTimers({ now });
  asked.length = 0;
  render(<PublicPortalView username="ana" />);
  expect(asked[0]).toBe(`/public/portals/ana?today=${day}`);
});
