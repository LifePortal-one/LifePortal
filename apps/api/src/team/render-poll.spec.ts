import { TeamService } from './team.module';

const deploys = (status: string) => [
  { deploy: { id: 'dep-2', status, commit: { id: 'b'.repeat(40), message: 'LP-2: second' } } },
  { deploy: { id: 'dep-1', status: 'deactivated', commit: { id: 'a'.repeat(40), message: 'LP-1: first' } } },
];

function fixture(disableSchedules = false) {
  const bulkWrite = jest.fn(async () => ({}));
  const settings = {
    findOne: jest.fn(() => ({ lean: async () => ({ renderKey: 'sealed', renderServiceId: 'srv-1' }) })),
    updateOne: jest.fn(async () => ({})),
  };
  const none = {} as never;
  const service = new TeamService(none, none, none, none, { bulkWrite } as never, settings as never, none, { disableSchedules } as never, none);
  jest.spyOn(service as never as { open(value: string): string }, 'open').mockReturnValue('key');
  return { service, bulkWrite, settings };
}

describe('asking Render about deploys (LP-379)', () => {
  const fetched = jest.spyOn(globalThis, 'fetch');
  const answer = (status: string) => fetched.mockImplementation(async () => new Response(JSON.stringify(deploys(status)), { status: 200 }));
  beforeEach(() => fetched.mockReset());
  afterAll(() => fetched.mockRestore());

  it('saves what changed since the last look, in one write, and nothing when nothing did', async () => {
    const f = fixture();
    answer('build_in_progress');
    await f.service.pollRender();
    await f.service.pollRender();
    expect(f.bulkWrite).toHaveBeenCalledTimes(1);
    expect((f.bulkWrite.mock.calls as unknown as [unknown[]][])[0][0]).toHaveLength(2);
    answer('live');
    await f.service.pollRender();
    expect(f.bulkWrite).toHaveBeenCalledTimes(2);
    expect((f.bulkWrite.mock.calls as unknown as [unknown[]][])[1][0]).toEqual([
      { updateOne: expect.objectContaining({ filter: { sha: 'b'.repeat(40) }, update: expect.objectContaining({ $set: expect.objectContaining({ api: 'live' }) }) }) },
    ]);
  });

  it('keeps trying a save that failed', async () => {
    const f = fixture();
    answer('live');
    f.bulkWrite.mockRejectedValueOnce(new Error('no database'));
    await f.service.pollRender();
    await f.service.pollRender();
    expect(f.bulkWrite).toHaveBeenCalledTimes(2);
  });

  it('asks nothing where schedules are switched off', async () => {
    const f = fixture(true);
    await f.service.pollRender();
    expect(fetched).not.toHaveBeenCalled();
    expect(f.settings.findOne).not.toHaveBeenCalled();
  });
});
