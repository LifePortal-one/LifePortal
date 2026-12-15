/**
 * LP-457: the wishlist through the real API and Mongo. Who sees which wish, reservations visible
 * and anonymous (and their lapse), one reservation at a time, posts carrying a wish, and the link
 * reader refusing the server's own network.
 */
import { randomUUID } from 'node:crypto';
import type { OwnWishlist, PersonWishlist, ReservedByMe, SocialProfile, WishView } from '@life-portal/shared-types';
import { startApi, type Account, type TestApi } from './harness';

let api: TestApi;
beforeAll(async () => {
  api = await startApi();
});
afterAll(() => api?.close());

const today = new Date().toISOString().slice(0, 10);
const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

async function friends(a: Account, b: Account) {
  await api.call(a, 'GET', '/social/me');
  await api.call(b, 'GET', '/social/me');
  await api.call(a, 'PUT', `/social/connections/${b.id}`, { action: 'request' });
  expect((await api.call(b, 'PUT', `/social/connections/${a.id}`, { action: 'accept' })).status).toBe(200);
}
async function wish(owner: Account, body: Record<string, unknown>): Promise<WishView> {
  const made = await api.call<WishView>(owner, 'POST', `/wishlist?today=${today}`, body);
  expect(made.status).toBe(201);
  return made.body;
}
const listOf = async (viewer: Account, owner: Account) => api.call<PersonWishlist>(viewer, 'GET', `/wishlist/people/${owner.id}?today=${today}`);
const titles = async (viewer: Account, owner: Account) => (await listOf(viewer, owner)).body.wishes.map((w) => w.title).sort();

describe('who sees a wish', () => {
  it("follows the list's audience unless a wish has its own, and never shows a private one", async () => {
    const ana = await api.account('ana');
    const beka = await api.account('beka');
    const stranger = await api.account('dato');
    await friends(ana, beka);
    await wish(ana, { title: 'Follows the list' });
    await wish(ana, { title: 'For everyone', audience: 'public' });
    await wish(ana, { title: 'Only me', audience: 'private' });

    // The list is private until said otherwise.
    expect(await titles(beka, ana)).toEqual(['For everyone']);
    expect((await api.call(ana, 'PUT', '/portal', { moduleVisibility: { wishlist: 'friends' } })).status).toBe(200);
    expect(await titles(beka, ana)).toEqual(['Follows the list', 'For everyone']);
    expect(await titles(stranger, ana)).toEqual(['For everyone']);

    // The owner's own list says who sees each.
    const own = await api.call<OwnWishlist>(ana, 'GET', `/wishlist?today=${today}`);
    expect(own.body.audience).toBe('friends');
    expect(Object.fromEntries(own.body.wishes.map((w) => [w.title, w.effectiveAudience]))).toEqual({
      'Follows the list': 'friends',
      'For everyone': 'public',
      'Only me': 'private',
    });
    // Nobody else learns a wish's audience, or a private wish's existence.
    expect(JSON.stringify((await listOf(beka, ana)).body)).not.toContain('Only me');
    expect(JSON.stringify((await listOf(beka, ana)).body)).not.toContain('effectiveAudience');

    // A block hides the whole list, both ways.
    expect((await api.call(stranger, 'PUT', `/social/connections/${ana.id}`, { action: 'block' })).status).toBe(200);
    expect((await listOf(stranger, ana)).status).toBe(404);
  });

  it("shows the list on a friend's portal, counting only what they may see", async () => {
    const ana = await api.account('ana');
    const beka = await api.account('beka');
    await friends(ana, beka);
    await api.call(ana, 'PUT', '/portal', { moduleVisibility: { wishlist: 'friends' } });
    await wish(ana, { title: 'Shown' });
    await wish(ana, { title: 'Hidden', audience: 'private' });
    const profile = await api.call<SocialProfile>(beka, 'GET', `/social/profiles/${ana.id}?today=${today}`);
    const widget = profile.body.widgets?.find((w) => w.module === 'wishlist');
    expect(widget?.stats.find((s) => s.label === 'Wishes')?.value).toBe('1');
    expect(widget?.card).toBeUndefined();
  });
});

