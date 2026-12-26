import { registerPlugin } from '@capacitor/core';
import { nativePluginAvailable } from './native';

/**
 * Spec 051: reads a retail barcode (EAN-13, EAN-8, UPC-A, UPC-E) from a video frame. Some makers print
 * their product number as Code 128 instead (LP-554), which is taken only when it is one (`codeFrom`).
 *
 * Where the browser has `BarcodeDetector` with those formats (Chrome on Android), that is used.
 * iPhone Safari has none, so the zxing-wasm reader is loaded on first use, with its WebAssembly
 * served from this site (`/zxing/`, copied from the pinned package version) rather than a CDN.
 * Nothing leaves the device: the frame is read here and only the code is used.
 */
export const ZXING_VERSION = '3.1.6';
const WASM_PATH = `/zxing/zxing_reader-${ZXING_VERSION}.wasm`;

/** The frame is cropped to the middle band and scaled to this width: fast, and enough for a barcode. */
const FRAME_WIDTH = 720;
/** A still photo is read once, so it keeps more detail. */
const PHOTO_WIDTH = 1440;
/** How long the shutter waits for the reader before the photo is just a photo. */
const PHOTO_READ_MS = 2500;

type Reader = (frame: ImageData | HTMLCanvasElement) => Promise<string | null>;

interface NativeDetector {
  detect(source: HTMLCanvasElement): Promise<{ rawValue: string; format: string }[]>;
}
type NativeDetectorClass = {
  new (options: { formats: string[] }): NativeDetector;
  getSupportedFormats(): Promise<string[]>;
};

const NATIVE_FORMATS = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128'];

let reader: Promise<Reader> | null = null;
let photoReader: Promise<Reader> | null = null;

/**
 * A retail code: 8, 12 or 13 digits, and for 12 and 13 a valid check digit (the reader checks it
 * too; a second look costs nothing). An 8-digit code may be UPC-E, whose check digit belongs to
 * its expanded form, so the reader's own check is trusted there.
 */
export function validRetailCode(text: string): boolean {
  if (/^\d{8}$/.test(text)) return true;
  if (!/^\d{12,13}$/.test(text)) return false;
  const digits = text.split('').map(Number);
  const check = digits.pop() as number;
  const sum = digits.reverse().reduce((total, digit, index) => total + digit * (index % 2 === 0 ? 3 : 1), 0);
  return (10 - (sum % 10)) % 10 === check;
}

/**
 * The product number among the codes read, a shop code before a Code 128. Code 128 also carries
 * parcel, batch and shelf numbers, so it counts only as 12 or 13 digits whose check digit holds.
 */
export function codeFrom(found: { format: string; text: string }[]): string | null {
  const is128 = (code: { format: string }) => /^code_?128$/i.test(code.format);
  const shop = found.find((code) => !is128(code) && validRetailCode(code.text));
  return (shop ?? found.find((code) => is128(code) && code.text.length >= 12 && validRetailCode(code.text)))?.text ?? null;
}

async function nativeReader(): Promise<Reader | null> {
  const Detector = (globalThis as { BarcodeDetector?: NativeDetectorClass }).BarcodeDetector;
  if (!Detector) return null;
  const supported = await Detector.getSupportedFormats().catch(() => [] as string[]);
  const formats = NATIVE_FORMATS.filter((format) => supported.includes(format));
  if (!formats.includes('ean_13')) return null;
  const detector = new Detector({ formats });
  return async (frame) => {
    if (!(frame instanceof HTMLCanvasElement)) return null;
    const found = await detector.detect(frame).catch(() => []);
    return codeFrom(found.map((code) => ({ format: code.format, text: code.rawValue })));
  };
}

async function wasmReader(): Promise<Reader> {
  const zxing = await import('zxing-wasm/reader');
  zxing.prepareZXingModule({
    overrides: { locateFile: (path: string, prefix: string) => (path.endsWith('.wasm') ? WASM_PATH : prefix + path) },
  });
  return async (frame) => {
    const data = frame instanceof HTMLCanvasElement ? frame.getContext('2d')?.getImageData(0, 0, frame.width, frame.height) : frame;
    if (!data) return null;
    const results = await zxing.readBarcodes(data, { formats: ['EAN13', 'EAN8', 'UPCA', 'UPCE', 'Code128'], tryHarder: true, maxNumberOfSymbols: 4 });
    return codeFrom(results.filter((result) => result.isValid));
  };
}

/**
 * LP-150: in the app, the phone's own scanner (Vision on iPhone, ML Kit on Android) reads the
 * frame: faster, and better in low light than the WebAssembly reader. The frame goes to it as a
 * JPEG over the bridge and never leaves the phone. Older app builds without the plugin keep zxing.
 */
function appReader(): Reader | null {
  if (!nativePluginAvailable('LpBarcode')) return null;
  const plugin = registerPlugin<{ read(options: { image: string }): Promise<{ codes: string[] }> }>('LpBarcode');
  return async (frame) => {
    if (!(frame instanceof HTMLCanvasElement)) return null;
    const image = frame.toDataURL('image/jpeg', 0.85);
    const { codes } = await plugin.read({ image }).catch(() => ({ codes: [] as string[] }));
    return codes.find(validRetailCode) ?? null;
  };
}

/** The reader, loaded once. */
export function barcodeReader(): Promise<Reader> {
  const app = appReader();
  reader ??= app ? Promise.resolve(app) : nativeReader().then((native) => native ?? wasmReader());
  reader.catch(() => {
    reader = null;
  });
  return reader;
}

/** The middle band of the video, where the person aims the packet, drawn into `canvas`. */
export function frameFrom(video: HTMLVideoElement, canvas: HTMLCanvasElement): HTMLCanvasElement | null {
  return middleBand(video, video.videoWidth, video.videoHeight, canvas, FRAME_WIDTH);
}

/**
 * LP-554: the product number in a photo just taken, from the same band the camera reads. It uses the
 * web reader, so an app whose own scanner is older still reads Code 128. Only 12 and 13 digits, where
 * the check digit is certain: a plate must never be taken for a packet. Nothing on any trouble.
 */
export async function codeInPhoto(photo: Blob): Promise<string | null> {
  const read = async () => {
    const image = await createImageBitmap(photo);
    const band = middleBand(image, image.width, image.height, document.createElement('canvas'), PHOTO_WIDTH);
    image.close();
    const code = band ? await (await (photoReader ??= wasmReader()))(band) : null;
    return code && code.length >= 12 ? code : null;
  };
  const late = new Promise<null>((resolve) => setTimeout(() => resolve(null), PHOTO_READ_MS));
  return Promise.race([
    read().catch(() => {
      photoReader = null;
      return null;
    }),
    late,
  ]);
}

function middleBand(source: CanvasImageSource, width: number, height: number, canvas: HTMLCanvasElement, to: number): HTMLCanvasElement | null {
  if (!width || !height) return null;
  // A band across the middle: 90% of the width, half the height (barcodes are wide and short).
  const sw = Math.round(width * 0.9);
  const sh = Math.round(Math.min(height * 0.5, sw * 0.75));
  const sx = Math.round((width - sw) / 2);
  const sy = Math.round((height - sh) / 2);
  const scale = Math.min(1, to / sw);
  canvas.width = Math.round(sw * scale);
  canvas.height = Math.round(sh * scale);
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) return null;
  context.drawImage(source, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  return canvas;
}
