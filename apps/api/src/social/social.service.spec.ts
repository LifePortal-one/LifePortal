import { ConflictException, NotFoundException } from '@nestjs/common';
import { resolveFeatureAccess } from '@life-portal/shared-domain';
import { SocialService } from './social.module';

const VIEWER = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const TARGET = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const TODAY = '2026-11-11';

type Row = {
  lowId: string;
  highId: string;
  state: 'none' | 'pending' | 'accepted';
  requestedBy?: string;
  blockedBy: string[];
  mutedBy: string[];
};
const pair = (overrides: Partial<Row> = {}): Row => ({
  lowId: VIEWER,
  highId: TARGET,
  state: 'accepted',
  blockedBy: [],
  mutedBy: [],
  ...overrides,
});
const profileOf = (userId: string) => ({
  userId,
  username: `u-${userId.slice(0, 4)}`,
  displayName: `Name ${userId.slice(0, 4)}`,
  bio: '',
  discoverable: true,
});

function fixture(
  options: {
    row?: Row | null;
    socialOff?: string[];
    blocked?: string[];
    searchRows?: ReturnType<typeof profileOf>[];
  } = {},
) {
  const off = new Set(options.socialOff ?? []);
  const lean = <T>(value: T) => ({ lean: jest.fn().mockResolvedValue(value) });
  const profiles = {
    exists: jest.fn(async () => null),
    findOne: jest
      .fn()
      .mockImplementation(({ userId }: { userId: string }) =>
        lean(profileOf(userId)),
      ),
    find: jest.fn().mockReturnValue({
      sort: () => ({
        skip: () => ({ limit: () => lean(options.searchRows ?? []) }),
      }),
    }),
    updateOne: jest.fn(),
  };
  const graph = {
    between: jest.fn().mockResolvedValue(options.row ?? null),
    betweenMany: jest.fn().mockResolvedValue(new Map()),
    blockedUserIds: jest.fn().mockResolvedValue(options.blocked ?? []),
    isBlocked: jest.fn().mockResolvedValue(!!options.row?.blockedBy.length),
    act: jest.fn().mockResolvedValue(true),
    friendCount: jest.fn().mockResolvedValue(3),
  };
  const access = {
    forUser: jest.fn().mockImplementation(async (userId: string) => ({
      access: resolveFeatureAccess('internal', { social: !off.has(userId) }),
    })),
    forUsers: jest.fn(async (ids: string[]) => new Map(ids.map((id) => [id, resolveFeatureAccess('internal', { social: !off.has(id) })]))),
  };
  const shared = {
    forViewer: jest.fn().mockResolvedValue([]),
    diaryForViewer: jest.fn().mockResolvedValue({ day: TODAY, slots: [] }),
  };
  const notifications = { notify: jest.fn(), register: jest.fn() };
  const media = {
    signKey: jest.fn(async (key: string) => `https://signed/${key}`),
    copyForAvatar: jest.fn().mockResolvedValue({ key: 'avatars/new.jpg' }),
    deleteKey: jest.fn(),
  };
  const service = new SocialService(
    profiles as never,
    {} as never,
    graph as never,
    access as never,
    shared as never,
    notifications as never,
    media as never,
  );
  return { profiles, graph, access, shared, notifications, media, service };
}

describe('profile visibility', () => {
  it.each([
    ['the viewer blocked the target', [VIEWER]],
    ['the target blocked the viewer', [TARGET]],
  ])('hides the whole profile when %s', async (_, blockedBy) => {
    const f = fixture({ row: pair({ blockedBy }) });
    await expect(f.service.profile(VIEWER, TARGET, TODAY)).rejects.toThrow(
      NotFoundException,
    );
    expect(f.shared.forViewer).not.toHaveBeenCalled();
  });

  it('hides the profile of someone whose social access is off', async () => {
    const f = fixture({ row: pair(), socialOff: [TARGET] });
    await expect(f.service.profile(VIEWER, TARGET, TODAY)).rejects.toThrow(
      NotFoundException,
    );
    expect(f.shared.forViewer).not.toHaveBeenCalled();
  });

  it.each<[string, Row | null, boolean]>([
    ['a stranger', null, false],
    ['a pending request', pair({ state: 'pending', requestedBy: VIEWER }), false],
    ['a friend', pair(), true],
  ])('treats %s as friends=%s for shared widgets', async (_, row, friends) => {
    const f = fixture({ row });
    await f.service.profile(VIEWER, TARGET, TODAY);
    expect(f.shared.forViewer).toHaveBeenCalledWith(
      TARGET,
      expect.anything(),
      friends,
      TODAY,
    );
  });

  it('previews your own profile as a stranger sees it', async () => {
    const f = fixture();
    f.profiles.findOne.mockReturnValue({
      lean: jest.fn().mockResolvedValue(profileOf(VIEWER)),
    });
    await f.service.profile(VIEWER, VIEWER, TODAY, 'stranger');
    expect(f.shared.forViewer).toHaveBeenCalledWith(
      VIEWER,
      expect.anything(),
      false,
      TODAY,
    );
  });

  it('answers 404, not 500, for a malformed id', async () => {
    const f = fixture();
    await expect(f.service.profile(VIEWER, 'nope', TODAY)).rejects.toThrow(
      NotFoundException,
    );
  });
});

