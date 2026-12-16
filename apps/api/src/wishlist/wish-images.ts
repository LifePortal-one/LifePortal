import { BadRequestException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import sharp from 'sharp';
import type { WishImage } from '@life-portal/shared-types';
import { cleanJpeg } from '@life-portal/shared-domain';
import { StorageService } from '../storage/storage.module';
import { fetchImage } from './link-fetch';
import type { WishImageFile } from './wishlist.data';

/**
 * LP-468: a wish's picture. Always the app's own copy in private storage
 * (`wishes/<user>/<wish>-<stamp>.jpg`), read through links signed per read after the audience
 * check: a shop never learns who looks at a wishlist, and a picture does not break when the shop's
 * page changes. A shop's picture is fetched once when the wish is saved and re-encoded here (which
 * drops everything but the pixels); a photo of one's own is re-drawn on the phone, then checked to
 * be a real JPEG with its metadata stripped (`cleanJpeg`).
 */
@Injectable()
export class WishImagesService {
  private readonly logger = new Logger(WishImagesService.name);

  constructor(private readonly storage: StorageService) {}

  get available(): boolean {
    return this.storage.configured;
  }

  /** A shop's picture, as a JPEG of at most 1000 px. Null when it cannot be read: the wish is saved without. */
  async fromShop(url: string): Promise<{ bytes: Uint8Array; width: number; height: number } | null> {
    try {
      const raw = await fetchImage(url);
      const { data, info } = await sharp(raw, { limitInputPixels: 40_000_000, failOn: 'error' })
        .rotate()
        .resize({ width: 1000, height: 1000, fit: 'inside', withoutEnlargement: true })
        .flatten({ background: '#ffffff' })
        .jpeg({ quality: 82, mozjpeg: true })
        .toBuffer({ resolveWithObject: true });
      if (info.width < 32 || info.height < 32) return null;
      const clean = cleanJpeg(new Uint8Array(data));
      return clean ? { bytes: clean.bytes, width: clean.width, height: clean.height } : null;
    } catch {
      return null;
    }
  }

  /**
   * A small preview of a shop's picture for the form (as a data URL: the app's pages load
   * pictures only from its own storage). Undefined when it cannot be read.
   */
  async preview(url: string): Promise<string | undefined> {
    try {
      const raw = await fetchImage(url);
      const small = await sharp(raw, { limitInputPixels: 40_000_000, failOn: 'error' })
        .rotate()
        .resize({ width: 320, height: 320, fit: 'inside', withoutEnlargement: true })
        .flatten({ background: '#ffffff' })
        .jpeg({ quality: 70 })
        .toBuffer();
      return `data:image/jpeg;base64,${small.toString('base64')}`;
    } catch {
      return undefined;
    }
  }

  /** A photo the wisher chose, re-drawn on the phone and sent as base64 JPEG. */
  fromUpload(data: string): { bytes: Uint8Array; width: number; height: number } {
    const photo = cleanJpeg(new Uint8Array(Buffer.from(data.replace(/^data:image\/jpeg;base64,/, ''), 'base64')));
    if (!photo || photo.width < 64 || photo.height < 64 || photo.width > 4096 || photo.height > 4096) {
      throw new BadRequestException({ code: 'NOT_A_PHOTO', message: 'That is not a photo that can be kept.' });
    }
    return photo;
  }

  /** Writes the picture and answers what the wish keeps. A new name each time, so no old link shows it. */
  async store(userId: string, wishId: string, image: { bytes: Uint8Array; width: number; height: number }): Promise<WishImageFile> {
    if (!this.storage.configured) throw new ServiceUnavailableException({ code: 'NO_STORAGE', message: 'Pictures cannot be kept right now.' });
    const key = `wishes/${userId}/${wishId}-${Date.now().toString(36)}.jpg`;
    await this.storage.write(key, 'image/jpeg', image.bytes);
    return { key, width: image.width, height: image.height };
  }

  /** Signed links for a list's pictures, by wish id. */
  async signAll(rows: { _id: unknown; image?: WishImageFile }[]): Promise<Map<string, WishImage>> {
    const signed = new Map<string, WishImage>();
    if (!this.storage.configured) return signed;
    await Promise.all(
      rows.map(async (row) => {
        if (!row.image) return;
        const url = await this.storage.presignGet(row.image.key).catch(() => undefined);
        if (url) signed.set(String(row._id), { url, width: row.image.width, height: row.image.height });
      }),
    );
    return signed;
  }

  /** Never throws: a file that cannot be deleted is logged, not shown to anyone. */
  async delete(image: WishImageFile | undefined): Promise<void> {
    if (!image) return;
    const done = await this.storage.delete(image.key).catch(() => false);
    if (!done) this.logger.warn('A wish picture could not be deleted from storage.');
  }
}
