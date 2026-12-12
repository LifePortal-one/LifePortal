/**
 * Pausing a workout, through the real API and Mongo: paused time does not count, pausing twice or
 * resuming a running workout changes nothing, a set logged while paused resumes it, and finishing
 * while paused ends the pause.
 */
import { randomUUID } from 'node:crypto';
import type { ExerciseListItem, SessionDetail } from '@life-portal/shared-types';
import { startApi, type TestApi } from './harness';

let api: TestApi;
beforeAll(async () => {
  api = await startApi();
});
afterAll(() => api?.close());

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

it('leaves paused time out of the workout', async () => {
  const me = await api.account('pauser');
  const today = new Date().toISOString().slice(0, 10);
  const session = (await api.call<{ id: string }>(me, 'POST', '/training/sessions', { requestId: randomUUID(), day: today, startedAt: ago(60) })).body.id;
  const [bench] = (await api.call<ExerciseListItem[]>(me, 'GET', '/training/exercises?q=barbell%20bench%20press')).body;
  const exercise = (await api.call<{ id: string }>(me, 'POST', `/training/sessions/${session}/exercises`, { requestId: randomUUID(), exerciseId: bench.id })).body.id;

  await api.call(me, 'POST', `/training/sessions/${session}/pause`, { at: ago(50) });
  await api.call(me, 'POST', `/training/sessions/${session}/pause`, { at: ago(45) });
  let detail: Pick<SessionDetail, 'pauses' | 'durationSeconds'> = (await api.call<SessionDetail>(me, 'POST', `/training/sessions/${session}/resume`, { at: ago(30) })).body;
  expect(detail.pauses).toHaveLength(1);
  expect(Math.round((Date.parse(detail.pauses![0].until!) - Date.parse(detail.pauses![0].at)) / 60_000)).toBe(20);

  // Paused again, then a set logged ends the pause at its time.
  await api.call(me, 'POST', `/training/sessions/${session}/pause`, { at: ago(20) });
  await api.call(me, 'POST', `/training/sessions/${session}/exercises/${exercise}/sets`, { requestId: randomUUID(), reps: 5, weightGrams: 60_000, loggedAt: ago(10) });
  detail = (await api.call<SessionDetail>(me, 'GET', `/training/sessions/${session}`)).body;
  expect(detail.pauses?.[1].until).toBeDefined();

  // Finished while paused: the pause ends with it; the duration leaves both pauses out (60 - 20 - 10).
  await api.call(me, 'POST', `/training/sessions/${session}/pause`, { at: ago(5) });
  detail = (await api.call<SessionDetail>(me, 'POST', `/training/sessions/${session}/finish`, { endedAt: ago(0) })).body;
  expect(detail.pauses?.every((pause) => pause.until)).toBe(true);
  expect(Math.round(detail.durationSeconds / 60)).toBe(60 - 20 - 10 - 5);
  // A finished workout cannot be paused.
  detail = (await api.call<SessionDetail>(me, 'POST', `/training/sessions/${session}/pause`, {})).body;
  expect(detail.pauses).toHaveLength(3);
});
