/** LP-626: groups of the names payments are for, through the real API and Mongo. */
import type { MoneySpending, SpendPayment, SpendProject } from '@life-portal/shared-types';
import { startApi, type TestApi } from './harness';

let api: TestApi;
beforeAll(async () => { api = await startApi(); });
afterAll(() => api?.close());

type Person = Awaited<ReturnType<TestApi['account']>>;
const q = 'today=2026-12-10';
const ok = async <T>(who: Person, method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> => {
  const answer = await api.call<T>(who, method, path, body);
  if (answer.status >= 300) throw new Error(`${method} ${path}: ${answer.status} ${JSON.stringify(answer.body)}`);
  return answer.body;
};

it('adds up a group, keeps each name apart, and lets them go when it is removed', async () => {
  const who = await api.account('names-one');
  const other = await api.account('names-two');
  await ok(who, 'PUT', '/settings', { displayCurrency: 'GEL' });
  const name = (body: object) => ok<SpendProject>(who, 'POST', '/spending/projects', body);
  const tom = await name({ name: 'Tom' });
  const friends = await name({ name: 'Friends', group: true });
  const family = await name({ name: 'Family', group: true });
  expect(friends.group).toBe(true);
  await ok(who, 'PATCH', `/spending/projects/${tom.id}`, { groupId: friends.id });
  const nia = await name({ name: 'Nia', groupId: friends.id });

  const status = async (by: Person, method: 'POST' | 'PATCH', path: string, body: object) => (await api.call(by, method, path, body)).status;
  // Two levels only, a name is in one place, and another person's group is nobody's.
  expect([
    await status(who, 'PATCH', `/spending/projects/${family.id}`, { groupId: friends.id }),
    await status(who, 'PATCH', `/spending/projects/${nia.id}`, { groupId: tom.id }),
    await status(who, 'POST', '/spending/projects', { name: 'Tom', groupId: family.id }),
    await status(who, 'POST', '/spending/projects', { name: 'Tom', group: true }),
    await status(other, 'POST', '/spending/projects', { name: 'Mine', groupId: friends.id }),
    await status(other, 'PATCH', `/spending/projects/${tom.id}`, { groupId: null }),
  ]).toEqual([400, 404, 409, 409, 404, 404]);

  const pay = async (amountCents: number, pick: object) => {
    const made = await ok<SpendPayment>(who, 'POST', `/spending/payments?${q}`, { amountCents, currency: 'GEL', merchant: `Shop ${amountCents}`, day: '2026-12-08', at: '2026-12-08T12:00:00+04:00' });
    await ok(who, 'PUT', `/spending/payments/${made.id}/project`, pick);
  };
  await pay(1_000, { projectId: tom.id });
  await pay(2_000, { projectId: nia.id });
  await pay(4_000, { projectId: friends.id });
  await pay(8_000, { newProject: 'Aunt', groupId: family.id });
  await pay(16_000, { none: true });
  const spent = async (project: string) => (await ok<MoneySpending>(who, 'GET', `/money/spending?${q}&month=2026-12&project=${project}`)).totalCents;
  expect([await spent(friends.id), await spent(tom.id), await spent(family.id), await spent('none'), await spent('')]).toEqual([7_000, 1_000, 8_000, 16_000, 31_000]);

  // Out of the group, and the group removed: the names and their payments stay.
  await ok(who, 'PATCH', `/spending/projects/${tom.id}`, { groupId: null });
  expect(await spent(friends.id)).toBe(6_000);
  await ok(who, 'DELETE', `/spending/projects/${friends.id}`);
  const left = await ok<SpendProject[]>(who, 'GET', '/spending/projects');
  expect(left.map((each) => [each.name, each.groupId])).toEqual([['Aunt', family.id], ['Family', undefined], ['Nia', undefined], ['Tom', undefined]]);
  expect([await spent(nia.id), await spent('none')]).toEqual([2_000, 20_000]);
});
