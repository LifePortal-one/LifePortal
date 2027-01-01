import { Logger } from '@nestjs/common';
import { DashboardService } from './dashboard.service';

function fixture(selectedModules: string[]) {
  const summary = () => ({
    summary: jest.fn(),
    summaries: jest.fn().mockResolvedValue([]),
  });
  const loans = summary();
  const money = { overview: jest.fn() };
  const items = summary();
  const stocks = summary();
  const boards = summary();
  const personal = summary();
  const nutrition = summary();
  const training = { ...summary(), workoutDays: jest.fn().mockResolvedValue([]) };
  training.summary.mockResolvedValue({ workoutsThisWeek: 2, secondsThisWeek: 5400, daysSinceLast: 1, weightUnit: 'kg' });
  nutrition.summary.mockResolvedValue({
    targetsAvailable: false,
    eatenKcal: 0,
    proteinEatenG: 0,
    carbEatenG: 0,
    fatEatenG: 0,
    entryCount: 0,
    targetKcal: 0,
  });
  const settings = {
    get: jest.fn().mockResolvedValue({
      displayCurrency: 'GEL',
      selectedModules,
      widgetOrder: [],
    }),
  };
  const fx = { displayFor: jest.fn() };
  const access: { forUser: jest.Mock } = {
    forUser: jest.fn().mockResolvedValue({ access: { nutrition: true } }),
  };
  // Mocks intentionally cover service boundaries; no Mongo or finance call should run.
  const errors = { record: jest.fn() };
  const service = new DashboardService(
    access as never,
    loans as never,
    money as never,
    items as never,
    stocks as never,
    boards as never,
    personal as never,
    nutrition as never,
    settings as never,
    fx as never,
    training as never,
    undefined,
    errors as never,
  );
  return {
    service,
    errors,
    loans,
    money,
    items,
    stocks,
    boards,
    personal,
    nutrition,
    training,
    access,
    fx,
  };
}
describe('selected dashboard', () => {
  it('builds Food only without querying disabled finance or board services', async () => {
    const f = fixture(['nutrition', 'money']); // saved choice cannot bypass current access
    const result = await f.service.build('person', '2026-10-22');
    expect(result.cards.map((card) => card.id)).toEqual(['nutrition']);
    expect(result.netPositionCents).toBeUndefined();
    expect(result.attention).toEqual([]);
    for (const service of [
      f.loans,
      f.items,
      f.stocks,
      f.personal,
    ])
      expect(service.summary).not.toHaveBeenCalled();
    expect(f.money.overview).not.toHaveBeenCalled();
    expect(f.boards.summaries).not.toHaveBeenCalled();
    expect(f.fx.displayFor).not.toHaveBeenCalled();
    expect(f.nutrition.summary).toHaveBeenCalledWith('person', '2026-10-22');
  });
  it('respects an explicitly empty Home', async () => {
    const f = fixture([]);
    expect((await f.service.build('person', '2026-10-22')).cards).toEqual([]);
    expect(f.nutrition.summary).not.toHaveBeenCalled();
    expect(f.training.summary).not.toHaveBeenCalled();
  });
  it('builds the Training card with its week figures and one action (spec 020 US4)', async () => {
    const f = fixture(['training']);
    f.access.forUser.mockResolvedValue({ access: { training: true } });
    const result = await f.service.build('person', '2026-11-12');
    const card = result.cards.find((item) => item.id === 'training');
    expect(card?.stats.map((stat) => stat.value)).toEqual(['2', '1 h 30 min', 'yesterday']);
    expect(card?.quickAction).toEqual({ kind: 'start-workout', label: 'Start workout' });
    expect(f.training.summary).toHaveBeenCalledWith('person', '2026-11-12');

    f.training.summary.mockResolvedValue({
      workoutsThisWeek: 1,
      secondsThisWeek: 600,
      weightUnit: 'lb',
      openSessionId: 's1',
      latestRecord: { kind: 'heaviest', value: 100000, setId: 'x', sessionId: 's1', day: '2026-11-12', exerciseName: 'Bench press' },
    });
    const open = (await f.service.build('person', '2026-11-12')).cards.find((item) => item.id === 'training');
    expect(open?.stats[2]).toMatchObject({ label: 'PR · Bench press', value: '220.46 lb' });
    expect(open?.quickAction?.kind).toBe('resume-workout');
  });
  it('builds a portal’s Training card from the week without imported workouts (LP-303)', async () => {
    const f = fixture(['training']);
    f.access.forUser.mockResolvedValue({ access: { training: true } });
    const cards = await f.service.portalCards('person', '2026-11-12', ['training'], { workouts: true, records: false });
    expect(f.training.summary).toHaveBeenCalledWith('person', '2026-11-12', { withoutImports: true });
    expect(cards.get('training')?.stats[0].value).toBe('2');
  });
  it('makes Play start the plan’s next workout when there is one (issue #7)', async () => {
    const f = fixture(['training']);
    f.access.forUser.mockResolvedValue({ access: { training: true } });
    f.training.summary.mockResolvedValue({
      workoutsThisWeek: 1,
      secondsThisWeek: 600,
      weightUnit: 'kg',
      nextPlanWorkout: { planId: 'p1', planName: 'Full body', planWorkoutId: 'fb:b', workoutName: 'Workout B' },
    });
    const card = (await f.service.build('person', '2026-11-12')).cards.find((item) => item.id === 'training');
    expect(card?.quickAction).toEqual({
      kind: 'start-workout',
      label: 'Start Workout B · Full body',
      plan: { planId: 'p1', planWorkoutId: 'fb:b' },
    });
  });
});

