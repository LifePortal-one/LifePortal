'use client';

import Link from 'next/link';
import { useState } from 'react';
import { CASHFLOW_CADENCES, EXPENSE_CATEGORIES, type Cadence, type Currency, type Expense, type FxContext, type IncomeSource } from '@life-portal/shared-types';
import { addMonths, describeRecurrence, diffDays, formatCents, formatDay, lineKind, monthlyEquivalentCents, occurrencesBetween, toDisplayCents } from '@life-portal/shared-domain';
import { AppShell, PageHeader } from '../../components/app-shell';
import { Card, Divider, Line, MONEY_FILL, Note, useToday, whole } from '../../components/money/parts';
import { ErrorNote, Field, Input, Modal, MoneyInput, Select, Spinner } from '../../components/ui';
import { api } from '../../lib/api';
import { useAction, useApi, useDefaultCurrency } from '../../lib/hooks';

interface Overview {
  today: string;
  currency: Currency;
  incomes: IncomeSource[];
  expenses: Expense[];
  fx: FxContext;
}

/** What comes in and goes out on known days. Everyday spending is not planned here (LP-615). */
export default function BillsPage() {
  return (
    <AppShell>
      <PageHeader title="Bills and salary" />
      <Bills />
    </AppShell>
  );
}

function Bills() {
  const today = useToday();
  const { data, error } = useApi<Overview>(today ? `/cashflow?today=${today}` : null);
  const [income, setIncome] = useState<IncomeSource | 'new' | null>(null);
  const [moving, setMoving] = useState<IncomeSource | null>(null);
  const [bill, setBill] = useState<Expense | 'new' | null>(null);
  if (error) return <ErrorNote message={(error as Error).message} />;
  if (!data || !today) return <Spinner label="Reading your bills…" />;

  const show = (cents: number) => whole(cents, data.currency);
  const monthly = (row: Pick<Expense, 'amountCents' | 'currency' | 'recurrence'>) => (row.recurrence ? toDisplayCents(monthlyEquivalentCents(row.amountCents, row.recurrence), row.currency, data.fx).cents : 0);
  const sum = (rows: readonly Pick<Expense, 'amountCents' | 'currency' | 'recurrence' | 'active'>[]) => rows.filter((row) => row.active).reduce((total, row) => total + monthly(row), 0);
  const repeating = data.expenses.filter((row) => row.recurrence);
  const bills = repeating.filter((row) => lineKind(row) === 'bill').sort((a, b) => monthly(b) - monthly(a));
  const plans = repeating.filter((row) => lineKind(row) === 'plan');
  const old = repeating.filter((row) => lineKind(row) === 'life');
  const once = data.expenses.filter((row) => !row.recurrence && (row.date ?? '') >= today).sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''));
  const row = (expense: Expense, place: number) => (
    <div key={expense.id} className="space-y-3">
      {place > 0 && <Divider />}
      <button type="button" className="block min-h-11 w-full" onClick={() => setBill(expense)}>
        <Line
          fill={expense.linkedLoanId ? MONEY_FILL.debt : expense.category === 'savings' ? MONEY_FILL.save : MONEY_FILL.bill}
          name={expense.label}
          sub={[expense.recurrence ? describeRecurrence(expense.recurrence) : expense.date && formatDay(expense.date), !expense.active && 'paused', expense.linkedLoanId && 'a debt', expense.linkedPersonalPlanId && 'from your plans'].filter(Boolean).join(' · ')}
          amount={formatCents(expense.amountCents, expense.currency)}
          under={expense.recurrence && expense.recurrence.cadence !== 'monthly' ? `about ${show(monthly(expense))} a month` : undefined}
        />
      </button>
    </div>
  );

  return (
    <div className="space-y-3">
      <Card title="Comes in" aside={data.incomes.length ? `${show(sum(data.incomes))} a month` : undefined}>
        {data.incomes.length === 0 && <Note>Add your salary, and the payday plan divides it.</Note>}
        {data.incomes.map((each, place) => {
          const moved = (each.arrivalOverrides ?? []).filter((one) => one.actualDay >= today || one.scheduledDay >= today).sort((a, b) => a.scheduledDay.localeCompare(b.scheduledDay))[0];
          return (
            <div key={each.id} className="space-y-2">
              {place > 0 && <Divider />}
              <button type="button" className="block min-h-11 w-full" onClick={() => setIncome(each)}>
                <Line fill={MONEY_FILL.life} name={each.label} sub={`${describeRecurrence(each.recurrence)}${moved ? ` · ${formatDay(moved.scheduledDay)} moved to ${formatDay(moved.actualDay)}` : ''}`} amount={formatCents(each.amountCents, each.currency)} />
              </button>
              <button type="button" className="min-h-11 text-sm text-accent" onClick={() => setMoving(each)}>It came on another day</button>
            </div>
          );
        })}
        <button type="button" className="btn-ghost min-h-11 w-full" onClick={() => setIncome('new')}>+ Add income</button>
      </Card>

      <Card title="Bills" aside={bills.length ? `${show(sum(bills))} a month` : undefined}>
        {bills.length === 0 && <Note>Rent, internet, subscriptions: what goes out whether you want it or not. Food, transport and fun do not belong here.</Note>}
        {bills.map(row)}
        <button type="button" className="btn-ghost min-h-11 w-full" onClick={() => setBill('new')}>+ Add a bill</button>
      </Card>

      {plans.length > 0 && <Card title="Debts and savings" aside={`${show(sum(plans))} a month`}>{plans.map(row)}</Card>}
      {once.length > 0 && <Card title="Once">{once.map(row)}</Card>}
      {old.length > 0 && (
        <Card title="Old everyday budgets" aside={`${show(sum(old))} a month`}>
          <Note>No longer used once there are three weeks of payments: daily life is then what you really spend, or what you set in the payday plan. You can remove them.</Note>
          {old.map(row)}
        </Card>
      )}
      <Link href="/money/payday" className="btn-ghost flex min-h-11 items-center justify-center">Payday plan</Link>

      {income && <IncomeForm income={income === 'new' ? undefined : income} today={today} onClose={() => setIncome(null)} />}
      {moving && <ArrivalModal income={moving} today={today} onClose={() => setMoving(null)} />}
      {bill && <BillForm bill={bill === 'new' ? undefined : bill} today={today} onClose={() => setBill(null)} />}
    </div>
  );
}

