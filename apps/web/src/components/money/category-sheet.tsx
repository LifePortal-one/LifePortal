'use client';

import clsx from 'clsx';
import { useState } from 'react';
import type { Repeats, ShopSplit, SortingView, SpendCategory, SpendPayment, SpendProject, SubscriptionsView } from '@life-portal/shared-types';
import { categoryPath, formatCents, formatDay, chargedCents, splitsFor, SPLIT_MAX, type ReceiptPart } from '@life-portal/shared-domain';
import { api } from '../../lib/api';
import { useAction, useApi } from '../../lib/hooks';
import { paymentName, PaymentModal, timeOf } from '../payments-panel';
import { ErrorNote, Modal, MoneyInput, Spinner } from '../ui';
import { CategoryPicker, type Picked } from './category-picker';
import { Receipt, receiptLabel, useReceipt } from './receipt';
import { ME, ProjectPicker, ProjectSelect, type PickedProject } from './project-picker';
import { sendAnswer } from './answer-sheet';
import { RepaidPicker, repaidText } from './repaid';
import { BankMessage, Divider, Note, refreshMoney } from './parts';

/** What a payment is filed under, in words: "Groceries", "Hosting for My app", or "Groceries · Gifts" when it is split. */
export const sortedAs = (payment: SpendPayment, categories: readonly SpendCategory[], projects: readonly SpendProject[] = []) =>
  (payment.sorted?.parts ?? [])
    .map((part) => {
      const project = projects.find((each) => each.id === part.projectId)?.name;
      return `${categories.find((each) => each.id === part.categoryId)?.name ?? 'Deleted'}${project ? ` for ${project}` : ''}`;
    })
    .join(' · ') || undefined;

/** `sortedAs` with the person's own categories and projects. */
export function useFiled() {
  const categories = useApi<SpendCategory[]>('/spending/categories');
  const projects = useApi<SpendProject[]>('/spending/projects');
  return (payment: SpendPayment) => sortedAs(payment, categories.data ?? [], projects.data ?? []);
}

/** Who said so, as the small word beside it. */
export const saidBy = ({ sorted }: SpendPayment) => (!sorted ? undefined : sorted.by === 'person' ? 'You said' : `AI ${sorted.confidence ?? 0}%`);

const EVERY: Record<Repeats, string> = { week: 'every week', month: 'every month', year: 'every year' };

/**
 * One payment: what it was (LP-615), who or what it is for and whether it repeats (LP-618). Each tap
 * is saved at once, for this payment or for the whole shop; agreeing or splitting closes the sheet.
 */
