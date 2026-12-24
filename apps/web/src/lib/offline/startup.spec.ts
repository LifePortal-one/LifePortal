import type { DashboardResponse, FoodPost, SocialProfile } from '@life-portal/shared-types';
import { STARTUP_FEED_POSTS, keptDashboard, keptFeedPage, keptStartupProfile } from './startup';

describe('the startup copy (LP-147)', () => {
  it('keeps only Food and Training from Home, never money or the nudges', () => {
    const dashboard = {
      generatedAt: '2026-12-03T00:00:00Z',
      today: '2026-12-03',
      cards: [{ key: 'nutrition' }, { key: 'cashflow' }, { key: 'training' }, { key: 'loans' }],
      netPositionCents: 123_45,
      displayCurrency: 'GEL',
      summaries: { nutrition: { a: 1 }, training: { b: 2 }, cashflow: { c: 3 }, stocks: { d: 4 } },
      attention: [{ tone: 'warn', message: 'Salary lands in 4 days' }],
    } as unknown as DashboardResponse;
    const kept = keptDashboard(dashboard)!;
    expect(kept.cards.map((card) => card.key)).toEqual(['nutrition', 'training']);
    expect(Object.keys(kept.summaries)).toEqual(['nutrition', 'training']);
    expect(kept.netPositionCents).toBeUndefined();
    expect(kept.attention).toEqual([]);
  });

  it('keeps no card that could not load (LP-512)', () => {
    const home = (cards: unknown[]) => ({ cards, summaries: {}, today: '2026-12-24' }) as unknown as DashboardResponse;
    expect(keptDashboard(home([{ key: 'nutrition', failed: true }, { key: 'training' }]))?.cards.map((card) => card.key)).toEqual(['training']);
    expect(keptDashboard(home([{ key: 'nutrition', failed: true }]))).toBeUndefined();
  });

  it('keeps the first posts of a feed and no way to older ones', () => {
    const posts = Array.from({ length: 20 }, (_, index) => ({ id: String(index) }) as unknown as FoodPost);
    const kept = keptFeedPage({ posts, nextCursor: 'abc' })!;
    expect(kept.posts).toHaveLength(STARTUP_FEED_POSTS);
    expect(kept.nextCursor).toBeUndefined();
  });

  it('keeps the own profile header with its wallpaper, without widgets', () => {
    const profile = { userId: 'u', username: 'emma', displayName: 'Emma', relationship: 'self', muted: false, widgets: [{ module: 'money' }], wallpaper: { preset: 'dusk' } } as unknown as SocialProfile;
    const kept = keptStartupProfile(profile)!;
    expect(kept.wallpaper).toEqual({ preset: 'dusk' });
    expect(kept.widgets).toEqual([]);
  });
});
