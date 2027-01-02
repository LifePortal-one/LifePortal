'use client';

import { useState } from 'react';
import type { BankText, Currency, SpendKind, SpendPayment } from '@life-portal/shared-types';
import { formatCents, formatDay, isTransferRoute } from '@life-portal/shared-domain';
import { api } from '../lib/api';
import { useAction, useApi, useDefaultCurrency } from '../lib/hooks';
import { Chip, EmptyState, ErrorNote, EstimateMark, Field, Input, Modal, MoneyInput, Select, Spinner } from './ui';

const BANK_LABEL: Record<string, string> = { bog: 'BOG', tbc: 'TBC' };

/** Who it was with, or what it was when the bank named nobody (LP-576). */
export function paymentName(payment: Pick<SpendPayment, 'merchant' | 'kind' | 'direction'>): string {
  // A card-to-card route label (`TBC_P2P`) says how the money came, not who sent it (LP-583).
  if (payment.merchant && !(payment.kind === 'transfer' && isTransferRoute(payment.merchant))) return payment.merchant;
  if (payment.kind === 'own') return 'Between my accounts';
  if (payment.kind === 'exchange') return 'Currency exchange';
  if (payment.kind === 'cash') return payment.direction === 'in' ? 'Cash put in' : 'Cash withdrawn';
  if (payment.kind === 'transfer') return payment.direction === 'in' ? 'Transfer in' : 'Transfer out';
  return 'No merchant given';
}

/** The other half: the bank's own words for an exchange, or a transfer that looks like it. */
export function PairNote({ payment }: { payment: SpendPayment }) {
  if (payment.kind === 'exchange' && payment.exchangedCents && payment.exchangedCurrency) {
    return <span className="tabular"> · for {formatCents(payment.exchangedCents, payment.exchangedCurrency)}</span>;
  }
  const pair = payment.likelyPair;
  if (!pair) return null;
  const same = pair.currency === payment.currency;
  return (
    <span className="tabular">
      {' '}
      · likely {same ? 'between my accounts' : `exchanged for ${formatCents(pair.amountCents, pair.currency)}`}
      <EstimateMark
        still
        basis={same ? 'The same amount left one bank and reached the other within a day.' : "A transfer the other way within a day, worth the same at the National Bank's rate."}
      />
    </span>
  );
}

/** LP-575: what the banks said that is no payment. Here to be seen and deleted; counts towards nothing. */
export function BankTextsModal({ onClose }: { onClose: () => void }) {
  const texts = useApi<BankText[]>('/spending/texts');
  const { run, pending, error } = useAction();

  return (
    <Modal open wide onClose={onClose} title="Other bank texts">
      <p className="mb-3 text-xs text-ink-muted">
        Declined payments and notices. They count towards no figure. Sign-in codes are never kept.
      </p>
      {texts.isLoading && <Spinner label="Fetching the texts…" />}
      {(texts.error || error) && <ErrorNote message={error ?? (texts.error as Error).message} />}
      {texts.data?.length === 0 && <EmptyState message="None yet." />}
      <ul className="space-y-3">
        {(texts.data ?? []).map((text) => (
          <li key={text.id} className="rounded-lg border border-border bg-surface p-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs text-ink-faint">
                {BANK_LABEL[text.bank]} · {formatDay(text.day)}
              </span>
              <button
                type="button"
                className="btn-ghost shrink-0 text-xs"
                disabled={pending}
                onClick={() =>
                  void run(async () => {
                    await api.delete(`/spending/texts/${text.id}`);
                    await texts.mutate();
                  })
                }
              >
                Delete
              </button>
            </div>
            <p className="mt-2 whitespace-pre-wrap break-words text-xs text-ink-muted">{text.raw}</p>
          </li>
        ))}
      </ul>
    </Modal>
  );
}

