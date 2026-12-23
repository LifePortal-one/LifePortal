import { photoDay, sameSlot } from './photo-date';

const TODAY = '2026-12-23';

/** A JPEG's start with EXIF holding the given dates. */
function exif(dates: { taken?: string; changed?: string }, little = true): Uint8Array {
  const tiff = new DataView(new ArrayBuffer(200));
  const text = (at: number, value: string) => [...value].forEach((letter, index) => tiff.setUint8(at + index, letter.charCodeAt(0)));
  text(0, little ? 'II' : 'MM');
  tiff.setUint16(2, 42, little);
  tiff.setUint32(4, 8, little);
  const entry = (at: number, tag: number, value: number) => {
    tiff.setUint16(at, tag, little);
    tiff.setUint16(at + 2, 2, little);
    tiff.setUint32(at + 4, 20, little);
    tiff.setUint32(at + 8, value, little);
  };
  tiff.setUint16(8, 2, little);
  entry(10, dates.changed ? 0x0132 : 0x0100, 100);
  entry(22, 0x8769, 50);
  tiff.setUint16(50, dates.taken ? 1 : 0, little);
  if (dates.taken) entry(52, 0x9003, 130);
  if (dates.changed) text(100, dates.changed);
  if (dates.taken) text(130, dates.taken);
  return new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0, 208, 0x45, 0x78, 0x69, 0x66, 0, 0, ...new Uint8Array(tiff.buffer)]);
}

describe('photoDay', () => {
  it("trusts the camera's own date, in either byte order", () => {
    for (const little of [true, false]) {
      expect(photoDay(exif({ taken: '2021:04:03 07:15:00', changed: '2024:01:01 00:00:00' }, little), 'IMG_20230415.jpg', TODAY, TODAY)).toEqual({ day: '2021-04-03', sure: true });
    }
  });

  it('falls back to guesses, and says they are', () => {
    const none = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    expect(photoDay(none, 'IMG-20210403-WA0001.jpg', '2022-02-02', TODAY)).toEqual({ day: '2021-04-03', sure: false });
    expect(photoDay(none, 'Photo 2021-04-03 at 9.png', TODAY, TODAY)).toEqual({ day: '2021-04-03', sure: false });
    expect(photoDay(exif({ changed: '2020:05:06 10:00:00' }), 'front.jpg', '2022-02-02', TODAY)).toEqual({ day: '2020-05-06', sure: false });
    expect(photoDay(none, 'front.jpg', '2022-02-02', TODAY)).toEqual({ day: '2022-02-02', sure: false });
  });

  it('asks when nothing is known or the date cannot be right', () => {
    const none = new Uint8Array();
    expect(photoDay(none, 'front.jpg', TODAY, TODAY)).toBeNull();
    expect(photoDay(none, '1234202104035678.jpg', TODAY, TODAY)).toBeNull();
    expect(photoDay(none, '20210231.jpg', TODAY, TODAY)).toBeNull();
    expect(photoDay(exif({ taken: '0000:00:00 00:00:00' }), 'a.jpg', TODAY, TODAY)).toBeNull();
    expect(photoDay(exif({ taken: '2031:01:01 00:00:00' }), 'a.jpg', TODAY, TODAY)).toBeNull();
    // Cut off in the middle of the block.
    expect(photoDay(exif({ taken: '2021:04:03 07:15:00' }).slice(0, 60), 'a.jpg', TODAY, TODAY)).toBeNull();
  });
});

it('finds photos that would share a slot, keeping the first', () => {
  const rows = [
    { id: 'a', day: '2021-04-03', angle: 'front' },
    { id: 'b', day: '2021-04-03', angle: 'side' },
    { id: 'c', day: '2021-04-03', angle: 'front' },
    { id: 'd', day: '' },
    { id: 'e', day: '' },
  ];
  expect([...sameSlot(rows)]).toEqual(['c']);
});
