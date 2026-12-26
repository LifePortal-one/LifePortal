/** LP-536: a post says how many accounts copied its plan or workout, to everyone, never who. */
import { randomUUID } from 'node:crypto';
import type { FoodPost, PlanDetail, PostEngagement } from '@life-portal/shared-types';
import { startApi, type Account, type TestApi } from './harness';

let api: TestApi;
beforeAll(async () => {
  api = await startApi();
});
afterAll(() => api?.close());

it('counts whole plans and single workouts, once per account, until the copy is deleted', async () => {
  const [ana, beka, cy] = [await api.account('ana'), await api.account('beka'), await api.account('cy')];
  const exercise = (await api.call<{ id: string }>(ana, 'POST', '/training/exercises', { name: 'Copied press', primaryMuscles: ['chest'], equipmentType: 'barbell', measure: 'weight_reps' })).body;
  const plan = (await api.call<PlanDetail>(ana, 'POST', '/training/plans', {
    requestId: randomUUID(),
    name: 'Shared plan',
    workouts: ['A', 'B'].map((name) => ({ name, exercises: [{ exerciseId: exercise.id, targets: [{ type: 'working', reps: 8 }] }] })),
  })).body;
  const share = async (training: object) => {
    const preview = await api.call<{ trainingHash: string }>(ana, 'POST', '/posts/preview', { training });
    const posted = await api.call<FoodPost>(ana, 'POST', '/posts', { requestId: randomUUID(), title: 'Plan', caption: '', audience: 'public', training, trainingHash: preview.body.trainingHash, allowCopy: true });
    expect(posted.status).toBe(201);
    return posted.body.id;
  };
  const whole = await share({ kind: 'plan', planId: plan.id });
  const day = await share({ kind: 'plan', planId: plan.id, workoutIds: [plan.workouts[0].id] });
  const copy = async (who: Account, post: string, extra: object = {}) => {
    const made = await api.call<{ planId: string }>(who, 'POST', `/posts/${post}/training-copy`, { requestId: randomUUID(), ...extra });
    expect(made.status).toBeLessThan(300);
    return made.body.planId;
  };
  const count = async (who: Account, post: string) => (await api.call<PostEngagement>(who, 'GET', `/posts/${post}/engagement`)).body.copyCount;

  expect(await count(ana, whole)).toBeUndefined();
  const bekas = await copy(beka, whole);
  await copy(beka, whole);
  await copy(cy, whole);
  await copy(cy, day, { planName: 'One day' });
  // The author and any reader see the same number, on the post and in a feed.
  expect(await count(ana, whole)).toBe(2);
  expect(await count(beka, whole)).toBe(2);
  expect(await count(beka, day)).toBe(1);
  const feed = (await api.call<{ posts: FoodPost[] }>(ana, 'GET', '/posts')).body.posts;
  expect(feed.find((post) => post.id === whole)?.engagement?.copyCount).toBe(2);
  expect(JSON.stringify(feed)).not.toContain(beka.id);

  await api.call(beka, 'DELETE', `/training/plans/${bekas}`);
  expect(await count(ana, whole)).toBe(1);
});
