/**
 * Spec 050: the world food catalogue through the real API and Mongo. Open Food Facts is stubbed:
 * what a search or a scan returns is kept, so the next person finds it without asking again;
 * adding one makes the person's own food once; the stats and the USDA import are the developer's.
 */
import type { BarcodeLookupResponse, FoodLookupResponse, FoodLookupResult, FoodWithUsage, WorldFoodStats } from '@life-portal/shared-types';
import { CONFIG } from '../apps/api/src/config/configuration';
import { MediaService } from '../apps/api/src/media/media.service';
import { EVERYDAY_FOODS } from '../apps/api/src/nutrition/everyday-foods';
import { WorldFoodsService } from '../apps/api/src/nutrition/world-foods';
import { OpenFoodFactsProvider } from '../apps/api/src/nutrition/openfoodfacts.provider';
import { startApi, type TestApi } from './harness';

let api: TestApi;
beforeAll(async () => {
  api = await startApi();
});
afterAll(() => api?.close());

const product = (code: string, name: string, extra: Partial<FoodLookupResult> = {}): FoodLookupResult => ({
  code,
  name,
  brand: 'Sante',
  unit: 'g',
  servingSize: 40,
  energyKcalPer100: 380,
  proteinMgPer100: 12000,
  fatMgPer100: 8000,
  carbMgPer100: 60000,
  attribution: `Source: Open Food Facts (ODbL). https://world.openfoodfacts.org/product/${code}`,
  ...extra,
});

