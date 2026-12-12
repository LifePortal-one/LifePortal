import { BadRequestException, HttpException } from '@nestjs/common';
import { Types } from 'mongoose';
import { MediaService, mediaFileKeys, pictureUrls } from './media.service';

function fixture() {
  const id = String(new Types.ObjectId());
  const row = {
    _id: new Types.ObjectId(id),
    userId: 'owner',
    kind: 'video',
    key: `media/owner/${id}.mp4`,
    posterKey: `media/owner/${id}-poster.jpg`,
    posterBytes: 50_000,
    contentType: 'video/mp4',
    bytes: 4_000_000,
    width: 720,
    height: 1280,
    durationMs: 12_000,
    requestId: 'request',
  };
  const media = {
    countDocuments: jest.fn().mockResolvedValue(0),
    create: jest.fn(),
    updateMany: jest.fn(),
    find: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue([row]) }),
    findOne: jest.fn().mockReturnValue({ lean: jest.fn().mockResolvedValue(row) }),
  };
  const access = { require: jest.fn(), forUser: jest.fn() };
  const objects: Record<string, { bytes: number; contentType: string }> = {
    [row.key]: { bytes: row.bytes, contentType: 'video/mp4' },
    [row.posterKey]: { bytes: 50_000, contentType: 'image/jpeg' },
  };
  const storage = {
    configured: true,
    head: jest.fn(async (key: string) => objects[key] ?? null),
    presignPut: jest.fn(async (key: string) => ({ url: `https://r2/${key}`, headers: {} })),
    presignGet: jest.fn(async (key: string) => `https://r2/${key}?signed`),
    delete: jest.fn().mockResolvedValue(true),
    copy: jest.fn(),
  };
  const service = new MediaService(
    media as never,
    access as never,
    storage as never,
    { disableSchedules: true } as never,
  );
  return { id, row, media, access, storage, objects, service };
}

describe('MediaService', () => {
  it('reserves by request before checking, then checks both files', async () => {
    const f = fixture();
    const attached = await f.service.reserve('owner', 'request', [f.id]);
    expect(f.media.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({ userId: 'owner', postId: { $exists: false } }),
      { $set: { requestId: 'request' } },
    );
    expect(attached).toEqual([
      expect.objectContaining({ id: f.id, kind: 'video', posterKey: f.row.posterKey, durationMs: 12_000 }),
    ]);
  });
  it('refuses an upload that has not arrived or does not match what was declared', async () => {
    const f = fixture();
    delete f.objects[f.row.posterKey];
    await expect(f.service.reserve('owner', 'request', [f.id])).rejects.toThrow(/Upload not finished/);
    const g = fixture();
    g.objects[g.row.key].bytes = 99;
    await expect(g.service.reserve('owner', 'request', [g.id])).rejects.toThrow(BadRequestException);
  });
  it('refuses media another request (or another person) holds', async () => {
    const f = fixture();
    f.media.find.mockReturnValue({ lean: jest.fn().mockResolvedValue([]) });
    await expect(f.service.reserve('owner', 'request', [f.id])).rejects.toThrow(/no longer be used/);
    // Spec 032: coded, so a post draft sent later knows to upload its photo again.
    await expect(f.service.reserve('owner', 'request', [f.id])).rejects.toMatchObject({
      response: { code: 'MEDIA_GONE' },
    });
  });
  it('rate limits upload links and validates limits before signing', async () => {
    const f = fixture();
    await expect(
      f.service.ticket('owner', { kind: 'image', contentType: 'image/png', bytes: 10, width: 1, height: 1 }),
    ).rejects.toThrow(/JPEG/);
    f.media.countDocuments.mockResolvedValue(60);
    await expect(
      f.service.ticket('owner', { kind: 'image', contentType: 'image/jpeg', bytes: 10, width: 1, height: 1 }),
    ).rejects.toThrow(HttpException);
    expect(f.storage.presignPut).not.toHaveBeenCalled();
  });
  it('signs a ticket for a video and its still under the uploader', async () => {
    const f = fixture();
    const ticket = await f.service.ticket('owner', {
      kind: 'video',
      contentType: 'video/webm',
      bytes: 1_000_000,
      width: 720,
      height: 1280,
      durationMs: 5_000,
      poster: { bytes: 40_000 },
    });
    expect(ticket.upload.url).toMatch(new RegExp(`media/owner/${ticket.id}\\.webm$`));
    expect(ticket.poster?.url).toMatch(/-poster\.jpg$/);
    expect(f.storage.presignPut).toHaveBeenCalledWith(expect.any(String), 'video/webm', 1_000_000);
  });
  it('signs read links without storage keys in the response', async () => {
    const f = fixture();
    const [item] = await f.service.sign([
      { id: f.id, kind: 'video', key: f.row.key, posterKey: f.row.posterKey, contentType: 'video/mp4', width: 720, height: 1280, durationMs: 12_000 },
    ]);
    expect(item).toEqual({
      id: f.id,
      kind: 'video',
      width: 720,
      height: 1280,
      durationMs: 12_000,
      url: `https://r2/${f.row.key}?signed`,
      posterUrl: `https://r2/${f.row.posterKey}?signed`,
    });
  });
});

