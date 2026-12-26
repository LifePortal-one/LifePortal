'use client';
import {
  MAX_IMAGE_EDGE,
  MAX_VIDEO_SECONDS,
  MEDIA_LIMITS,
  PHOTO_SIZES,
  PHOTO_SIZE_EDGE,
  type MediaKind,
  type MediaUploadRequest,
  type MediaUploadTicket,
  type PhotoSize,
  type SignedUpload,
} from '@life-portal/shared-types';
import { fitWithin } from '@life-portal/shared-domain';
import { api, ApiError } from './api';
import { videoWithoutLocation } from './video-metadata';

/** A photo or video ready to upload: re-encoded, measured, and with a local preview. */
export interface PreparedMedia {
  kind: MediaKind;
  blob: Blob;
  width: number;
  height: number;
  durationMs?: number;
  poster?: Blob;
  /** An object URL for the composer's thumbnail. Revoke it when the item goes. */
  previewUrl: string;
}

async function decode(file: Blob): Promise<ImageBitmap | HTMLImageElement> {
  try {
    // `from-image` applies the EXIF rotation, so the pixels come out the right way up.
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    // Some browsers decode formats (HEIC on Safari) only through an <img>.
    const url = URL.createObjectURL(file);
    try {
      const image = new Image();
      image.src = url;
      await image.decode();
      return image;
    } finally {
      URL.revokeObjectURL(url);
    }
  }
}

function toJpeg(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) =>
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('Could not encode the photo.'))),
      'image/jpeg',
      quality,
    ),
  );
}

/** Draws any image source into a JPEG no larger than `maxEdge` on its long side. */
async function drawJpeg(
  source: CanvasImageSource,
  width: number,
  height: number,
  maxEdge: number,
  mirror = false,
  quality = 0.85,
) {
  const size = fitWithin(width, height, maxEdge);
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('This browser cannot prepare photos.');
  if (mirror) {
    context.translate(size.width, 0);
    context.scale(-1, 1);
  }
  context.drawImage(source, 0, 0, size.width, size.height);
  return { blob: await toJpeg(canvas, quality), ...size };
}

/**
 * Re-encodes a photo on the device: resized to 2048 px and saved as a fresh JPEG. Drawing to a
 * canvas keeps only the pixels, which is what strips the location and camera details (EXIF).
 */
export async function prepareImage(file: Blob): Promise<PreparedMedia> {
  const image = await decode(file);
  const width = 'naturalWidth' in image ? image.naturalWidth : image.width;
  const height = 'naturalHeight' in image ? image.naturalHeight : image.height;
  const result = await drawJpeg(image, width, height, MAX_IMAGE_EDGE);
  if ('close' in image) image.close();
  return { kind: 'image', ...result, previewUrl: URL.createObjectURL(result.blob) };
}

/** A profile photo's edge: the largest one on screen is 96 points, so this is sharp on every phone (LP-380: was 512). */
const AVATAR_EDGE = 320;

/**
 * Re-encodes a profile photo: the centre square, at most `AVATAR_EDGE`. Re-drawing strips EXIF the same
 * way `prepareImage` does, so the location never reaches storage.
 */
export async function prepareAvatar(file: Blob): Promise<PreparedMedia> {
  const image = await decode(file);
  const width = 'naturalWidth' in image ? image.naturalWidth : image.width;
  const height = 'naturalHeight' in image ? image.naturalHeight : image.height;
  const side = Math.min(width, height);
  const edge = Math.max(1, Math.min(AVATAR_EDGE, side));
  const canvas = document.createElement('canvas');
  canvas.width = edge;
  canvas.height = edge;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('This browser cannot prepare photos.');
  context.drawImage(image, (width - side) / 2, (height - side) / 2, side, side, 0, 0, edge, edge);
  if ('close' in image) image.close();
  const blob = await toJpeg(canvas, 0.88);
  return { kind: 'image', blob, width: edge, height: edge, previewUrl: URL.createObjectURL(blob) };
}

/** Spec 048: a wallpaper's longest side. Enough for a phone's screen at 3×, small to send. */
const WALLPAPER_EDGE = 2560;