/**
 * Messages the parser could not read, each waiting to be completed or dismissed.
 *
 * An unparsed row counts towards no total, so a queue left alone quietly makes every other
 * figure on the page too small — which is why this flow exists at all.
 */
export function UnparsedModal({
  onClose,
  onChanged,
}: {
  onClose: () => void;
  onChanged: () => Promise<unknown>;
}) {
  const queue = useApi<SpendPayment[]>('/spending/payments?status=unparsed');
  const [completing, setCompleting] = useState<SpendPayment | null>(null);

  const refresh = async () => {
    await Promise.all([queue.mutate(), onChanged()]);
  };

  return (
    <Modal open wide onClose={onClose} title="Messages the app could not read">
      {queue.isLoading && <Spinner label="Fetching the queue…" />}
      {queue.error && <ErrorNote message={(queue.error as Error).message} />}
      {queue.data && queue.data.length === 0 && (
        <p className="text-xs text-ink-muted">The queue is empty — everything has been read.</p>
      )}

      {(queue.data ?? []).length > 0 && (
        <ul className="space-y-3">
          {(queue.data ?? []).map((payment) => (
            <UnparsedRow
              key={payment.id}
              payment={payment}
              onComplete={() => setCompleting(payment)}
              onChanged={refresh}
            />
          ))}
        </ul>
      )}

      {completing && (
        <PaymentModal
          existing={completing}
          onClose={() => setCompleting(null)}
          onChanged={refresh}
        />
      )}
    </Modal>
  );
}

function UnparsedRow({
  payment,
  onComplete,
  onChanged,
}: {
  payment: SpendPayment;
  onComplete: () => void;
  onChanged: () => Promise<unknown>;
}) {
  const { run, pending } = useAction();

  return (
    <li className="rounded-lg border border-border bg-surface p-3">
      <div className="flex flex-wrap items-center gap-2">
        <Chip tone="warn">unread</Chip>
        {payment.bank && <Chip>{BANK_LABEL[payment.bank] ?? payment.bank}</Chip>}
        <span className="text-xs text-ink-faint">
          {formatDay(payment.day)} · {timeOf(payment.at)}
        </span>
      </div>

      <p className="mt-2 whitespace-pre-wrap break-words text-xs text-ink-muted">
        {payment.raw ?? 'The message text was not kept.'}
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" className="btn-primary" onClick={onComplete}>
          Fill it in
        </button>
        <button
          type="button"
          className="btn-ghost"
          disabled={pending}
          onClick={() =>
            void run(async () => {
              await api.delete(`/spending/payments/${payment.id}`);
              await onChanged();
            })
          }
        >
          Not a payment
        </button>
      </div>
    </li>
  );
}

/**
 * Adds a payment by hand, and doubles as the form that completes an unparsed message: giving one
 * an amount is what records it.
 */
