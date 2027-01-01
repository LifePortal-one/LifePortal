'use client';

import Link from 'next/link';
import { useState } from 'react';
import type { MoneyOverview, PaydayView, PlanGive, PlanLine, PlanPart } from '@life-portal/shared-types';
import { formatDay } from '@life-portal/shared-domain';
import { AppShell, PageHeader } from '../../../components/app-shell';
import { Big, Card, Divider, Line, MONEY_FILL, Note, potFill, Stack, useToday, whole } from '../../../components/money/parts';
import { ErrorNote, Input, Modal, MoneyInput, Select, Spinner } from '../../../components/ui';
import { api } from '../../../lib/api';
import { useAction, useApi } from '../../../lib/hooks';

export default function PaydayPage() {
  return (
    <AppShell>
      <Payday />
    </AppShell>
  );
}

function Payday() {
  const today = useToday();
  const { data, error } = useApi<{ payday: PaydayView | null }>(today ? `/money/payday?today=${today}` : null);
  const overview = useApi<MoneyOverview>(today ? `/money?today=${today}` : null);
  const [editing, setEditing] = useState(false);
  const [living, setLiving] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);
  if (error ?? overview.error) return <ErrorNote message={((error ?? overview.error) as Error).message} />;
  if (!data || !overview.data || !today) return <Spinner label="Dividing your salary…" />;
  const { payday } = data;
  if (!payday)
    return (
      <>
        <PageHeader title="Payday plan" />
        <Card title="First, your salary">
          <Note>Add how much you earn and on which day, and the app divides it: bills, daily life, debts, savings and stocks.</Note>
          <Link href="/cashflow" className="btn-primary flex min-h-11 items-center justify-center">Add my salary</Link>
        </Card>
      </>
    );
  const show = (cents: number) => whole(cents, payday.currency);
  const pots = overview.data.pots;
  const fillOf = (part: Pick<PlanPart, 'to' | 'targetId'>) => (part.to === 'debt' ? MONEY_FILL.debt : part.to === 'stocks' ? MONEY_FILL.stock : potFill(pots.findIndex((pot) => pot.id === part.targetId)));
  const away = payday.parts.reduce((sum, part) => sum + part.cents, 0);
  const open = payday.steps.filter((step) => !step.done).length;
  const copy = (id: string, cents: number) => void navigator.clipboard?.writeText((cents / 100).toFixed(2)).then(() => setCopied(id), () => undefined);
  return (
    <>
      <PageHeader title={payday.arrived ? 'Your salary arrived' : 'Payday plan'} subtitle={`From ${formatDay(payday.from)}${payday.until ? ` until ${formatDay(payday.until)}` : ''}`} />
      <div className="space-y-3">
        <Card>
          <Big>{show(payday.incomeCents)}</Big>
          <Stack parts={[{ cents: payday.billsCents, fill: MONEY_FILL.bill }, { cents: payday.lifeCents, fill: MONEY_FILL.life }, ...payday.parts.map((part) => ({ cents: part.cents, fill: fillOf(part) })), { cents: payday.leftCents, fill: 'bg-border' }]} />
          {overview.data.overspent && <p className="text-sm text-danger">{show(overview.data.overspent.cents)} over so far: taken from savings because money ran out.</p>}
          {payday.shortCents > 0 && <p className="text-sm text-danger">Bills and daily life need {show(payday.shortCents)} more than this salary, so there is nothing to put away. Cut daily life first: it is the part you decide.</p>}
        </Card>
        <Card title="Spend" aside={show(payday.billsCents + payday.lifeCents)}>
          <Line fill={MONEY_FILL.bill} name="Bills" sub="Rent, internet, subscriptions" amount={show(payday.billsCents)} />
          <Line fill={MONEY_FILL.life} name="Daily life" sub={`About ${show(payday.lifePerDayCents)} a day, spent as you like. ${payday.lifeBasis === 'set' ? 'You set this' : payday.lifeBasis === 'real' ? 'Your real average' : 'From your old budget, until there are enough payments'}`} amount={show(payday.lifeCents)} />
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className="btn-ghost min-h-11" onClick={() => setLiving(true)}>Change daily life</button>
            <Link href="/cashflow" className="btn-ghost flex min-h-11 items-center justify-center">Change bills</Link>
          </div>
        </Card>
        <Card title="Put away" aside={show(away)}>
          {payday.parts.length === 0 && <Note>Nothing yet. Make a pot for something you want, or add a debt, and the plan fills itself in.</Note>}
          {payday.parts.length > 0 && <Note>In this order</Note>}
          {payday.parts.map((part) => <Line key={part.lineId} fill={fillOf(part)} name={`${part.to === 'debt' ? 'Debt: ' : part.to === 'pot' ? 'Savings: ' : ''}${part.name}`} sub={part.cents > 0 ? part.why : 'Gets nothing this payday'} amount={show(part.cents)} />)}
          {payday.leftCents > 0 && payday.parts.length > 0 && <Line fill="bg-border" name="Left over" sub="Stays on your card" amount={show(payday.leftCents)} />}
          {payday.parts.length > 0 && (<><Divider /><Note>When a pot is full or a debt is paid, its money goes to the next one.</Note></>)}
        </Card>
        {payday.steps.length > 0 && (
          <Card title={open ? `${open} of ${payday.steps.length} ${payday.steps.length === 1 ? 'move' : 'moves'} left to make in your bank` : 'All moves made'}>
            {open > 0 && <Note>Tap one to copy the amount. It ticks itself off when the bank’s text arrives.</Note>}
            {payday.steps.map((step) => {
              const left = step.cents - step.doneCents;
              const row = <Line fill={step.to === 'debt' ? MONEY_FILL.debt : step.to === 'stocks' ? MONEY_FILL.stock : MONEY_FILL.save} name={step.name} sub={step.done ? show(step.doneCents) : copied === step.id ? 'Amount copied' : step.doneCents > 0 ? `${show(step.doneCents)} done, ${show(left)} to go` : step.detail} amount={step.done ? 'Done' : show(left)} />;
              return step.done ? <div key={step.id}>{row}</div> : <button key={step.id} type="button" className="block w-full" onClick={() => copy(step.id, left)}>{row}</button>;
            })}
          </Card>
        )}
        <Link href="/money/coach?ask=plan" className="btn-primary flex min-h-11 items-center justify-center">Ask the AI for the best plan</Link>
        <button type="button" className="btn-ghost min-h-11 w-full" onClick={() => setEditing(true)}>Change the plan</button>
        {payday.plan.starting && payday.parts.length > 0 && <p className="text-center text-xs text-ink-faint">This is the app’s own plan: what you agreed to pay first, then dates, dear debts, safety, and the rest.</p>}
      </div>
      {living && <LifeForm payday={payday} today={today} onClose={() => setLiving(false)} />}
      {editing && <PlanForm payday={payday} overview={overview.data} today={today} onClose={() => setEditing(false)} />}
    </>
  );
}

