/**
 * LP-505: the day a photo was taken, for photos brought in from the library. Read from the file on
 * the person's device: re-drawing a photo removes its EXIF, so nothing of it reaches the server.
 */
export interface PhotoDay {
  day: string;
  /** The camera's own record. Otherwise a guess, which the person is asked to check. */
  sure: boolean;
}

/** The first part of a file, where cameras write their EXIF. */
export const PHOTO_HEAD_BYTES = 512 * 1024;

function realDay(year: number, month: number, date: number, today: string): string | null {
  const day = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(date).padStart(2, '0')}`;
  const time = new Date(`${day}T00:00:00Z`);
  if (year < 1990 || Number.isNaN(time.getTime()) || time.toISOString().slice(0, 10) !== day) return null;
  return day <= today ? day : null;
}

/** EXIF dates: when it was taken, else when it was digitised, else when the file was last changed. */
function exifDay(bytes: Uint8Array, today: string): PhotoDay | null {
  // JPEG and HEIC both hold "Exif", two zeros, then a TIFF block with its own byte order.
  for (let at = 0; at + 14 < bytes.length; at++) {
    if (bytes[at] !== 0x45 || bytes[at + 1] !== 0x78 || bytes[at + 2] !== 0x69 || bytes[at + 3] !== 0x66 || bytes[at + 4] !== 0 || bytes[at + 5] !== 0) continue;
    const start = at + 6;
    const little = bytes[start] === 0x49 && bytes[start + 1] === 0x49;
    if (!little && !(bytes[start] === 0x4d && bytes[start + 1] === 0x4d)) continue;
    const view = new DataView(bytes.buffer, bytes.byteOffset + start, bytes.length - start);
    try {
      if (view.getUint16(2, little) !== 42) continue;
      const entries = (offset: number) => {
        const found = new Map<number, number>();
        const count = Math.min(view.getUint16(offset, little), 512);
        for (let index = 0; index < count; index++) {
          const entry = offset + 2 + index * 12;
          found.set(view.getUint16(entry, little), view.getUint32(entry + 8, little));
        }
        return found;
      };
      const read = (offset: number | undefined): string | null => {
        if (offset === undefined) return null;
        let text = '';
        for (let index = 0; index < 10; index++) text += String.fromCharCode(view.getUint8(offset + index));
        const parts = /^(\d{4})[:-](\d{2})[:-](\d{2})$/.exec(text);
        return parts && realDay(Number(parts[1]), Number(parts[2]), Number(parts[3]), today);
      };
      const main = entries(view.getUint32(4, little));
      const details = main.has(0x8769) ? entries(main.get(0x8769) as number) : new Map<number, number>();
      const taken = read(details.get(0x9003)) ?? read(details.get(0x9004));
      if (taken) return { day: taken, sure: true };
      const changed = read(main.get(0x0132));
      return changed ? { day: changed, sure: false } : null;
    } catch {
      // Cut short or damaged: as if it had none.
      return null;
    }
  }
  return null;
}

/** `IMG_20230415_081200.jpg`, `Photo 2023-04-15.png`, `IMG-20230415-WA0001.jpg`. */
function nameDay(name: string, today: string): string | null {
  const parts = /(?<!\d)((?:19|20)\d{2})([-_.]?)(0[1-9]|1[0-2])\2(0[1-9]|[12]\d|3[01])(?!\d)/.exec(name);
  return parts && realDay(Number(parts[1]), Number(parts[3]), Number(parts[4]), today);
}

/**
 * `changedDay`: the file's own date. Today says nothing (phones and downloads stamp a copy with the
 * moment it was made), so then the person is asked.
 */
export function photoDay(head: Uint8Array, name: string, changedDay: string, today: string): PhotoDay | null {
  const exif = exifDay(head, today);
  if (exif?.sure) return exif;
  const named = nameDay(name, today);
  if (named) return { day: named, sure: false };
  if (exif) return exif;
  return changedDay < today && changedDay >= '1990-01-01' ? { day: changedDay, sure: false } : null;
}

/**
 * Of photos about to be added, the ones that would share a day and angle with an earlier one in the
 * list: a slot keeps one photo, so only the first is added.
 */
export function sameSlot(rows: readonly { id: string; day: string; angle?: string }[]): Set<string> {
  const taken = new Set<string>();
  const repeats = new Set<string>();
  for (const { id, day, angle } of rows) {
    if (!day) continue;
    const slot = `${day} ${angle ?? ''}`;
    if (taken.has(slot)) repeats.add(id);
    taken.add(slot);
  }
  return repeats;
}
