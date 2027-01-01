'use client';

import { Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { Currency, StockPriceHistory } from '@life-portal/shared-types';
import { formatCents, formatDay } from '@life-portal/shared-domain';
import { useApi } from '../../lib/hooks';
import { Note } from '../money/parts';

/** The last year of prices, with what was paid on average as a dashed line. One series, so the title names it. */
export function PriceChart({ symbol, currency, paidCents }: { symbol: string; currency: Currency; paidCents: number }) {
  const { data } = useApi<StockPriceHistory>(`/stocks/history/${symbol}`);
  const points = (data?.points ?? []).slice(-260);
  if (points.length < 2) return null;
  const prices = points.map((point) => point.closeCents);
  const low = Math.min(...prices);
  const high = Math.max(...prices);
  const from = Math.min(low, paidCents);
  const to = Math.max(high, paidCents);
  const room = Math.max(100, (to - from) * 0.08);
  const price = (cents: number) => formatCents(cents, currency);
  return (
    <figure className="space-y-1">
      <div className="h-32" role="img" aria-label={`${symbol} price from ${formatDay(points[0].date)}: between ${price(low)} and ${price(high)}, now ${price(prices[prices.length - 1])}`}>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={points} margin={{ top: 4, right: 4, bottom: 4, left: 4 }}>
            <XAxis dataKey="date" hide />
            <YAxis hide domain={[from - room, to + room]} />
            <ReferenceLine y={paidCents} stroke="rgb(var(--ink-faint))" strokeDasharray="4 4" />
            <Tooltip
              contentStyle={{ background: 'rgb(var(--surface-raised))', border: '1px solid rgb(var(--border))', borderRadius: 8, fontSize: 12, color: 'rgb(var(--ink))' }}
              itemStyle={{ color: 'rgb(var(--ink))' }}
              labelFormatter={(label) => (typeof label === 'string' ? formatDay(label) : '')}
              formatter={(value) => [price(Number(value)), 'Price'] as [string, string]}
            />
            <Line type="linear" dataKey="closeCents" stroke="rgb(var(--money-stock))" strokeWidth={2} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <figcaption>
        <Note>Since {formatDay(points[0].date)}: lowest {price(low)}, highest {price(high)}. The dashed line is what you paid on average.</Note>
      </figcaption>
    </figure>
  );
}
