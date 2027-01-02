'use client';

import clsx from 'clsx';
import { useRef, useState } from 'react';
import type { ReceiptItem, ReceiptView, SpendCategory, SpendPayment, SpendProject } from '@life-portal/shared-types';
import { addsUp, categoryPath, formatCents, receiptGap, receiptParts, type ReceiptPart } from '@life-portal/shared-domain';
import { api } from '../../lib/api';
import { useAction, useApi } from '../../lib/hooks';
import { mealPhotoBase64 } from '../../lib/media';
import { ErrorNote, Field, Input, MoneyInput, Select, Spinner } from '../ui';
import { Line, Note, refreshMoney } from './parts';
import { ME, ProjectSelect } from './project-picker';

/** Small print needs the pixels; what a request may hold sets the limit. */
const EDGE = 2000;
const SMALLER = 1400;
const PHOTO_CHARS = 1_800_000;
const PHOTOS_MAX = 4;

const receiptPath = (payment: SpendPayment) => `/spending/payments/${payment.id}/receipt`;
export const useReceipt = (payment: SpendPayment) => useApi<ReceiptView>(payment.direction === 'in' ? null : receiptPath(payment));

/** What the payment's sheet says of its receipt. */
export const receiptLabel = (view?: ReceiptView) => (!view?.receipt ? 'Add the receipt' : view.receipt.items.length ? `Receipt: ${view.receipt.items.length} ${view.receipt.items.length === 1 ? 'product' : 'products'}` : 'Receipt');

