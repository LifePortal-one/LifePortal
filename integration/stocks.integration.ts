/** LP-608: shares in two currencies are restated one by one, and a debt gets them in its own currency. */
import type { Loan, LoanDetail, StockPosition, StocksSummary } from '@life-portal/shared-types';
import { startApi, type TestApi } from './harness';

let api: TestApi;
beforeAll(async () => {
  api = await startApi();
  await api.db.collection('fx_rate_history').deleteMany({});
  await api.db.collection('fx_rate_history').insertOne({ base: 'GEL', points: [{ date: '2026-11-01', rates: { USD: 2.5, EUR: 3 } }] });
});
afterAll(() => api?.close());

it('adds holdings in the chosen currency, and a debt in lari gets lari', async () => {
  const who = await api.account('shares');
  const ok = async <T>(method: 'GET' | 'POST' | 'PUT', path: string, body?: unknown): Promise<T> => {
    const answer = await api.call<T>(who, method, path, body);
    if (answer.status >= 300) throw new Error(`${method} ${path}: ${answer.status} ${JSON.stringify(answer.body)}`);
    return answer.body;
  };
  await ok('PUT', '/settings', { displayCurrency: 'GEL' });
  const loan = await ok<Loan>('POST', '/loans', { lender: 'Bank loan', principalCents: 1_000_000, currency: 'GEL', startDate: '2026-06-01' });
  await ok('POST', `/loans/${loan.id}/plans`, { kind: 'stocks', label: 'Shares' });
  const lot = (symbol: string, currency: string, over = {}) => ok('POST', '/stocks/lots', { symbol, quantity: 10, pricePerShareCents: 10_000, currency, purchaseDate: '2026-10-01', ...over });
  await lot('AAA', 'USD', { allocateToLoanId: loan.id });
  await lot('BBB', 'EUR');
  await lot('CCC', 'USD');
  for (const [symbol, currency] of [['AAA', 'USD'], ['BBB', 'EUR']]) {
    await ok('PUT', '/stocks/quote', { symbol, currency, pricePerShareCents: 12_000 });
    await ok('PUT', '/stocks/targets', { symbol, targetPriceCents: 20_000 });
  }

  const seen = await ok<{ summary: StocksSummary; positions: StockPosition[]; fx: { displayCurrency: string } }>('GET', '/stocks?today=2026-12-10');
  // $1,200 is 3,000 lari and €1,200 is 3,600; CCC has no price, so it is no loss.
  expect(seen.summary).toMatchObject({ currency: 'GEL', totalCostCents: 250_000 + 300_000 + 250_000, totalMarketValueCents: 660_000, totalUnrealisedPnlCents: 110_000, totalValueAtTargetCents: 1_100_000, earmarkedByLoan: { [loan.id]: 500_000 } });
  expect(seen.summary.totalUnrealisedPnlPct).toBeCloseTo(0.2);
  expect(seen.positions.find((each) => each.symbol === 'AAA')).toMatchObject({ currency: 'USD', marketValueCents: 120_000 });
  expect(seen.fx.displayCurrency).toBe('GEL');

  const detail = await ok<LoanDetail>('GET', `/loans/${loan.id}?today=2026-12-10`);
  expect(detail.inflows.filter((each) => each.kind === 'stocks').map((each) => each.amountCents)).toEqual([500_000]);

  await ok('PUT', '/settings', { displayCurrency: 'USD' });
  expect((await ok<StocksSummary>('GET', '/stocks/summary?today=2026-12-10')).totalMarketValueCents).toBe(264_000);
});