function IncomeForm({ income, today, onClose }: { income?: IncomeSource; today: string; onClose: () => void }) {
  const usual = useDefaultCurrency();
  const [label, setLabel] = useState(income?.label ?? '');
  const [amountCents, setAmountCents] = useState(income?.amountCents);
  const [currency, setCurrency] = useState<Currency | undefined>(income?.currency);
  const [day, setDay] = useState(String(income?.recurrence.dayOfMonth ?? 7));
  const { run, pending, error } = useAction();
  const monthly = !income || income.recurrence.cadence === 'monthly';
  const finish = (work: () => Promise<unknown>) => void run(work).then((ok) => ok && onClose());
  return (
    <Modal
      open
      onClose={onClose}
      title={income ? 'Change income' : 'Add income'}
      pending={pending}
      error={error}
      onSubmit={() => {
        const body = { label, amountCents, currency: currency ?? usual, ...(monthly ? { recurrence: { ...(income?.recurrence ?? { cadence: 'monthly', interval: 1, startDate: today }), dayOfMonth: Number(day) } } : {}) };
        finish(() => (income ? api.patch(`/cashflow/incomes/${income.id}`, body) : api.post('/cashflow/incomes', body)));
      }}
    >
      <Field label="Name"><Input required placeholder="Salary" value={label} onChange={(event) => setLabel(event.target.value)} /></Field>
      <Field label="Amount" hint="What really lands in the account."><MoneyInput required valueCents={amountCents} onChangeCents={setAmountCents} currency={currency ?? usual} onChangeCurrency={setCurrency} /></Field>
      {monthly && <Field label="Day of the month"><Input type="number" min="1" max="31" required value={day} onChange={(event) => setDay(event.target.value)} /></Field>}
      {income && <button type="button" className="btn-ghost min-h-11 w-full text-danger" disabled={pending} onClick={() => finish(() => api.delete(`/cashflow/incomes/${income.id}`))}>Remove {income.label}</button>}
    </Modal>
  );
}

