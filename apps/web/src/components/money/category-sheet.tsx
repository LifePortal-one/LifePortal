'use client';

import clsx from 'clsx';
import { useState } from 'react';
import type { SortingView, SpendCategory, SpendPayment } from '@life-portal/shared-types';
import { categoryPath, formatCents, formatDay, splitsFor } from '@life-portal/shared-domain';
import { api } from '../../lib/api';
import { useAction, useApi } from '../../lib/hooks';
import { paymentName, PaymentModal, timeOf } from '../payments-panel';
import { ErrorNote, Modal, MoneyInput, Spinner } from '../ui';
import { CategoryPicker, type Picked } from './category-picker';
import { Divider, Note, refreshMoney } from './parts';

/** What a payment is filed under, in words: "Groceries", or "Groceries · Gifts" when it is split. */
export const sortedAs = (payment: SpendPayment, categories: readonly SpendCategory[]) =>
  (payment.sorted?.parts ?? []).map((part) => categories.find((each) => each.id === part.categoryId)?.name ?? 'Deleted').join(' · ') || undefined;

/** Who said so, as the small word beside it. */
export const saidBy = ({ sorted }: SpendPayment) => (!sorted ? undefined : sorted.by === 'person' ? 'You said' : `AI ${sorted.confidence ?? 0}%`);

/** LP-615: one payment's category: agree with the AI, pick another, or split it, for this one or for the whole shop. */
export function CategorySheet({ payment, today, onClose }: { payment: SpendPayment; today: string; onClose: () => void }) {
  const sorting = useApi<SortingView>(`/spending/sorting?today=${today}`);
  const [just, setJust] = useState<boolean>();
  /** The categories it is being split into, to begin with. */
  const [splitting, setSplitting] = useState<readonly string[] | null>(null);
  const [editing, setEditing] = useState(false);
  const { run, pending, error } = useAction();
  if (editing) return <PaymentModal existing={payment} onClose={onClose} onChanged={refreshMoney} />;

  const data = sorting.data;
  const group = data && payment.shop ? [...data.questions, ...data.sure, ...data.answered].find((each) => each.key === payment.shop) : undefined;
  // One answer for the shop is the usual case; not where this payment has its own, or the shop differs each time.
  const many = (group?.count ?? 0) > 1 && !!payment.shop;
  const one = just ?? (!group || !!payment.decision || !!group.answer?.differs);
  const named = data && sortedAs(payment, data.categories);
  const nameOf = (id: string) => data?.categories.find((each) => each.id === id)?.name ?? 'Deleted';
  const before = data ? splitsFor(payment, data.splits) : [];
  const single = payment.sorted?.parts.length === 1 ? payment.sorted.parts[0].categoryId : undefined;
  const save = (work: () => Promise<unknown>) => void run(async () => { await work(); await refreshMoney(); }, { revalidate: false }).then((ok) => ok && onClose());
  const decide = (body: object) => api.put(`/spending/payments/${payment.id}/decision?today=${today}`, body);
  const answerShop = (answer: object) => api.put(`/spending/sorting/answers?today=${today}`, { answers: [{ key: payment.shop, ...answer }] });
  const pick = (picked: Picked) =>
    save(async () => {
      if (one || !payment.shop) return decide({ kind: 'sorted', parts: [picked] });
      if (payment.decision) await decide({ kind: 'none' });
      return answerShop(picked);
    });
  const where = group?.kind === 'amount' ? 'of this amount so far' : group?.kind === 'cash' ? 'cash withdrawals' : `at ${group?.name}`;

  return (
    <Modal open onClose={onClose} title="What was it for?">
      <div>
        <p className="tabular text-2xl font-bold">{formatCents(payment.amountCents, payment.currency)}</p>
        <Note>{paymentName(payment)} · {formatDay(payment.day)} {timeOf(payment.at)}{payment.notReallySpentCents ? ` · ${formatCents(payment.notReallySpentCents, payment.currency)} paid back` : ''}</Note>
      </div>
      {(error || sorting.error) && <ErrorNote message={error ?? (sorting.error as Error).message} />}
      {!data ? <Spinner label="Opening…" /> : splitting ? (
        <Split payment={payment} start={splitting} categories={data.categories} pending={pending} onBack={() => setSplitting(null)} onSave={(parts) => save(() => decide({ kind: 'sorted', parts }))} />
      ) : (
        <>
          <div className="rounded-xl border border-border p-3">
            <p className="text-[15px] font-semibold">{payment.notSpending ? 'Not spending' : ((single && categoryPath(data.categories, single)) ?? named ?? 'Not sorted yet')}</p>
            <Note>{payment.notSpending || payment.sorted?.by === 'person' ? 'You said' : payment.sorted ? `The AI thinks so, ${payment.sorted.confidence}% sure` : 'Pick what it was for'}</Note>
          </div>
          {many && (
            <div className="grid grid-cols-2 gap-2" role="group" aria-label="What your answer is for">
              {([[false, `All ${group?.count} ${where}`], [true, 'Only this one']] as const).map(([value, label]) => (
                <button key={label} type="button" aria-pressed={one === value} className={clsx('btn min-h-11 break-words border text-sm', one === value ? 'border-accent-solid bg-accent-solid text-on-accent' : 'border-border')} onClick={() => setJust(value)}>{label}</button>
              ))}
            </div>
          )}
          {!one && <Note>The next ones {group?.kind === 'amount' ? 'are asked about again' : 'get the same answer'}.</Note>}
          {single && payment.sorted?.by === 'ai' && <button type="button" className="btn-primary min-h-11 w-full" disabled={pending} onClick={() => pick({ categoryId: single })}>Yes, {named}</button>}
          {before.length > 0 && (
            <div className="space-y-2">
              <p className="text-sm font-medium">Split it as before</p>
              <div className="flex flex-wrap gap-2">
                {before.map((parts) => <button key={parts.join()} type="button" disabled={pending} className="min-h-11 rounded-full border border-accent-solid px-3.5 text-sm font-semibold text-accent" onClick={() => setSplitting(parts)}>{parts.map(nameOf).join(' + ')}</button>)}
              </div>
            </div>
          )}
          <CategoryPicker categories={data.categories} current={payment.sorted?.by === 'person' ? single : undefined} disabled={pending} onPick={pick} />
          <Divider />
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-ghost min-h-11" onClick={() => setSplitting([])}>Split it</button>
            {many && !one && <button type="button" className="btn-ghost min-h-11" disabled={pending} onClick={() => save(() => answerShop({ differs: true }))}>Differs each time</button>}
            {payment.shop && !one && <button type="button" className="btn-ghost min-h-11" disabled={pending} onClick={() => save(() => answerShop({ notSpending: true }))}>Not spending</button>}
            {(payment.decision || group?.answer) && <button type="button" className="btn-ghost min-h-11" disabled={pending} onClick={() => save(() => (payment.decision ? decide({ kind: 'none' }) : answerShop({ clear: true })))}>Take my answer back</button>}
            <button type="button" className="btn-ghost min-h-11" onClick={() => setEditing(true)}>Edit or paid back</button>
            <button type="button" className="btn-ghost min-h-11 text-danger" disabled={pending} onClick={() => { if (window.confirm('Delete this payment?')) save(() => api.delete(`/spending/payments/${payment.id}`)); }}>Delete</button>
          </div>
          {payment.raw && <details className="text-[13px] text-ink-muted"><summary className="min-h-11 cursor-pointer py-3">What the bank wrote</summary><p className="whitespace-pre-wrap break-words">{payment.raw}</p></details>}
        </>
      )}
    </Modal>
  );
}