/**
 * Spec 048: a portal wallpaper, scaled down and re-encoded as JPEG. Re-encoding is what strips
 * the photo's location and every other piece of metadata; the original file is never sent.
 */
export async function prepareWallpaper(file: Blob): Promise<PreparedMedia> {
  const image = await decode(file);
  const width = 'naturalWidth' in image ? image.naturalWidth : image.width;
  const height = 'naturalHeight' in image ? image.naturalHeight : image.height;
  const scale = Math.min(1, WALLPAPER_EDGE / Math.max(width, height, 1));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext('2d');
  if (!context) throw new Error('This browser cannot prepare photos.');
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  if ('close' in image) image.close();
  const blob = await toJpeg(canvas, 0.84);
  return { kind: 'image', blob, width: canvas.width, height: canvas.height, previewUrl: URL.createObjectURL(blob) };
}

/** Every brand logo is stored as this square, so they all sit the same in lists and chips. */
export const LOGO_EDGE = 512;
/** The margin kept around the artwork, as a share of the square's edge. */
const LOGO_PADDING = 0.12;

/**
 * The box of an image's artwork: everything that is not transparent and not near-white. Logos
 * arrive with every kind of margin; trimming it first is what makes them the same size on
 * screen. A full-bleed image (a logo on its own colour) has no margin, so the box is all of it.
 */
function artworkBox(pixels: Uint8ClampedArray, width: number, height: number) {
  let left = width;
  let top = height;
  let right = -1;
  let bottom = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const blank = pixels[i + 3] < 24 || (pixels[i] > 244 && pixels[i + 1] > 244 && pixels[i + 2] > 244);
      if (blank) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  if (right < left || bottom < top) return { x: 0, y: 0, width, height };
  return { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

/**
 * Re-encodes a brand logo so every logo is alike: its margins trimmed, the artwork centred on a
 * white 512 px square with the same padding, whatever shape or size the file was. A transparent
 * background becomes white (logos are stored as JPEG, like every other picture here).
 */
export async function prepareLogo(file: Blob): Promise<PreparedMedia> {
  const image = await decode(file);
  const width = 'naturalWidth' in image ? image.naturalWidth : image.width;
  const height = 'naturalHeight' in image ? image.naturalHeight : image.height;
  // Read at a bounded size: enough to find the margins, cheap on a phone.
  const scale = Math.min(1, 1024 / Math.max(width, height, 1));
  const probe = document.createElement('canvas');
  probe.width = Math.max(1, Math.round(width * scale));
  probe.height = Math.max(1, Math.round(height * scale));
  const probeContext = probe.getContext('2d', { willReadFrequently: true });
  if (!probeContext) throw new Error('This browser cannot prepare photos.');
  probeContext.drawImage(image, 0, 0, probe.width, probe.height);
  const box = artworkBox(probeContext.getImageData(0, 0, probe.width, probe.height).data, probe.width, probe.height);

  const canvas = document.createElement('canvas');
  canvas.width = LOGO_EDGE;
  canvas.height = LOGO_EDGE;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('This browser cannot prepare photos.');
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, LOGO_EDGE, LOGO_EDGE);
  const room = LOGO_EDGE * (1 - LOGO_PADDING * 2);
  const fit = Math.min(room / box.width, room / box.height);
  const drawn = { width: box.width * fit, height: box.height * fit };
  context.imageSmoothingQuality = 'high';
  context.drawImage(
    image,
    box.x / scale,
    box.y / scale,
    box.width / scale,
    box.height / scale,
    (LOGO_EDGE - drawn.width) / 2,
    (LOGO_EDGE - drawn.height) / 2,
    drawn.width,
    drawn.height,
  );
  if ('close' in image) image.close();
  const blob = await toJpeg(canvas, 0.92);
  return { kind: 'image', blob, width: LOGO_EDGE, height: LOGO_EDGE, previewUrl: URL.createObjectURL(blob) };
}

/** A photo taken from the live camera preview. The front camera is mirrored, like a mirror. */
export async function captureFrame(video: HTMLVideoElement, mirror: boolean) {
  const result = await drawJpeg(
    video,
    video.videoWidth,
    video.videoHeight,
    MAX_IMAGE_EDGE,
    mirror,
  );
  return {
    kind: 'image' as const,
    ...result,
    previewUrl: URL.createObjectURL(result.blob),
  };
}

/** How long the phone gets to open a video, and then to show its first frame, before it is given up. */
const VIDEO_OPEN_MS = 15_000;

/** Resolves once `ready` says so; rejects when the video fails, is cancelled or takes too long. */
function untilVideo(video: HTMLVideoElement, ready: () => boolean, signal?: AbortSignal): Promise<void> {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const look = () => {
      if (signal?.aborted) reject(new DOMException('Cancelled.', 'AbortError'));
      else if (video.error) reject(new Error('That video could not be read.'));
      else if (ready()) resolve();
      else if (Date.now() - started > VIDEO_OPEN_MS) reject(new Error('This phone could not open that video. Try again, or choose another one.'));
      else setTimeout(look, 50);
    };
    look();
  });
}

