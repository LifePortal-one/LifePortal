'use client';

import { useMemo, useState } from 'react';
import { Info } from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { WeighIn } from '@life-portal/shared-types';
import { diffDays, formatDay } from '@life-portal/shared-domain';
import { weightAxisTicks } from '../lib/weight-axis';
import { EmptyState, Modal, Panel } from './ui';

/**
 * Weight over time, and the rate it is actually moving at.
 *
 * The measured rate is the honest counterweight to the projected one: if the projection says
 * −0.4 kg a week and the scale says −0.1, the activity multiplier is wrong, not the scale.
 */
export function WeightTrend({ weighIns }: { weighIns: WeighIn[] }) {
  const [explained, setExplained] = useState(false);
  const points = useMemo(
    () => weighIns.map((row) => ({ day: row.day, kg: Math.round(row.weightGrams / 100) / 10 })),
    [weighIns],
  );

  const ticks = useMemo(() => weightAxisTicks(points.map((point) => point.kg)), [points]);

  const rate = useMemo(() => {
    if (points.length < 2) return undefined;
    const first = points[0];
    const last = points[points.length - 1];
    const days = diffDays(first.day, last.day);
    if (days <= 0) return undefined;
    return Math.round(((last.kg - first.kg) / days) * 7 * 100) / 100;
  }, [points]);

  if (points.length === 0) {
    return (
      <Panel title="Weight trend">
        <EmptyState message="Record a weigh-in and the trend starts here." />
      </Panel>
    );
  }

  return (
    <Panel
      title="Weight trend"
      description={
        rate == null
          ? 'One weigh-in so far — two make a trend.'
          : `${rate > 0 ? '+' : ''}${rate} kg a week across ${points.length} weigh-ins`
      }
      actions={
        rate != null ? (
          // Not "est": this rate is the one that is not an estimate (LP-422).
          <span className="flex items-center text-xs text-ink-faint">
            measured, not projected
            <button
              type="button"
              className="-my-3 -mr-3 flex h-10 w-10 shrink-0 items-center justify-center rounded-full hover:bg-ink/5 hover:text-ink"
              aria-label="How the weekly rate was measured"
              aria-haspopup="dialog"
              onClick={() => setExplained(true)}
            >
              <Info size={16} aria-hidden />
            </button>
          </span>
        ) : undefined
      }
    >
      <div className="h-48">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={points} margin={{ top: 5, right: 5, bottom: 0, left: 0 }}>
            <CartesianGrid stroke="rgb(var(--border))" vertical={false} />
            <XAxis
              dataKey="day"
              tick={{ fill: 'rgb(var(--ink-faint))', fontSize: 11 }}
              tickFormatter={(value: string) => value.slice(5)}
              stroke="rgb(var(--border))"
              minTickGap={28}
            />
            <YAxis
              tick={{ fill: 'rgb(var(--ink-faint))', fontSize: 11 }}
              stroke="rgb(var(--border))"
              domain={[ticks[0], ticks[ticks.length - 1]]}
              ticks={ticks}
              interval={0}
              // One decimal: whole kilograms made a single weigh-in render as 100, 100, 99, 99, 98.
              tickFormatter={(value: number) => value.toFixed(1)}
              width={44}
            />
            <Tooltip
              contentStyle={{
                background: 'rgb(var(--surface-raised))',
                border: '1px solid rgb(var(--border))',
                borderRadius: 8,
                fontSize: 12,
              }}
              labelFormatter={(label) => (typeof label === 'string' ? formatDay(label) : '')}
              formatter={(value) => [`${Number(value).toFixed(1)} kg`, 'Weight'] as [string, string]}
            />
            <Line
              type="monotone"
              dataKey="kg"
              stroke="rgb(var(--fresh-solid))"
              strokeWidth={2}
              dot={{ r: 2, fill: 'rgb(var(--fresh-solid))' }}
            />
          </LineChart>
        </ResponsiveContainer>
      </div>
      <Modal open={explained} onClose={() => setExplained(false)} title="How this was measured">
        <p className="break-words text-sm text-ink-muted">
          Measured from your first and latest weigh-in. Compare it with the projected rate: if they disagree, the
          activity level is the figure to adjust.
        </p>
      </Modal>
    </Panel>
  );
}