describe('food diary visibility', () => {
  it('refuses a future day before any lookup', async () => {
    const f = fixture({ row: pair() });
    await expect(
      f.service.foodDiary(VIEWER, TARGET, TODAY, { day: '2026-11-12' } as never),
    ).rejects.toThrow(NotFoundException);
    expect(f.graph.between).not.toHaveBeenCalled();
    expect(f.shared.diaryForViewer).not.toHaveBeenCalled();
  });

  it('hides the diary across a block in either direction', async () => {
    for (const blockedBy of [[VIEWER], [TARGET]]) {
      const f = fixture({ row: pair({ blockedBy }) });
      await expect(
        f.service.foodDiary(VIEWER, TARGET, TODAY, {} as never),
      ).rejects.toThrow(NotFoundException);
      expect(f.shared.diaryForViewer).not.toHaveBeenCalled();
    }
  });

  it('passes friends=false for a stranger and 404s when sharing says no', async () => {
    const f = fixture({ row: null });
    f.shared.diaryForViewer.mockResolvedValue(null);
    await expect(
      f.service.foodDiary(VIEWER, TARGET, TODAY, {} as never),
    ).rejects.toThrow(NotFoundException);
    expect(f.shared.diaryForViewer).toHaveBeenCalledWith(
      TARGET,
      expect.anything(),
      false,
      TODAY,
      TODAY,
    );
  });
});

describe('people search', () => {
  it('excludes yourself and blocked people in the query, and drops social-off accounts', async () => {
    const other = 'cccccccccccccccccccccccc';
    const f = fixture({
      blocked: [TARGET],
      socialOff: [other],
      searchRows: [profileOf(other), profileOf('dddddddddddddddddddddddd')],
    });
    const page = await f.service.search(VIEWER, { q: 'na', skip: 0 } as never);
    const filter = f.profiles.find.mock.calls[0][0];
    expect(filter.discoverable).toBe(true);
    expect(filter.userId.$nin).toEqual([VIEWER, TARGET]);
    expect(page.people.map((p) => p.userId)).toEqual([
      'dddddddddddddddddddddddd',
    ]);
  });

  it('escapes the query so it cannot act as a pattern', async () => {
    const f = fixture();
    await f.service.search(VIEWER, { q: '.*', skip: 0 } as never);
    const filter = f.profiles.find.mock.calls[0][0];
    expect(filter.$or[0].displayName.source).toBe('\\.\\*');
  });
});

describe('connection actions', () => {
  it('refuses to act on yourself', async () => {
    const f = fixture();
    await expect(
      f.service.act(VIEWER, VIEWER, { action: 'request' } as never),
    ).rejects.toThrow(ConflictException);
    expect(f.graph.act).not.toHaveBeenCalled();
  });

  it('cannot send a request across a block, but can still block or unblock', async () => {
    const f = fixture({ row: pair({ state: 'none', blockedBy: [TARGET] }) });
    await expect(
      f.service.act(VIEWER, TARGET, { action: 'request' } as never),
    ).rejects.toThrow(NotFoundException);
    expect(f.graph.act).not.toHaveBeenCalled();
    await f.service.act(VIEWER, TARGET, { action: 'block' } as never);
    await f.service.act(VIEWER, TARGET, { action: 'unblock' } as never);
    expect(f.graph.act).toHaveBeenCalledTimes(2);
  });

  it('can unblock someone whose social access is now off', async () => {
    const f = fixture({ socialOff: [TARGET] });
    await expect(
      f.service.act(VIEWER, TARGET, { action: 'request' } as never),
    ).rejects.toThrow(NotFoundException);
    await expect(
      f.service.act(VIEWER, TARGET, { action: 'unblock' } as never),
    ).resolves.toEqual({ success: true });
  });
});