/**
 * A recorded clip with its still. The duration comes from the recorder's own clock: a WebM
 * from MediaRecorder reports `Infinity` until it has been played to the end.
 *
 * LP-509: iOS may read only a video's length until something plays it, so `loadeddata` never came and
 * this waited for ever. The video is on the page (unseen), is told to play, silently, when no frame
 * comes by itself, and every wait has an end.
 */
export async function prepareVideo(blob: Blob, durationMs: number, signal?: AbortSignal): Promise<PreparedMedia> {
  const url = URL.createObjectURL(blob);
  const video = document.createElement('video');
  video.muted = true;
  video.setAttribute('muted', '');
  video.playsInline = true;
  video.preload = 'auto';
  video.setAttribute('aria-hidden', 'true');
  video.style.cssText = 'position:fixed;left:0;top:0;width:1px;height:1px;opacity:0;pointer-events:none';
  document.body.append(video);
  try {
    video.src = url;
    video.load();
    await untilVideo(video, () => video.readyState >= HTMLMediaElement.HAVE_METADATA, signal);
    if (video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
      // Refused in Low Power Mode, perhaps; the wait below then ends it.
      void video.play().catch(() => undefined);
      await untilVideo(video, () => video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA, signal);
      video.pause();
    }
    await new Promise<void>((resolve) => {
      video.onseeked = () => resolve();
      video.currentTime = Math.min(0.1, durationMs / 2000);
      setTimeout(resolve, 1500);
    });
    const poster = await drawJpeg(video, video.videoWidth, video.videoHeight, 1080);
    if (signal?.aborted) throw new DOMException('Cancelled.', 'AbortError');
    return {
      kind: 'video',
      blob,
      width: video.videoWidth || poster.width,
      height: video.videoHeight || poster.height,
      durationMs: Math.round(durationMs),
      poster: poster.blob,
      previewUrl: url,
    };
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  } finally {
    video.remove();
    video.removeAttribute('src');
    video.load();
  }
}

/**
 * LP-181: a video chosen from the library, held to the same limits as one recorded in the app:
 * at most `MAX_VIDEO_SECONDS` long and `MEDIA_LIMITS.video.maxBytes`, in a type the posts accept.
 * Its length is read here, on the device, before anything is uploaded; the server checks again.
 */
export async function prepareLibraryVideo(file: Blob, signal?: AbortSignal): Promise<PreparedMedia> {
  const type = file.type.split(';')[0] || 'video/mp4';
  if (!(MEDIA_LIMITS.video.types as readonly string[]).includes(type)) throw new Error('That video’s format can’t be used. Try an MP4 or a video from the camera.');
  if (file.size > MEDIA_LIMITS.video.maxBytes) throw new Error(`That video is too large (over ${Math.round(MEDIA_LIMITS.video.maxBytes / 1024 / 1024)} MB). Choose a shorter one.`);
  const seconds = await videoSeconds(file);
  if (!Number.isFinite(seconds) || seconds <= 0) throw new Error('That video could not be read.');
  if (seconds > MAX_VIDEO_SECONDS + 0.5) throw new Error(`Videos can be up to ${MAX_VIDEO_SECONDS} seconds; that one is ${Math.round(seconds)}.`);
  // Never the place it was filmed (photos lose theirs by being re-drawn; see video-metadata.ts).
  return prepareVideo(await videoWithoutLocation(file), Math.min(seconds, MAX_VIDEO_SECONDS) * 1000, signal);
}

