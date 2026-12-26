import { NotFoundException } from '@nestjs/common';
import {
  PostEngagementService,
  PostLikeSchema,
  PostCommentSchema,
} from './post-engagement.service';

function fixture() {
  const likes = {
    aggregate: jest.fn(async () => [{ of: 'likes', postId: 'post', n: 1, mine: true }]),
    updateOne: jest.fn(async (..._args: unknown[]) => ({ upsertedCount: 0 })),
    updateMany: jest.fn(async () => ({ modifiedCount: 0 })),
    deleteOne: jest.fn(),
  };
  const row = {
    _id: 'a'.repeat(24),
    userId: 'reader',
    postId: 'post',
    requestId: 'request',
    text: 'Hello',
    deleted: false,
    createdAt: new Date('2026-11-02T00:00:00Z'),
  };
  const chain = {
    sort: jest.fn(),
    limit: jest.fn(),
    lean: jest.fn(async () => [row]),
  };
  chain.sort.mockReturnValue(chain);
  chain.limit.mockReturnValue(chain);
  const comments = {
    collection: { name: 'post_comments' },
    countDocuments: jest.fn(async () => 1),
    updateOne: jest.fn(async (..._args: unknown[]) => ({ matchedCount: 1 })),
    updateMany: jest.fn(async () => ({ modifiedCount: 0 })),
    findOne: jest.fn(() => ({ lean: async () => row })),
    find: jest.fn(() => chain),
    exists: jest.fn(async (..._args: unknown[]): Promise<unknown> => null),
  };
  const posts = {
    assertReadable: jest.fn(async () => ({ id: 'post', ownerId: 'owner', title: 'Lunch', linkOnly: false })),
    repostsOf: jest.fn(() => ({ coll: 'food_posts', match: {} })),
    trainingCopiesOf: jest.fn(() => undefined),
  };
  const social = {
    own: jest.fn(),
    postAuthor: jest.fn(async () => ({
      userId: 'reader',
      displayName: 'Reader',
      username: 'reader',
    })),
    authors: jest.fn(async (ids: string[]) => new Map(ids.map((id) => [id, { userId: id, displayName: 'Reader', username: 'reader' }]))),
  };
  const graph = {
    blockedUserIds: jest.fn(async (..._args: unknown[]) => [] as string[]),
  };
  const notifications = { notify: jest.fn(async () => undefined), retract: jest.fn(async () => undefined) };
  const commentLikes = {
    aggregate: jest.fn(async () => []),
    find: jest.fn(() => ({ select: () => ({ lean: async () => [] }) })),
  };
  return {
    likes,
    comments,
    posts,
    row,
    chain,
    graph,
    social,
    notifications,
    service: new PostEngagementService(
      likes as never,
      comments as never,
      commentLikes as never,
      posts as never,
      social as never,
      graph as never,
      notifications as never,
    ),
  };
}
it('checks current post access before every engagement read or write', async () => {
  const f = fixture();
  f.posts.assertReadable.mockRejectedValue(new NotFoundException());
  await expect(f.service.stats('reader', 'post')).rejects.toThrow(
    NotFoundException,
  );
  await expect(f.service.setLike('reader', 'post', true)).rejects.toThrow(
    NotFoundException,
  );
  await expect(f.service.list('reader', 'post')).rejects.toThrow(
    NotFoundException,
  );
  await expect(
    f.service.add('reader', 'post', 'Hello', 'request'),
  ).rejects.toThrow(NotFoundException);
  expect(f.likes.aggregate).not.toHaveBeenCalled();
  expect(f.likes.updateOne).not.toHaveBeenCalled();
  expect(f.comments.updateOne).not.toHaveBeenCalled();
});
it('LP-478: a post sent in a message takes no like or comment, and a like can still be taken back', async () => {
  const f = fixture();
  f.posts.assertReadable.mockResolvedValue({ id: 'post', ownerId: 'owner', title: 'Lunch', linkOnly: true });
  await expect(f.service.setLike('reader', 'post', true)).rejects.toMatchObject({ response: { code: 'MESSAGE_POST' } });
  await expect(f.service.add('reader', 'post', 'Hello', 'request')).rejects.toMatchObject({ response: { code: 'MESSAGE_POST' } });
  await expect(f.service.setCommentLike('reader', 'post', 'a'.repeat(24), true)).rejects.toMatchObject({ response: { code: 'MESSAGE_POST' } });
  expect(f.likes.updateOne).not.toHaveBeenCalled();
  expect(f.comments.updateOne).not.toHaveBeenCalled();
  await f.service.setLike('reader', 'post', false);
  expect(f.likes.deleteOne).toHaveBeenCalled();
});
it('uses idempotent likes and enforces uniqueness in the database', async () => {
  const f = fixture();
  await f.service.setLike('reader', 'post', true);
  await f.service.setLike('reader', 'post', true);
  expect(f.likes.updateOne).toHaveBeenCalledWith(
    { postId: 'post', userId: 'reader' },
    { $setOnInsert: { postId: 'post', userId: 'reader' } },
    { upsert: true },
  );
  expect(PostLikeSchema.indexes()).toEqual(
    expect.arrayContaining([
      [{ postId: 1, userId: 1 }, expect.objectContaining({ unique: true })],
    ]),
  );
  await f.service.setLike('reader', 'post', false);
  expect(f.likes.deleteOne).toHaveBeenCalledWith({
    postId: 'post',
    userId: 'reader',
  });
});
it('deduplicates comment retries without overwriting previously accepted text', async () => {
  const f = fixture();
  expect(
    (await f.service.add('reader', 'post', ' Hello ', 'request')).text,
  ).toBe('Hello');
  await f.service.add('reader', 'post', 'Hello', 'request');
  expect(f.comments.updateOne).toHaveBeenCalledWith(
    { postId: 'post', userId: 'reader', requestId: 'request' },
    {
      $setOnInsert: {
        postId: 'post',
        userId: 'reader',
        requestId: 'request',
        text: 'Hello',
        deleted: false,
      },
    },
    { upsert: true },
  );
  expect(PostCommentSchema.indexes()).toEqual(
    expect.arrayContaining([
      [
        { postId: 1, userId: 1, requestId: 1 },
        expect.objectContaining({ unique: true }),
      ],
    ]),
  );
});
it('validates comments and pagination before writing', async () => {
  const f = fixture();
  await expect(
    f.service.add('reader', 'post', '   ', 'request'),
  ).rejects.toThrow('1–1,000');
  await expect(
    f.service.add('reader', 'post', 'x'.repeat(1001), 'request'),
  ).rejects.toThrow('1–1,000');
  await expect(f.service.list('reader', 'post', 'bad cursor')).rejects.toThrow(
    'cursor',
  );
  expect(f.comments.updateOne).not.toHaveBeenCalled();
});
it('allows only the commenter or the post owner to remove a comment', async () => {
  const f = fixture();
  await f.service.remove('reader', 'post', f.row._id);
  expect(f.comments.updateOne).toHaveBeenCalledWith(
    expect.objectContaining({
      userId: 'reader',
      postId: 'post',
      _id: f.row._id,
    }),
    { $set: { deleted: true, text: '' } },
  );
  await f.service.remove('owner', 'post', f.row._id);
  expect(f.comments.updateOne.mock.calls.at(-1)?.[0]).not.toHaveProperty(
    'userId',
  );
});
it('hides blocked commenters and returns bounded pages', async () => {
  const f = fixture();
  f.row.userId = 'blocked';
  f.graph.blockedUserIds.mockResolvedValue(['blocked']);
  (f.comments as unknown as { aggregate: jest.Mock }).aggregate = jest.fn(async () => []);
  expect((await f.service.list('reader', 'post')).comments).toEqual([]);
  // Ten comments a page by default, one more to know whether there are earlier ones.
  expect(f.chain.limit).toHaveBeenCalledWith(11);
  await f.service.list('reader', 'post', undefined, 500);
  expect(f.chain.limit).toHaveBeenCalledWith(21);
});

