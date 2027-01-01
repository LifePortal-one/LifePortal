'use client';

import { useEffect, useState } from 'react';
import type { FutureView } from '@life-portal/shared-types';
import { addMonths, formatDay } from '@life-portal/shared-domain';
import { AppShell, PageHeader } from '../../../components/app-shell';
import { Big, Card, Line, monthName, Note, useToday, whole } from '../../../components/money/parts';
import { ErrorNote, Spinner } from '../../../components/ui';
import { useApi } from '../../../lib/hooks';

export default function FuturePage() {
  return (
    <AppShell>
      <Future />
    </AppShell>
  );
}

const STEP = 5_000;
const YEAR = 12;

function Future() {
  const today = useToday();
  const [life, setLife] = useState<number>();
  const [extra, setExtra] = useState(0);
  const [asked, setAsked] = useState('');
  useEffect(() => {
    const timer = setTimeout(() => setAsked(`${life === undefined ? '' : `&life=${life}`}${extra ? `&extra=${extra}` : ''}`), 200);
    return () => clearTimeout(timer);
  }, [life, extra]);
  const { data, error } = useApi<FutureView>(today ? `/money/future?today=${today}${asked}` : null, { keepPreviousData: true });
  if (error) return <ErrorNote message={(error as Error).message} />;
  if (!data || !today) return <Spinner label="Looking ahead…" />;
  const show = (cents: number) => whole(cents, data.currency);
  const difference = data.then.points[YEAR] - data.now.points[YEAR];
  const spare = Math.max(0, data.incomeCents - data.billsCents - (life ?? data.lifeCents));
  const changed = life !== undefined || extra > 0;
  return (
    <>
      <PageHeader title="Your future" />
      <div className="space-y-3">
        <Card>
          <div>
            <Note>On {formatDay(addMonths(today, YEAR))} you will have</Note>
            <Big>{show(data.then.points[YEAR])}</Big>
            <Note>{!changed ? 'if you live as now' : Math.abs(difference) < 100 ? 'the same as living as now' : `${show(Math.abs(difference))} ${difference > 0 ? 'more' : 'less'} than living as now`}</Note>
          </div>
          <Chart now={data.now.points.slice(0, YEAR + 1)} then={data.then.points.slice(0, YEAR + 1)} end={monthName(addMonths(today, YEAR).slice(0, 7))} />
          <Note>All you own minus your debts.{changed ? ' Dashed: living as now. Solid: with your changes below.' : ''}</Note>
        </Card>
        <Card title="What if">
          <Slider label="Daily life, a month" value={life ?? data.lifeCents} min={Math.floor((data.lifeCents * 0.4) / STEP) * STEP} max={Math.max(STEP * 10, Math.ceil((data.lifeCents * 1.6) / STEP) * STEP)} text={show(life ?? data.lifeCents)} onChange={setLife} />
          {data.now.interestCents > 0 || data.now.debtFree ? <Slider label="Extra to debts, a month" value={extra} min={0} max={Math.max(extra, Math.ceil(spare / STEP) * STEP, STEP)} text={show(extra)} onChange={setExtra} /> : null}
          <button type="button" className="btn-ghost min-h-11 w-full" disabled={!changed} onClick={() => { setLife(undefined); setExtra(0); }}>Back to how I live now</button>
        </Card>
        <Card title="What happens when">
          {data.then.pots.map((pot) => <Line key={pot.potId} name={`${pot.name} is full`} amount={pot.fullIn ? monthName(pot.fullIn) : 'Not in 3 years'} />)}
          {(data.now.interestCents > 0 || data.now.debtFree) && <Line name="No debts" sub={data.then.interestCents > 0 ? `${show(data.then.interestCents)} of interest until then` : undefined} amount={data.then.debtFree ? monthName(data.then.debtFree) : 'Not in 3 years'} />}
          {data.then.pots.length === 0 && !data.now.debtFree && data.now.interestCents === 0 && <Note>Give a pot an amount, and the day it is full shows here.</Note>}
        </Card>
        <p className="px-1 text-xs text-ink-faint">{data.basis}</p>
      </div>
    </>
  );
}

function Slider({ label, value, min, max, text, onChange }: { label: string; value: number; min: number; max: number; text: string; onChange: (value: number) => void }) {
  return (
    <label className="block">
      <span className="flex justify-between gap-3 text-[15px]">
        <span className="font-medium">{label}</span>
        <span className="tabular font-semibold">{text}</span>
      </span>
      <input type="range" data-no-tab-swipe className="h-11 w-full accent-accent-solid" min={min} max={max} step={STEP} value={value} onChange={(event) => onChange(Number(event.target.value))} />
    </label>
  );
}

const WIDTH = 334;
const HEIGHT = 150;

function Chart({ now, then, end }: { now: number[]; then: number[]; end: string }) {
  const all = [...now, ...then];
  const low = Math.min(...all);
  const span = Math.max(...all) - low || 1;
  const x = (place: number) => 6 + (place * (WIDTH - 12)) / (now.length - 1);
  const y = (cents: number) => HEIGHT - 12 - ((cents - low) * (HEIGHT - 24)) / span;
  const path = (points: number[]) => points.map((cents, place) => `${place ? 'L' : 'M'}${x(place).toFixed(1)} ${y(cents).toFixed(1)}`).join('');
  return (
    <figure>
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="w-full" role="img" aria-label="What you own minus what you owe over the next year">
        <path d={path(now)} fill="none" className="stroke-ink-faint" strokeWidth={2} strokeDasharray="4 4" />
        <path d={path(then)} fill="none" className="stroke-accent-solid" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />
        <circle cx={x(then.length - 1)} cy={y(then[then.length - 1])} r={5} className="fill-accent-solid" />
      </svg>
      <figcaption className="flex justify-between text-xs text-ink-muted"><span>Today</span><span>{end}</span></figcaption>
    </figure>
  );
}