/** A video's length in seconds, from its metadata. */
function videoSeconds(blob: Blob): Promise<number> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(blob);
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    const done = (value: number) => {
      URL.revokeObjectURL(url);
      resolve(value);
    };
    video.onloadedmetadata = () => {
      if (Number.isFinite(video.duration)) return done(video.duration);
      // WebM can say "Infinity" until it is read to the end.
      video.ondurationchange = () => Number.isFinite(video.duration) && done(video.duration);
      video.currentTime = 1e9;
    };
    video.onerror = () => done(Number.NaN);
    setTimeout(() => done(Number.NaN), 10_000);
    video.src = url;
    video.load();
  });
}

/** The recording type this browser supports, best first. Safari records MP4, Chrome WebM. */
export function recorderType(): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined;
  return [
    'video/mp4;codecs=avc1,mp4a',
    'video/mp4',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
  ].find((type) => MediaRecorder.isTypeSupported(type));
}

/** How long an upload may make no progress at all before it is given up. */
const UPLOAD_STALL_MS = 25_000;

function put(
  target: SignedUpload,
  body: Blob,
  contentType: string,
  onProgress: (loaded: number) => void,
  signal: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    // XHR rather than fetch: only XHR reports upload progress.
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', target.url);
    for (const [name, value] of Object.entries(target.headers))
      xhr.setRequestHeader(name, name === 'content-type' ? contentType : value);
    // A network that silently drops the storage address (some VPNs and office networks do)
    // leaves the request hanging for over a minute. Give up once nothing has moved for a while,
    // and say what is likely wrong, instead of a spinner that never ends.
    let stalled = false;
    let watchdog: ReturnType<typeof setTimeout> | undefined;
    const watch = () => {
      clearTimeout(watchdog);
      watchdog = setTimeout(() => {
        stalled = true;
        xhr.abort();
      }, UPLOAD_STALL_MS);
    };
    const done = () => clearTimeout(watchdog);
    xhr.upload.onprogress = (event) => {
      watch();
      onProgress(event.loaded);
    };
    xhr.onload = () => {
      done();
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new Error(`Upload failed (${xhr.status}).`));
    };
    xhr.onerror = () => {
      done();
      reject(new Error('Upload failed. Check your connection.'));
    };
    xhr.onabort = () => {
      done();
      reject(
        stalled
          ? new Error('The upload is not getting through. This network or a VPN may be blocking photo storage: try another connection.')
          : new DOMException('Upload cancelled.', 'AbortError'),
      );
    };
    signal.addEventListener('abort', () => xhr.abort(), { once: true });
    watch();
    xhr.send(body);
  });
}

/** The type sent to storage. The recorder's codec suffix is not part of it. */
function baseType(blob: Blob, kind: MediaKind): string {
  if (kind === 'image') return 'image/jpeg';
  const type = blob.type.split(';')[0];
  return type === 'video/webm' || type === 'video/quicktime' ? type : 'video/mp4';
}

/**
 * LP-380: the smaller copies of a post's photo, made when it is uploaded (so a waiting draft keeps
 * only the one photo). None for a photo that is already about that small, and never a reason for the
 * post not to go: without them the full photo is shown.
 */
async function smallerPhotos(item: PreparedMedia): Promise<{ size: PhotoSize; blob: Blob }[]> {
  if (item.kind !== 'image') return [];
  const made: { size: PhotoSize; blob: Blob }[] = [];
  try {
    const image = await decode(item.blob);
    for (const size of PHOTO_SIZES) {
      const edge = PHOTO_SIZE_EDGE[size];
      if (Math.max(item.width, item.height) < edge * 1.2) continue;
      // A very long strip would become too thin for the picture check to read.
      const small = fitWithin(item.width, item.height, edge);
      if (Math.min(small.width, small.height) < 200) continue;
      const { blob } = await drawJpeg(image, item.width, item.height, edge, false, 0.8);
      if (blob.size < item.blob.size && blob.size <= MEDIA_LIMITS[size].maxBytes) made.push({ size, blob });
    }
    if ('close' in image) image.close();
  } catch {
    /* the full photo is enough */
  }
  return made;
}