export function PaymentModal({
  existing,
  onClose,
  onChanged,
}: {
  existing?: SpendPayment;
  onClose: () => void;
  onChanged: () => Promise<unknown>;
}) {
  const defaultCurrency = useDefaultCurrency();
  const completing = existing?.status === 'unparsed';
  const [form, setForm] = useState({
    // An unparsed row stores 0 until the owner says otherwise; showing that as an amount would
    // invite them to leave it.
    amountCents: existing && !completing ? existing.amountCents : undefined,
    currency: existing?.currency as Currency | undefined,
    merchant: existing?.merchant ?? '',
    cardLast4: existing?.cardLast4 ?? '',
    direction: existing?.direction ?? 'out',
    kind: existing?.kind ?? ('payment' as SpendKind | 'payment'),
    at: localInputValue(existing ? new Date(existing.at) : new Date()),
    notReallySpentCents: existing?.notReallySpentCents,
  });
  const { run, pending, error } = useAction();
  const currency = form.currency ?? defaultCurrency;

  return (
    <Modal
      open
      onClose={onClose}
      title={completing ? 'What was this message?' : existing ? 'Edit payment' : 'Add a payment'}
      submitLabel={completing ? 'Record it' : existing ? 'Save' : 'Add payment'}
      pending={pending}
      error={error}
      onSubmit={async () => {
        const body = {
          amountCents: form.amountCents,
          currency,
          merchant: form.merchant || undefined,
          direction: form.direction,
          kind: form.kind,
          // Sent as an instant; the server decides which day it belongs to from the profile's
          // day-start hour, exactly as it does for an ingested message.
          at: new Date(form.at).toISOString(),
          notReallySpentCents: form.notReallySpentCents,
        };
        const ok = await run(async () => {
          await (existing
            ? // On PATCH an empty card field is sent as '' — "no card" — so clearing it works.
              api.patch(`/spending/payments/${existing.id}`, {
                ...body,
                cardLast4: form.cardLast4,
              })
            : api.post('/spending/payments', {
                ...body,
                cardLast4: form.cardLast4 || undefined,
              }));
          await onChanged();
        });
        if (ok) onClose();
      }}
    >
      {completing && (
        <p className="whitespace-pre-wrap break-words rounded-lg border border-border bg-surface px-3 py-2 text-xs text-ink-muted">
          {existing?.raw ?? 'The message text was not kept.'}
        </p>
      )}

      <Field label="How much">
        <MoneyInput
          required
          valueCents={form.amountCents}
          onChangeCents={(cents) => setForm({ ...form, amountCents: cents })}
          currency={currency}
          onChangeCurrency={(next) => setForm({ ...form, currency: next })}
        />
      </Field>

      <Field label="Who to" hint="Recorded so you recognise it. Nothing reads it.">
        <Input
          placeholder="Carrefour"
          value={form.merchant}
          onChange={(event) => setForm({ ...form, merchant: event.target.value })}
        />
      </Field>

      <Field label="What it is" hint={form.kind === 'payment' ? undefined : 'Not counted as spending until you say what it was for.'}>
        <Select value={form.kind} onChange={(event) => setForm({ ...form, kind: event.target.value as SpendKind | 'payment' })}>
          <option value="payment">Purchase</option>
          <option value="transfer">Transfer</option>
          <option value="own">Between my accounts</option>
          <option value="exchange">Currency exchange</option>
          <option value="cash">Cash withdrawal</option>
        </Select>
      </Field>

      <div className="grid grid-cols-2 gap-3">
        <Field label="Direction">
          <Select
            value={form.direction}
            onChange={(event) =>
              setForm({ ...form, direction: event.target.value as SpendPayment['direction'] })
            }
          >
            <option value="out">Money out</option>
            <option value="in">Money in</option>
          </Select>
        </Field>
        <Field label="When">
          <Input
            type="datetime-local"
            value={form.at}
            onChange={(event) => setForm({ ...form, at: event.target.value })}
          />
        </Field>
      </div>

      <Field
        label="Card last four"
        hint="Counts the payment against that card’s account."
      >
        <Input
          inputMode="numeric"
          maxLength={4}
          placeholder="4821"
          value={form.cardLast4}
          onChange={(event) =>
            setForm({ ...form, cardLast4: event.target.value.replace(/\D/g, '') })
          }
        />
      </Field>

      <Field label="Paid back" hint="A share someone returned, or a refund. Leave blank if none.">
        <MoneyInput
          valueCents={form.notReallySpentCents}
          onChangeCents={(cents) => setForm({ ...form, notReallySpentCents: cents })}
          currency={currency}
        />
      </Field>
    </Modal>
  );
}

/** The wall-clock time of a payment, in the reader's zone — which is the phone's. */
export function timeOf(at: string): string {
  const parsed = new Date(at);
  if (Number.isNaN(parsed.getTime())) return at;
  return parsed.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
}

/** `YYYY-MM-DDTHH:mm` in local time, which is what `datetime-local` accepts. */
function localInputValue(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