interface Part { categoryId?: string; newCategory?: string; groupId?: string; amountCents?: number }

/** One payment, several purposes: fuel and a coffee. The first takes what the others leave, so it always adds up. */
function Split({ payment, start, categories, pending, onBack, onSave }: { payment: SpendPayment; start: readonly string[]; categories: readonly SpendCategory[]; pending: boolean; onBack: () => void; onSave: (parts: Part[]) => void }) {
  const [parts, setParts] = useState<Part[]>(() => (start.length ? start.map((categoryId) => ({ categoryId })) : payment.sorted?.parts.length ? payment.sorted.parts.map(({ categoryId, cents }, place) => ({ categoryId, ...(place ? { amountCents: cents } : {}) })) : []));
  const [adding, setAdding] = useState(parts.length < 2);
  const total = payment.amountCents - (payment.notReallySpentCents ?? 0);
  const left = total - parts.slice(1).reduce((sum, part) => sum + (part.amountCents ?? 0), 0);
  const name = (part: Part) => part.newCategory ?? categories.find((each) => each.id === part.categoryId)?.name ?? 'Deleted';
  const ready = parts.length > 1 && left >= 0 && parts.slice(1).every((part) => part.amountCents);
  return (
    <div className="space-y-3">
      {parts.map((part, place) => (
        <div key={part.categoryId ?? part.newCategory} className="flex items-center gap-2">
          <p className="min-w-0 flex-1 break-words text-[15px] font-medium">{name(part)}</p>
          {place === 0 ? <p className={clsx('tabular text-[15px] font-semibold', left < 0 && 'text-danger')}>{formatCents(left, payment.currency)}</p> : <div className="w-36"><MoneyInput required currency={payment.currency} valueCents={part.amountCents} onChangeCents={(amountCents) => setParts((old) => old.map((each, at) => (at === place ? { ...each, amountCents } : each)))} /></div>}
          <button type="button" className="btn-ghost h-11 w-11 shrink-0 p-0" aria-label={`Remove ${name(part)}`} onClick={() => setParts((old) => old.filter((_, at) => at !== place).map((each, at) => (at ? each : { ...each, amountCents: undefined })))}>✕</button>
        </div>
      ))}
      {adding || parts.length < 2 ? (
        <>
          <p className="text-sm font-medium">{parts.length ? 'And what else?' : 'What was most of it?'}</p>
          <CategoryPicker categories={categories} without={parts.flatMap((part) => part.categoryId ?? [])} disabled={pending} onPick={(picked) => { setParts((old) => [...old, picked]); setAdding(false); }} />
        </>
      ) : parts.length < 10 && <button type="button" className="text-sm text-accent" onClick={() => setAdding(true)}>+ Another part</button>}
      {left < 0 && <p className="text-sm text-danger">The parts come to more than the payment.</p>}
      <div className="grid grid-cols-2 gap-2">
        <button type="button" className="btn-ghost min-h-11" onClick={onBack}>Back</button>
        <button type="button" className="btn-primary min-h-11" disabled={pending || !ready} onClick={() => onSave(parts.map((part, place) => (place ? part : { ...part, amountCents: undefined })))}>Save</button>
      </div>
    </div>
  );
}