it('counts only replies the viewer can see, leaving out anyone blocked either way (LP-235)', async () => {
  const f = fixture();
  f.graph.blockedUserIds.mockResolvedValue(['blocked']);
  const aggregate = jest.fn(async (..._args: unknown[]) => [{ _id: f.row._id, n: 0, rows: [] }]);
  (f.comments as unknown as { aggregate: jest.Mock }).aggregate = aggregate;
  const [comment] = (await f.service.list('reader', 'post')).comments;
  expect(f.graph.blockedUserIds).toHaveBeenCalledWith('reader');
  expect(aggregate.mock.calls[0][0]).toEqual(
    expect.arrayContaining([{ $match: expect.objectContaining({ userId: { $nin: ['blocked'] } }) }]),
  );
  expect(comment.replyCount).toBe(0);
  // A link to the thread counts the same way.
  f.comments.countDocuments.mockResolvedValue(0);
  expect((await f.service.thread('reader', 'post', f.row._id)).replyCount).toBe(0);
  expect(f.comments.countDocuments).toHaveBeenLastCalledWith(expect.objectContaining({ userId: { $nin: ['blocked'] } }));
});

it('notifies the post owner once for a new like or comment, never for repeats', async () => {
  const f = fixture();
  f.social.own.mockResolvedValue({ displayName: 'Reader' } as never);
  f.likes.updateOne.mockResolvedValueOnce({ upsertedCount: 1 });
  await f.service.setLike('reader', 'post', true);
  await f.service.setLike('reader', 'post', true);
  f.comments.updateOne.mockResolvedValueOnce({ matchedCount: 0, upsertedCount: 1 } as never);
  await f.service.add('reader', 'post', 'Looks great', 'request');
  await f.service.add('reader', 'post', 'Looks great', 'request');
  expect(f.notifications.notify.mock.calls).toEqual([
    [
      {
        type: 'postLike',
        recipientId: 'owner',
        actorId: 'reader',
        actorName: 'Reader',
        targetId: 'post',
        postTitle: 'Lunch',
      },
    ],
    [
      {
        type: 'postComment',
        commentText: 'Looks great',
        commentId: 'a'.repeat(24),
        recipientId: 'owner',
        actorId: 'reader',
        actorName: 'Reader',
        targetId: 'post',
        postTitle: 'Lunch',
      },
    ],
  ]);
});

