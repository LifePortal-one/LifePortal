import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { APPLE_HEALTH_SOURCE, HealthService, NativeHealthUploadDto } from './health.service';

function fixture() {
  const connection = { _id: 'connectionA', userId: 'accountA', paired: true };
  const model = {
    findOne: jest.fn(() => ({ lean: async () => connection })),
    findOneAndUpdate: jest.fn(async () => connection),
    updateOne: jest.fn(async () => ({})),
    deleteOne: jest.fn(async () => ({})),
  };
  const days = { collection: { bulkWrite: jest.fn(async () => ({})) }, deleteMany: jest.fn(async () => ({})), find: jest.fn() };
  const service = new HealthService(model as never, days as never);
  return { service, model, days };
}

describe('HealthService (LP-132)', () => {
  it('stores each hour as one sample with a fixed id, so sending it again replaces it', async () => {
    const { service, model, days } = fixture();
    await service.storeHours('accountA', [
      { type: 'steps', start: '2026-12-03T08:00:00+04:00', end: '2026-12-03T09:00:00+04:00', value: 1200 },
      { type: 'activeEnergy', start: '2026-12-03T04:00:00Z', end: '2026-12-03T05:00:00Z', value: 85.5 },
    ]);
    // Connecting is implicit: the first upload pairs.
    expect(model.findOneAndUpdate).toHaveBeenCalledWith({ userId: 'accountA' }, { $set: { paired: true } }, { upsert: true, new: true });
    const [[{ updateOne: { update: pipeline } }]] = days.collection.bulkWrite.mock.calls[0] as unknown as [
      { updateOne: { update: { $set: { samples: { $concatArrays: [unknown, { $literal: unknown[] }] } } }[] } }[],
    ];
    expect(pipeline[0].$set.samples.$concatArrays[1].$literal).toEqual([
      { id: 'steps:2026-12-03T04:00:00.000Z', type: 'steps', source: APPLE_HEALTH_SOURCE, start: '2026-12-03T04:00:00.000Z', end: '2026-12-03T05:00:00.000Z', value: 1200 },
      { id: 'activeEnergy:2026-12-03T04:00:00.000Z', type: 'activeEnergy', source: APPLE_HEALTH_SOURCE, start: '2026-12-03T04:00:00.000Z', end: '2026-12-03T05:00:00.000Z', value: 85.5 },
    ]);
    expect(model.updateOne).toHaveBeenCalledWith({ _id: 'connectionA' }, { $set: expect.objectContaining({ lastSync: expect.any(String), lastReceivedCount: 2 }) });
  });

  it('refuses an hour in the future or ending before it starts', async () => {
    const { service } = fixture();
    const later = new Date(Date.now() + 3600_000).toISOString();
    await expect(service.storeHours('accountA', [{ type: 'steps', start: later, end: later, value: 1 }])).rejects.toThrow('not in the future');
    await expect(
      service.storeHours('accountA', [{ type: 'steps', start: '2026-12-03T05:00:00Z', end: '2026-12-03T04:00:00Z', value: 1 }]),
    ).rejects.toThrow();
  });

  it('accepts only hours of steps and active energy, and weights in grams', async () => {
    const ok = plainToInstance(NativeHealthUploadDto, {
      hours: [{ type: 'steps', start: '2026-12-03T04:00:00Z', end: '2026-12-03T05:00:00Z', value: 10 }],
      weights: [{ day: '2026-12-03', weightGrams: 81_500 }],
    });
    expect(await validate(ok)).toEqual([]);
    const bad = plainToInstance(NativeHealthUploadDto, {
      hours: [{ type: 'heartRate', start: 'yesterday', end: '2026-12-03T05:00:00Z', value: -1 }],
      weights: [{ day: '3 Dec', weightGrams: 81.5 }],
    });
    expect((await validate(bad)).length).toBeGreaterThan(0);
  });

  it('disconnecting deletes the connection and every imported sample', async () => {
    const { service, model, days } = fixture();
    await service.revoke('accountA');
    expect(model.deleteOne).toHaveBeenCalledWith({ userId: 'accountA' });
    expect(days.deleteMany).toHaveBeenCalledWith({ userId: 'accountA' });
  });
});