const CADENCE: Record<Cadence, string> = { daily: 'Every day', weekly: 'Every week', monthly: 'Every month', yearly: 'Every year' };

/** A debt's repayment changed here is changed on Debts too: one row owns the amount. */
function BillForm({ bill, today, onClose }: { bill?: Expense; today: string; onClose: () => void }) {
  const usual = useDefaultCurrency();
  const [form, setForm] = useState({
    label: bill?.label ?? '',
    amountCents: bill?.amountCents,
    currency: bill?.currency as Currency | undefined,
    category: bill?.category ?? ('housing' as Expense['category']),
    cadence: (bill ? (bill.recurrence?.cadence ?? 'once') : 'monthly') as Cadence | 'once',
    day: String(bill?.recurrence?.dayOfMonth ?? 1),
    date: bill?.date ?? today,
    active: bill?.active ?? true,
  });
  const { run, pending, error } = useAction();
  const finish = (work: () => Promise<unknown>) => void run(work).then((ok) => ok && onClose());
  const once = form.cadence === 'once';
  const dated = form.cadence === 'monthly' || form.cadence === 'yearly';
  const linked = !!bill?.linkedLoanId || !!bill?.linkedPersonalPlanId;
  return (
    <Modal
      open
      onClose={onClose}
      title={bill ? 'Change it' : 'Add a bill'}
      pending={pending}
      error={error}
      onSubmit={() => {
        const main = { label: form.label, amountCents: form.amountCents, currency: form.currency ?? usual, category: form.category, active: form.active };
        const when = once
          ? { kind: 'one_off', date: form.date }
          : { kind: 'recurring', recurrence: { ...(bill?.recurrence ?? { interval: 1, startDate: today }), cadence: form.cadence, dayOfMonth: dated ? Number(form.day) : undefined } };
        // An old everyday budget stays one; what is added here is a bill.
        if (bill) return finish(() => api.patch(`/cashflow/expenses/${bill.id}`, linked || (bill.recurrence ? once : !once) ? main : { ...main, ...when }));
        finish(() => api.post('/cashflow/expenses', { ...main, ...when, settlement: 'manual' }));
      }}
    >
      {bill?.linkedLoanId && <Note>This pays a debt. Changing the amount changes when the debt ends, on the Debts screen too.</Note>}
      <Field label="What is it"><Input required placeholder="Rent" value={form.label} onChange={(event) => setForm({ ...form, label: event.target.value })} /></Field>
      <Field label="Amount"><MoneyInput required valueCents={form.amountCents} onChangeCents={(amountCents) => setForm({ ...form, amountCents })} currency={form.currency ?? usual} onChangeCurrency={(currency) => setForm({ ...form, currency })} /></Field>
      {!linked && (
        <div className="grid grid-cols-2 gap-3">
          <Field label="How often">
            <Select value={form.cadence} disabled={!!bill} onChange={(event) => setForm({ ...form, cadence: event.target.value as Cadence | 'once' })}>
              {CASHFLOW_CADENCES.map((each) => <option key={each} value={each}>{CADENCE[each]}</option>)}
              <option value="once">Just once</option>
            </Select>
          </Field>
          {once && <Field label="Date"><Input type="date" required value={form.date} onChange={(event) => setForm({ ...form, date: event.target.value })} /></Field>}
          {dated && <Field label="Day of the month"><Input type="number" min="1" max="31" value={form.day} onChange={(event) => setForm({ ...form, day: event.target.value })} /></Field>}
        </div>
      )}
      {!linked && (
        <Field label="Kind">
          <Select value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value as Expense['category'] })}>
            {EXPENSE_CATEGORIES.map((each) => <option key={each} value={each}>{each}</option>)}
          </Select>
        </Field>
      )}
      {bill && (
        <label className="flex min-h-11 items-center gap-3 text-[15px]">
          <input type="checkbox" className="h-5 w-5 shrink-0 accent-accent-solid" checked={form.active} onChange={(event) => setForm({ ...form, active: event.target.checked })} />
          Still going on
        </label>
      )}
      {bill && <button type="button" className="btn-ghost min-h-11 w-full text-danger" disabled={pending} onClick={() => finish(() => api.delete(`/cashflow/expenses/${bill.id}`))}>Remove {bill.label}</button>}
    </Modal>
  );
}

