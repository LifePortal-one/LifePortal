import type { IncomeSource } from '@life-portal/shared-types';
import { incomeOccurrences, nextIncomeDay } from './income-days';

const salary: IncomeSource = {
  id: 'inc1',
  userId: 'u1',
  label: 'EPAM salary',
  amountCents: 400_000,
  currency: 'USD',
  recurrence: { cadence: 'monthly', interval: 1, dayOfMonth: 7, startDate: '2026-01-07' },
  active: true,
  createdAt: '2026-01-01',
  updatedAt: '2026-01-01',
};

describe('arrival overrides — the salary paid early', () => {
  // September's payday (scheduled the 7th) landed on the 4th, before a holiday.
  const paidEarly: IncomeSource = {
    ...salary,
    arrivalOverrides: [{ scheduledDay: '2026-09-07', actualDay: '2026-09-04' }],
  };

  it('moves the occurrence, never duplicating it', () => {
    const days = incomeOccurrences(paidEarly, '2026-08-01', '2026-10-31');
    expect(days).toEqual(['2026-08-07', '2026-09-04', '2026-10-07']);
  });

  it('finds an occurrence moved into the window from just outside it', () => {
    // The window ends the 5th; the schedule says the 7th, but the money arrived on the 4th.
    expect(incomeOccurrences(paidEarly, '2026-09-01', '2026-09-05')).toEqual(['2026-09-04']);
    // And the scheduled day itself no longer carries anything.
    expect(incomeOccurrences(paidEarly, '2026-09-06', '2026-09-30')).toEqual([]);
  });

  it('does not report an early salary already received as the next one', () => {
    // Today is the 5th: the 7th's occurrence landed on the 4th, so the next payday is October's.
    expect(nextIncomeDay(paidEarly, '2026-09-05')).toBe('2026-10-07');
    // On the 3rd it is still ahead, on its real day.
    expect(nextIncomeDay(paidEarly, '2026-09-03')).toBe('2026-09-04');
  });

  it('keeps a payday moved later visible until it arrives', () => {
    const paidLate: IncomeSource = {
      ...salary,
      arrivalOverrides: [{ scheduledDay: '2026-09-07', actualDay: '2026-09-09' }],
    };
    // The 8th is after the scheduled day but before the money: still the next payday.
    expect(nextIncomeDay(paidLate, '2026-09-08')).toBe('2026-09-09');
    expect(incomeOccurrences(paidLate, '2026-09-01', '2026-09-30')).toEqual(['2026-09-09']);
  });

  it('changes nothing when there are no overrides', () => {
    expect(nextIncomeDay(salary, '2026-09-05')).toBe('2026-09-07');
    expect(incomeOccurrences(salary, '2026-09-01', '2026-09-30')).toEqual(['2026-09-07']);
  });
});
