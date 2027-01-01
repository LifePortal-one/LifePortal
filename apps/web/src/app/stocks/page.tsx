'use client';

import clsx from 'clsx';
import { useState } from 'react';
import type { Currency, EsppPlan, EsppProjection, FxContext, Loan, StockPosition, StocksSummary } from '@life-portal/shared-types';
import { canConvert, formatCents, formatDay, formatPct } from '@life-portal/shared-domain';
import { AppShell } from '../../components/app-shell';
import { CurrencySwitch } from '../../components/money/currency-switch';
import { Big, Card, Divider, Line, Note, whole } from '../../components/money/parts';
import { gainTone, realUnder, shownIn, signed } from '../../components/stocks/figures';
import { LotModal } from '../../components/stocks/forms';
import { Holding } from '../../components/stocks/holding';
import { SharePlan } from '../../components/stocks/share-plan';
import { ErrorNote, EstimateMark, Spinner } from '../../components/ui';
import { api } from '../../lib/api';
import { useAction, useApi } from '../../lib/hooks';

interface StocksOverview {
  today: string;
  positions: StockPosition[];
  summary: StocksSummary;
  espp: EsppProjection[];
  esppPlans: EsppPlan[];
  fx: FxContext;
  provider: { live: boolean };
}

export default function StocksPage() {
  return (
    <AppShell>
      <Stocks />
    </AppShell>
  );
}

function Stocks() {
  const { data, error } = useApi<StocksOverview>('/stocks');
  const { data: loansData } = useApi<{ loans: { loan: Loan }[] }>('/loans');
  const [adding, setAdding] = useState(false);
  const { run, pending, error: failed } = useAction();
  if (error) return <ErrorNote message={(error as Error).message} />;
  if (!data) return <Spinner />;

  const { summary, fx } = data;
  const loans = (loansData?.loans ?? []).map((entry) => entry.loan);
  const held = data.positions.filter((position) => position.quantity > 0);
  const sold = data.positions.filter((position) => position.lots.some((lot) => (lot.soldQuantity ?? 0) > 0));
  const unpriced = held.filter((position) => position.marketValueCents == null).map((position) => position.symbol);
  const rateless = [...new Set(held.map((position) => position.currency))].filter((currency) => !canConvert(currency, fx));
  const show = (cents: number) => whole(cents, summary.currency);
  const forDebts = Object.values(summary.earmarkedByLoan).reduce((sum, cents) => sum + cents, 0);
  const gain = summary.totalUnrealisedPnlCents;
  // What the shares are really worth, currency by currency, nothing converted.
  const real = new Map<Currency, number>();
  for (const { currency, marketValueCents } of held) if (marketValueCents != null) real.set(currency, (real.get(currency) ?? 0) + marketValueCents);

  return (
    <div className="space-y-3">
      {held.length === 0 ? (
        <Card title="Your shares">
          <Note>Add what you bought and the price you paid. What it is worth now is worked out from then on.</Note>
          <button type="button" className="btn-primary min-h-11 w-full" onClick={() => setAdding(true)}>Add a purchase</button>
        </Card>
      ) : (
        <Card>
          <div>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <Note>{summary.totalMarketValueCents != null ? 'Your shares are worth' : 'You paid'}</Note>
                <Big>{show(summary.totalMarketValueCents ?? summary.totalCostCents)}</Big>
              </div>
              <CurrencySwitch currency={fx.displayCurrency} />
            </div>
            {[...real.keys()].some((currency) => currency !== fx.displayCurrency) && (
              <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
                {[...real].map(([currency, cents]) => <span key={currency} className="tabular whitespace-nowrap text-[15px] font-medium text-ink-muted">{formatCents(cents, currency)}</span>)}
              </p>
            )}
            {gain != null && (
              <p className="tabular mt-1 text-[15px] text-ink-muted">
                <span className={clsx('font-semibold', gainTone(gain))}>{signed(gain, show(gain))}{summary.totalUnrealisedPnlPct != null && ` (${formatPct(summary.totalUnrealisedPnlPct)})`}</span> since you bought
              </p>
            )}
          </div>
          <Divider />
          {summary.totalMarketValueCents != null && <Line name="You paid" amount={show(summary.totalCostCents)} />}
          <Line name="If all reach their target" sub={summary.liquidationAtTargetCents !== summary.totalValueAtTargetCents ? `${show(summary.liquidationAtTargetCents)} after tax` : undefined} amount={<>{show(summary.totalValueAtTargetCents)}<EstimateMark basis="Target prices are yours or suggested. Nobody knows if a share gets there." /></>} />
          {forDebts > 0 && <Line name="Of that, for your debts" amount={show(forDebts)} />}
          {unpriced.length > 0 && <Note>No price yet for {unpriced.join(', ')}, so {unpriced.length === 1 ? 'it is' : 'they are'} not in the worth.</Note>}
          {rateless.length > 0 && <Note>There is no exchange rate for {rateless.join(' and ')} today, so it is not converted.</Note>}
          {rateless.length === 0 && fx.rateDate && held.some((position) => position.currency !== fx.displayCurrency) && <Note>Converted at the National Bank rate of {formatDay(fx.rateDate)}.</Note>}
        </Card>
      )}

      {held.map((position) => <Holding key={position.symbol} position={position} loans={loans} today={data.today} fx={fx} />)}
      {data.espp.map((projection) => <SharePlan key={projection.symbol} projection={projection} plan={data.esppPlans.find((plan) => plan.symbol === projection.symbol)} fx={fx} />)}
      {sold.length > 0 && (
        <Card title="Sold">
          {sold.map(({ symbol, currency, realisedPnlCents: made }) => <Line key={symbol} name={symbol} sub={made >= 0 ? 'Earned over what you paid' : 'Lost against what you paid'} amount={<span className={gainTone(made)}>{signed(made, shownIn(made, currency, fx))}</span>} under={realUnder(made, currency, fx)} />)}
        </Card>
      )}

      {failed && <ErrorNote message={failed} />}
      {held.length > 0 && <button type="button" className="btn-primary min-h-11 w-full" onClick={() => setAdding(true)}>Add a purchase</button>}
      {held.length > 0 && (data.provider.live
        ? <button type="button" className="btn-ghost min-h-11 w-full" disabled={pending} onClick={() => void run(() => api.post('/stocks/refresh'))}>{pending ? 'Updating…' : 'Update prices'}</button>
        : <Note>Prices are not updated by themselves right now. Set each one with “Set price”.</Note>)}

      {adding && <LotModal open onClose={() => setAdding(false)} today={data.today} loans={loans} />}
    </div>
  );
}
