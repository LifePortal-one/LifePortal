import { withRequestMemo } from '../common/request-memo';
import { SocialGraphService } from './social-graph.module';
describe('graph mutations', () => {
  it('does not create a relationship row for an invalid accept, cancel or unblock', async () => {
    const connections = {
      findOne: jest.fn(() => ({ lean: async () => null })),
      updateOne: jest.fn(),
      findOneAndUpdate: jest.fn(),
    };
    const graph = new SocialGraphService(connections as never);
    for (const action of [
      'accept',
      'decline',
      'cancel',
      'unblock',
      'unfriend',
      'mute',
    ] as const)
      await expect(graph.act('actor', 'target', action)).rejects.toThrow(
        'connection changed',
      );
    expect(connections.updateOne).not.toHaveBeenCalled();
    expect(connections.findOneAndUpdate).not.toHaveBeenCalled();
  });
});
describe('change reporting for notifications', () => {
  const row = (over: Record<string, unknown>) => ({
    pair: 'actor:target',
    lowId: 'actor',
    highId: 'target',
    state: 'none',
    blockedBy: [],
    mutedBy: [],
    ...over,
  });
  function graphWith(current: Record<string, unknown>) {
    const connections = {
      findOne: jest.fn(() => ({ lean: async () => current })),
      updateOne: jest.fn(),
      findOneAndUpdate: jest.fn(async (..._args: unknown[]) => current),
    };
    return { connections, graph: new SocialGraphService(connections as never) };
  }
  it('reports a repeated outgoing request as unchanged, so it does not notify twice', async () => {
    const { graph, connections } = graphWith(
      row({ state: 'pending', requestedBy: 'actor' }),
    );
    await expect(graph.act('actor', 'target', 'request')).resolves.toBe(false);
    expect(connections.findOneAndUpdate).not.toHaveBeenCalled();
  });
  it('stamps acceptedAt on accept and clears it when the pair returns to none', async () => {
    const accept = graphWith(row({ state: 'pending', requestedBy: 'target' }));
    await expect(accept.graph.act('actor', 'target', 'accept')).resolves.toBe(true);
    const [, acceptUpdate] = accept.connections.findOneAndUpdate.mock.calls[0] as [
      unknown,
      { $set: { acceptedAt?: Date } },
    ];
    expect(acceptUpdate.$set.acceptedAt).toBeInstanceOf(Date);

    const unfriend = graphWith(row({ state: 'accepted', requestedBy: 'target' }));
    await unfriend.graph.act('actor', 'target', 'unfriend');
    const [, unfriendUpdate] = unfriend.connections.findOneAndUpdate.mock.calls[0] as [
      unknown,
      { $unset: Record<string, string> },
    ];
    expect(unfriendUpdate.$unset).toHaveProperty('acceptedAt');
  });
});
describe('what is picked from the rows read once (LP-397)', () => {
  const at = (minute: number) => new Date(Date.UTC(2026, 11, 1, 12, minute));
  const rows = [
    { _id: '1', lowId: 'blocked', highId: 'me', state: 'none', blockedBy: ['me'], mutedBy: [], updatedAt: at(1) },
    { _id: '2', lowId: 'blocker', highId: 'me', state: 'accepted', blockedBy: ['blocker'], mutedBy: [], updatedAt: at(2) },
    { _id: '3', lowId: 'me', highId: 'muted', state: 'accepted', requestedBy: 'me', blockedBy: [], mutedBy: ['me'], acceptedAt: at(3), updatedAt: at(3) },
    { _id: '4', lowId: 'me', highId: 'mutesme', state: 'accepted', requestedBy: 'mutesme', blockedBy: [], mutedBy: ['mutesme'], acceptedAt: at(4), updatedAt: at(4) },
    { _id: '5', lowId: 'asks', highId: 'me', state: 'pending', requestedBy: 'asks', blockedBy: [], mutedBy: [], updatedAt: at(5) },
    { _id: '6', lowId: 'asked', highId: 'me', state: 'pending', requestedBy: 'me', blockedBy: [], mutedBy: [], updatedAt: at(6) },
    { _id: '7', lowId: 'asksblocked', highId: 'me', state: 'pending', requestedBy: 'asksblocked', blockedBy: ['me'], mutedBy: [], updatedAt: at(7) },
    { _id: '8', lowId: 'asks2', highId: 'me', state: 'pending', requestedBy: 'asks2', blockedBy: [], mutedBy: [], updatedAt: at(8) },
  ];
  const find = jest.fn(() => ({ batchSize: () => ({ lean: async () => rows }) }));
  const graph = new SocialGraphService({ find } as never);

  it('hides authors blocked in either direction and those the viewer muted, never those who muted the viewer (spec 018)', async () => {
    expect(await graph.blockedUserIds('me')).toEqual(['blocked', 'blocker', 'asksblocked']);
    expect(await graph.hiddenAuthorIds('me')).toEqual(['blocked', 'blocker', 'muted', 'asksblocked']);
    expect(find).toHaveBeenCalledWith({ $or: [{ lowId: 'me' }, { highId: 'me' }] });
  });

  it('knows friends, incoming requests newest first, and one person’s connection', async () => {
    expect(await graph.wallAuthorIds('me')).toEqual(['mutesme']);
    expect(await graph.friendCount('me')).toBe(2);
    expect((await graph.incoming('me')).map((row) => row.lowId)).toEqual(['asks2', 'asks']);
    const some = await graph.betweenMany('me', ['asks', 'nobody', 'me', 'blocked']);
    expect([...some.keys()].sort()).toEqual(['asks', 'blocked']);
  });

  it('tells the bell of requests and acceptances in its window only', async () => {
    const all = await graph.activity('me', at(0), undefined, 10);
    expect(all.map((event) => [event.kind, event.otherId])).toEqual([['incoming', 'asks2'], ['incoming', 'asks'], ['accepted', 'muted']]);
    expect((await graph.activity('me', at(6), undefined, 10)).map((event) => event.otherId)).toEqual(['asks2']);
    expect((await graph.activity('me', at(0), at(8), 10)).map((event) => event.otherId)).toEqual(['asks', 'muted']);
  });

  it('reads them once for a whole GET request', async () => {
    find.mockClear();
    await withRequestMemo(async () => {
      await Promise.all([graph.blockedUserIds('me'), graph.wallAuthorIds('me'), graph.friendCount('me'), graph.incoming('me')]);
    });
    expect(find).toHaveBeenCalledTimes(1);
  });
});
