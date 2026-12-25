/**
 * LP-528: USDA's US packaged foods through the real API and Mongo, the list served from here: it is
 * loaded once, carries on after a stop, drops what a newer list lacks, and a scan finds a packet
 * however its barcode was read, with the label's numbers and Open Food Facts' photo.
 */
import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { gzipSync } from 'node:zlib';
import type { BarcodeScanResponse, FoodLookupResponse, WorldFoodStats } from '@life-portal/shared-types';
import { CONFIG } from '../apps/api/src/config/configuration';
import { MediaService } from '../apps/api/src/media/media.service';
import { OpenFoodFactsProvider } from '../apps/api/src/nutrition/openfoodfacts.provider';
import { UsFoodsService } from '../apps/api/src/nutrition/us-foods';
import { startApi, type TestApi } from './harness';

let api: TestApi;
let server: Server;
let us: UsFoodsService;
let list: { date: string; count: number; foods: object[] };
let downloads = 0;

const cookies = { code: '0036000291452', fdcId: 11, name: 'Chocolate Chip Cookies', brand: "Baker's", unit: 'g', servingSize: 28, energyKcalPer100: 480, proteinMgPer100: 5000, fatMgPer100: 24000, carbMgPer100: 62000 };
const soda = { code: '0042100005264', fdcId: 12, name: 'Cola', unit: 'ml', servingSize: 355, energyKcalPer100: 42, proteinMgPer100: 0, fatMgPer100: 0, carbMgPer100: 10600 };
const wrong = { code: '0012345678905', fdcId: 13, name: 'Impossible', unit: 'g', energyKcalPer100: 4000 };

beforeAll(async () => {
  api = await startApi();
  us = api.app.get(UsFoodsService);
  server = createServer((request, response) => {
    if (request.url === '/manifest.json') {
      response.end(JSON.stringify({ date: list.date, count: list.count, file: `us-foods-${list.date}.ndjson.gz`, sha256: sha() }));
      return;
    }
    downloads += 1;
    response.end(packed());
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  us.release = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  us.pauseMs = 0;
});
afterAll(async () => {
  server?.closeAllConnections();
  await new Promise((resolve) => server?.close(resolve));
  await api?.close();
});

const packed = () => gzipSync(list.foods.map((food) => JSON.stringify(food)).join('\n') + '\n');
const sha = () => createHash('sha256').update(packed()).digest('hex');
const state = () => api.db.collection('world_food_imports').findOne({ key: 'usFoods' });

describe('US packaged foods', () => {
  it('loads the list, says so when it is short, and reads the file once', async () => {
    list = { date: '2026-04-01', count: 4, foods: [cookies, soda, wrong] };
    await us.load();
    expect(await state()).toMatchObject({ status: 'paused', imported: 0 });
    list.count = 3;
    await us.load();
    expect(await state()).toMatchObject({ status: 'done', imported: 3, list: `2026-04-01-${sha().slice(0, 8)}` });
    const before = downloads;
    await us.load();
    expect(downloads).toBe(before);
    const owner = await api.account('owner');
    api.app.get<{ developerUserId?: string }>(CONFIG).developerUserId = owner.id;
    expect((await api.call<WorldFoodStats>(owner, 'GET', '/nutrition/world/stats')).body.usFoods).toEqual({ status: 'done', foods: 3, date: '2026-04-01' });
  });

  it('finds a packet however its barcode is read, with the label’s numbers and a photo', async () => {
    const off = api.app.get(OpenFoodFactsProvider);
    const media = api.app.get(MediaService);
    const asked: string[] = [];
    off.byBarcode = async (code: string) => {
      asked.push(code);
      return { available: true, result: { code, name: 'Other name', unit: 'g', energyKcalPer100: 1, attribution: 'x', imageUrl: 'https://images.openfoodfacts.org/images/a.jpg' } };
    };
    media.storeWorldFoodPhoto = async (id: string) => ({ key: `world-foods/${id}.jpg`, width: 10, height: 10 });
    media.signKey = async (key: string) => `https://signed.test/${key}`;
    media.copyStored = async (_from: string, prefix: string) => `${prefix}copy.jpg`;

    const ana = await api.account('ana');
    const first = await api.call<BarcodeScanResponse>(ana, 'POST', '/nutrition/foods/scan', { code: '036000291452' });
    expect(first.body.food).toMatchObject({ name: 'Chocolate Chip Cookies', brand: "Baker's", energyKcalPer100: 480, servingSize: 28, source: 'usda', barcode: '0036000291452' });
    expect(first.body.food?.attribution?.label).toBe('USDA FoodData Central · Photo: Open Food Facts, CC BY-SA');
    expect(first.body.food?.image?.url).toContain('https://signed.test/');
    expect(first.body.result?.verified).toBeUndefined();
    const again = await api.call<BarcodeScanResponse>(ana, 'POST', '/nutrition/foods/scan', { code: '0036000291452' });
    expect(again.body.food?.id).toBe(first.body.food?.id);
    expect(asked).toEqual(['036000291452']);

    // The short code on a can is the long one.
    const can = await api.call<BarcodeScanResponse>(ana, 'POST', '/nutrition/foods/scan', { code: '04252614' });
    expect(can.body.food).toMatchObject({ name: 'Cola', unit: 'ml' });
    expect(asked.at(-1)).toBe('0042100005264');

    // Scanned once, it is found by name too.
    off.search = async () => ({ available: true, results: [] });
    const found = await api.call<FoodLookupResponse>(ana, 'GET', '/nutrition/foods/lookup?q=chip%20cookies');
    expect(found.body.results[0]).toMatchObject({ name: 'Chocolate Chip Cookies', worldSource: 'usdaBranded' });
  });

  it('leaves numbers that cannot be right to Open Food Facts, and still answers when it is down', async () => {
    const off = api.app.get(OpenFoodFactsProvider);
    const ben = await api.account('ben');
    off.byBarcode = async (code: string) => ({ available: true, result: { code, name: 'Right one', unit: 'g', energyKcalPer100: 100, attribution: 'x' } });
    expect((await api.call<BarcodeScanResponse>(ben, 'POST', '/nutrition/foods/scan', { code: '012345678905' })).body.food?.name).toBe('Right one');
    off.byBarcode = async () => ({ available: false, reason: 'down' });
    expect((await api.call<BarcodeScanResponse>(ben, 'POST', '/nutrition/foods/scan', { code: '7622202841606' })).body).toEqual({ available: false, reason: 'down' });
  });

  it('carries on where it stopped, follows a changed label, and drops what a newer list lacks', async () => {
    list = { date: '2026-10-01', count: 2, foods: [{ ...soda, name: 'Never written' }, { ...cookies, fdcId: 99, energyKcalPer100: 470 }] };
    await api.db.collection('world_food_imports').updateOne({ key: 'usFoods' }, { $set: { status: 'running', list: `2026-10-01-${sha().slice(0, 8)}`, imported: 1 } });
    await us.load();
    expect(await state()).toMatchObject({ status: 'done', imported: 2 });
    // The first line was already written before the stop, so it was skipped; here that row is the old one.
    expect((await api.db.collection('us_foods').find().toArray()).map((row) => row.name)).toEqual(['Chocolate Chip Cookies']);
    const cy = await api.account('cy');
    const scanned = await api.call<BarcodeScanResponse>(cy, 'POST', '/nutrition/foods/scan', { code: '036000291452' });
    expect(scanned.body.food?.energyKcalPer100).toBe(470);
    expect(scanned.body.food?.image?.url).toContain('https://signed.test/');
  });
});
