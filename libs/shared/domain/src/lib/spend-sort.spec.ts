import { readSpendSort, sameShopAnswer, scoreSpendSort, sortExamples, spendSortLevels, spendSortPrompt, type SortLine, type SortPayment } from './spend-sort';

const lines: SortLine[] = [
  { id: 'lunch', label: 'Lunch', budgetCents: 2000, currency: 'GEL', cadence: 'daily' },
  { id: 'home', label: 'Home', budgetCents: 30000, currency: 'GEL', cadence: 'monthly' },
];
const pay = (id: string, day: string, over: Partial<SortPayment> = {}): SortPayment => ({ id, day, merchant: 'Market', amountCents: 1000, currency: 'GEL', ...over });
const lunch = (cents: number, day?: string, through?: string): SortPayment['answer'] => ({ kind: 'confirmed', allocations: [{ expenseId: 'lunch', amountCents: cents, forDay: day, throughDay: through }] });

describe('what the AI is shown', () => {
  it('shows only answered payments from before this one, and never this one’s own answer', () => {
    const target = pay('t', '2026-03-05', { time: '13:00', answer: { kind: 'custom', purpose: 'the hidden answer' } });
    const all = [pay('late', '2026-03-05', { time: '14:00', answer: lunch(1000) }), pay('open', '2026-03-01'), pay('old', '2026-03-02', { answer: lunch(1000) }), target];
    expect(sortExamples(target, all).map((each) => each.id)).toEqual(['old']);
    const prompt = spendSortPrompt(target, all, lines);
    expect(prompt).not.toContain('hidden answer');
    expect(prompt).toContain('L1 Lunch | 20.00 GEL daily');
    expect(prompt).toContain('2026-03-02 Mon | Market | 10.00 GEL => L1 10.00');
    expect(prompt.endsWith('New payment:\n2026-03-05 Thu 13:00 | Market | 10.00 GEL')).toBe(true);
  });

  it('keeps an old payment at the same shop that the newest forty would push out', () => {
    const old = pay('same', '2025-01-01', { answer: lunch(1000) });
    const others = Array.from({ length: 60 }, (_, i) => pay(`o${String(i).padStart(2, '0')}`, '2026-01-01', { merchant: 'Elsewhere', answer: lunch(1000) }));
    const examples = sortExamples(pay('t', '2026-03-05'), [old, ...others]);
    expect(examples).toHaveLength(41);
    expect(examples[0].id).toBe('same');
  });
});

describe('readSpendSort', () => {
  const target = pay('t', '2026-03-05');
  const part = (line: string, amount: number, firstDay = '2026-03-05', lastDay = firstDay) => ({ line, amount, firstDay, lastDay });

  it('reads a split and gives the last part a missing cent', () => {
    expect(readSpendSort({ parts: [part('L1', 3.33), part('L2', 6.66)], other: '', confidence: 81 }, target, lines)).toEqual({
      confidence: 81,
      answer: { kind: 'confirmed', allocations: [{ expenseId: 'lunch', amountCents: 333, forDay: '2026-03-05', throughDay: '2026-03-05' }, { expenseId: 'home', amountCents: 667, forDay: '2026-03-05', throughDay: '2026-03-05' }] },
    });
  });

  it('refuses an unknown line, a wrong sum and an empty answer', () => {
    expect(readSpendSort({ parts: [part('L9', 10)], other: '', confidence: 90 }, target, lines)).toBeNull();
    expect(readSpendSort({ parts: [part('L1', 8)], other: '', confidence: 90 }, target, lines)).toBeNull();
    expect(readSpendSort({ parts: [], other: ' ', confidence: 90 }, target, lines)).toBeNull();
    expect(readSpendSort(null, target, lines)).toBeNull();
  });

  it('sorts only what was really spent', () => {
    const shared = pay('t', '2026-03-05', { notReallySpentCents: 400 });
    expect(readSpendSort({ parts: [part('L1', 6)], other: '', confidence: 90 }, shared, lines)?.answer.allocations?.[0].amountCents).toBe(600);
  });
});

describe('scoring', () => {
  const target = pay('t', '2026-03-05');
  it('tells right, close and wrong apart', () => {
    expect(scoreSpendSort(lunch(1000, '2026-03-05'), lunch(1000) as never, target)).toBe('right');
    expect(scoreSpendSort(lunch(1000, '2026-03-06'), lunch(1000) as never, target)).toBe('close');
    expect(scoreSpendSort({ kind: 'confirmed', allocations: [{ expenseId: 'home', amountCents: 1000 }] }, lunch(1000) as never, target)).toBe('wrong');
    expect(scoreSpendSort({ kind: 'custom', purpose: 'gift' }, lunch(1000) as never, target)).toBe('wrong');
    expect(scoreSpendSort({ kind: 'custom', purpose: 'gift' }, { kind: 'custom', purpose: 'present' }, target)).toBe('right');
    expect(scoreSpendSort(null, lunch(1000) as never, target)).toBe('none');
  });

  it('counts each level and everything above it', () => {
    const levels = spendSortLevels([{ confidence: 96, verdict: 'right' }, { confidence: 90, verdict: 'wrong' }, { confidence: 55, verdict: 'close' }, { verdict: 'none' }]);
    expect(levels.map((l) => [l.atLeast, l.payments, l.right, l.close])).toEqual([[95, 1, 1, 0], [90, 2, 1, 0], [80, 2, 1, 0], [70, 2, 1, 0], [50, 3, 1, 1], [0, 4, 1, 1]]);
  });

  it('answers without AI from the last payment at the same shop, scaled and moved to this day', () => {
    const last = pay('a', '2026-03-01', { answer: { kind: 'confirmed', allocations: [{ expenseId: 'lunch', amountCents: 250, forDay: '2026-03-02' }, { expenseId: 'home', amountCents: 750 }] } });
    expect(sameShopAnswer(pay('t', '2026-03-05', { amountCents: 2000 }), [last])?.allocations).toEqual([
      { expenseId: 'lunch', amountCents: 500, forDay: '2026-03-06', throughDay: undefined },
      { expenseId: 'home', amountCents: 1500, forDay: undefined, throughDay: undefined },
    ]);
    expect(sameShopAnswer(pay('t', '2026-03-05', { merchant: 'New' }), [last])).toBeNull();
  });
});
