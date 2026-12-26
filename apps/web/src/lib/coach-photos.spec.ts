import { coachPhotoEdge, PHOTO_BUDGET, photosToSend, type CoachPhoto } from './coach-photos';

const photo = (size: number): CoachPhoto => ({ id: 'x', previewUrl: '', file: {} as Blob, photo: 'a'.repeat(size), thumb: 'b' });

it('keeps the small print of a tall screenshot, and an ordinary photo at 1024 px (LP-551)', () => {
  expect(coachPhotoEdge(4032, 3024)).toBe(1024);
  expect(coachPhotoEdge(1320, 2868)).toBe(1669);
  expect(coachPhotoEdge(1000, 9000)).toBe(2048);
});

describe('photosToSend (LP-499)', () => {
  it('sends photos as drawn when they fit in one request', async () => {
    const draw = jest.fn();
    expect(await photosToSend([photo(10), photo(20)], draw)).toEqual([{ photo: 'a'.repeat(10), thumb: 'b' }, { photo: 'a'.repeat(20), thumb: 'b' }]);
    expect(draw).not.toHaveBeenCalled();
  });

  it('draws all of them smaller until they fit', async () => {
    const draw = jest.fn(async (_file: Blob, edge?: number) => 'c'.repeat(edge === 1024 ? 500_000 : 300_000));
    const sent = await photosToSend(Array.from({ length: 5 }, () => photo(600_000)), draw);
    expect(sent.reduce((sum, each) => sum + each.photo.length + each.thumb.length, 0)).toBeLessThanOrEqual(PHOTO_BUDGET);
    expect(draw).toHaveBeenCalledTimes(10);
  });
});
