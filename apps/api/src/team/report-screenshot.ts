import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { Types } from 'mongoose';
import { cleanJpeg } from '@life-portal/shared-domain';
import type { ReportScreenshot } from '@life-portal/shared-types';
import type { StorageService } from '../storage/storage.module';

/**
 * LP-513: the screenshot a person chose to send with a report. It may show their money, food or
 * messages, so it is kept like a progress photo: in the private bucket, under their own folder,
 * read only through an expiring link, and deleted with their account. `by` is whose it is, which on
 * a board task is not always the reporter.
 */
export interface StoredScreenshot {
  key: string;
  width: number;
  height: number;
  by: string;
}

const place = (userId: string) => `reports/${userId}/${String(new Types.ObjectId())}.jpg`;

export async function keepScreenshot(storage: StorageService, userId: string, data: string): Promise<StoredScreenshot> {
  if (!storage.configured) throw new ServiceUnavailableException({ code: 'NO_STORAGE', message: 'Screenshots cannot be kept right now. Send the report without it.' });
  const image = cleanJpeg(new Uint8Array(Buffer.from(data.replace(/^data:image\/jpeg;base64,/, ''), 'base64')));
  if (!image || image.width > 4096 || image.height > 4096) throw new BadRequestException({ code: 'NOT_A_PHOTO', message: 'That screenshot cannot be read. Take it again, or send the report without it.' });
  const key = place(userId);
  await storage.write(key, 'image/jpeg', image.bytes);
  return { key, width: image.width, height: image.height, by: userId };
}

/** A task made from a report has its own copy, so deleting either leaves the other whole. */
export async function copyScreenshot(storage: StorageService, from: StoredScreenshot): Promise<StoredScreenshot> {
  const key = place(from.by);
  await storage.copy(from.key, key);
  return { key, width: from.width, height: from.height, by: from.by };
}

export async function screenshotView(storage: StorageService, stored?: StoredScreenshot): Promise<ReportScreenshot | undefined> {
  if (!stored || !storage.configured) return undefined;
  const url = await storage.presignGet(stored.key).catch(() => undefined);
  return url ? { url, width: stored.width, height: stored.height } : undefined;
}
