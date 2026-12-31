import { forgetGuides, guideFor, guidePicture, guidePictureNow, prepareGuides } from './progress-guide';
import { api } from './api';
import { fetchStoredFile } from './stored-file';

jest.mock('./api', () => ({ api: { get: jest.fn() } }));
jest.mock('./stored-file', () => ({ fetchStoredFile: jest.fn() }));
const get = api.get as jest.Mock;
const file = fetchStoredFile as jest.Mock;
const answer = (id: string, link = id) => ({ photos: [{ id, thumbUrl: `https://s/${link}-small`, photoUrl: `https://s/${link}` }] });

/** LP-568: the guide of the progress camera is got ready ahead, with links that still work. */
beforeEach(() => {
  forgetGuides();
  get.mockReset();
  file.mockReset().mockImplementation(async () => new Blob(['x']));
  jest.useRealTimers();
});

it('has the picture ready before the camera asks, and asks the server once', async () => {
  get.mockResolvedValue(answer('p1'));
  await prepareGuides(['front'], true);
  const guide = await guideFor('front');
  expect(guide).toEqual({ photoId: 'p1', url: 'https://s/p1', thumbUrl: 'https://s/p1-small' });
  expect(guidePictureNow(guide!)).toBeInstanceOf(Blob);
  expect(get).toHaveBeenCalledTimes(1);
  expect(get.mock.calls[0][0]).toContain('angle=front');
});

it('reads a fresh link once the last one may have run out', async () => {
  jest.useFakeTimers({ now: 1_000_000 });
  get.mockResolvedValueOnce(answer('p1', 'old')).mockResolvedValueOnce(answer('p1', 'new'));
  expect((await guideFor())?.url).toBe('https://s/old');
  jest.setSystemTime(1_000_000 + 2 * 60 * 60 * 1000);
  expect((await guideFor())?.url).toBe('https://s/new');
});

it('asks again after a failure, of the link or of the picture', async () => {
  get.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(answer('p1', 'dead')).mockResolvedValueOnce(answer('p1', 'live'));
  await expect(guideFor('side')).rejects.toThrow('offline');
  file.mockResolvedValueOnce(null);
  await expect(guidePicture((await guideFor('side'))!, 'side')).rejects.toThrow();
  const guide = (await guideFor('side'))!;
  expect(guide.url).toBe('https://s/live');
  await expect(guidePicture(guide, 'side')).resolves.toBeInstanceOf(Blob);
});

it('goes on with the other angles when one fails, and fetches no picture where only links help', async () => {
  get.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(answer('p2')).mockResolvedValueOnce({ photos: [] });
  await prepareGuides(['front', 'side', undefined], false);
  expect(get).toHaveBeenCalledTimes(3);
  expect(file).not.toHaveBeenCalled();
  await expect(guideFor()).resolves.toBeNull();
});

it('keeps no picture that arrives after signing out', async () => {
  get.mockResolvedValue(answer('p1'));
  let arrive: (blob: Blob) => void = () => undefined;
  file.mockReturnValueOnce(new Promise((resolve) => (arrive = resolve)));
  const guide = (await guideFor('front'))!;
  const picture = guidePicture(guide, 'front');
  forgetGuides();
  arrive(new Blob(['x']));
  await picture;
  expect(guidePictureNow(guide)).toBeUndefined();
});