/**
 * "The salary landed early" — moves one scheduled occurrence to the day the money really
 * arrived. A move, never an extra income event: the budgeted occurrence and the captured bank
 * message must stay one payday, or it would be counted twice.
 */
function ArrivalModal({
  income,
  today,
  onClose,
}: {
  income: IncomeSource;
  today: string;
  onClose: () => void;
}) {
  // The occurrences a move plausibly concerns: last month's (paid late) through two months out.
  const candidates = occurrencesBetween(income.recurrence, addMonths(today, -1), addMonths(today, 2));
  const closest = candidates.reduce(
    (best, day) =>
      best == null || Math.abs(diffDays(today, day)) < Math.abs(diffDays(today, best)) ? day : best,
    undefined as string | undefined,
  );
  const [scheduledDay, setScheduledDay] = useState(closest ?? '');
  const [actualDay, setActualDay] = useState(today);
  const { run, pending, error } = useAction();
  const overrides = income.arrivalOverrides ?? [];

  const save = (next: { scheduledDay: string; actualDay: string }[]) =>
    run(() => api.patch(`/cashflow/incomes/${income.id}`, { arrivalOverrides: next }));

  return (
    <Modal
      open
      onClose={onClose}
      title="Salary landed on another day"
      submitLabel="Move it"
      pending={pending}
      error={error}
      onSubmit={async () => {
        if (!scheduledDay || !actualDay) return;
        const ok = await save([
          ...overrides
            .filter((o) => o.scheduledDay !== scheduledDay)
            .map((o) => ({ scheduledDay: o.scheduledDay, actualDay: o.actualDay })),
          { scheduledDay, actualDay },
        ]);
        if (ok) onClose();
      }}
    >
      <p className="text-xs text-ink-muted">
        This moves that one payday — the balance, the free-money window and “next salary” all
        recalculate around the real date. It never adds a second payment.
      </p>
      {candidates.length === 0 ? (
        <p className="text-xs text-warning">
          This income has no occurrences around today to move.
        </p>
      ) : (
        <Field label="Which payday">
          <Select value={scheduledDay} onChange={(e) => setScheduledDay(e.target.value)}>
            {candidates.map((day) => (
              <option key={day} value={day}>
                {formatDay(day)}
              </option>
            ))}
          </Select>
        </Field>
      )}
      <Field label="It actually landed on" hint="Or will land — a known early payment counts too.">
        <Input
          type="date"
          required
          value={actualDay}
          onChange={(e) => setActualDay(e.target.value)}
        />
      </Field>

      {overrides.length > 0 && (
        <div>
          <p className="text-xs font-medium text-ink-muted">Already moved</p>
          <ul className="mt-1 divide-y divide-border rounded-lg border border-border">
            {overrides.map((o) => (
              <li
                key={o.scheduledDay}
                className="flex items-center justify-between gap-3 px-3 py-1.5"
              >
                <span className="text-xs text-ink-muted">
                  {formatDay(o.scheduledDay)} → {formatDay(o.actualDay)}
                </span>
                <button
                  type="button"
                  className="text-[11px] text-ink-faint hover:text-danger"
                  disabled={pending}
                  onClick={() =>
                    void save(
                      overrides
                        .filter((other) => other.scheduledDay !== o.scheduledDay)
                        .map((other) => ({
                          scheduledDay: other.scheduledDay,
                          actualDay: other.actualDay,
                        })),
                    )
                  }
                >
                  undo
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Modal>
  );
}
