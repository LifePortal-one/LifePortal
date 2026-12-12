import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Cron, CronExpression } from '@nestjs/schedule';
import { Model, Types, isValidObjectId } from 'mongoose';
import {
  MAX_POST_MEDIA,
  MAX_VIDEO_SECONDS,
  MEDIA_LIMITS,
  PHOTO_SIZES,
  type MediaConfig,
  type MediaKind,
  type MediaUploadTicket,
  type PostMedia,
} from '@life-portal/shared-types';
import { cleanJpeg, mediaLimitError, mediaListError } from '@life-portal/shared-domain';
import { AccessService } from '../access/access.module';
import { CONFIG, type AppConfig } from '../config/configuration';
import { StorageService } from '../storage/storage.module';
import type { AttachedMedia } from '../posts/posts.schemas';
import type { MediaUploadDto } from './media.dto';

/** A product photo from Open Food Facts: the small front photo is about 10 KB. */
const WORLD_PHOTO_MAX_BYTES = 600_000;
import { MediaUploadRecord } from './media.schemas';

/** Upload links per person per hour. Ten full posts' worth, with room for retries. */
const UPLOADS_PER_HOUR = 60;
/** A pending upload no post claimed within a day is deleted, file and all. */
const PENDING_HOURS = 24;

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': 'jpg',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
};

/**
 * Photos and videos, for posts and for foods' pictures. The browser uploads straight to storage
 * with a signed link; this service decides who may upload what, checks the file really arrived
 * before a post or food can use it, signs short-lived read links (only after the caller's own
 * authorization) and deletes files with whatever owned them.
 */
/** Every stored file of one upload: the file, a video's still, a photo's smaller copies. */
export function mediaFileKeys(item: { key: string; posterKey?: string; feedKey?: string; tileKey?: string }): string[] {
  return [item.key, item.posterKey, item.feedKey, item.tileKey].filter((key): key is string => !!key);
}

/**
 * Every picture somebody may be shown of these, for a check of images. All the sizes of a photo:
 * they are separate uploads, so one that was not looked at could hold another picture (LP-380).
 * A video is judged by its still.
 */
export function pictureUrls(media: PostMedia[]): string[] {
  return media.flatMap((item) =>
    (item.kind === 'video' ? [item.posterUrl] : [item.url, item.feedUrl, item.tileUrl]).filter((url): url is string => !!url),
  );
}

@Injectable()
export class MediaService {
  private readonly log = new Logger(MediaService.name);
  constructor(
    @InjectModel(MediaUploadRecord.name)
    private readonly media: Model<MediaUploadRecord>,
    private readonly access: AccessService,
    private readonly storage: StorageService,
    @Inject(CONFIG) private readonly config: AppConfig,
  ) {}

  async mediaConfig(userId: string): Promise<MediaConfig> {
    const { access } = await this.access.forUser(userId);
    return {
      available: !!access.postMedia && this.storage.configured,
      maxItems: MAX_POST_MEDIA,
      maxVideoSeconds: MAX_VIDEO_SECONDS,
    };
  }

  private async requireAvailable(userId: string) {
    await this.access.require(userId, 'postMedia');
    if (!this.storage.configured)
      throw new ServiceUnavailableException('Photo uploads are not set up on this server.');
  }