describe('profile photo and friend count', () => {
  const withAvatar = (userId: string) => ({ ...profileOf(userId), avatarKey: `avatars/${userId}/a.jpg` });

  it('signs the photo and never returns its storage key', async () => {
    const f = fixture();
    f.profiles.findOne.mockReturnValue({ lean: jest.fn().mockResolvedValue(withAvatar(TARGET)) });
    const profile = await f.service.profile(VIEWER, TARGET, TODAY);
    expect(profile.avatarUrl).toBe(`https://signed/avatars/${TARGET}/a.jpg`);
    expect(JSON.stringify(profile)).not.toContain('avatarKey');
  });

  it('leaves avatarUrl out when there is no photo', async () => {
    const f = fixture();
    const author = await f.service.postAuthor(TARGET);
    expect(author).not.toHaveProperty('avatarUrl');
    expect(f.media.signKey).not.toHaveBeenCalled();
  });

  it('counts friends only on your own profile', async () => {
    const f = fixture({ row: pair() });
    expect((await f.service.profile(VIEWER, TARGET, TODAY)).friendCount).toBeUndefined();
    f.profiles.findOne.mockReturnValue({ lean: jest.fn().mockResolvedValue(profileOf(VIEWER)) });
    expect((await f.service.profile(VIEWER, VIEWER, TODAY)).friendCount).toBe(3);
  });

  it('replaces the photo, then deletes the old file', async () => {
    const f = fixture();
    f.profiles.findOne.mockReturnValue({ lean: jest.fn().mockResolvedValue(withAvatar(VIEWER)) });
    const result = await f.service.setAvatar(VIEWER, { mediaId: 'm1' } as never);
    expect(f.media.copyForAvatar).toHaveBeenCalledWith(VIEWER, 'm1');
    expect(f.profiles.updateOne).toHaveBeenCalledWith(
      { userId: VIEWER },
      { $set: { avatarKey: 'avatars/new.jpg' } },
    );
    expect(f.media.deleteKey).toHaveBeenCalledWith(`avatars/${VIEWER}/a.jpg`);
    expect(result.avatarUrl).toBe('https://signed/avatars/new.jpg');
  });

  it('refuses a profile photo the check flags or cannot check, and keeps the old one (spec 039)', async () => {
    const f = fixture();
    f.profiles.findOne.mockReturnValue({ lean: jest.fn().mockResolvedValue(withAvatar(VIEWER)) });
    const checker = { provider: 'openai' as const, check: jest.fn() };
    (f.service as unknown as { imageChecker: unknown }).imageChecker = checker;

    checker.check.mockResolvedValueOnce({ flagged: ['sexual'] });
    await expect(f.service.setAvatar(VIEWER, { mediaId: 'm1' } as never)).rejects.toMatchObject({ response: { code: 'PHOTO_REFUSED' } });
    checker.check.mockRejectedValueOnce(new Error('down'));
    await expect(f.service.setAvatar(VIEWER, { mediaId: 'm1' } as never)).rejects.toMatchObject({ response: { code: 'PHOTO_CHECK_DOWN' } });
    expect(f.profiles.updateOne).not.toHaveBeenCalled();
    expect(f.media.deleteKey.mock.calls).toEqual([['avatars/new.jpg'], ['avatars/new.jpg']]);

    checker.check.mockResolvedValueOnce({ flagged: ['violence'] });
    await f.service.setAvatar(VIEWER, { mediaId: 'm1' } as never);
    expect(checker.check).toHaveBeenLastCalledWith(['https://signed/avatars/new.jpg']);
    expect(f.profiles.updateOne).toHaveBeenCalledWith({ userId: VIEWER }, { $set: { avatarKey: 'avatars/new.jpg' } });
  });

  it('removing a photo unsets it and deletes the file', async () => {
    const f = fixture();
    f.profiles.findOne.mockReturnValue({ lean: jest.fn().mockResolvedValue(withAvatar(VIEWER)) });
    await f.service.removeAvatar(VIEWER);
    expect(f.profiles.updateOne).toHaveBeenCalledWith({ userId: VIEWER }, { $unset: { avatarKey: 1 } });
    expect(f.media.deleteKey).toHaveBeenCalledWith(`avatars/${VIEWER}/a.jpg`);
  });
});
