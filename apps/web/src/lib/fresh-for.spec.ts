import { forgetFreshness, isFresh, noteAnswer } from './fresh-for';

/** LP-377: what hardly changes is not read again only because a component drew it. */
it('keeps the few listed answers fresh for their time, and nothing else', () => {
  for (const path of ['/portal', '/themes/active', '/ai/plan?today=2026-12-12', '/posts']) noteAnswer(path, 1_000);
  expect(isFresh('/portal', 1_000 + 299_000)).toBe(true);
  expect(isFresh('/portal', 1_000 + 301_000)).toBe(false);
  expect(isFresh('/themes/active', 1_000 + 50 * 60_000)).toBe(true);
  expect(isFresh('/ai/plan?today=2026-12-12', 2_000)).toBe(true);
  expect(isFresh('/ai/plan?today=2026-12-13', 2_000)).toBe(false);
  expect(isFresh('/posts', 1_001)).toBe(false);
  // A clock set back is no reason to trust an answer for longer.
  expect(isFresh('/portal', 500)).toBe(false);
  forgetFreshness();
  expect(isFresh('/portal', 1_001)).toBe(false);
});