/** Uploads straight to storage and returns the upload's id for the post. `sizes` for a post's photos. */
export async function uploadMedia(
  item: PreparedMedia,
  onProgress: (fraction: number) => void,
  signal: AbortSignal,
  options: { sizes?: boolean } = {},
): Promise<string> {
  const contentType = baseType(item.blob, item.kind);
  let smaller = options.sizes ? await smallerPhotos(item) : [];
  const request: MediaUploadRequest = {
    kind: item.kind,
    contentType,
    bytes: item.blob.size,
    width: item.width,
    height: item.height,
    ...(item.durationMs !== undefined ? { durationMs: item.durationMs } : {}),
    ...(item.poster ? { poster: { bytes: item.poster.size } } : {}),
  };
  const sizes = Object.fromEntries(smaller.map(({ size, blob }) => [size, { bytes: blob.size }]));
  const ticket = await api.post<MediaUploadTicket>('/media', { ...request, ...sizes }).catch((error: unknown) => {
    // A server from before the smaller copies (the website is out a few minutes earlier) refuses them.
    if (!smaller.length || !(error instanceof ApiError) || error.status !== 400) throw error;
    smaller = [];
    return api.post<MediaUploadTicket>('/media', request);
  });
  const total = item.blob.size + (item.poster?.size ?? 0);
  let posterDone = 0;
  if (item.poster && ticket.poster) {
    await put(ticket.poster, item.poster, 'image/jpeg', () => undefined, signal);
    posterDone = item.poster.size;
    onProgress(posterDone / total);
  }
  await put(
    ticket.upload,
    item.blob,
    contentType,
    (loaded) => onProgress((posterDone + loaded) / total),
    signal,
  );
  // After the photo itself; one that does not get through is simply not used.
  await Promise.all(
    smaller.map(({ size, blob }) => {
      const upload = ticket[size];
      return upload && put(upload, blob, 'image/jpeg', () => undefined, signal).catch(() => undefined);
    }),
  );
  if (signal.aborted) throw new DOMException('Upload cancelled.', 'AbortError');
  onProgress(1);
  return ticket.id;
}

/** LP-62: a label's small print needs more pixels than a plate. */
export const LABEL_PHOTO_EDGE = 1600;

/** Spec 052: the meal guess's photo edge. Enough to tell foods apart; small to send and to price. */
const MEAL_PHOTO_EDGE = 1024;

/**
 * Spec 052: a meal photo for the meal guess, re-drawn at 1024 px (which strips its location) and
 * returned as base64 JPEG. It is sent once and never stored.
 */
export async function mealPhotoBase64(blob: Blob, edge: number | ((width: number, height: number) => number) = MEAL_PHOTO_EDGE): Promise<string> {
  const image = await decode(blob);
  const width = 'naturalWidth' in image ? image.naturalWidth : image.width;
  const height = 'naturalHeight' in image ? image.naturalHeight : image.height;
  const result = await drawJpeg(image, width, height, typeof edge === 'number' ? edge : edge(width, height));
  if ('close' in image) image.close();
  const bytes = new Uint8Array(await result.blob.arrayBuffer());
  let binary = '';
  for (let index = 0; index < bytes.length; index += 0x8000) binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  return btoa(binary);
}

/** Spec 052: a small thumbnail (data URL) of a comparison photo, kept in its saved run. */
export async function mealThumbDataUrl(blob: Blob, edge = 160): Promise<string> {
  const image = await decode(blob);
  const width = 'naturalWidth' in image ? image.naturalWidth : image.width;
  const height = 'naturalHeight' in image ? image.naturalHeight : image.height;
  const result = await drawJpeg(image, width, height, edge);
  if ('close' in image) image.close();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Could not read the thumbnail.'));
    reader.readAsDataURL(result.blob);
  });
}