describe('smaller copies of a photo (LP-380)', () => {
  function photo() {
    const f = fixture();
    const key = `media/owner/${f.id}.jpg`;
    const row = { _id: f.row._id, userId: 'owner', kind: 'image', key, contentType: 'image/jpeg', bytes: 900_000, width: 1536, height: 2048, requestId: 'request', feedKey: `media/owner/${f.id}-feed.jpg`, feedBytes: 250_000, tileKey: `media/owner/${f.id}-tile.jpg`, tileBytes: 45_000 };
    f.media.find.mockReturnValue({ lean: jest.fn().mockResolvedValue([row]) });
    f.objects[key] = { bytes: 900_000, contentType: 'image/jpeg' };
    f.objects[row.feedKey] = { bytes: 250_000, contentType: 'image/jpeg' };
    f.objects[row.tileKey] = { bytes: 45_000, contentType: 'image/jpeg' };
    return { ...f, row };
  }
  it('signs an upload for each, of its own size', async () => {
    const f = fixture();
    const ticket = await f.service.ticket('owner', { kind: 'image', contentType: 'image/jpeg', bytes: 900_000, width: 1536, height: 2048, feed: { bytes: 250_000 }, tile: { bytes: 45_000 } });
    expect(ticket.feed?.url).toMatch(/-feed\.jpg$/);
    expect(ticket.tile?.url).toMatch(/-tile\.jpg$/);
    expect(f.storage.presignPut).toHaveBeenCalledWith(expect.stringMatching(/-tile\.jpg$/), 'image/jpeg', 45_000);
    expect(f.media.create).toHaveBeenCalledWith(expect.objectContaining({ feedBytes: 250_000, tileBytes: 45_000, feedKey: expect.any(String), tileKey: expect.any(String) }));
    await expect(f.service.ticket('owner', { kind: 'image', contentType: 'image/jpeg', bytes: 10, width: 10, height: 10, tile: { bytes: 5_000_000 } })).rejects.toThrow(/smaller photo/);
  });
  it('a post takes them, without one that did not arrive; a chat never does', async () => {
    const f = photo();
    expect((await f.service.reserve('owner', 'request', [f.id], { sizes: true }))[0]).toMatchObject({ feedKey: f.row.feedKey, tileKey: f.row.tileKey });
    f.objects[f.row.feedKey].bytes = 99;
    delete f.objects[f.row.tileKey];
    const [partly] = await f.service.reserve('owner', 'request', [f.id], { sizes: true });
    expect(partly).not.toHaveProperty('feedKey');
    expect(partly).not.toHaveProperty('tileKey');
    const other = photo();
    const [chat] = await other.service.reserve('owner', 'request', [other.id]);
    expect(chat).not.toHaveProperty('feedKey');
    expect(chat).not.toHaveProperty('tileKey');
  });
  it('every size shown is checked, and every file is deleted with the post', async () => {
    const f = photo();
    const signed = await f.service.sign(await f.service.reserve('owner', 'request', [f.id], { sizes: true }));
    expect(pictureUrls(signed)).toEqual([f.row.key, f.row.feedKey, f.row.tileKey].map((key) => `https://r2/${key}?signed`));
    expect(mediaFileKeys(f.row)).toEqual([f.row.key, f.row.feedKey, f.row.tileKey]);
    Object.assign(f.media, { deleteOne: jest.fn() });
    await f.service.removeForPost('post');
    for (const key of mediaFileKeys(f.row)) expect(f.storage.delete).toHaveBeenCalledWith(key);
  });
});

describe('copyForFood', () => {
  it("copies a video's still to the food's own key and keeps the upload pending", async () => {
    const f = fixture();
    const image = await f.service.copyForFood('owner', f.id, 'food1');
    expect(f.storage.copy).toHaveBeenCalledWith(f.row.posterKey, expect.stringMatching(/^foods\/owner\/food1-\w+\.jpg$/));
    expect(image).toEqual({ key: expect.stringMatching(/^foods\/owner\//), width: 608, height: 1080 });
    expect(f.media.updateMany).not.toHaveBeenCalled();
  });
  it('refuses a file that has not arrived', async () => {
    const f = fixture();
    delete f.objects[f.row.posterKey];
    await expect(f.service.copyForFood('owner', f.id, 'food1')).rejects.toThrow(/Upload not finished/);
  });
});

describe('copyForAvatar', () => {
  it('refuses a video: a profile photo is a photo', async () => {
    const f = fixture();
    await expect(f.service.copyForAvatar('owner', f.id)).rejects.toThrow(/can no longer be used/);
    expect(f.storage.copy).not.toHaveBeenCalled();
  });
});