describe('reserving', () => {
  it('names a visible reserver to everyone, the wisher included, and lets only one person hold it', async () => {
    const ana = await api.account('ana');
    const beka = await api.account('beka');
    const gio = await api.account('gio');
    await friends(ana, beka);
    await friends(ana, gio);
    await api.call(ana, 'PUT', '/portal', { moduleVisibility: { wishlist: 'friends' } });
    const book = await wish(ana, { title: 'A book', priceCents: 3500, currency: 'GEL' });

    expect((await api.call(ana, 'PUT', `/wishlist/wishes/${book.id}/reservation?today=${today}`, { mode: 'visible' })).status).toBe(400);
    const taken = await api.call<WishView>(beka, 'PUT', `/wishlist/wishes/${book.id}/reservation?today=${today}`, { mode: 'visible' });
    expect(taken.status).toBe(200);
    expect(taken.body).toMatchObject({ state: 'reserved', reservation: { mode: 'visible', mine: true } });
    expect((await api.call(gio, 'PUT', `/wishlist/wishes/${book.id}/reservation?today=${today}`, { mode: 'visible' })).status).toBe(409);

    const seenByAna = (await api.call<OwnWishlist>(ana, 'GET', `/wishlist?today=${today}`)).body.wishes[0];
    expect(seenByAna.reservation?.by?.userId).toBe(beka.id);
    const seenByGio = (await listOf(gio, ana)).body.wishes[0];
    expect(seenByGio.reservation?.by?.userId).toBe(beka.id);
    expect(seenByGio.canReserve).toBeUndefined();

    // Given: it moves to received, and stays Beka's in "gifts you are giving".
    expect((await api.call(beka, 'POST', `/wishlist/wishes/${book.id}/given?today=${today}`, {})).status).toBe(201);
    expect((await listOf(gio, ana)).body.wishes[0].state).toBe('gifted');
    const giving = await api.call<ReservedByMe>(beka, 'GET', `/wishlist/reserved?today=${today}`);
    expect(giving.body.wishes.map((w) => [w.title, w.state, w.owner.userId])).toEqual([['A book', 'gifted', ana.id]]);
  });

  it('names nobody for an anonymous reservation, and frees it after the end of its day', async () => {
    const ana = await api.account('ana');
    const beka = await api.account('beka');
    const gio = await api.account('gio');
    await friends(ana, beka);
    await friends(ana, gio);
    await api.call(ana, 'PUT', '/portal', { moduleVisibility: { wishlist: 'friends' } });
    const scarf = await wish(ana, { title: 'A scarf' });

    // An anonymous reservation needs a day.
    expect((await api.call(beka, 'PUT', `/wishlist/wishes/${scarf.id}/reservation?today=${today}`, { mode: 'anonymous' })).status).toBe(422);
    const taken = await api.call<WishView>(beka, 'PUT', `/wishlist/wishes/${scarf.id}/reservation?today=${today}`, { mode: 'anonymous', giftBy: today });
    expect(taken.body.reservation).toMatchObject({ mode: 'anonymous', mine: true, giftBy: today });

    const own = (await api.call<OwnWishlist>(ana, 'GET', `/wishlist?today=${today}`)).body;
    expect(own.wishes[0]).toMatchObject({ state: 'reserved', reservation: { mode: 'anonymous' } });
    expect(JSON.stringify(own)).not.toContain(beka.id);
    expect(JSON.stringify((await listOf(gio, ana)).body)).not.toContain(beka.id);
    // Still held on its day…
    expect((await api.call(gio, 'PUT', `/wishlist/wishes/${scarf.id}/reservation?today=${today}`, { mode: 'visible' })).status).toBe(409);

    // …and free once that day is over, unless it was marked given. Nothing was written for it.
    await api.db.collection('wishes').updateOne({ title: 'A scarf' }, { $set: { 'reservation.giftBy': addDays(today, -1) } });
    expect((await listOf(gio, ana)).body.wishes[0]).toMatchObject({ state: 'open', canReserve: true });
    expect((await api.call(beka, 'POST', `/wishlist/wishes/${scarf.id}/given?today=${today}`, {})).status).toBe(404);
    expect((await api.call(gio, 'PUT', `/wishlist/wishes/${scarf.id}/reservation?today=${today}`, { mode: 'visible' })).status).toBe(200);
    // A day far from the server's is not believed.
    expect((await api.call(beka, 'PUT', `/wishlist/wishes/${scarf.id}/reservation?today=${addDays(today, 30)}`, { mode: 'visible' })).status).toBe(409);
  });

  it('credits the reserver when the wisher marks it received', async () => {
    const ana = await api.account('ana');
    const beka = await api.account('beka');
    await friends(ana, beka);
    const lamp = await wish(ana, { title: 'A lamp', audience: 'friends' });
    await api.call(beka, 'PUT', `/wishlist/wishes/${lamp.id}/reservation?today=${today}`, { mode: 'visible' });
    const received = await api.call<WishView>(ana, 'PUT', `/wishlist/${lamp.id}/received?today=${today}`, { received: true });
    expect(received.body).toMatchObject({ state: 'gifted', receivedAt: today, reservation: { giftedAt: today } });

  });
});

describe('posts and links', () => {
  it('lets a post carry only your own wish, and shows it to each reader by its own audience', async () => {
    const ana = await api.account('ana');
    const beka = await api.account('beka');
    await friends(ana, beka);
    const secret = await wish(ana, { title: 'Secret', audience: 'private' });
    const post = { requestId: randomUUID(), title: '', caption: '', audience: 'friends', wishId: secret.id };
    expect((await api.call(beka, 'POST', '/posts', { ...post, requestId: randomUUID() })).status).toBe(400);
    const made = await api.call<{ id: string; wishId?: string }>(ana, 'POST', '/posts', post);
    expect(made.status).toBe(201);
    expect(made.body.wishId).toBe(secret.id);
    // The post is Beka's to read; the private wish inside it is not.
    expect((await api.call(beka, 'GET', `/wishlist/wishes/${secret.id}?today=${today}`)).status).toBe(404);
    await api.call(ana, 'PATCH', `/wishlist/${secret.id}`, { audience: 'friends' });
    expect((await api.call(beka, 'GET', `/wishlist/wishes/${secret.id}?today=${today}`)).status).toBe(200);
  });

  it("refuses to read the server's own network", async () => {
    const ana = await api.account('ana');
    for (const url of ['http://127.0.0.1:3333/api/health', 'http://localhost/', 'http://169.254.169.254/latest/meta-data', 'file:///etc/passwd', 'http://[::1]/'])
      expect((await api.call(ana, 'POST', '/wishlist/link', { url })).status).toBe(422);
  });
});
