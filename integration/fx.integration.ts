/**
 * LP-371: the exchange-rate archive through the real services and Mongo, with the National Bank
 * stubbed. Like the real one, it answers a weekend with Friday's rate, marked as Friday's.
 */
import { FxRefreshJob, FxService } from '../apps/api/src/fx/fx.module';
import { NbgProvider } from '../apps/api/src/fx/nbg.provider';
import { CONFIG } from '../apps/api/src/config/configuration';
import { startApi, type TestApi } from './harness';

let api: TestApi;
let asked: (string | undefined)[] = [];
let down: string[] = [];
beforeAll(async () => {
  api = await startApi();
  api.app.get(NbgProvider).fetchRates = async (day?: string) => {
    asked.push(day);
    if (!day || down.includes(day)) return null;
    const date = new Date(`${day}T00:00:00Z`);
    while ([0, 6].includes(date.getUTCDay())) date.setUTCDate(date.getUTCDate() - 1);
    return { date: date.toISOString().slice(0, 10), rates: { USD: 2.5 + date.getUTCDate() / 100 } };
  };
});
afterAll(() => api?.close());
beforeEach(() => {
  asked = [];
  down = [];
});

describe('the exchange-rate archive', () => {
  // 2026-08-03 is a Monday; 08-15 and 08-16 are a weekend, and 08-16 is "today".
  const fill = () => api.app.get(FxService).backfill('2026-08-03', '2026-08-16', '2026-08-16');

  it('asks for each day once, and only for today and a failed day again', async () => {
    down = ['2026-08-05'];
    expect(await fill()).toEqual({ added: 9, failed: 1 });
    expect(asked).toHaveLength(14);

    asked = [];
    down = [];
    expect(await fill()).toEqual({ added: 1, failed: 0 });
    expect(asked).toEqual(['2026-08-05', '2026-08-16']);

    asked = [];
    expect(await fill()).toEqual({ added: 0, failed: 0 });
    expect(asked).toEqual(['2026-08-16']);

    const archive = await api.app.get(FxService).archive();
    expect(archive?.points).toHaveLength(10);
    expect(archive?.points.find((point) => point.date === '2026-08-07')?.until).toBe('2026-08-09');
    // Today's answer may still change, so it is not settled.
    expect(archive?.points.find((point) => point.date === '2026-08-14')?.until).toBe('2026-08-15');
  });

  it('files a rate published later for a day that was still open', async () => {
    asked = [];
    await api.app.get(FxService).backfill('2026-08-14', '2026-08-17', '2026-08-17');
    expect(asked).toEqual(['2026-08-16', '2026-08-17']);
    const archive = await api.app.get(FxService).archive();
    expect(archive?.points.at(-1)).toMatchObject({ date: '2026-08-17', rates: { USD: 2.67 } });
    expect(archive?.points.find((point) => point.date === '2026-08-14')?.until).toBe('2026-08-16');
  });

  it('never holds the start while the bank does not answer', async () => {
    const config = api.app.get<{ disableSchedules: boolean }>(CONFIG);
    const bank = api.app.get(NbgProvider);
    const answer = bank.fetchRates;
    const before = config.disableSchedules;
    config.disableSchedules = false;
    bank.fetchRates = () => new Promise(() => undefined);
    try {
      expect(api.app.get(FxRefreshJob).onModuleInit()).toBeUndefined();
    } finally {
      config.disableSchedules = before;
      bank.fetchRates = answer;
    }
  });
});
