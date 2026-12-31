import { nativeCapture } from './progress-camera';
import { cameraTakesGuide, openNativeCamera, setNativeGuide } from '../../lib/native-camera';
import { guideFor, guidePictureNow } from '../../lib/progress-guide';

jest.mock('../../lib/native-camera', () => ({
  blobToDataUrl: async () => 'data:image/jpeg;base64,eA==',
  cameraTakesGuide: jest.fn(),
  openNativeCamera: jest.fn(),
  setNativeGuide: jest.fn(async () => undefined),
}));
jest.mock('../../lib/progress-guide', () => ({ GUIDE_RETRY_MS: 5, guideFor: jest.fn(), guidePicture: jest.fn(), guidePictureNow: jest.fn() }));
const open = openNativeCamera as jest.Mock;
const guide = { photoId: 'p1', url: 'https://s/p1' };

/** LP-568: what the apps' camera is given, and when. */
beforeEach(() => {
  jest.clearAllMocks();
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
  open.mockResolvedValue(null);
  (cameraTakesGuide as jest.Mock).mockReturnValue(true);
  (guidePictureNow as jest.Mock).mockReturnValue(undefined);
});

it('opens with the picture that was fetched ahead, on Auto', async () => {
  (guideFor as jest.Mock).mockResolvedValue(guide);
  (guidePictureNow as jest.Mock).mockReturnValue(new Blob(['x']));
  await nativeCapture('front');
  expect(open).toHaveBeenCalledWith(expect.objectContaining({ guide: 'data:image/jpeg;base64,eA==', guideUrl: guide.url, auto: true }));
  expect(setNativeGuide).not.toHaveBeenCalled();
});

it('gives an older build the link only', async () => {
  (cameraTakesGuide as jest.Mock).mockReturnValue(false);
  (guideFor as jest.Mock).mockResolvedValue(guide);
  (guidePictureNow as jest.Mock).mockReturnValue(new Blob(['x']));
  await nativeCapture('front');
  expect(open.mock.calls[0][0]).toMatchObject({ guideUrl: guide.url, auto: true });
  expect(open.mock.calls[0][0].guide).toBeUndefined();
});

it('offers no Auto when there is no earlier photo', async () => {
  (guideFor as jest.Mock).mockResolvedValue(null);
  await nativeCapture('front');
  expect(open.mock.calls[0][0]).toMatchObject({ auto: false });
});

it('opens without the photo when it cannot be asked for, and hands it over once it can', async () => {
  let close: (value: null) => void = () => undefined;
  open.mockReturnValue(new Promise((resolve) => (close = resolve)));
  (guideFor as jest.Mock).mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new Error('offline')).mockResolvedValue(guide);
  const taken = nativeCapture('front');
  await new Promise((resolve) => setTimeout(resolve, 60));
  expect(open.mock.calls[0][0]).toMatchObject({ auto: true });
  expect(open.mock.calls[0][0].guideUrl).toBeUndefined();
  expect(setNativeGuide).toHaveBeenCalledTimes(1);
  expect(setNativeGuide).toHaveBeenCalledWith({ guideUrl: guide.url });
  close(null);
  await taken;
});
