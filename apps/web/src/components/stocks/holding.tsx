'use client';

import clsx from 'clsx';
import { useState } from 'react';
import type { FxContext, Loan, StockLot, StockPosition, SuggestedTarget } from '@life-portal/shared-types';
import { formatCents, formatDay, formatPct } from '@life-portal/shared-domain';
import { api } from '../../lib/api';
import { useAction } from '../../lib/hooks';
import { Divider, Line, MONEY_FILL, Note } from '../money/parts';
import { Chip, ErrorNote, EstimateMark, Modal } from '../ui';
import { gainTone, openOf, realUnder, shares, shownIn, signed } from './figures';
import { QuoteModal, SellLotModal, TargetModal } from './forms';
import { PriceChart } from './price-chart';

const SOURCE: Partial<Record<StockLot['source'], string>> = { espp: 'share plan', rsu: 'granted' };
const FEW = 3;

/** LP-608: one share, in the chosen currency with the real one under it; its prices stay as they trade. */
export function Holding({ position, loans, today, fx }: { position: StockPosition; loans: Loan[]; today: string; fx: FxContext }) {
  const [open, setOpen] = useState<'price' | 'target' | 'why' | null>(null);
  const [lot, setLot] = useState<StockLot | null>(null);
  const [selling, setSelling] = useState<StockLot | null>(null);
  const [all, setAll] = useState(false);
  const { currency, currentPricePerShareCents: price, marketValueCents: worth, unrealisedPnlCents: gain, effectiveTargetPerShareCents: target } = position;
  const lots = position.lots.filter((each) => openOf(each) > 0).sort((a, b) => (a.purchaseDate < b.purchaseDate ? 1 : -1));
  const close = () => setOpen(null);

  return (
    <section aria-label={position.symbol} className="card space-y-3 p-4">
      <Line
        fill={MONEY_FILL.stock}
        name={<span className="text-lg font-semibold">{position.symbol}</span>}
        sub={shares(position.quantity)}
        amount={worth != null ? <span className="text-lg">{shownIn(worth, currency, fx)}</span> : 'No price yet'}
        under={worth != null ? realUnder(worth, currency, fx) : undefined}
      />
      {gain != null && (
        <p className="tabular text-[15px] text-ink-muted">
          <span className={clsx('font-semibold', gainTone(gain))}>{signed(gain, shownIn(gain, currency, fx))}{position.unrealisedPnlPct != null && ` (${formatPct(position.unrealisedPnlPct)})`}</span> since you bought
        </p>
      )}
      {price != null && <PriceChart symbol={position.symbol} currency={currency} paidCents={position.averageCostPerShareCents} />}

      <Line
        name="Price now"
        sub={position.quoteFetchedAt ? `${position.quoteStale ? 'Old price, from' : 'From'} ${formatDay(position.quoteFetchedAt)}` : 'Set it, and the rest is worked out'}
        amount={price != null ? formatCents(price, currency) : '—'}
        under={position.dayChangePct != null && !position.quoteStale ? <span className={gainTone(position.dayChangePct)}>{formatPct(position.dayChangePct)} that day</span> : undefined}
      />
      <Line name="You paid" sub={`${formatCents(position.averageCostPerShareCents, currency)} a share on average`} amount={shownIn(position.totalCostCents, currency, fx)} under={realUnder(position.totalCostCents, currency, fx)} />
      <Line
        name="Target price"
        sub={target == null ? 'Not set' : `${position.effectiveTargetIsSuggested ? 'Suggested' : 'Yours'}${price ? `, ${formatPct(target / price - 1)} from now` : ''}`}
        amount={target != null ? <>{formatCents(target, currency)}{position.effectiveTargetIsSuggested && <EstimateMark basis="Worked out from past prices, earnings and what you paid. It is not a promise." />}</> : '—'}
        under={position.valueAtTargetCents != null ? `${shownIn(position.valueAtTargetCents, currency, fx)} for all` : undefined}
      />
      <div className="grid grid-cols-2 gap-2">
        <button type="button" className="btn-ghost min-h-11" onClick={() => setOpen('target')}>Set target</button>
        <button type="button" className="btn-ghost min-h-11" onClick={() => setOpen('price')}>Set price</button>
      </div>
      {position.suggestedTarget && <button type="button" className="min-h-11 text-[15px] font-semibold text-accent" onClick={() => setOpen('why')}>How the suggested target was worked out</button>}

      <Divider />
      <h3 className="text-[15px] font-semibold">Purchases</h3>
      {(all ? lots : lots.slice(0, FEW)).map((each) => {
        const left = openOf(each);
        const loan = loans.find(({ id }) => id === each.allocateToLoanId);
        const now = price != null ? Math.round(left * price) : undefined;
        return (
          <button key={each.id} type="button" className="block min-h-11 w-full" onClick={() => setLot(each)}>
            <Line
              name={formatDay(each.purchaseDate)}
              sub={[`${shares(left)} at ${formatCents(each.pricePerShareCents, currency)}`, SOURCE[each.source], loan && `for ${loan.lender}`].filter(Boolean).join(' · ')}
              amount={shownIn(now ?? Math.round(left * each.pricePerShareCents), currency, fx)}
              under={price != null && each.pricePerShareCents > 0 ? <span className={gainTone(price - each.pricePerShareCents)}>{formatPct(price / each.pricePerShareCents - 1)}</span> : undefined}
            />
          </button>
        );
      })}
      {lots.length > FEW && <button type="button" className="min-h-11 text-[15px] font-semibold text-accent" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${lots.length}`}</button>}

      {open === 'price' && <QuoteModal symbol={position.symbol} currency={currency} onClose={close} />}
      {open === 'target' && <TargetModal symbol={position.symbol} currency={currency} existing={position.target} suggested={position.suggestedTarget?.value} onClose={close} />}
      {open === 'why' && position.suggestedTarget && <WhySheet suggestion={position.suggestedTarget} currency={currency} onClose={close} />}
      {lot && <LotSheet lot={lot} currency={currency} onSell={() => { setSelling(lot); setLot(null); }} onClose={() => setLot(null)} />}
      {selling && <SellLotModal lot={selling} currency={currency} fx={fx} currentPriceCents={price} loans={loans} today={today} onClose={() => setSelling(null)} />}
    </section>
  );
}

function LotSheet({ lot, currency, onSell, onClose }: { lot: StockLot; currency: string; onSell: () => void; onClose: () => void }) {
  const { run, pending, error } = useAction();
  const remove = () => {
    if (window.confirm('Delete this purchase? It disappears from your shares and from any sale of it. To record a sale, choose Sell.')) void run(() => api.delete(`/stocks/lots/${lot.id}`)).then((ok) => ok && onClose());
  };
  return (
    <Modal open onClose={onClose} title={`${lot.symbol}, ${formatDay(lot.purchaseDate)}`}>
      {error && <ErrorNote message={error} />}
      <Line name="Bought" sub={`at ${formatCents(lot.pricePerShareCents, currency)}`} amount={shares(lot.quantity)} under={formatCents(Math.round(lot.quantity * lot.pricePerShareCents), currency)} />
      {(lot.soldQuantity ?? 0) > 0 && <Line name="Sold" sub={lot.soldAt && formatDay(lot.soldAt)} amount={shares(lot.soldQuantity ?? 0)} under={lot.soldPricePerShareCents != null ? `at ${formatCents(lot.soldPricePerShareCents, currency)}` : undefined} />}
      {openOf(lot) > 0 && <button type="button" className="btn-primary min-h-11 w-full" onClick={onSell}>Sell</button>}
      <button type="button" className="btn-ghost min-h-11 w-full text-danger" disabled={pending} onClick={remove}>Delete purchase</button>
    </Modal>
  );
}

/** Every weighted part of the suggestion: a number that could decide a sale shows its reasons (principle VI). */
function WhySheet({ suggestion, currency, onClose }: { suggestion: SuggestedTarget; currency: string; onClose: () => void }) {
  const { run, pending, error } = useAction();
  return (
    <Modal open onClose={onClose} title={`${suggestion.symbol}: ${formatCents(suggestion.value, currency)} suggested`}>
      {error && <ErrorNote message={error} />}
      <p className="text-sm text-ink-muted">Over {suggestion.horizonMonths} {suggestion.horizonMonths === 1 ? 'month' : 'months'}. <Chip tone={suggestion.confidence === 'high' ? 'good' : 'neutral'}>{suggestion.confidence} confidence</Chip></p>
      {suggestion.components.map((component) => (
        <Line key={component.key} name={component.label} sub={component.basis} amount={formatCents(component.valueCents, currency)} under={`counts ${Math.round(component.weight * 100)}%`} />
      ))}
      <Note>Kept between {formatCents(suggestion.floorCents, currency)} and {formatCents(suggestion.capCents, currency)}, so one wrong figure cannot make it silly.</Note>
      <button type="button" className="btn-ghost min-h-11 w-full" disabled={pending} onClick={() => void run(() => api.post(`/stocks/refresh-fundamentals/${suggestion.symbol}`))}>{pending ? 'Looking up…' : 'Look up the company’s figures again'}</button>
    </Modal>
  );
}
