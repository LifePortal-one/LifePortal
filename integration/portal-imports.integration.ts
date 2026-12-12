/**
 * LP-303: a portal's Training (the widget and the portal's copy of Home's card) leaves workouts
 * imported from another app out of this week's count, minutes and last workout, and never lists
 * them among recent workouts (LP-307). Nor does a record set only in an imported workout show
 * (LP-311). The owner's own summary still counts them, and the streak counts them for everyone
 * (LP-291, owner 2026-12-12).
 */
import { randomUUID } from 'node:crypto';
import type { PublicPortal, SharedWidget, TrainingSummary } from '@life-portal/shared-types';
import { parseWorkoutFile } from '@life-portal/shared-domain';
import { startApi, type TestApi } from './harness';

let api: TestApi;
beforeAll(async () => {
  api = await startApi();
});
afterAll(() => api?.close());

const today = new Date().toISOString().slice(0, 10);
/** An earlier import, so today's imported set is a record (LP-311). */
const longAgo = new Date(Date.now() - 60 * 86_400_000).toISOString().slice(0, 10);

describe('imported workouts on a portal (LP-303)', () => {
  it('counts only the app’s own workouts for other people, all of them for the owner', async () => {
    const ana = await api.account('ana');
    const username = `i${randomUUID().slice(0, 8)}`;
    await api.call(ana, 'PUT', '/social/me', { username, displayName: 'Ana', bio: '', discoverable: true });
    const exercise = (await api.call<{ id: string }>(ana, 'POST', '/training/exercises', { name: 'Import press', primaryMuscles: ['chest'], equipmentType: 'barbell', measure: 'weight_reps' })).body;

    // Two imported workouts: one long ago, one today that beats it.
    const file = parseWorkoutFile(
      [
        'Date,Duration,Workout Name,Exercise Name,Set Order,Weight,Reps,Distance,Seconds,RPE,Notes',
        `${longAgo} 00:30:00,01 hours 00 minutes 00 seconds,,Import press,0,60,10,0,0,,`,
        `${today} 00:30:00,01 hours 00 minutes 00 seconds,,Import press,0,100,10,0,0,,`,
      ].join('\n'),
    );
    const body = {
      source: 'liftoff',
      tzOffsetMinutes: 0,
      workouts: file.workouts.map(({ day: _day, ...w }) => ({ ...w, exercises: w.exercises.map((e) => ({ exerciseId: exercise.id, sets: e.sets })) })),
    };
    expect((await api.call(ana, 'POST', '/training/import', body)).body).toMatchObject({ created: 2 });

    await api.call(ana, 'PUT', '/portal', { moduleVisibility: { training: 'public' } });
    await api.call(ana, 'PUT', '/training/profile', { shareWorkouts: true, shareRecords: true });
    const widget = async (): Promise<SharedWidget | undefined> =>
      (await api.call<PublicPortal>(null, 'GET', `/public/portals/${username}?today=${today}`)).body.widgets.find((row) => row.module === 'training');

    // Only the import: a visitor sees no workout this week and no last workout.
    const onlyImport = await widget();
    expect(onlyImport?.training?.workouts).toMatchObject({ thisWeek: 0, minutesThisWeek: 0, streakDays: 1, streakWeeks: 1 });
    expect(onlyImport?.training?.workouts?.summary.workoutsThisWeek).toBe(0);
    expect(onlyImport?.training?.workouts?.summary.daysSinceLast).toBeUndefined();
    expect(onlyImport?.card?.stats[0]).toMatchObject({ label: 'Workouts', value: '0' });
    expect(onlyImport?.card?.stats[1]).toMatchObject({ label: 'Day streak', value: '1' });
    // LP-307: nor is it listed among recent workouts.
    expect(onlyImport?.training?.workouts?.recent).toEqual([]);
    // LP-311: nor is a record set only in it.
    expect(onlyImport?.training?.records ?? []).toEqual([]);
    expect(onlyImport?.training?.workouts?.summary.latestRecord).toBeUndefined();
    // The owner's own summary still counts it.
    const ownBefore = (await api.call<TrainingSummary>(ana, 'GET', `/training/summary?today=${today}`)).body;
    expect(ownBefore.workoutsThisWeek).toBe(1);
    // ...and its record, which is what a portal must not show.
    expect(ownBefore.latestRecord).toMatchObject({ value: 100_000 });

    // Log one workout of the app's own today.
    const session = (await api.call<{ id: string }>(ana, 'POST', '/training/sessions', { requestId: randomUUID(), day: today })).body;
    const added = (await api.call<{ id: string }>(ana, 'POST', `/training/sessions/${session.id}/exercises`, { requestId: randomUUID(), exerciseId: exercise.id })).body;
    await api.call(ana, 'POST', `/training/sessions/${session.id}/exercises/${added.id}/sets`, { requestId: randomUUID(), reps: 8, weightGrams: 40_000 });
    expect((await api.call(ana, 'POST', `/training/sessions/${session.id}/finish`, { endedAt: new Date().toISOString() })).status).toBe(200);

    // As someone signed in sees it: without an account the figures may be a minute old (LP-375).
    const beka = await api.account('beka');
    const both = (await api.call<{ widgets: SharedWidget[] }>(beka, 'GET', `/social/profiles/${ana.id}?today=${today}`)).body.widgets.find((row) => row.module === 'training');
    expect(both?.training?.workouts).toMatchObject({ thisWeek: 1, streakDays: 1 });
    expect(both?.training?.workouts?.minutesThisWeek).toBeLessThan(5);
    expect(both?.training?.workouts?.summary).toMatchObject({ workoutsThisWeek: 1, daysSinceLast: 0 });
    expect(both?.card?.stats.slice(0, 2).map((s) => s.value)).toEqual(['1', '1']);
    expect(both?.training?.workouts?.recent).toHaveLength(1);
    expect(both?.training?.workouts?.recent[0]).not.toHaveProperty('importedFrom');
    // Only the app's own workout's sets can be records on the portal.
    expect(both?.training?.records ?? []).toEqual([]);
    expect(both?.training?.workouts?.summary.latestRecord).toBeUndefined();
    const own = (await api.call<TrainingSummary>(ana, 'GET', `/training/summary?today=${today}`)).body;
    expect(own.workoutsThisWeek).toBe(2);
  });
});
