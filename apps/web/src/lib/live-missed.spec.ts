/** LP-397: the counters are read a second time when the live connection opens only if something changed. */
const at: { value?: number } = {};
let acting: string | null = null;
jest.mock('./shell-read', () => ({ shellReadAt: async () => at.value }));
jest.mock('./identity', () => ({ ...jest.requireActual('./identity'), actingPageId: () => acting }));
import { missedSomething } from './live';

beforeEach(() => {
  at.value = 1000;
  acting = null;
});

it('reads nothing again when the server knows of no change since the app’s frame was read', async () => {
  expect(await missedSomething(true, 999)).toBe(false);
  expect(await missedSomething(true, 1000)).toBe(true);
  expect(await missedSomething(true, 1500)).toBe(true);
});

it('reads again after a break, as a page, and whenever it cannot know', async () => {
  expect(await missedSomething(false, 999)).toBe(true);
  expect(await missedSomething(true, undefined)).toBe(true);
  at.value = undefined;
  expect(await missedSomething(true, 999)).toBe(true);
  at.value = 1000;
  acting = 'page';
  expect(await missedSomething(true, 999)).toBe(true);
});
