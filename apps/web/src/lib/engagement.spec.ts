const get = jest.fn();
const mutate = jest.fn();
jest.mock('./api', () => {
  class ApiError extends Error {
    constructor(message: string, readonly status: number, readonly details?: string[], readonly code?: string) {
      super(message);
    }
  }
  return { api: { get: (path: string) => get(path) }, ApiError };
});
jest.mock('./mutate', () => ({ mutate: (...args: unknown[]) => mutate(...args) }));

import { ApiError } from './api';
import { bringEngagement, engagementChanged, engagementKey, readEngagement } from './engagement';

const id = (n: number) => String(n).padStart(24, '0');
const counts = (likeCount: number) => ({ likeCount, commentCount: 0, liked: false, repostCount: 0, reposted: false });
const read = (n: number) => readEngagement(engagementKey(id(n)));

beforeEach(() => {
  get.mockReset();
  mutate.mockReset();
});

it('leaves every other address alone', () => {
  expect(readEngagement('/posts/for-you')).toBeUndefined();
  expect(readEngagement(`/posts/${id(1)}/comments`)).toBeUndefined();
});

it('asks for one post alone, and for the cards of one moment together', async () => {
  get.mockResolvedValueOnce(counts(1));
  expect(await read(1)).toEqual(counts(1));
  expect(get).toHaveBeenLastCalledWith(engagementKey(id(1)));

  get.mockResolvedValueOnce({ posts: { [id(1)]: counts(1), [id(2)]: counts(2) } });
  const gone = read(3)?.catch((error) => error);
  expect(await Promise.all([read(1), read(2), read(2)])).toEqual([counts(1), counts(2), counts(2)]);
  // Left out of the answer: the same refusal as asking for it alone.
  expect(await gone).toMatchObject({ status: 404, code: 'POST_GONE' });
  expect(get).toHaveBeenCalledTimes(2);
});

it('asks one by one when the API does not know the shared address yet', async () => {
  get.mockImplementation(async (path: string) => {
    if (path.includes('?ids=')) throw new ApiError('Not found', 404);
    return counts(7);
  });
  expect(await Promise.all([read(1), read(2)])).toEqual([counts(7), counts(7)]);
});

it('corrects the counts on screen from a fresh feed, but never over a like made just now', () => {
  const post = (n: number) => ({ id: id(n), engagement: counts(n) }) as never;
  engagementChanged(id(1), 1_000);
  bringEngagement([post(1), post(2)], 2_000);
  expect(mutate.mock.calls).toEqual([[engagementKey(id(2)), counts(2), { revalidate: false }]]);
  bringEngagement([post(1)], 60_000);
  expect(mutate).toHaveBeenLastCalledWith(engagementKey(id(1)), counts(1), { revalidate: false });
});