export function CategorySheet({ payment: given, today, onClose }: { payment: SpendPayment; today: string; onClose: () => void }) {
  const live = useApi<SpendPayment>(`/spending/payments/${given.id}`);
  const payment = live.data ?? given;
  const repeats = useApi<SubscriptionsView>(`/money/subscriptions?today=${today}`);
  const [project, setProject] = useState<PickedProject>();
  const sorting = useApi<SortingView>(`/spending/sorting?today=${today}`);
  const [just, setJust] = useState<boolean>();
  /** The categories it is being split into, to begin with. */
  const [splitting, setSplitting] = useState<ShopSplit['parts'] | null>(null);
  const [editing, setEditing] = useState(false);
  const receipt = useReceipt(payment);
  const [onReceipt, setOnReceipt] = useState(false);
  const [onRepaid, setOnRepaid] = useState(false);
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
  const keep = (work: () => Promise<unknown>) => run(async () => { await work(); await refreshMoney(); }, { revalidate: false });
  const save = (work: () => Promise<unknown>) => void keep(work).then((ok) => ok && onClose());
  const decide = (body: object) => api.put(`/spending/payments/${payment.id}/decision?today=${today}`, body);
  const answerShop = (answer: object) => api.put(`/spending/sorting/answers?today=${today}`, { answers: [{ key: payment.shop, ...answer }] });
  const answer = (picked: Picked) => async () => {
      if (one || !payment.shop) return decide({ kind: 'sorted', parts: [picked] });
      if (payment.decision) await decide({ kind: 'none' });
      return answerShop(picked);
  };
  // A shop's answer covers the next ones too; sums and cash are each for something else.
  const wide = group ? group.kind === 'shop' || group.kind === 'person' : !!payment.shop && !payment.kind && payment.direction !== 'in';
  const alone = wide && !many;
  const setFor = (picked: PickedProject, which: 'all' | 'about' | 'one') =>
    keep(async () => {
      if (which === 'one' || !payment.shop) return api.put(`/spending/payments/${payment.id}/project`, picked);
      if (payment.projectAnswer) await api.put(`/spending/payments/${payment.id}/project`, { clear: true });
      return api.put(`/spending/sorting/projects?today=${today}`, { key: payment.shop, ...picked, ...(which === 'about' ? { aboutCents: payment.amountCents, currency: payment.currency } : {}) });
    }).then((ok) => ok && setProject(undefined));
  /** LP-625: the only payment there so far. What was said of it goes with the choice: to the shop, or off it. */
  const choose = (only: boolean) => {
    setJust(only);
    if (!alone || only === one) return;
    const said = payment.sorted?.by === 'person' && single ? { categoryId: single } : undefined;
    const who: PickedProject | undefined = payment.project?.by !== 'person' ? undefined : payment.project.id ? { projectId: payment.project.id } : { none: true };
    const shopProject = (picked: object) => api.put(`/spending/sorting/projects?today=${today}`, { key: payment.shop, ...picked });
    const ownProject = (picked: object) => api.put(`/spending/payments/${payment.id}/project`, picked);
    void keep(async () => {
      // The new place first: if it stops half way, nothing said is lost.
      if (only) {
        if (said) await decide({ kind: 'sorted', parts: [said] });
        if (who && group?.project) { await ownProject(who); await shopProject({ clear: true }); }
        if (group?.answer) await answerShop({ clear: true });
      } else if (said && payment.decision) {
        await answerShop(said);
        if (who && payment.projectAnswer) { await shopProject(who); await ownProject({ clear: true }); }
        await decide({ kind: 'none' });
      }
    });
  };
  const repeat = repeats.data?.rows.find((each) => each.paymentIds.includes(payment.id));
  const setRepeats = (value: boolean | null) => void keep(() => api.put('/spending/sorting/repeats', { key: payment.shop, repeats: value }));
  const projectName = payment.project?.id && data?.projects.find((each) => each.id === payment.project?.id)?.name;
  const where = group?.kind === 'amount' ? 'of this amount so far' : group?.kind === 'cash' ? 'cash withdrawals' : `at ${group?.name}`;

  return (
    <Modal open onClose={onClose} title={onReceipt ? 'Receipt' : 'What was it for?'}>
      <div>
        <p className="tabular text-2xl font-bold">{formatCents(payment.amountCents, payment.currency)}</p>
        <Note>{paymentName(payment)} · {formatDay(payment.day)} {timeOf(payment.at)}{payment.notReallySpentCents ? ` · ${formatCents(payment.notReallySpentCents, payment.currency)} paid back` : ''}</Note>
        {payment.repaid?.length ? <p className="pt-1 text-[15px] font-semibold text-success">{repaidText(payment)}</p> : null}
      </div>
      {!onReceipt && <BankMessage payment={payment} />}
      {(error || sorting.error) && <ErrorNote message={error ?? (sorting.error as Error).message} />}
      {!data ? <Spinner label="Opening…" /> : onReceipt ? (
        <Receipt
          payment={payment}
          view={receipt}
          categories={data.categories}
          projects={data.projects}
          onBack={() => setOnReceipt(false)}
          onUse={(parts) => save(() => decide({ kind: 'sorted', parts: asSplit(parts) }))}
          onChange={(parts) => { setOnReceipt(false); setSplitting(asSplit(parts)); }}
        />
      ) : onRepaid ? (
        <RepaidPicker payment={payment} pending={pending} onBack={() => setOnRepaid(false)} onPick={([id]) => void run(() => sendAnswer(id, today, { to: 'repaid', forIds: [payment.id] }), { revalidate: false }).then((ok) => ok && setOnRepaid(false))} />
      ) : splitting ? (
        <Split payment={payment} start={splitting} categories={data.categories} projects={data.projects} pending={pending} onBack={() => setSplitting(null)} onSave={(parts) => save(() => decide({ kind: 'sorted', parts }))} />
      ) : (
        <>
          <div className="rounded-xl border border-border p-3">
            <p className="text-[15px] font-semibold">{payment.notSpending ? 'Not spending' : ((single && categoryPath(data.categories, single)) ?? named ?? 'Not sorted yet')}</p>
            <Note>{payment.notSpending || payment.sorted?.by === 'person' ? 'You said' : payment.sorted ? `The AI thinks so, ${payment.sorted.confidence}% sure` : 'Pick what it was for'}</Note>
            {projectName && <p className="pt-2 text-[15px] font-semibold">For {projectName}</p>}
            {projectName && payment.project?.by === 'ai' && <Note>The AI thinks so</Note>}
            {repeat && <p className="pt-2 text-[15px] font-semibold">{repeat.stopped ? 'Was a subscription' : 'Subscription'}, {EVERY[repeat.every]}</p>}
          </div>
          {payment.direction !== 'in' && receipt.data && <button type="button" className="btn-ghost min-h-11 w-full" onClick={() => setOnReceipt(true)}>{receiptLabel(receipt.data)}</button>}
          {(payment.repaid ?? []).map((each) => (
            <div key={each.id} className="flex items-center justify-between gap-3">
              <p className="min-w-0 text-[15px]">{formatCents(each.cents, payment.currency)} came back on {formatDay(each.day)}</p>
              <button type="button" className="btn-ghost min-h-11 shrink-0" disabled={pending} onClick={() => void run(() => sendAnswer(each.id, today, { to: 'none' }), { revalidate: false })}>Take it off</button>
            </div>
          ))}
          {payment.direction !== 'in' && <button type="button" className="btn-ghost min-h-11 w-full" onClick={() => setOnRepaid(true)}>{payment.repaid?.length ? 'Someone else paid me back' : 'Someone paid me back'}</button>}
          {(many || alone) && (
            <div className="grid grid-cols-2 gap-2" role="group" aria-label="What your answer is for">
              {([[false, alone ? `Always at ${group?.name ?? paymentName(payment)}` : `All ${group?.count} ${where}`], [true, 'Only this one']] as const).map(([value, label]) => (
                <button key={label} type="button" aria-pressed={one === value} className={clsx('btn min-h-11 break-words border text-sm', one === value ? 'border-accent-solid bg-accent-solid text-on-accent' : 'border-border')} disabled={pending} onClick={() => choose(value)}>{label}</button>
              ))}
            </div>
          )}
          {one && alone && <Note>Your answer stays with this payment. The next one there is sorted on its own.</Note>}
          {!one && <Note>The next ones {group?.kind === 'amount' ? 'are asked about again' : 'get the same answer'}.</Note>}
          {single && payment.sorted?.by === 'ai' && <button type="button" className="btn-primary min-h-11 w-full" disabled={pending} onClick={() => save(answer({ categoryId: single }))}>Yes, {named}</button>}
          {before.length > 0 && (
            <div className="space-y-2">
              <p className="text-sm font-medium">Split it as before</p>
              <div className="flex flex-wrap gap-2">
                {before.map((parts) => <button key={JSON.stringify(parts)} type="button" disabled={pending} className="min-h-11 rounded-full border border-accent-solid px-3.5 text-sm font-semibold text-accent" onClick={() => setSplitting(parts)}>{parts.map((part) => nameOf(part.categoryId)).join(' + ')}</button>)}
              </div>
            </div>
          )}
          <CategoryPicker categories={data.categories} current={payment.sorted?.by === 'person' ? single : undefined} disabled={pending} onPick={(picked) => void keep(answer(picked))} />
          <Divider />
          <p className="text-sm font-medium">{payment.askProject ? 'Who or what is this one for?' : 'Who or what is it for?'}</p>
          <ProjectPicker projects={data.projects} current={payment.askProject ? undefined : (payment.project?.id ?? '')} disabled={pending} onPick={(picked) => (wide && many ? setProject(picked) : void setFor(picked, wide && !one ? 'all' : 'one'))} />
          {project && group && (
            <div className="space-y-2 rounded-xl border border-border p-3" role="group" aria-label="Which payments">
              <p className="text-sm font-medium">Which payments?</p>
              <button type="button" className="btn-primary min-h-11 w-full break-words" disabled={pending} onClick={() => void setFor(project, 'all')}>All at {group.name}</button>
              <button type="button" className="btn-ghost min-h-11 w-full" disabled={pending} onClick={() => void setFor(project, 'about')}>Those of about {formatCents(payment.amountCents, payment.currency)}</button>
              <button type="button" className="btn-ghost min-h-11 w-full" disabled={pending} onClick={() => void setFor(project, 'one')}>Only this one</button>
            </div>
          )}
          <Divider />
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-ghost min-h-11" onClick={() => setSplitting([])}>Split it</button>
            {many && !one && <button type="button" className="btn-ghost min-h-11" disabled={pending} onClick={() => save(() => answerShop({ differs: true }))}>Differs each time</button>}
            {payment.shop && !one && <button type="button" className="btn-ghost min-h-11" disabled={pending} onClick={() => save(() => answerShop({ notSpending: true }))}>Not spending</button>}
            {(payment.decision || group?.answer) && <button type="button" className="btn-ghost min-h-11" disabled={pending} onClick={() => save(() => (payment.decision ? decide({ kind: 'none' }) : answerShop({ clear: true })))}>Take my answer back</button>}
            {group?.kind === 'shop' && <button type="button" className="btn-ghost min-h-11" disabled={pending} onClick={() => setRepeats(!repeat)}>{repeat ? 'Not a subscription' : 'It is a subscription'}</button>}
            <button type="button" className="btn-ghost min-h-11" onClick={() => setEditing(true)}>Edit or paid back</button>
            <button type="button" className="btn-ghost min-h-11 text-danger" disabled={pending} onClick={() => { if (window.confirm('Delete this payment?')) save(() => api.delete(`/spending/payments/${payment.id}`)); }}>Delete</button>
          </div>
          <button type="button" className="btn-primary min-h-11 w-full" disabled={pending} onClick={onClose}>Done</button>
        </>
      )}
    </Modal>
  );
}