/** LP-623: a payment's receipt: its photos, the products read from them, and the split they make. */
export function Receipt({ payment, view, categories, projects, onBack, onUse, onChange }: { payment: SpendPayment; view: ReturnType<typeof useReceipt>; categories: readonly SpendCategory[]; projects: readonly SpendProject[]; onBack: () => void; onUse: (parts: ReceiptPart[]) => void; onChange: (parts: ReceiptPart[]) => void }) {
  const file = useRef<HTMLInputElement>(null);
  const { run, pending, error } = useAction();
  const [doing, setDoing] = useState<string>();
  const [shown, setShown] = useState<number>();
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  if (!view.data) return view.error ? <ErrorNote message={(view.error as Error).message} /> : <Spinner label="Opening the receipt…" />;
  const { receipt, canKeep, canRead, allowed } = view.data;
  const items = receipt?.items ?? [];
  const other = receipt?.otherCents ?? 0;
  const path = receiptPath(payment);
  const act = (label: string, work: () => Promise<unknown>) => {
    setDoing(label);
    return run(async () => { await work(); await refreshMoney(); }, { revalidate: false }).finally(() => setDoing(undefined));
  };
  const add = (files: File[]) => void act('Keeping the photo…', async () => {
    for (const each of files.slice(0, PHOTOS_MAX)) {
      let photo = await mealPhotoBase64(each, EDGE);
      if (photo.length > PHOTO_CHARS) photo = await mealPhotoBase64(each, SMALLER);
      await api.post(`${path}/photos`, { photo });
    }
  });
  const read = () => void act('Reading the products. This can take a minute…', () => api.post(`${path}/read`, {}));
  const save = (next: ReceiptItem[], otherCents = other, currency = receipt?.currency) => void act('Saving…', () => api.put(path, { items: next, otherCents, ...(currency ? { currency } : {}) })).then((ok) => ok && setEditing(null));
  const currency = receipt?.currency ?? payment.currency;
  const gap = receipt && receiptGap(receipt, payment);
  const parts = receipt && receiptParts(receipt, payment, new Set(categories.map((each) => each.id)));
  const nameOf = (id?: string) => (id && categories.some((each) => each.id === id) ? categoryPath(categories, id) : undefined);
  const forWhom = (id?: string) => projects.find((each) => each.id === id)?.name;
  const without = items.filter((each) => !nameOf(each.categoryId)).length;
  const photo = shown === undefined ? undefined : receipt?.photos[shown];

  return (
    <div className="space-y-3">
      {error && <ErrorNote message={error} />}
      {receipt && receipt.photos.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {receipt.photos.map((each, place) => (
            <button key={each.url} type="button" aria-pressed={shown === place} aria-label={`Photo ${place + 1}`} className={clsx('h-20 w-16 shrink-0 overflow-hidden rounded-xl border', shown === place ? 'border-accent-solid' : 'border-border')} onClick={() => setShown(shown === place ? undefined : place)}>
              <img src={each.url} alt="" className="h-full w-full object-cover object-top" />
            </button>
          ))}
        </div>
      )}
      {photo && <img src={photo.url} alt="The receipt" width={photo.width} height={photo.height} className="h-auto w-full rounded-xl border border-border" />}
      {pending && doing && <Spinner label={doing} />}

      {!items.length && !pending && (
        <>
          {!receipt?.photos.length && <Note>Take a photo of it, flat and in good light. A long one can be up to {PHOTOS_MAX} photos, from top to bottom.</Note>}
          {receipt && receipt.photos.length > 0 && canRead && !allowed && (
            <div className="space-y-2 rounded-xl border border-border p-3">
              <p className="text-[15px] font-semibold">Let the AI read your receipts?</p>
              <Note>The photos go to Anthropic with the names of your categories. A receipt can also show a name, the shop, the time or the last digits of a card. It does not get this payment, your account or your other payments. They do not train on it. Each receipt is sent only when you tap to read it.</Note>
              <button type="button" className="btn-primary min-h-11 w-full" onClick={() => void act('Reading the products. This can take a minute…', async () => { await api.put('/spending/receipts/allowed', { allowed: true }); await api.post(`${path}/read`, {}); })}>Allow and read it</button>
            </div>
          )}
          {receipt && receipt.photos.length > 0 && canRead && allowed && <button type="button" className="btn-primary min-h-11 w-full" onClick={read}>Read the products</button>}
        </>
      )}

      {items.length > 0 && (
        <>
          <div className="space-y-2">
            {items.map((item, place) => editing === place ? (
              <ItemForm key={place} item={item} currency={currency} categories={categories} projects={projects} whole={forWhom(payment.project?.id)} pending={pending} onCancel={() => setEditing(null)} onSave={(next) => save(items.map((each, at) => (at === place ? next : each)))} onRemove={() => save(items.filter((_, at) => at !== place))} />
            ) : (
              <button key={place} type="button" className="block min-h-11 w-full" onClick={() => setEditing(place)}>
                <Line name={item.name} sub={[item.printed, [nameOf(item.categoryId) ?? 'No category yet', forWhom(item.projectId)].filter(Boolean).join(' for ')].filter(Boolean).join(' · ')} amount={formatCents(item.cents, currency)} under={item.unsure && <span className="font-semibold text-warning">Check this</span>} />
              </button>
            ))}
            {other !== 0 && <Line name={other > 0 ? 'Service or other charge' : 'Discount'} amount={formatCents(other, currency)} />}
          </div>
          {gap === undefined || !receipt ? (
            <div className="space-y-2">
              <Note>The receipt is in {currency} and the payment in {payment.currency}, so the total cannot be checked. The split keeps the same proportions.</Note>
              <button type="button" className="min-h-11 text-sm font-semibold text-accent" disabled={pending} onClick={() => save(items, undefined, payment.currency)}>It is in {payment.currency} too</button>
            </div>
          ) : addsUp(gap) ? <Note>Adds up to the payment.</Note> : (
            <p className="text-sm text-danger">{gap > 0 ? `${formatCents(gap, currency)} of the payment is not in the list.` : `The list comes to ${formatCents(-gap, currency)} more than the payment.`} Tap a line to correct it{gap > 0 ? ', or add what is missing' : ''}.</p>
          )}
          {addsUp(gap) && without > 0 && <p className="text-sm text-danger">{without} {without === 1 ? 'product has' : 'products have'} no category yet. Tap to choose.</p>}
          {parts && (
            <div className="space-y-2 rounded-xl border border-border p-3">
              <p className="text-[15px] font-semibold">{parts.length > 1 ? 'Split it like this?' : 'All of it is one category'}</p>
              {parts.map((part) => <Line key={`${part.categoryId}${part.projectId ?? ''}`} name={[nameOf(part.categoryId), forWhom(part.projectId)].filter(Boolean).join(' for ')} amount={formatCents(part.cents, payment.currency)} />)}
              <div className={clsx('grid gap-2', parts.length > 1 && 'grid-cols-2')}>
                <button type="button" className="btn-primary min-h-11" disabled={pending} onClick={() => onUse(parts)}>{parts.length > 1 ? 'Use this split' : 'Use this category'}</button>
                {parts.length > 1 && <button type="button" className="btn-ghost min-h-11" disabled={pending} onClick={() => onChange(parts)}>Change it</button>}
              </div>
            </div>
          )}
        </>
      )}
      {editing === 'new' && <ItemForm item={{ name: '', cents: gap && gap > 0 ? gap : 0 }} currency={currency} categories={categories} projects={projects} whole={forWhom(payment.project?.id)} pending={pending} onCancel={() => setEditing(null)} onSave={(next) => save([...items, next])} />}

      <input ref={file} type="file" accept="image/*" multiple className="hidden" aria-label="Photo of the receipt" onChange={(event) => { const files = [...(event.target.files ?? [])]; event.target.value = ''; if (files.length) add(files); }} />
      <div className="flex flex-wrap gap-2">
        {canKeep && (receipt?.photos.length ?? 0) < PHOTOS_MAX && <button type="button" className={clsx('min-h-11', receipt?.photos.length ? 'btn-ghost' : 'btn-primary w-full')} disabled={pending} onClick={() => file.current?.click()}>{receipt?.photos.length ? '+ Another photo' : 'Add a photo'}</button>}
        {editing !== 'new' && <button type="button" className="btn-ghost min-h-11" disabled={pending} onClick={() => setEditing('new')}>{items.length ? '+ Add a line' : 'Type it in'}</button>}
        {items.length > 0 && receipt && receipt.photos.length > 0 && canRead && allowed && <button type="button" className="btn-ghost min-h-11" disabled={pending} onClick={() => { if (window.confirm('Read it again? Your corrections to this list are replaced.')) read(); }}>Read it again</button>}
        {receipt && <button type="button" className="btn-ghost min-h-11 text-danger" disabled={pending} onClick={() => { if (window.confirm('Remove this receipt? Its photos are deleted. A split you already use stays.')) void act('Removing…', () => api.delete(path)).then((ok) => { if (ok) onBack(); }); }}>Remove the receipt</button>}
      </div>
      {!canKeep && <Note>Photos cannot be kept on this server. You can type the products in.</Note>}
      {canRead && allowed && <button type="button" className="min-h-11 w-full text-sm text-ink-muted underline" disabled={pending} onClick={() => void act('Saving…', () => api.put('/spending/receipts/allowed', { allowed: false }))}>Stop letting the AI read receipts</button>}
      <button type="button" className="btn-ghost min-h-11 w-full" onClick={onBack}>Back to the payment</button>
    </div>
  );
}

