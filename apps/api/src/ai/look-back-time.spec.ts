import { lookBackTimeSomewhere } from './ai-chat';

it('is Monday morning somewhere from Sunday 18:00 to the end of Monday, UTC (LP-379)', () => {
  for (const [at, expected] of [
    ['2026-12-06T17:59:00Z', false], // Sunday: not yet 8 on Monday in Kiritimati (+14)
    ['2026-12-06T18:00:00Z', true],
    ['2026-12-07T04:00:00Z', true], // 8 in Tbilisi
    ['2026-12-07T23:59:00Z', true], // 11:59 in the last zone (-12)
    ['2026-12-08T00:00:00Z', false],
    ['2026-12-10T09:00:00Z', false],
  ] as const)
    expect([at, lookBackTimeSomewhere(new Date(at))]).toEqual([at, expected]);
});