/** One amount for everything that is no bill: how it is spent is theirs to decide. */
function LifeForm({ payday, today, onClose }: { payday: PaydayView; today: string; onClose: () => void }) {
  const [cents, setCents] = useState<number | undefined>(payday.lifeMonthCents);
  const { run, pending, error } = useAction();
  const save = (value: number | null) => void run(() => api.put(`/money/life?today=${today}`, { cents: value })).then((ok) => ok && onClose());
  return (
    <Modal open onClose={onClose} title="Daily life, a month" onSubmit={() => { if (cents) save(cents); }} pending={pending} error={error}>
      <Note>Everything that is not a bill, a debt or savings. Only the total is planned.</Note>
      <MoneyInput required currency={payday.currency} valueCents={cents} onChangeCents={setCents} />
      {payday.realLifeCents !== undefined && <Note>You really spend about {whole(payday.realLifeCents, payday.currency)} a month.</Note>}
      {payday.lifeBasis === 'set' && <button type="button" className="btn-ghost min-h-11 w-full" disabled={pending} onClick={() => save(null)}>Use my real average</button>}
    </Modal>
  );
}

const GIVES: Record<PlanLine['to'], [PlanGive, string][]> = {
  debt: [['agreed', 'What was agreed'], ['fixed', 'An amount'], ['percent', 'A percentage'], ['rest', 'All that is left']],
  pot: [['fixed', 'An amount'], ['percent', 'A percentage'], ['byDate', 'Enough by its date'], ['rest', 'All that is left']],
  stocks: [['fixed', 'An amount'], ['percent', 'A percentage'], ['rest', 'All that is left']],
};

