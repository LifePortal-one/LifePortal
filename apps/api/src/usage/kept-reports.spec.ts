import { KeptReports, REPORT_KEPT_MS } from './kept-reports';

describe('KeptReports (LP-379)', () => {
  it('works out one at a time, and the same question once in five minutes', async () => {
    const numbers = new KeptReports<string>();
    const growth = new KeptReports<string>();
    let running = 0;
    let most = 0;
    let runs = 0;
    const work = (answer: string) => async () => {
      runs += 1;
      most = Math.max(most, (running += 1));
      await new Promise((resolve) => setTimeout(resolve, 3));
      running -= 1;
      return answer;
    };
    expect(await Promise.all([numbers.get('30', work('a'), 0), numbers.get('30', work('b'), 1), numbers.get('7', work('c'), 1), growth.get('30', work('d'), 1)])).toEqual(['a', 'a', 'c', 'd']);
    expect([most, runs]).toEqual([1, 3]);
    expect(await numbers.get('30', work('e'), REPORT_KEPT_MS - 1)).toBe('a');
    expect(await numbers.get('30', work('f'), REPORT_KEPT_MS)).toBe('f');
  });

  it('does not keep a failure, nor stop the next one for it', async () => {
    const reports = new KeptReports<string>();
    const failed = reports.get('x', async () => Promise.reject(new Error('away')), 0);
    const next = reports.get('y', async () => 'fine', 0);
    await expect(failed).rejects.toThrow('away');
    expect(await next).toBe('fine');
    expect(await reports.get('x', async () => 'back', 1)).toBe('back');
  });
});