describe('Wishlist card (LP-487)', () => {
  it('carries one quick action: Add a wish', () => {
    const card = (
      fixture([]).service as unknown as {
        wishlistCard(wishlist: unknown): { quickAction?: unknown };
      }
    ).wishlistCard({ openCount: 2, reservedCount: 1, giftedCount: 0, currency: 'GEL' });
    expect(card.quickAction).toEqual({ kind: 'add-wish', label: 'Add a wish' });
  });
});

describe('Money card', () => {
  const card = (over: Record<string, unknown>) =>
    (
      fixture([]).service as unknown as {
        moneyCard(money: unknown, today: string): { alert?: string; subtitle?: string; tone: string; stats: { label: string; value: string }[] };
      }
    ).moneyCard({ currency: 'GEL', accounts: [{}], spendCents: 90_000, freeCents: 60_000, perDayCents: 6_000, unread: 0, nextSalary: '2026-11-15', ...over }, '2026-11-12');

  it('shows what there is, a day of it, and the next salary', () => {
    expect(card({}).stats.map((stat) => stat.label)).toEqual(['To spend', 'A day', 'Salary']);
    expect(card({})).toMatchObject({ tone: 'good', alert: undefined });
  });
  it('says how many bank messages are left to read (LP-584), and first that bills do not fit', () => {
    expect(card({ unread: 2 }).alert).toBe('2 bank messages to read');
    expect(card({ unread: 1 }).alert).toBe('1 bank message to read');
    expect(card({ unread: 1, freeCents: -1 }).alert).toBe('Bills before payday come to more than you have');
  });
  it('asks for accounts when there are none', () => {
    expect(card({ accounts: [], freeCents: 0 })).toMatchObject({ tone: 'neutral', subtitle: 'Add your accounts to begin' });
  });
});

describe('Debts card (LP-298)', () => {
  const card = (loans: Record<string, unknown>) =>
    (
      fixture([]).service as unknown as {
        loansCard(loans: unknown, currency: string): { stats: { value: string; tone?: string }[] };
      }
    ).loansCard(loans, 'GEL').stats[2];

  it('shows a neutral dash, not a warning, when nothing is owed', () => {
    expect(card({ totalRemainingCents: 0, activeCount: 0 })).toMatchObject({ value: '—', tone: 'neutral' });
  });
  it('warns in a few words when a loan has no repayment plan', () => {
    expect(
      card({ totalRemainingCents: 5000, activeCount: 1, focus: { lender: 'Bank', remainingCents: 5000, progressRatio: 0 } }),
    ).toMatchObject({ value: 'No plan', tone: 'warn' });
  });
});

describe('one card that fails (LP-512)', () => {
  beforeEach(() => jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined));
  afterEach(() => jest.restoreAllMocks());

  it('is marked, keeps its place and is reported, and the others show as usual', async () => {
    const f = fixture(['nutrition', 'training']);
    f.access.forUser.mockResolvedValue({ access: { nutrition: true, training: true } });
    f.nutrition.summary.mockRejectedValue(new RangeError('Invalid time zone specified: '));
    // An id that cannot turn up in a checkout path: the recorded stack carries that path.
    const userId = '5f3c9a1e7b2d4c6e8a0f1b3d';
    const home = await f.service.build(userId, '2026-12-24');
    expect(home.cards.map((card) => [card.id, card.failed ?? false])).toEqual([['nutrition', true], ['training', false]]);
    expect(home.cards[0]).toMatchObject({ title: 'Food', href: '/nutrition', stats: [] });
    expect(home.summaries.nutrition).toBeUndefined();
    expect(f.errors.record).toHaveBeenCalledTimes(1);
    expect(f.errors.record.mock.calls[0][0]).toMatchObject({ name: 'RangeError', where: 'Home card: nutrition' });
    expect(JSON.stringify(f.errors.record.mock.calls[0][0])).not.toContain(userId);
  });

  it('fails the money cards, not Home, when there are no exchange rates: never a sum of mixed currencies', async () => {
    const f = fixture(['items', 'training']);
    f.access.forUser.mockResolvedValue({ access: { items: true, training: true } });
    f.fx.displayFor.mockRejectedValue(new Error('no rates'));
    const home = await f.service.build('person', '2026-12-24');
    expect(home.cards.map((card) => [card.id, card.failed ?? false])).toEqual([['items', true], ['training', false]]);
    expect(f.items.summary).not.toHaveBeenCalled();
    expect(home.netPositionCents).toBeUndefined();
    expect(home.displayCurrency).toBe('GEL');
  });

  it('fails both board cards when the boards cannot be read', async () => {
    const f = fixture(['projects', 'epam']);
    f.access.forUser.mockResolvedValue({ access: { projects: true, epam: true } });
    f.boards.summaries.mockRejectedValue(new Error('no boards'));
    const cards = (await f.service.build('person', '2026-12-24')).cards;
    expect(cards.map((card) => card.id).sort()).toEqual(['board:epam', 'projects']);
    expect(cards.every((card) => card.failed)).toBe(true);
  });

  it('is left out of a portal other people look at', async () => {
    const f = fixture(['projects']);
    f.access.forUser.mockResolvedValue({ access: { projects: true } });
    f.boards.summaries.mockRejectedValue(new Error('no boards'));
    expect((await f.service.portalCards('person', '2026-12-24', ['projects'], { workouts: false, records: false })).size).toBe(0);
  });
});
