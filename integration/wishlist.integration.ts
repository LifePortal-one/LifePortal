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

// ------------------------------------------------------------------------------- LP-468

const reserve = (who: Account, id: string, body: Record<string, unknown>) => api.call<WishView>(who, 'PUT', `/wishlist/wishes/${id}/reservation?today=${today}`, body);
const ownList = async (owner: Account) => (await api.call<OwnWishlist>(owner, 'GET', `/wishlist?today=${today}`)).body;
const seen = async (viewer: Account, id: string) => (await api.call<WishView>(viewer, 'GET', `/wishlist/wishes/${id}?today=${today}`)).body;

async function circle() {
  const ana = await api.account('ana');
  const beka = await api.account('beka');
  const gio = await api.account('gio');
  await friends(ana, beka);
  await friends(ana, gio);
  await api.call(ana, 'PUT', '/portal', { moduleVisibility: { wishlist: 'friends' } });
  return { ana, beka, gio };
}

describe('LP-468: a giver cannot vanish at the last moment', () => {
  it('never moves a day, and lets a dated reservation go only until two days before it', async () => {
    const { ana, beka } = await circle();
    const soon = await wish(ana, { title: 'Soon' });
    expect((await reserve(beka, soon.id, { mode: 'anonymous', giftBy: addDays(today, 1) })).body.reservation?.canLetGo).toBeUndefined();
    // The same person cannot re-reserve to change the day…
    expect((await reserve(beka, soon.id, { mode: 'anonymous', giftBy: addDays(today, 9) })).status).toBe(409);
    // …nor let it go the day before; giving it is still open.
    expect((await api.call(beka, 'DELETE', `/wishlist/wishes/${soon.id}/reservation?today=${today}`)).status).toBe(409);
    expect((await api.call(beka, 'POST', `/wishlist/wishes/${soon.id}/given?today=${today}`, {})).status).toBe(201);

    const later = await wish(ana, { title: 'Later' });
    expect((await reserve(beka, later.id, { mode: 'anonymous', giftBy: addDays(today, 5) })).body.reservation?.canLetGo).toBe(true);
    expect((await api.call(beka, 'DELETE', `/wishlist/wishes/${later.id}/reservation?today=${today}`)).status).toBe(200);
    // Taking it back to push the day later is refused: in their own name, without a day, only.
    expect((await seen(beka, later.id)).onlyVisible).toBe(true);
    expect((await reserve(beka, later.id, { mode: 'anonymous', giftBy: addDays(today, 20) })).status).toBe(422);
    expect((await reserve(beka, later.id, { mode: 'visible', giftBy: addDays(today, 20) })).status).toBe(422);
    expect((await reserve(beka, later.id, { mode: 'visible' })).status).toBe(200);
  });

  it('shows the wisher alone who let the day pass, and who gave it once the day is over', async () => {
    const { ana, beka, gio } = await circle();
    const kettle = await wish(ana, { title: 'Kettle' });
    await reserve(beka, kettle.id, { mode: 'anonymous', giftBy: addDays(today, 4) });
    // The wisher sees the day, never who picked it; other friends see neither.
    const held = (await ownList(ana)).wishes.find((w) => w.title === 'Kettle')!;
    expect(held.reservation).toMatchObject({ mode: 'anonymous', giftBy: addDays(today, 4) });
    expect(JSON.stringify(held)).not.toContain(beka.id);
    expect((await seen(gio, kettle.id)).reservation?.giftBy).toBeUndefined();
    await api.db.collection('wishes').updateOne({ title: 'Kettle' }, { $set: { 'reservation.giftBy': addDays(today, -1) } });
    const lapsed = (await ownList(ana)).wishes.find((w) => w.title === 'Kettle')!;
    expect(lapsed.state).toBe('open');
    expect(lapsed.lapses?.[0]).toMatchObject({ giftBy: addDays(today, -1), by: [{ userId: beka.id }] });
    expect(JSON.stringify((await listOf(gio, ana)).body)).not.toContain(beka.id);
    // Someone else taking it keeps the record for the wisher.
    expect((await reserve(gio, kettle.id, { mode: 'visible' })).status).toBe(200);
    expect((await ownList(ana)).wishes.find((w) => w.title === 'Kettle')!.lapses?.[0].by[0].userId).toBe(beka.id);
    expect(JSON.stringify(await seen(gio, kettle.id))).not.toContain(beka.id);

    const mug = await wish(ana, { title: 'Mug' });
    await reserve(beka, mug.id, { mode: 'anonymous', giftBy: addDays(today, 6) });
    await api.call(beka, 'POST', `/wishlist/wishes/${mug.id}/given?today=${today}`, {});
    expect(JSON.stringify((await ownList(ana)).wishes.find((w) => w.title === 'Mug'))).not.toContain(beka.id);
    const received = await api.call<WishView>(ana, 'PUT', `/wishlist/${mug.id}/received?today=${today}`, { received: true });
    expect(received.body.reservation).toMatchObject({ revealed: 'given', by: { userId: beka.id } });
  });

  it('reminds the giver once on the last day to let go', async () => {
    const { ana, beka } = await circle();
    const lamp = await wish(ana, { title: 'Reminded lamp' });
    await reserve(beka, lamp.id, { mode: 'anonymous', giftBy: addDays(today, 2) });
    const { WishRemindersJob } = await import('../apps/api/src/wishlist/wishlist.module');
    const job = api.app.get(WishRemindersJob);
    expect(await job.run(today)).toBe(1);
    expect(await job.run(today)).toBe(0);
  });
});