describe('the world food catalogue', () => {
  it('keeps what Open Food Facts returns, answers from it next time, and adds a food once', async () => {
    const off = api.app.get(OpenFoodFactsProvider);
    let searches = 0;
    let scans = 0;
    off.search = async () => {
      searches += 1;
      return { available: true, results: [product('5900617002846', 'Granola crunchy'), product('5900617000001', 'Granola no kcal', { energyKcalPer100: undefined })] };
    };
    off.byBarcode = async (code: string) => {
      scans += 1;
      return { available: true, result: product(code, 'Muesli fruit') };
    };

    const ana = await api.account('ana');
    const ben = await api.account('ben');
    const first = (await api.call<FoodLookupResponse>(ana, 'GET', '/nutrition/foods/lookup?q=granola')).body;
    expect(searches).toBe(1);
    // A product with no calorie figure is not kept, and nothing in it is an account.
    expect(first.results.map((row) => row.name)).toEqual(['Granola crunchy']);
    const worldId = first.results[0].worldId!;
    expect(worldId).toMatch(/^[0-9a-f]{24}$/);
    const row = await api.db.collection('world_foods').findOne({ ref: '5900617002846' });
    expect(row).toMatchObject({ source: 'off', barcode: '5900617002846', uses: 0 });
    expect(row).not.toHaveProperty('userId');

    // Another person finds it by the start of a word, from the catalogue.
    off.search = async () => {
      searches += 1;
      return { available: true, results: [] };
    };
    const second = (await api.call<FoodLookupResponse>(ben, 'GET', '/nutrition/foods/lookup?q=granol%20crun')).body;
    expect(second.results[0]).toMatchObject({ worldId, name: 'Granola crunchy', worldSource: 'off' });

    // Adding makes the person's own food, once.
    const added = await api.call<FoodWithUsage>(ana, 'POST', `/nutrition/foods/world/${worldId}`);
    expect(added.status).toBe(201);
    expect(added.body).toMatchObject({ userId: ana.id, name: 'Granola crunchy', source: 'openfoodfacts', sourceRef: '5900617002846', energyKcalPer100: 380, servingSize: 40 });
    expect(added.body.perServing.energyKcal).toBe(152);
    expect(added.body.attribution?.url).toContain('openfoodfacts.org');
    const again = await api.call<FoodWithUsage>(ana, 'POST', `/nutrition/foods/world/${worldId}`);
    expect(again.body.id).toBe(added.body.id);
    expect((await api.db.collection('world_foods').findOne({ ref: '5900617002846' }))?.['uses']).toBe(1);
    expect((await api.call(ana, 'POST', '/nutrition/foods/world/000000000000000000000000')).status).toBe(404);

    // A scan asks Open Food Facts once; the second scan is answered by the catalogue.
    const scanned = (await api.call<BarcodeLookupResponse>(ben, 'GET', '/nutrition/foods/lookup/barcode/4000000000017')).body;
    expect(scanned.result).toMatchObject({ name: 'Muesli fruit', worldId: expect.any(String) });
    await api.call(ana, 'GET', '/nutrition/foods/lookup/barcode/4000000000017');
    expect(scans).toBe(1);
    // The barcode import still works, through the catalogue.
    const imported = await api.call<FoodWithUsage>(ana, 'POST', '/nutrition/foods/import', { code: '4000000000017' });
    expect(imported.body).toMatchObject({ name: 'Muesli fruit', barcode: '4000000000017' });
  });

  it('keeps a product photo once, shows only our signed copy, and gives the added food its own', async () => {
    const off = api.app.get(OpenFoodFactsProvider);
    const media = api.app.get(MediaService);
    const fetched: string[] = [];
    media.storeWorldFoodPhoto = async (worldId: string, url: string) => {
      fetched.push(url);
      return { key: `world-foods/${worldId}.jpg`, width: 200, height: 260 };
    };
    media.signKey = async (key: string) => `https://signed.test/${key}`;
    media.copyStored = async (_from: string, prefix: string) => `${prefix}copy.jpg`;
    off.search = async () => ({
      available: true,
      results: [product('7622210449283', 'Photo biscuits', { imageUrl: 'https://images.openfoodfacts.org/images/products/762/221/044/9283/front_en.small.jpg' })],
    });

    const ana = await api.account('photo');
    const found = (await api.call<FoodLookupResponse>(ana, 'GET', '/nutrition/foods/lookup?q=photo%20biscuits')).body.results[0];
    expect(found.imageUrl).toMatch(/^https:\/\/signed\.test\/world-foods\//);
    expect(JSON.stringify(found)).not.toContain('openfoodfacts.org/images');
    // Asked once: the next search reads the kept copy.
    await api.call(ana, 'GET', '/nutrition/foods/lookup?q=photo%20biscuits');
    expect(fetched).toHaveLength(1);

    const added = (await api.call<FoodWithUsage>(ana, 'POST', `/nutrition/foods/world/${found.worldId}`)).body;
    expect(added.image?.url).toMatch(new RegExp(`^https://signed\\.test/foods/${ana.id}/`));
  });

  it('shows the catalogue and starts the USDA import for the developer only', async () => {
    const owner = await api.account('owner');
    const stranger = await api.account('stranger');
    api.app.get<{ developerUserId?: string }>(CONFIG).developerUserId = owner.id;
    expect((await api.call(stranger, 'GET', '/nutrition/world/stats')).status).toBe(403);
    expect((await api.call(stranger, 'POST', '/nutrition/world/usda')).status).toBe(403);
    const stats = (await api.call<WorldFoodStats>(owner, 'GET', '/nutrition/world/stats')).body;
    expect(stats.bySource.off).toBeGreaterThanOrEqual(2);
    expect(stats.used).toBeGreaterThanOrEqual(1);
    expect(stats.usda).toMatchObject({ status: 'idle', keySet: false });
  });

  it('finds every word with its synonyms, puts basic foods first and leaves out what cannot be right (LP-261)', async () => {
    const off = api.app.get(OpenFoodFactsProvider);
    off.search = async () => ({
      available: true,
      results: [
        product('1000000000001', 'Pure Fruit Puree', { brand: 'Pei' }),
        product('1000000000002', 'Potato purée', { brand: 'xx:galicia', energyKcalPer100: 83, proteinMgPer100: 2000, carbMgPer100: 15000, fatMgPer100: 1500 }),
        product('1000000000003', 'Pure potato', { brand: undefined, energyKcalPer100: 540, proteinMgPer100: 2000, carbMgPer100: 15000, fatMgPer100: 0 }),
      ],
    });
    await api.db.collection('world_foods').insertOne({
      source: 'usda',
      ref: '170030',
      name: 'Potatoes, mashed, home-prepared, whole milk added',
      unit: 'g',
      energyKcalPer100: 83,
      proteinMgPer100: 1900,
      carbMgPer100: 17600,
      fatMgPer100: 600,
      attribution: 'Source: USDA FoodData Central (public domain).',
      words: ['potatoes', 'mashed', 'home', 'prepared', 'whole', 'milk', 'added'],
      uses: 0,
    });
    const ana = await api.account('cy');
    const found = (await api.call<FoodLookupResponse>(ana, 'GET', '/nutrition/foods/lookup?q=puree%20potato')).body.results;
    expect(found.map((row) => [row.name, row.brand ?? null, row.verified ?? false])).toEqual([
      ['Mashed potatoes (home-prepared, whole milk added)', null, true],
      ['Potato purée', 'Galicia', false],
    ]);
  });

  it('lets the developer name, check and photograph a common food, and lists those still without a photo (LP-261)', async () => {
    const owner = await api.account('owner');
    api.app.get<{ developerUserId?: string }>(CONFIG).developerUserId = owner.id;
    const dan = await api.account('dan');
    const row = await api.db.collection('world_foods').findOne({ source: 'usda', ref: '170030' });
    const id = String(row?._id);
    expect((await api.call(dan, 'GET', '/nutrition/world/curate')).status).toBe(403);
    expect((await api.call(dan, 'PATCH', `/nutrition/world/${id}`, { name: 'Mash' })).status).toBe(403);
    const waiting = (await api.call<{ worldId: string; name: string }[]>(owner, 'GET', '/nutrition/world/curate')).body;
    expect(waiting.map((each) => each.worldId)).toContain(id);

    const media = api.app.get(MediaService);
    const fetched: string[] = [];
    media.storeWorldFoodPhoto = async (worldId: string, url: string) => {
      fetched.push(url);
      return { key: `world-foods/${worldId}.jpg`, width: 800, height: 600 };
    };
    expect((await api.call(owner, 'PATCH', `/nutrition/world/${id}`, { photoUrl: 'http://example.com/a.jpg' })).status).toBe(400);
    const curated = await api.call<FoodLookupResult>(owner, 'PATCH', `/nutrition/world/${id}`, { name: 'Mashed potatoes', photoUrl: 'https://images.example.com/mash.jpg', photoCredit: 'A. Cook, CC0' });
    expect(curated.status).toBe(200);
    expect(curated.body).toMatchObject({ name: 'Mashed potatoes', verified: true });
    expect(curated.body.attribution).toContain('Photo: A. Cook, CC0.');
    expect(fetched).toEqual(['https://images.example.com/mash.jpg']);
    // Found by its new name, and no longer waiting for a photo.
    const found = (await api.call<FoodLookupResponse>(dan, 'GET', '/nutrition/foods/lookup?q=mash')).body.results;
    expect(found[0]?.name).toBe('Mashed potatoes');
    expect((await api.call<{ worldId: string }[]>(owner, 'GET', '/nutrition/world/curate')).body.map((each) => each.worldId)).not.toContain(id);
    // Added to someone's foods under the name people say.
    const food = (await api.call<FoodWithUsage>(dan, 'POST', `/nutrition/foods/world/${id}`)).body;
    expect(food.name).toBe('Mashed potatoes');
  });

  it('names, checks and photographs the everyday foods among the imported basic foods (LP-261)', async () => {
    const owner = await api.account('eve');
    api.app.get<{ developerUserId?: string }>(CONFIG).developerUserId = owner.id;
    // The import is finished, so the button does not ask USDA for anything.
    await api.db.collection('world_food_imports').updateOne({ key: 'usda' }, { $set: { status: 'done', page: 40, imported: 7800 } }, { upsert: true });
    const usda = (ref: string, name: string) => ({
      source: 'usda', ref, name, unit: 'g', energyKcalPer100: 89, proteinMgPer100: 1100, carbMgPer100: 22800, fatMgPer100: 300,
      attribution: 'Source: USDA FoodData Central (public domain).', words: name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean), uses: 0,
    });
    await api.db.collection('world_foods').insertMany([usda('173944', 'Bananas, raw'), usda('173945', 'Bananas, dehydrated, or banana powder'), usda('173424', 'Egg, whole, cooked, hard-boiled')]);
    const fetched: string[] = [];
    const shipped: number[] = [];
    const media = api.app.get(MediaService);
    media.storeWorldFoodPhoto = async (worldId: string, url: string) => {
      fetched.push(url);
      return { key: `world-foods/${worldId}.jpg`, width: 960, height: 640 };
    };
    media.storeWorldFoodPhotoBytes = async (worldId: string, bytes: Uint8Array) => {
      shipped.push(bytes.length);
      return { key: `world-foods/${worldId}.jpg`, width: 640, height: 480 };
    };
    api.app.get(WorldFoodsService).everydayPause = 0;
    const ana = await api.account('fay');
    expect((await api.call(ana, 'POST', '/nutrition/world/everyday')).status).toBe(403);
    expect((await api.call(owner, 'POST', '/nutrition/world/everyday')).status).toBe(201);
    let stats = (await api.call<WorldFoodStats>(owner, 'GET', '/nutrition/world/stats')).body;
    for (let tries = 0; stats.everyday.status === 'running' && tries < 100; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      stats = (await api.call<WorldFoodStats>(owner, 'GET', '/nutrition/world/stats')).body;
    }
    const banana = EVERYDAY_FOODS.find((food) => food.key === 'banana')!;
    expect(stats.everyday).toMatchObject({ total: EVERYDAY_FOODS.length, named: 2, status: 'paused' });
    expect(stats.everyday.missing).toContain('apple');
    expect(stats.everyday.missing).not.toContain('banana');

    const row = await api.db.collection('world_foods').findOne({ ref: '173944' });
    expect(row).toMatchObject({ curatedName: 'Banana', checked: true });
    // The shipped copy, not a fetch from Wikimedia.
    expect(banana.photo).toBeDefined();
    expect(fetched).not.toContain(banana.photo!.url);
    expect(shipped.length).toBeGreaterThan(0);
    expect(row?.['photoCredit']).toBe(banana.photo!.credit);
    expect(row?.['image']).toBeDefined();
    // The plain name wins the search, ahead of the dried powder.
    const found = (await api.call<FoodLookupResponse>(ana, 'GET', '/nutrition/foods/lookup?q=banana')).body.results;
    expect(found[0]).toMatchObject({ name: 'Banana', verified: true });
  });

  it('never writes the everyday list over a correction, and stops by itself (LP-370)', async () => {
    const owner = await api.account('hal');
    api.app.get<{ developerUserId?: string }>(CONFIG).developerUserId = owner.id;
    const world = api.app.get(WorldFoodsService);
    const foods = api.db.collection('world_foods');
    const state = () => api.db.collection('world_food_imports').findOne({ key: 'everyday' });
    const config = api.app.get<{ disableSchedules: boolean }>(CONFIG);
    const schedules = config.disableSchedules;
    config.disableSchedules = false;
    let runs = 0;
    const apply = world.applyEveryday.bind(world);
    let last: Promise<void> = Promise.resolve();
    world.applyEveryday = (retry?: boolean) => {
      runs += 1;
      last = apply(retry);
      return last;
    };
    const hour = async () => {
      await world.resumeUsda();
      await last;
    };
    const media = api.app.get(MediaService);
    try {
      const id = String((await foods.findOne({ ref: '173944' }))?._id);
      const fixed = await api.call(owner, 'PATCH', `/nutrition/world/${id}`, { name: 'Banana, medium', checked: false, photoCredit: 'Our own photo' });
      expect(fixed.status).toBe(200);

      // Most of the list is not among these few rows: that alone is no reason to run every hour.
      await hour();
      expect(runs).toBe(0);

      // The button, or a new list after a deploy, applies the rest and leaves the correction alone.
      await api.db.collection('world_food_imports').updateOne({ key: 'everyday' }, { $unset: { list: 1 } });
      const egg = await foods.findOne({ ref: '173424' });
      await hour();
      expect(runs).toBe(1);
      expect(await foods.findOne({ ref: '173944' })).toMatchObject({ curatedName: 'Banana, medium', checked: false, photoCredit: 'Our own photo' });
      // Nothing to change, nothing written.
      expect((await foods.findOne({ ref: '173424' }))?.['updatedAt']).toEqual(egg?.['updatedAt']);
      await hour();
      expect(runs).toBe(1);

      // A photo that does not come is tried again by the hour, then left alone.
      await foods.updateOne({ ref: '173424' }, { $unset: { image: 1 } });
      const keep = { bytes: media.storeWorldFoodPhotoBytes, url: media.storeWorldFoodPhoto };
      media.storeWorldFoodPhotoBytes = async () => undefined;
      media.storeWorldFoodPhoto = async () => undefined;
      await world.applyEveryday();
      expect(await state()).toMatchObject({ waiting: ['boiled-egg'], tries: 0 });
      runs = 0;
      for (let each = 0; each < 30; each += 1) await hour();
      expect(runs).toBe(24);
      media.storeWorldFoodPhotoBytes = keep.bytes;
      media.storeWorldFoodPhoto = keep.url;
      await world.applyEveryday();
      expect(await state()).toMatchObject({ waiting: [], tries: 0 });

      // A run a restart cut short is finished in the next hour.
      await api.db.collection('world_food_imports').updateOne({ key: 'everyday' }, { $set: { status: 'running' } });
      await hour();
      expect((await state())?.['status']).toBe('paused');
    } finally {
      config.disableSchedules = schedules;
      world.applyEveryday = apply;
    }
  });

  it('finds the plain food among dozens that mention it (LP-261)', async () => {
    const row = (ref: string, name: string) => ({
      source: 'usda', ref, name, unit: 'g', energyKcalPer100: 70, proteinMgPer100: 1000, carbMgPer100: 15000, fatMgPer100: 500,
      attribution: 'Source: USDA FoodData Central (public domain).', words: name.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean), uses: 0,
    });
    await api.db.collection('world_foods').insertMany([
      ...Array.from({ length: 60 }, (_, index) => row(`kiwi-${index}`, `Babyfood, kiwi dessert ${index}, strained`)),
      row('kiwi-plain', 'Kiwifruit, green, raw'),
      row('kiwi-chips', 'Snacks, kiwi chips'),
    ]);
    const gil = await api.account('gil');
    const found = (await api.call<FoodLookupResponse>(gil, 'GET', '/nutrition/foods/lookup?q=kiwi')).body.results;
    expect(found[0]?.name).toBe('Kiwifruit (green, raw)');
  });
});
