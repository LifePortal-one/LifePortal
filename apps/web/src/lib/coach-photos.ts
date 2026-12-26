import { mealPhotoBase64 } from './media';

/** A photo waiting to go to the coach: its file, and the two copies drawn from it. */
export interface CoachPhoto {
  id: string;
  previewUrl: string;
  file: Blob;
  photo: string;
  thumb: string;
}

/**
 * LP-551: the longest edge a photo is drawn at. An ordinary photo is 1024 px; a tall phone screenshot
 * at that size is only 470 px wide and its small print is guesswork, so its short side keeps 768 px.
 */
export function coachPhotoEdge(width: number, height: number): number {
  const ratio = Math.max(width, height) / Math.max(1, Math.min(width, height));
  return Math.round(Math.min(2048, Math.max(1024, 768 * ratio)));
}

export async function coachPhoto(file: Blob): Promise<CoachPhoto> {
  const [photo, thumb] = await Promise.all([mealPhotoBase64(file, coachPhotoEdge), mealPhotoBase64(file, 256)]);
  return { id: crypto.randomUUID(), previewUrl: URL.createObjectURL(file), file, photo, thumb };
}

/** The API takes a request of 2 MB: this much of it is for photos, the rest for the words. */
export const PHOTO_BUDGET = 1_900_000;
const SMALLER_EDGES = [1024, 768, 640, 512];

/**
 * LP-499: the photos of one message, together small enough to send: as drawn when they
 * fit, else all of them drawn again smaller. `draw` is for the test.
 */
export async function photosToSend(list: CoachPhoto[], draw = mealPhotoBase64): Promise<{ photo: string; thumb: string }[]> {
  let out = list.map(({ photo, thumb }) => ({ photo, thumb }));
  const size = () => out.reduce((sum, each) => sum + each.photo.length + each.thumb.length, 0);
  for (const edge of SMALLER_EDGES) {
    if (size() <= PHOTO_BUDGET) break;
    out = await Promise.all(list.map(async ({ file, thumb }) => ({ photo: await draw(file, edge), thumb })));
  }
  return out;
}