describe('LP-468: ordering', () => {
  it("keeps the wisher's order and calls the first still wished for most wanted", async () => {
    const ana = await api.account('ana');
    await api.call(ana, 'GET', '/social/me');
    const a = await wish(ana, { title: 'First' });
    const b = await wish(ana, { title: 'Second' });
    const c = await wish(ana, { title: 'Third' });
    expect((await ownList(ana)).wishes.map((w) => w.title)).toEqual(['First', 'Second', 'Third']);
    expect((await api.call(ana, 'PUT', '/wishlist/order', { ids: [c.id, a.id, b.id] })).status).toBe(200);
    const list = (await ownList(ana)).wishes;
    expect(list.map((w) => w.title)).toEqual(['Third', 'First', 'Second']);
    expect(list.filter((w) => w.mostWanted).map((w) => w.title)).toEqual(['Third']);
  });
});

describe('LP-468: group gifts', () => {
  it('lets people chip in, hides who from the wisher, and hands the group on when people leave', async () => {
    const { ana, beka, gio } = await circle();
    const dato = await api.account('dato');
    await friends(ana, dato);
    await friends(beka, dato);
    const bike = await wish(ana, { title: 'A bike', priceCents: 90000, currency: 'GEL' });

    const started = await reserve(beka, bike.id, { mode: 'anonymous', giftBy: addDays(today, 10), group: true });
    expect(started.body.reservation?.group).toMatchObject({ size: 1, member: true, organiser: true, open: false });

    // Gio sees a group to ask to join, not who is in it; Ana sees neither.
    expect((await seen(gio, bike.id)).reservation?.group).toEqual({ size: 1, open: false, canJoin: true });
    expect(JSON.stringify(await seen(gio, bike.id))).not.toContain(beka.id);
    const forAna = (await ownList(ana)).wishes.find((w) => w.title === 'A bike')!;
    expect(forAna.reservation?.group).toBeUndefined();
    expect(JSON.stringify(forAna)).not.toContain(beka.id);

    // Asking, then being let in.
    expect((await api.call<WishView>(gio, 'POST', `/wishlist/wishes/${bike.id}/group/join?today=${today}`, {})).body.reservation?.group?.requested).toBe(true);
    expect((await seen(beka, bike.id)).reservation?.group?.requests?.map((p) => p.userId)).toEqual([gio.id]);
    expect((await api.call(beka, 'PUT', `/wishlist/wishes/${bike.id}/group/requests/${gio.id}?today=${today}`, { approve: true })).status).toBe(200);
    expect((await seen(gio, bike.id)).reservation?.group?.members?.map((m) => m.userId)).toEqual([beka.id, gio.id]);
    await api.call(gio, 'PUT', `/wishlist/wishes/${bike.id}/group/pledge?today=${today}`, { cents: 30000 });
    expect((await seen(beka, bike.id)).reservation?.group?.pledgedCents).toBe(30000);

    // Someone in a block with a member neither sees the group nor joins it.
    await api.call(dato, 'PUT', `/social/connections/${gio.id}`, { action: 'block' });
    expect((await seen(dato, bike.id)).reservation?.group).toBeUndefined();
    expect((await api.call(dato, 'POST', `/wishlist/wishes/${bike.id}/group/join?today=${today}`, {})).status).toBe(404);
    expect((await api.call(beka, 'POST', `/wishlist/wishes/${bike.id}/group/invites?today=${today}`, { userId: dato.id })).status).toBe(422);

    // The chat follows the group: not friends with each other is fine, and Messages cannot change it.
    const chat = await api.call<{ conversationId: string }>(gio, 'POST', `/wishlist/wishes/${bike.id}/group/chat?today=${today}`, {});
    expect(chat.status).toBe(201);
    const members = async () => ((await api.db.collection('conversations').findOne({ giftWishId: bike.id })) as unknown as { memberIds: string[] } | null)?.memberIds;
    expect((await members())?.sort()).toEqual([beka.id, gio.id].sort());
    expect((await api.call(gio, 'DELETE', `/messages/groups/${chat.body.conversationId}/members/${gio.id}`)).status).toBe(403);

    // The organiser leaves: the next member organises; the last one out lets it go.
    expect((await api.call(beka, 'DELETE', `/wishlist/wishes/${bike.id}/group/members/me?today=${today}`)).status).toBe(200);
    expect((await seen(gio, bike.id)).reservation?.group).toMatchObject({ size: 1, organiser: true });
    expect(await members()).toEqual([gio.id]);
    expect((await api.call(gio, 'DELETE', `/wishlist/wishes/${bike.id}/group/members/me?today=${today}`)).status).toBe(200);
    expect((await seen(dato, bike.id)).state).toBe('open');
    expect(await members()).toBeUndefined();
  });
});
