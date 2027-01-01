'use client';

import Link from 'next/link';
import { useState } from 'react';
import type { Currency, PotView, SavingsOverview } from '@life-portal/shared-types';
import { cameIn, formatCents, formatDay } from '@life-portal/shared-domain';
import { AppShell, PageHeader } from '../../../components/app-shell';
import { sendAnswer } from '../../../components/money/answer-sheet';
import { Big, Card, Fill, Line, monthName, Note, potFill, Stack, useToday, whole } from '../../../components/money/parts';
import { ErrorNote, Field, Input, Modal, MoneyInput, Select, Spinner } from '../../../components/ui';
import { api } from '../../../lib/api';
import { useAction, useApi } from '../../../lib/hooks';

export default function SavingsPage() {
  return (
    <AppShell>
      <Savings />
    </AppShell>
  );
}

function aim(pot: PotView): string {
  if (pot.targetMonths) return `${pot.targetMonths} ${pot.targetMonths === 1 ? 'month' : 'months'} of bills and daily life`;
  return pot.by ? `By ${formatDay(pot.by)}` : pot.goalCents === undefined ? 'No limit' : 'No date';
}

function Savings() {
  const today = useToday();
  const { data, error } = useApi<SavingsOverview>(today ? `/money/savings?today=${today}` : null);
  const [form, setForm] = useState<PotView | 'new' | null>(null);
  const [moving, setMoving] = useState<PotView | null>(null);
  const [choosing, setChoosing] = useState<string | null>(null);
  const { run, pending, error: failed } = useAction();
  if (error) return <ErrorNote message={(error as Error).message} />;
  if (!data || !today) return <Spinner label="Adding up your savings…" />;
  const show = (cents: number) => whole(cents, data.currency);
  const foot = (pot: PotView) => {
    if (pot.goalCents !== undefined && pot.savedCents >= pot.goalCents) return 'Full.';
    const each = pot.perPaydayCents > 0 ? `${show(pot.perPaydayCents)} each payday.` : 'Your plan gives it nothing this payday.';
    const end = pot.goalCents === undefined ? '' : pot.fullIn ? ` Full in ${monthName(pot.fullIn)}${pot.by && !pot.late ? ', in time' : ''} if you keep to the plan.` : ' Not full within ten years.';
    return `${each}${end}`;
  };
  return (
    <>
      <PageHeader title="Savings" />
      <div className="space-y-3">
        <Card>
          <div>
            <Note>In your savings</Note>
            <Big>{show(data.totalCents)}</Big>
          </div>
          <Stack parts={[...data.pots.map((pot, place) => ({ cents: pot.savedCents, fill: potFill(place) })), { cents: data.looseCents, fill: 'bg-border' }]} />
          {data.accounts.length > 0 ? <Note>{data.accounts.map((account) => `${show(account.totalCents)} in ${account.name}`).join(', ')}</Note> : <Note>Add your savings account, or cash you keep at home, to see it here. <Link href="/money/accounts" className="text-accent">Add one</Link></Note>}
          {data.looseCents >= 100 && data.pots.length > 0 && <Note>{show(data.looseCents)} of it is in no pot yet.</Note>}
          {data.looseCents <= -100 && <p className="text-[13px] text-warning">Your pots hold {show(-data.looseCents)} more than your savings accounts. Correct the account, or take some out of a pot.</p>}
        </Card>
        {data.questions.map((payment) => (
          <Card key={payment.id} title={`${formatCents(payment.amountCents, payment.currency)} ${cameIn(payment) ? 'left' : 'moved to'} savings, ${formatDay(payment.day)}`}>
            <Note>{cameIn(payment) ? 'Which pot did it come from?' : 'Which pot is it for?'}</Note>
            {failed && <ErrorNote message={failed} />}
            {choosing === payment.id || cameIn(payment) ? (
              <div className="flex flex-wrap gap-2">
                {[...data.pots.map((pot) => [pot.id, pot.name]), ['none', 'No pot']].map(([id, name]) => (
                  <button key={id} type="button" className="btn-ghost min-h-11" disabled={pending} onClick={() => void run(() => sendAnswer(payment.id, today, { to: 'savings', pot: id, ...(payment.move?.back ? { back: true } : {}), ...(payment.move?.short ? { short: true } : {}) }), { revalidate: false })}>{name}</button>
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <button type="button" className="btn-primary min-h-11" disabled={pending} onClick={() => void run(() => sendAnswer(payment.id, today, { to: 'savings', pot: 'usual' }), { revalidate: false })}>My usual split</button>
                <button type="button" className="btn-ghost min-h-11" onClick={() => setChoosing(payment.id)}>Choose a pot</button>
              </div>
            )}
          </Card>
        ))}
        {data.pots.map((pot, place) => (
          <Card key={pot.id}>
            <button type="button" className="block w-full" onClick={() => setForm(pot)}>
              <Line name={pot.name} sub={aim(pot)} amount={show(pot.savedCents)} under={pot.goalCents === undefined ? undefined : `of ${show(pot.goalCents)}`} />
            </button>
            <Fill ratio={pot.goalCents ? pot.savedCents / pot.goalCents : pot.savedCents > 0 ? 1 : 0} fill={potFill(place)} label={pot.name} />
            <div className="flex items-end justify-between gap-3">
              <p className={pot.late ? 'text-[13px] text-warning' : 'text-[13px] text-ink-muted'}>{foot(pot)}{pot.late && ' Later than you need it.'}</p>
              <button type="button" className="shrink-0 text-sm font-medium text-accent" onClick={() => setMoving(pot)}>Move money</button>
            </div>
          </Card>
        ))}
        {data.pots.length === 0 && (
          <Card title="Give your savings a purpose">
            <Note>A pot is a part of your savings with a name: three months of safety, a trip, a house. It can have an amount, a date, both, or no limit at all. No new bank account is needed.</Note>
          </Card>
        )}
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className="btn-ghost min-h-11" onClick={() => setForm('new')}>New pot</button>
          <Link href="/money/payday" className="btn-ghost flex min-h-11 items-center justify-center">Payday plan</Link>
        </div>
      </div>
      {form && <PotForm pot={form === 'new' ? undefined : form} overview={data} today={today} onClose={() => setForm(null)} />}
      {moving && <MoveForm pot={moving} overview={data} today={today} onClose={() => setMoving(null)} />}
    </>
  );
}

type Aim = 'amount' | 'months' | 'none';

function PotForm({ pot, overview, today, onClose }: { pot?: PotView; overview: SavingsOverview; today: string; onClose: () => void }) {
  const [name, setName] = useState(pot?.name ?? '');
  const [kind, setKind] = useState<Aim>(pot ? (pot.targetMonths ? 'months' : pot.targetCents ? 'amount' : 'none') : 'amount');
  const [target, setTarget] = useState(pot?.targetCents);
  const [months, setMonths] = useState(String(pot?.targetMonths ?? 3));
  const [by, setBy] = useState(pot?.by ?? '');
  const [currency, setCurrency] = useState<Currency>(pot?.currency ?? overview.currency);
  const [start, setStart] = useState<number>();
  const [accountId, setAccountId] = useState(pot?.accountId ?? '');
  const { run, pending, error } = useAction();
  const save = () =>
    run(() => {
      const body = { name: name.trim(), targetCents: kind === 'amount' ? (target ?? null) : null, targetMonths: kind === 'months' ? Number(months) : null, by: kind !== 'none' && by ? by : null, accountId: accountId || null };
      return pot ? api.patch(`/money/pots/${pot.id}`, body) : api.post(`/money/pots?today=${today}`, { ...body, currency, ...(start ? { startCents: start } : {}) });
    }).then((ok) => ok && onClose());
  return (
    <Modal open onClose={onClose} title={pot ? pot.name : 'New pot'} onSubmit={() => void save()} pending={pending} error={error}>
      <Field label="Name"><Input required maxLength={60} placeholder="Japan trip" value={name} onChange={(event) => setName(event.target.value)} /></Field>
      <Field label="How much it needs">
        <Select value={kind} onChange={(event) => setKind(event.target.value as Aim)}>
          <option value="amount">An amount</option>
          <option value="months">Some months of my life, for safety</option>
          <option value="none">No limit</option>
        </Select>
      </Field>
      {kind === 'amount' && <Field label="Amount"><MoneyInput required valueCents={target} onChangeCents={setTarget} currency={currency} {...(pot ? {} : { onChangeCurrency: setCurrency })} /></Field>}
      {kind === 'months' && <Field label="Months of bills and daily life" hint="Three is a good start; six if your income is uneven."><Input required type="number" min={1} max={60} value={months} onChange={(event) => setMonths(event.target.value)} /></Field>}
      {kind !== 'none' && <Field label="Needed by" hint="Leave empty if there is no date."><Input type="date" min={today} value={by} onChange={(event) => setBy(event.target.value)} /></Field>}
      {overview.accounts.length > 1 && (
        <Field label="Kept in">
          <Select value={accountId} onChange={(event) => setAccountId(event.target.value)}>
            <option value="">{overview.accounts[0].name}</option>
            {overview.accounts.slice(1).map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
          </Select>
        </Field>
      )}
      {!pot && <Field label="Already saved for it" hint={overview.looseCents > 0 ? `${whole(overview.looseCents, overview.currency)} of your savings is in no pot.` : undefined}><MoneyInput valueCents={start} onChangeCents={setStart} currency={currency} /></Field>}
      {pot && <button type="button" className="text-sm text-danger" disabled={pending} onClick={() => void run(() => api.delete(`/money/pots/${pot.id}`)).then((ok) => ok && onClose())}>Delete this pot (its money stays in your savings)</button>}
    </Modal>
  );
}

function MoveForm({ pot, overview, today, onClose }: { pot: PotView; overview: SavingsOverview; today: string; onClose: () => void }) {
  const [way, setWay] = useState<'in' | 'out'>(pot.savedCents > 0 ? 'out' : 'in');
  const [other, setOther] = useState('');
  const [cents, setCents] = useState<number>();
  const { run, pending, error } = useAction();
  const save = () => run(() => api.post(`/money/pots/move?today=${today}`, { ...(way === 'out' ? { fromPotId: pot.id, ...(other ? { toPotId: other } : {}) } : { toPotId: pot.id, ...(other ? { fromPotId: other } : {}) }), amountCents: cents, currency: overview.currency })).then((ok) => ok && onClose());
  return (
    <Modal open onClose={onClose} title={`Move money: ${pot.name}`} onSubmit={() => void save()} submitLabel="Move" pending={pending} error={error}>
      <Note>Only the label on your savings changes. Nothing moves in your bank.</Note>
      <Field label="Which way">
        <Select value={way} onChange={(event) => setWay(event.target.value as 'in' | 'out')}>
          <option value="in">Into {pot.name}</option>
          <option value="out">Out of {pot.name}</option>
        </Select>
      </Field>
      <Field label={way === 'in' ? 'From' : 'To'}>
        <Select value={other} onChange={(event) => setOther(event.target.value)}>
          <option value="">Savings in no pot</option>
          {overview.pots.filter((each) => each.id !== pot.id).map((each) => <option key={each.id} value={each.id}>{each.name}</option>)}
        </Select>
      </Field>
      <Field label="Amount"><MoneyInput required valueCents={cents} onChangeCents={setCents} currency={overview.currency} /></Field>
    </Modal>
  );
}