  async ticket(userId: string, dto: MediaUploadDto): Promise<MediaUploadTicket> {
    await this.requireAvailable(userId);
    const problem = mediaLimitError(dto);
    if (problem) throw new BadRequestException(problem);
    const recent = await this.media.countDocuments({
      userId,
      createdAt: { $gte: new Date(Date.now() - 60 * 60 * 1000) },
    });
    if (recent >= UPLOADS_PER_HOUR)
      throw new HttpException(
        'Too many uploads in the last hour. Try again later.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    const id = new Types.ObjectId();
    const key = `media/${userId}/${String(id)}.${EXTENSIONS[dto.contentType]}`;
    const posterKey = dto.poster ? `media/${userId}/${String(id)}-poster.jpg` : undefined;
    const sizes = PHOTO_SIZES.filter((size) => dto[size]).map((size) => ({ size, key: `media/${userId}/${String(id)}-${size}.jpg`, bytes: dto[size]!.bytes }));
    await this.media.create({
      _id: id,
      userId,
      kind: dto.kind,
      key,
      contentType: dto.contentType,
      bytes: dto.bytes,
      width: dto.width,
      height: dto.height,
      ...(dto.durationMs !== undefined ? { durationMs: dto.durationMs } : {}),
      ...(posterKey ? { posterKey, posterBytes: dto.poster!.bytes } : {}),
      ...Object.fromEntries(sizes.flatMap(({ size, key: sizeKey, bytes }) => [[`${size}Key`, sizeKey], [`${size}Bytes`, bytes]])),
    });
    return {
      id: String(id),
      upload: await this.storage.presignPut(key, dto.contentType, dto.bytes),
      ...(posterKey
        ? { poster: await this.storage.presignPut(posterKey, 'image/jpeg', dto.poster!.bytes) }
        : {}),
      ...Object.fromEntries(await Promise.all(sizes.map(async ({ size, key: sizeKey, bytes }) => [size, await this.storage.presignPut(sizeKey, 'image/jpeg', bytes)]))),
    };
  }

  /**
   * Reserves the uploads for one publish request and checks each file is in storage with the
   * declared size and type. Reserving by `requestId` first means two posts can never claim the
   * same upload, and a retried publish finds its own reservation again.
   *
   * `sizes` (LP-380, posts only) also takes a photo's smaller copies. One that did not arrive is left
   * out and the full photo is shown instead; a chat never takes them, so it can never show one.
   */
  async reserve(userId: string, requestId: string, ids: string[], options: { sizes?: boolean } = {}): Promise<AttachedMedia[]> {
    if (!ids.length) return [];
    await this.requireAvailable(userId);
    const problem = mediaListError(ids);
    if (problem) throw new BadRequestException(problem);
    await this.media.updateMany(
      {
        _id: { $in: ids },
        userId,
        postId: { $exists: false },
        requestId: { $exists: false },
      },
      { $set: { requestId } },
    );
    const rows = await this.media.find({ _id: { $in: ids }, userId, requestId }).lean();
    const byId = new Map(rows.map((row) => [String(row._id), row]));
    const attached: AttachedMedia[] = [];
    for (const id of ids) {
      const row = byId.get(id);
      // Spec 032: coded, so a post draft sent later can upload the photo again.
      if (!row)
        throw new BadRequestException({ code: 'MEDIA_GONE', message: 'One of the photos can no longer be used.' });
      const sized = (key?: string) => (options.sizes && key ? this.storage.head(key) : null);
      const [file, poster, feed, tile] = await Promise.all([
        this.storage.head(row.key),
        row.posterKey ? this.storage.head(row.posterKey) : null,
        sized(row.feedKey),
        sized(row.tileKey),
      ]);
      const fits = (
        object: { bytes: number; contentType: string } | null,
        bytes: number,
        type: string,
      ) => !!object && object.bytes === bytes && object.contentType === type;
      if (
        !fits(file, row.bytes, row.contentType) ||
        (row.posterKey && !fits(poster, row.posterBytes ?? -1, 'image/jpeg')) ||
        row.bytes > MEDIA_LIMITS[row.kind].maxBytes
      )
        throw new BadRequestException('Upload not finished. Wait for it, then share again.');
      attached.push({
        id,
        kind: row.kind,
        key: row.key,
        ...(row.posterKey ? { posterKey: row.posterKey } : {}),
        ...(row.feedKey && fits(feed, row.feedBytes ?? -1, 'image/jpeg') ? { feedKey: row.feedKey } : {}),
        ...(row.tileKey && fits(tile, row.tileBytes ?? -1, 'image/jpeg') ? { tileKey: row.tileKey } : {}),
        contentType: row.contentType,
        width: row.width,
        height: row.height,
        ...(row.durationMs !== undefined ? { durationMs: row.durationMs } : {}),
      });
    }
    return attached;
  }

  /** Marks reserved uploads as belonging to the created post, so cleanup leaves them alone. */
  async claim(userId: string, requestId: string, postId: string) {
    await this.media.updateMany({ userId, requestId }, { $set: { postId } });
  }

  /** Read links for a post the viewer has already been allowed to see. */
  async sign(media: AttachedMedia[] | undefined, now = new Date()): Promise<PostMedia[]> {
    if (!media?.length || !this.storage.configured) return [];
    return Promise.all(
      media.map(async (item) => ({
        id: item.id,
        kind: item.kind,
        width: item.width,
        height: item.height,
        ...(item.durationMs !== undefined ? { durationMs: item.durationMs } : {}),
        url: await this.storage.presignGet(item.key, now),
        ...(item.posterKey
          ? { posterUrl: await this.storage.presignGet(item.posterKey, now) }
          : {}),
        ...(item.feedKey ? { feedUrl: await this.storage.presignGet(item.feedKey, now) } : {}),
        ...(item.tileKey ? { tileUrl: await this.storage.presignGet(item.tileKey, now) } : {}),
      })),
    );
  }

  /** Deletes a removed post's files and ledger rows. Never throws. */
  async removeForPost(postId: string) {
    try {
      const rows = await this.media.find({ postId }).lean();
      await this.purge(rows);
    } catch (error) {
      this.log.warn(`Could not delete media for a removed post: ${(error as Error).message}`);
    }
  }

  private async purge(rows: MediaUploadRecord[]) {
    if (!this.storage.configured) return;
    for (const row of rows) {
      const removed = await Promise.all(mediaFileKeys(row).map((key) => this.storage.delete(key)));
      // A row is only dropped once its files are gone, so a failed delete is retried next hour.
      if (removed.every(Boolean))
        await this.media.deleteOne({ _id: (row as MediaUploadRecord & { _id: unknown })._id });
    }
  }

  /**
   * A food's picture: a copy of an upload (a video's still, for a video), so the food and any post
   * using the same capture never share a file. The upload itself stays pending, free for a post.
   */
  async copyForFood(
    userId: string,
    mediaId: string,
    foodId: string,
  ): Promise<{ key: string; width: number; height: number }> {
    return this.copyImage(userId, mediaId, `foods/${userId}/${foodId}-`);
  }

  /**
   * A brand's logo, copied like a food's picture. Under `brands/`, not under the uploader: a
   * public brand's logo belongs to no one account.
   */
  async copyForBrand(userId: string, mediaId: string, brandId: string): Promise<{ key: string; width: number; height: number }> {
    return this.copyImage(userId, mediaId, `brands/${brandId}-`, false);
  }

  /** A photo of a private exercise (spec 020), copied like a food's. */
  async copyForTraining(
    userId: string,
    mediaId: string,
    kind: 'exercises',
    ownerId: string,
  ): Promise<{ key: string; width: number; height: number }> {
    return this.copyImage(userId, mediaId, `training/${userId}/${kind}/${ownerId}-`, false);
  }

  /**
   * A profile photo: a copy of an image upload, the same way as a food's. The browser has already
   * cropped it square and small (`prepareAvatar`), so it is cheap beside every post in a feed.
   */
  async copyForAvatar(userId: string, mediaId: string): Promise<{ key: string }> {
    const { key } = await this.copyImage(userId, mediaId, `avatars/${userId}/`, false);
    return { key };
  }

  /**
   * Spec 048: a portal wallpaper, copied like a profile photo. The browser has already scaled it
   * down and re-encoded it (`prepareWallpaper`), which strips its location.
   */
  async copyForWallpaper(userId: string, mediaId: string): Promise<{ key: string }> {
    const { key } = await this.copyImage(userId, mediaId, `wallpapers/${userId}/`, false);
    return { key };
  }

  private async copyImage(
    userId: string,
    mediaId: string,
    prefix: string,
    allowVideo = true,
  ): Promise<{ key: string; width: number; height: number }> {
    await this.requireAvailable(userId);
    if (!Types.ObjectId.isValid(mediaId)) throw new BadRequestException('That photo can no longer be used.');
    const row = await this.media.findOne({ _id: mediaId, userId }).lean();
    if (!row || (!allowVideo && row.kind !== 'image'))
      throw new BadRequestException('That photo can no longer be used.');
    const source = row.kind === 'video' ? row.posterKey : row.key;
    const object = source ? await this.storage.head(source) : null;
    if (!source || !object || object.contentType !== 'image/jpeg')
      throw new BadRequestException('Upload not finished. Wait for it, then save again.');
    const key = `${prefix}${String(new Types.ObjectId())}.jpg`;
    await this.storage.copy(source, key);
    const scale =
      row.kind === 'video' ? 1080 / Math.max(row.width, row.height, 1080) : 1;
    return {
      key,
      width: Math.max(1, Math.round(row.width * scale)),
      height: Math.max(1, Math.round(row.height * scale)),
    };
  }

  /**
   * LP-85: independent copies of stored files for a forwarded message (or a shared scan), owned by
   * the person forwarding and reserved under `requestId`, so the usual `claim()` ties them to the
   * new message and unsending either message never touches the other's files.
   */
  async copyForMessage(
    userId: string,
    requestId: string,
    items: { kind: MediaKind; key: string; posterKey?: string; contentType: string; width: number; height: number; durationMs?: number }[],
  ): Promise<AttachedMedia[]> {
    await this.requireAvailable(userId);
    const copied: AttachedMedia[] = [];
    for (const item of items) {
      const id = new Types.ObjectId();
      const extension = item.key.slice(item.key.lastIndexOf('.'));
      const key = `media/${userId}/${id.toHexString()}${extension}`;
      await this.storage.copy(item.key, key);
      const posterKey = item.posterKey ? `media/${userId}/${id.toHexString()}-poster.jpg` : undefined;
      if (item.posterKey && posterKey) await this.storage.copy(item.posterKey, posterKey);
      const [file, poster] = await Promise.all([this.storage.head(key), posterKey ? this.storage.head(posterKey) : null]);
      await this.media.create({
        _id: id,
        userId,
        kind: item.kind,
        key,
        contentType: item.contentType,
        bytes: file?.bytes ?? 0,
        width: item.width,
        height: item.height,
        ...(item.durationMs !== undefined ? { durationMs: item.durationMs } : {}),
        ...(posterKey ? { posterKey, posterBytes: poster?.bytes ?? 0 } : {}),
        requestId,
      });
      copied.push({ id: id.toHexString(), kind: item.kind, key, ...(posterKey ? { posterKey } : {}), contentType: item.contentType, width: item.width, height: item.height, ...(item.durationMs !== undefined ? { durationMs: item.durationMs } : {}) });
    }
    return copied;
  }

  /**
   * Spec 036: a second, independent copy of a stored image under `prefix`, for something that
   * must keep it when the original changes (a post's copy of an exercise photo, and a member's
   * copy of that). Returns the new key. The caller has already decided the reader may have it.
   */
  async copyStored(fromKey: string, prefix: string): Promise<string> {
    const key = `${prefix}${new Types.ObjectId().toHexString()}.jpg`;
    await this.storage.copy(fromKey, key);
    return key;
  }

  /**
   * Spec 050: a world catalogue product's photo, fetched by the server from Open Food Facts' own
   * image host (the caller checked the address) and kept under `world-foods/`, so a phone never
   * loads it from there. A real JPEG only, metadata stripped; anything else is skipped. Never
   * throws: a product without a kept photo shows its tile.
   */
  async storeWorldFoodPhoto(worldId: string, url: string): Promise<{ key: string; width: number; height: number } | undefined> {
    if (!this.storage.configured) return undefined;
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(4000), headers: { 'User-Agent': this.config.offUserAgent } });
      if (!response.ok || Number(response.headers.get('content-length') ?? 0) > WORLD_PHOTO_MAX_BYTES) {
        // A public address, never anyone's: the host and the answer say why a photo did not come.
        this.log.warn(`A catalogue photo was not fetched from ${new URL(url).host}: ${response.status}`);
        return undefined;
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      return await this.storeWorldFoodPhotoBytes(worldId, bytes);
    } catch (error) {
      this.log.warn(`A catalogue photo was not fetched: ${error instanceof Error ? error.message : String(error)}`);
      return undefined;
    }
  }

  /** LP-261: a catalogue photo the app ships (the everyday foods), cleaned and kept the same way. */
  async storeWorldFoodPhotoBytes(worldId: string, bytes: Uint8Array): Promise<{ key: string; width: number; height: number } | undefined> {
    if (!this.storage.configured || bytes.length > WORLD_PHOTO_MAX_BYTES) return undefined;
    const clean = cleanJpeg(bytes);
    if (!clean || clean.width < 16 || clean.height < 16 || clean.width > 4096 || clean.height > 4096) return undefined;
    const key = `world-foods/${worldId}.jpg`;
    await this.storage.write(key, 'image/jpeg', clean.bytes);
    return { key, width: clean.width, height: clean.height };
  }

  /** Signs one stored image the caller is already allowed to see. */
  async signKey(key: string): Promise<string | undefined> {
    return this.storage.configured ? this.storage.presignGet(key) : undefined;
  }

  /** Deletes a file that belonged to something removed. Never throws. */
  async deleteKey(key: string | undefined) {
    if (key && this.storage.configured) await this.storage.delete(key);
  }

  // ------------------------------------------------------------------ an assistant's uploads (spec 041)

  /**
   * An upload link for an assistant acting as a page. Photos only for now, JPEG only: the app
   * shows, shares and checks JPEGs, and the server cannot convert. `kind` is in the signature so
   * video can join this flow later.
   */
  async assistantTicket(userId: string, input: { kind: 'image'; bytes: number; width: number; height: number }): Promise<{ id: string; uploadUrl: string; headers: Record<string, string>; expiresInSeconds: number }> {
    if (input.kind !== 'image') throw new BadRequestException('Only photos can be uploaded this way for now.');
    const ticket = await this.ticket(userId, { kind: 'image', contentType: 'image/jpeg', bytes: input.bytes, width: input.width, height: input.height });
    await this.media.updateOne({ _id: ticket.id }, { $set: { viaAssistant: true } });
    return {
      id: ticket.id,
      uploadUrl: ticket.upload.url,
      // Signed into the link: storage refuses any other type or size.
      headers: { ...ticket.upload.headers, 'content-length': String(input.bytes) },
      expiresInSeconds: 15 * 60,
    };
  }

  /**
   * Looks inside an assistant's upload before it can be used: it must be a real JPEG within the
   * limits. Its true size replaces the declared one, and Exif (GPS), XMP, IPTC and comments are
   * removed, as a device's re-encoding would have done. Anything else is deleted and refused.
   */
  async finishAssistantUpload(userId: string, id: string): Promise<{ id: string; width: number; height: number; bytes: number }> {
    await this.requireAvailable(userId);
    if (!isValidObjectId(id)) throw new BadRequestException('Unknown upload.');
    const row = await this.media.findOne({ _id: id, userId, viaAssistant: true, postId: { $exists: false } }).lean();
    if (!row) throw new BadRequestException({ code: 'MEDIA_GONE', message: 'That upload does not exist or was already used. Prepare a new one.' });
    if (row.checkedAt) return { id, width: row.width, height: row.height, bytes: row.bytes };
    const limit = MEDIA_LIMITS.image.maxBytes;
    const stored = await this.storage.head(row.key);
    if (!stored) throw new BadRequestException({ code: 'NOT_UPLOADED', message: 'Nothing has been uploaded to that link yet. PUT the file to the uploadUrl first.' });
    const refuse = async (message: string) => {
      await this.storage.delete(row.key);
      await this.media.deleteOne({ _id: id });
      return new BadRequestException({ code: 'NOT_A_PHOTO', message });
    };
    if (stored.bytes > limit) throw await refuse('The file is larger than a photo may be.');
    const file = await this.storage.read(row.key, limit);
    const clean = file ? cleanJpeg(file) : null;
    if (!clean) throw await refuse('The file is not a JPEG photo. Convert it to JPEG and upload again.');
    if (clean.width < 1 || clean.height < 1 || clean.width > 8192 || clean.height > 8192) throw await refuse('The photo is too large in pixels. Make its longest edge 2048 or less.');
    if (clean.changed) await this.storage.write(row.key, 'image/jpeg', clean.bytes);
    await this.media.updateOne({ _id: id }, { $set: { checkedAt: new Date(), bytes: clean.bytes.length, width: clean.width, height: clean.height } });
    return { id, width: clean.width, height: clean.height, bytes: clean.bytes.length };
  }

  /** Refuses an assistant's upload that has not been through `finishAssistantUpload`. */
  async requireAssistantChecked(userId: string, ids: string[]): Promise<void> {
    if (!ids.length) return;
    const rows = await this.media.find({ _id: { $in: ids.filter((id) => isValidObjectId(id)) }, userId }).select('viaAssistant checkedAt').lean();
    if (rows.length !== ids.length || rows.some((row) => !row.viaAssistant || !row.checkedAt)) {
      throw new BadRequestException({ code: 'MEDIA_NOT_CHECKED', message: 'Each photo must be uploaded and then finished with finish_page_media_upload before it is attached.' });
    }
  }

  /** Uploads no post claimed within a day: abandoned drafts. */
  @Cron(CronExpression.EVERY_HOUR, { name: 'clean-pending-media' })
  async cleanPending() {
    if (this.config.disableSchedules || !this.storage.configured) return;
    const rows = await this.media
      .find({
        postId: { $exists: false },
        createdAt: { $lt: new Date(Date.now() - PENDING_HOURS * 60 * 60 * 1000) },
      })
      .limit(200)
      .lean();
    await this.purge(rows);
    if (rows.length) this.log.log(`Deleted ${rows.length} unused uploads.`);
  }
}