function PlanForm({ payday, overview, today, onClose }: { payday: PaydayView; overview: MoneyOverview; today: string; onClose: () => void }) {
  const [lines, setLines] = useState(payday.plan.lines);
  const { run, pending, error } = useAction();
  const nameOf = (line: PlanLine) => (line.to === 'stocks' ? 'Stocks' : line.to === 'debt' ? `Debt: ${overview.debts.find((debt) => debt.id === line.targetId)?.name ?? 'paid'}` : `Savings: ${overview.pots.find((pot) => pot.id === line.targetId)?.name ?? 'deleted pot'}`);
  const change = (place: number, over: Partial<PlanLine>) => setLines((old) => old.map((line, at) => (at === place ? { ...line, ...over } : line)));
  const move = (place: number, by: number) => setLines((old) => { const next = [...old]; const [line] = next.splice(place, 1); next.splice(place + by, 0, line); return next; });
  const add = [...overview.debts.map((debt) => ({ to: 'debt' as const, targetId: debt.id, label: `Debt: ${debt.name}` })), ...overview.pots.map((pot) => ({ to: 'pot' as const, targetId: pot.id, label: `Savings: ${pot.name}` })), { to: 'stocks' as const, targetId: undefined, label: 'Stocks' }];
  /** Above the first line that takes all that is left, or it would get nothing. */
  const insert = ({ to, targetId }: (typeof add)[number]) =>
    setLines((old) => {
      const last = old.findIndex((line) => line.give === 'rest');
      const place = last < 0 ? old.length : last;
      return [...old.slice(0, place), { id: crypto.randomUUID(), to, ...(targetId ? { targetId } : {}), give: 'fixed' }, ...old.slice(place)];
    });
  const save = (work: () => Promise<unknown>) => void run(work).then((ok) => ok && onClose());
  return (
    <Modal open wide onClose={onClose} title="Change the plan" onSubmit={() => save(() => api.put(`/money/plan?today=${today}`, { lines, currency: payday.currency }))} pending={pending} error={error}>
      <Note>Filled from the top down, with what is left after bills and daily life. Something can be in it twice: a little first, and all that is left at the end.</Note>
      {lines.map((line, place) => (
        <div key={line.id} className="space-y-2 rounded-xl border border-border p-3">
          <div className="flex items-center gap-2">
            <p className="min-w-0 flex-1 text-[15px] font-medium">{nameOf(line)}</p>
            <button type="button" className="btn-ghost h-11 w-11 shrink-0 p-0" aria-label={`Move ${nameOf(line)} up`} disabled={place === 0} onClick={() => move(place, -1)}>↑</button>
            <button type="button" className="btn-ghost h-11 w-11 shrink-0 p-0" aria-label={`Move ${nameOf(line)} down`} disabled={place === lines.length - 1} onClick={() => move(place, 1)}>↓</button>
            <button type="button" className="btn-ghost h-11 w-11 shrink-0 p-0" aria-label={`Remove ${nameOf(line)}`} onClick={() => setLines((old) => old.filter((_, at) => at !== place))}>✕</button>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Select className={line.give === 'fixed' || line.give === 'percent' ? undefined : 'col-span-2'} aria-label="How much it gets" value={line.give} onChange={(event) => change(place, { give: event.target.value as PlanGive })}>
              {GIVES[line.to].map(([give, label]) => <option key={give} value={give}>{label}</option>)}
            </Select>
            {line.give === 'fixed' && <MoneyInput required currency={payday.currency} valueCents={line.cents} onChangeCents={(cents) => change(place, { cents })} />}
            {line.give === 'percent' && <Input required aria-label="Percent of what is left after bills and daily life" type="number" min={1} max={100} placeholder="10" value={line.pct ?? ''} onChange={(event) => change(place, { pct: Number(event.target.value) || undefined })} />}
          </div>
          {line.upToMonths && <Note>Stops once it covers {line.upToMonths === 1 ? 'one month' : `${line.upToMonths} months`} of bills and daily life.</Note>}
        </div>
      ))}
      <Select aria-label="Add to the plan" value="" onChange={(event) => insert(add[Number(event.target.value)])}>
        <option value="">Add…</option>
        {add.map((each, place) => <option key={each.label} value={place}>{each.label}</option>)}
      </Select>
      {!payday.plan.starting && <button type="button" className="text-sm text-accent" disabled={pending} onClick={() => save(() => api.delete(`/money/plan?today=${today}`))}>Use the app’s own plan again</button>}
    </Modal>
  );
}