/** The first part takes what the others leave. */
const asSplit = (parts: readonly ReceiptPart[]) => parts.map(({ cents, ...part }, place) => (place ? { ...part, amountCents: cents } : part));

interface Part { categoryId?: string; newCategory?: string; groupId?: string; amountCents?: number; projectId?: string }

/** One payment, several purposes: fuel and a coffee. The first takes what the others leave, so it always adds up. */
function Split({ payment, start, categories, projects, pending, onBack, onSave }: { payment: SpendPayment; start: ShopSplit['parts']; categories: readonly SpendCategory[]; projects: readonly SpendProject[]; pending: boolean; onBack: () => void; onSave: (parts: Part[]) => void }) {
  const [parts, setParts] = useState<Part[]>(() => (start.length ? start.map((part) => ({ ...part })) : payment.decision && payment.sorted?.by === 'person' ? payment.decision.parts.map((part) => ({ ...part })) : (payment.sorted?.parts ?? []).map(({ categoryId, projectId }) => ({ categoryId, ...(projectId ? { projectId } : {}) }))));
  const [adding, setAdding] = useState(parts.length < 2);
  /** All that was paid: what others paid back is taken off every part alike. */
  const total = chargedCents(payment);
  const left = total - parts.slice(1).reduce((sum, part) => sum + (part.amountCents ?? 0), 0);
  const name = (part: Part) => part.newCategory ?? categories.find((each) => each.id === part.categoryId)?.name ?? 'Deleted';
  const twice = parts.some((part, place) => parts.some((each, at) => at < place && !!part.categoryId && each.categoryId === part.categoryId && (each.projectId ?? '') === (part.projectId ?? '')));
  const ready = parts.length > 1 && !twice && left >= 0 && parts.slice(1).every((part) => part.amountCents);
  return (
    <div className="space-y-3">
      {parts.map((part, place) => (
        <div key={place} className="space-y-2">
        <div className="flex items-center gap-2">
          <p className="min-w-0 flex-1 break-words text-[15px] font-medium">{name(part)}</p>
          {place === 0 ? <p className={clsx('tabular text-[15px] font-semibold', left < 0 && 'text-danger')}>{formatCents(left, payment.currency)}</p> : <div className="w-36"><MoneyInput required currency={payment.currency} valueCents={part.amountCents} onChangeCents={(amountCents) => setParts((old) => old.map((each, at) => (at === place ? { ...each, amountCents } : each)))} /></div>}
          <button type="button" className="btn-ghost h-11 w-11 shrink-0 p-0" aria-label={`Remove ${name(part)}`} onClick={() => setParts((old) => old.filter((_, at) => at !== place).map((each, at) => (at ? each : { ...each, amountCents: undefined })))}>✕</button>
        </div>
        {projects.length > 0 && <ProjectSelect label={`Who or what ${name(part)} was for`} projects={projects} value={part.projectId ?? ''} none={payment.project?.id ? 'The same as the whole payment' : ME} onChange={(projectId) => setParts((old) => old.map((each, at) => (at === place ? { ...each, projectId: projectId || undefined } : each)))} />}
        </div>
      ))}
      {adding || parts.length < 2 ? (
        <>
          <p className="text-sm font-medium">{parts.length ? 'And what else?' : 'What was most of it?'}</p>
          <CategoryPicker categories={categories} without={projects.length ? [] : parts.flatMap((part) => part.categoryId ?? [])} disabled={pending} onPick={(picked) => { setParts((old) => [...old, picked]); setAdding(false); }} />
        </>
      ) : parts.length < SPLIT_MAX && <button type="button" className="text-sm text-accent" onClick={() => setAdding(true)}>+ Another part</button>}
      {twice && <p className="text-sm text-danger">Two parts are the same. Say one is for someone else, or remove it.</p>}
      {left < 0 && <p className="text-sm text-danger">The parts come to more than the payment.</p>}
      <div className="grid grid-cols-2 gap-2">
        <button type="button" className="btn-ghost min-h-11" onClick={onBack}>Back</button>
        <button type="button" className="btn-primary min-h-11" disabled={pending || !ready} onClick={() => onSave(parts.map((part, place) => (place ? part : { ...part, amountCents: undefined })))}>Save</button>
      </div>
    </div>
  );
}