/** One line. Not a form: this is shown inside a dialog. */
function ItemForm({ item, currency, categories, projects, whole, pending, onCancel, onSave, onRemove }: { item: ReceiptItem; currency: string; categories: readonly SpendCategory[]; projects: readonly SpendProject[]; whole?: string; pending: boolean; onCancel: () => void; onSave: (item: ReceiptItem) => void; onRemove?: () => void }) {
  const [name, setName] = useState(item.name);
  const [cents, setCents] = useState<number | undefined>(item.cents || undefined);
  const [categoryId, setCategoryId] = useState(categories.some((each) => each.id === item.categoryId) ? (item.categoryId ?? '') : '');
  const [projectId, setProjectId] = useState(item.projectId ?? '');
  const named = categories.map(({ id, name: own }) => ({ id, path: categoryPath(categories, id) ?? own })).sort((a, b) => a.path.localeCompare(b.path));
  // Theirs now, so nothing to check any more.
  const done = (): ReceiptItem => ({ name: name.trim(), cents: cents ?? 0, ...(item.printed ? { printed: item.printed } : {}), ...(item.count ? { count: item.count } : {}), ...(item.unit ? { unit: item.unit } : {}), ...(categoryId ? { categoryId } : {}), ...(projectId ? { projectId } : {}) });
  return (
    <div className="space-y-3 rounded-xl border border-accent-solid p-3" role="group" aria-label={item.name || 'New line'}>
      {item.printed && <Note>On the receipt: {item.printed}</Note>}
      <Field label="Product"><Input maxLength={80} placeholder="Eggs, tip, a bag" value={name} onChange={(event) => setName(event.target.value)} /></Field>
      <Field label="Paid for it"><MoneyInput currency={currency} valueCents={cents} onChangeCents={setCents} /></Field>
      <Field label="Category">
        <Select value={categoryId} onChange={(event) => setCategoryId(event.target.value)}>
          <option value="">Choose</option>
          {named.map((each) => <option key={each.id} value={each.id}>{each.path}</option>)}
        </Select>
      </Field>
      {projects.length > 0 && <Field label="Who or what it was for"><ProjectSelect label="Who or what it was for" projects={projects} value={projectId} none={whole ?? ME} onChange={setProjectId} /></Field>}
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-primary min-h-11" disabled={pending || !name.trim()} onClick={() => onSave(done())}>Save</button>
        <button type="button" className="btn-ghost min-h-11" onClick={onCancel}>Cancel</button>
        {onRemove && <button type="button" className="btn-ghost min-h-11 text-danger" disabled={pending} onClick={onRemove}>Remove</button>}
      </div>
    </div>
  );
}
