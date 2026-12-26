/** LP-529: scans are counted as found or not, with the codes we lack, and nothing says who scanned. */
import type { ScanReport } from '@life-portal/shared-types';
import { CONFIG } from '../apps/api/src/config/configuration';
import { OpenFoodFactsProvider } from '../apps/api/src/nutrition/openfoodfacts.provider';
import { startApi, type Account, type TestApi } from './harness';

let api: TestApi;
beforeAll(async () => {
  api = await startApi();
});
afterAll(() => api?.close());

it('counts each packet once a person a day, lists what is missing and forgets it once found', async () => {
  const off = api.app.get(OpenFoodFactsProvider);
  const known = new Set(['036000291452']);
  let down = false;
  off.byBarcode = async (code: string) => {
    if (down) return { available: false, reason: 'down' };
    if (code === '012345678905') return { available: true, result: { code, name: 'No numbers', unit: 'g', attribution: 'x' } };
    return known.has(code) ? { available: true, result: { code, name: 'Tissue cake', unit: 'g', energyKcalPer100: 100, attribution: 'x' } } : { available: true };
  };
  const owner = await api.account('owner');
  const ana = await api.account('ana');
  api.app.get<{ developerUserId?: string }>(CONFIG).developerUserId = owner.id;
  const scan = (who: Account, code: string) => api.call(who, 'POST', '/nutrition/foods/scan', { code });
  const report = async (ready: (report: ScanReport) => boolean): Promise<ScanReport> => {
    for (let tries = 0; ; tries += 1) {
      const { body } = await api.call<ScanReport>(owner, 'GET', '/nutrition/scans/report');
      if (ready(body) || tries > 40) return body;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  };

  await scan(ana, '036000291452');
  await scan(ana, '042100005264');
  await scan(ana, '0042100005264'); // The same packet, read another way: not counted twice.
  await scan(owner, '042100005264');
  await scan(ana, '012345678905');
  await scan(ana, '7622202841606');
  await scan(ana, '2012345678903'); // A shop's own label.
  await scan(ana, '1234567'); // Not a barcode.
  down = true;
  await scan(ana, '049000028911');
  down = false;

  const first = await report((r) => r.markets.us.scans === 4 && r.markets.us.unanswered === 1 && r.misses.length === 3 && r.markets.store.scans === 1);
  expect(first.markets).toEqual({
    us: { scans: 4, found: 1, unusable: 1, missing: 2, unanswered: 1 },
    other: { scans: 1, found: 0, unusable: 0, missing: 1, unanswered: 0 },
    store: { scans: 1, found: 0, unusable: 0, missing: 1, unanswered: 0 },
  });
  expect(first.misses[0]).toMatchObject({ code: '0042100005264', market: 'us', count: 2 });
  expect(first.misses.map((miss) => miss.code).sort()).toEqual(['0012345678905', '0042100005264', '7622202841606']);

  // Nothing kept says who.
  const kept = JSON.stringify([await api.db.collection('barcode_scans_daily').find().toArray(), await api.db.collection('barcode_misses').find().toArray()]);
  expect(kept).not.toContain(ana.id);
  expect(kept).not.toContain(owner.id);

  known.add('042100005264');
  await scan(ana, '042100005264');
  expect((await report((r) => r.misses.length === 2)).misses.map((miss) => miss.code)).not.toContain('0042100005264');
  expect((await api.call(ana, 'GET', '/nutrition/scans/report')).status).toBe(403);
});
