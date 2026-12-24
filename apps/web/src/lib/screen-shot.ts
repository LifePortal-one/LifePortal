'use client';

import { REPORT_SCREENSHOT_MAX_LENGTH } from '@life-portal/shared-types';
import { fetchStoredFile } from './stored-file';

/** Long enough to read small print on, short enough to send. */
const LONGEST_EDGE = 1700;

/**
 * LP-513: what is on the screen now, without the dialog it is asked from, as a JPEG data URL. No
 * browser or app hands a page its own picture, so the page is drawn again from its elements
 * (html2canvas, loaded only here). What the phone itself draws, such as the iPhone app's tab bar,
 * is not in it. Nothing is sent: the person sees the picture first.
 */
export async function captureScreen(dialog: Element | null): Promise<string> {
  const { default: draw } = await import('html2canvas-pro');
  const width = window.innerWidth;
  const height = window.innerHeight;
  const pictures = await storedPictures(width, height, dialog);
  const canvas = await draw(document.documentElement, {
    ignoreElements: (element) => element === dialog,
    x: window.scrollX,
    y: window.scrollY,
    width,
    height,
    windowWidth: width,
    windowHeight: height,
    scale: Math.min(2, window.devicePixelRatio || 1, LONGEST_EDGE / Math.max(width, height)),
    useCORS: true,
    logging: false,
    onclone: async (copy) => {
      await Promise.all([...copy.images].map((image) => settle(image, pictures)));
    },
  });
  for (const quality of [0.82, 0.6, 0.4]) {
    const data = canvas.toDataURL('image/jpeg', quality);
    if (data.startsWith('data:image/jpeg') && data.length <= REPORT_SCREENSHOT_MAX_LENGTH) return data;
  }
  throw new Error('The screenshot is too large to send.');
}

const fromElsewhere = (src: string) => /^https?:/.test(src) && new URL(src).origin !== window.location.origin;

/**
 * Photos in storage, read again as bytes the page may draw (`fetchStoredFile`). Only the ones in
 * sight: a long feed holds hundreds.
 */
async function storedPictures(width: number, height: number, dialog: Element | null): Promise<Map<string, string>> {
  const inSight = [...document.images].filter((image) => {
    if (!fromElsewhere(image.currentSrc) || dialog?.contains(image)) return false;
    const box = image.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && box.bottom > 0 && box.right > 0 && box.top < height && box.left < width;
  });
  const pictures = new Map<string, string>();
  await Promise.all(
    [...new Set(inSight.map((image) => image.currentSrc))].map(async (src) => {
      const file = await fetchStoredFile(src);
      if (file) pictures.set(src, await dataUrl(file));
    }),
  );
  return pictures;
}

/** In the copy that is drawn: a stored photo by its bytes, or its empty place, the same size. */
async function settle(image: HTMLImageElement, pictures: Map<string, string>): Promise<void> {
  const src = image.currentSrc || image.src;
  if (!fromElsewhere(src)) return;
  const { offsetWidth, offsetHeight } = image;
  if (offsetWidth && offsetHeight) {
    image.style.width = `${offsetWidth}px`;
    image.style.height = `${offsetHeight}px`;
  }
  image.removeAttribute('srcset');
  image.loading = 'eager';
  image.src = pictures.get(src) ?? 'data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==';
  await image.decode().catch(() => undefined);
}

function dataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Could not read the photo.'));
    reader.readAsDataURL(blob);
  });
}
