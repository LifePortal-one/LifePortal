import { SubscriptionEventsService } from './subscription-events';

/** LP-391: a payment is counted in the same day as the sign-up and the visit it followed. */
it.each([
  // 01:00 on Monday in Tbilisi, still Sunday in UTC: both the day and the sign-up week are the next ones.
  ['2026-12-13T21:00:00Z', '2026-12-14', '2026-12-14'],
  ['2026-12-13T12:00:00Z', '2026-12-13', '2026-12-07'],
])('counts a payment at %s on %s', async (at, day, signupWeek) => {
  const now = new Date(at);
  const insertMany = jest.fn(async (_rows: unknown[]) => undefined);
  const users = { findById: () => ({ select: () => ({ lean: async () => ({ createdAt: now }) }) }) };
  const service = new SubscriptionEventsService({ insertMany } as never, users as never);
  await service.record('u1', 'paddle', ['paid'], { interval: 'month' }, now);
  expect(insertMany.mock.calls[0][0]).toEqual([expect.objectContaining({ kind: 'paid', day, signupWeek })]);
});