describe('engagement queued offline (spec 031)', () => {
  const id = 'b'.repeat(24);
  it('keeps the id the device chose for a new comment, and refuses one already taken', async () => {
    const f = fixture();
    await f.service.add('reader', 'post', 'Hi', 'request', id);
    const insert = (f.comments.updateOne.mock.calls[0][1] as { $setOnInsert: { _id: unknown } }).$setOnInsert;
    expect(String(insert._id)).toBe(id);
    // Another row (anyone's) already has that id, and this is not a retry.
    f.comments.exists.mockImplementation(async (filter: unknown) => ((filter as { _id?: string })._id === id ? { _id: id } : null));
    await expect(f.service.add('reader', 'post', 'Hi', 'other-request', id)).rejects.toMatchObject({
      response: { code: 'ID_TAKEN' },
    });
  });

  it('lets a retry of the same comment through even though its id now exists', async () => {
    const f = fixture();
    f.comments.exists.mockImplementation(async () => ({ _id: id }));
    await expect(f.service.add('reader', 'post', 'Hi', 'request', id)).resolves.toMatchObject({ text: 'Hello' });
  });

  it('counts removing a comment that is already removed as done, and still 404s a stranger’s', async () => {
    const f = fixture();
    f.comments.updateOne.mockResolvedValue({ matchedCount: 0 });
    f.comments.exists.mockResolvedValueOnce({ _id: id });
    await expect(f.service.remove('reader', 'post', id)).resolves.toEqual({ success: true });
    expect(f.comments.exists).toHaveBeenLastCalledWith(expect.objectContaining({ deleted: true, userId: 'reader' }));
    f.comments.exists.mockResolvedValueOnce(null);
    await expect(f.service.remove('reader', 'post', id)).rejects.toBeInstanceOf(NotFoundException);
  });
});
