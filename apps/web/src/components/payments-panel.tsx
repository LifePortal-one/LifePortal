'use client';

import clsx from 'clsx';
import Link from 'next/link';
import { useState } from 'react';
import type {
  BankText,
  Currency,
  SpendAllocation,
  SpendKind,
  SpendPayment,
  WidgetTone,
} from '@life-portal/shared-types';
import { formatCents, formatDay, isSpending, isTransferRoute } from '@life-portal/shared-domain';
import { api } from '../lib/api';
import { useAction, useApi, useDefaultCurrency } from '../lib/hooks';
import type { SheetPayment } from './payment-sheet';
import {
  Chip,
  EmptyState,
  ErrorNote,
  EstimateMark,
  Field,
  Input,
  Modal,
  MoneyInput,
  Panel,
  Select,
  Spinner,
} from './ui';

const BANK_LABEL: Record<string, string> = { bog: 'BOG', tbc: 'TBC' };

function sourceLabel(payment: SpendPayment): string {
  if (payment.source === 'manual') return 'by hand';
  return `${payment.bank ? `${BANK_LABEL[payment.bank] ?? payment.bank} ` : ''}${payment.source === 'sms' ? 'message' : 'notification'}`;
}

/** Days of history rendered at a time in the full list. Older days are one tap away. */
const DAY_PAGE = 14;

/** How many recent payments the compact panel shows before "See all" takes over. */
const COMPACT_COUNT = 6;

/** A confirmation whose budget line has since been deleted. Shown, never dropped. */
export interface OrphanedAllocation {
  paymentId: string;
  expenseId: string;
  amountCents: number;
  forDay: string;
}

const KIND_LABEL: Record<SpendKind, string> = { transfer: 'transfer', own: 'between my accounts', exchange: 'exchange', cash: 'cash' };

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

/** What the owner has said about a payment, or that nothing has been said yet. */
export function decisionChip(payment: SpendPayment): { label: string; tone: WidgetTone } | null {
  if (payment.direction === 'in' || payment.status === 'unparsed') return null;
  if (payment.decision?.kind === 'confirmed') return { label: 'confirmed', tone: 'good' };
  if (payment.decision?.kind === 'custom') return { label: 'custom', tone: 'neutral' };
  // Counts for nothing until it is explained, so it is no projection either.
  if (payment.kind) return { label: KIND_LABEL[payment.kind], tone: 'neutral' };
  return { label: 'projected', tone: 'neutral' };
}

/**
 * The compact captured-payments panel: the last few payments, a way to add one by hand, and the
 * full history behind "See all". Amounts are always in the payment's own currency — the display
 * currency never touches a captured amount.
 */
export function PaymentsPanel({
  payments,
  displayCurrency,
  onOpen,
  onChanged,
}: {
  /** The overview's recent window, allocations included. Newest first. */
  payments?: SheetPayment[];
  displayCurrency: string;
  /** Opens the payment sheet, where a payment stops being a guess. */
  onOpen: (payment: SheetPayment) => void;
  onChanged: () => Promise<unknown>;
}) {
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<SpendPayment | null>(null);
  const [seeingAll, setSeeingAll] = useState(false);

  const recorded = (payments ?? []).filter((payment) => payment.status === 'recorded');
  const recent = recorded.slice(0, COMPACT_COUNT);

  return (
    <Panel
      title="Payments"
      description="What the banks' messages captured, newest first."
      actions={
        <>
          <button type="button" className="btn-ghost" onClick={() => setAdding(true)}>
            + Add one
          </button>
          <button type="button" className="btn-ghost" onClick={() => setSeeingAll(true)}>
            See all
          </button>
        </>
      }
    >
      {recent.length === 0 ? (
        <EmptyState
          message="Nothing captured yet. Once your phone forwards a bank message it lands here."
          action={
            <Link href="/spending/tokens" className="btn-primary">
              Set up capture
            </Link>
          }
        />
      ) : (
        <ul className="divide-y divide-border">
          {recent.map((payment) => {
            const chip = decisionChip(payment);
            return (
              <li key={payment.id}>
                <button
                  type="button"
                  className="flex w-full items-center justify-between gap-3 py-2 text-left"
                  onClick={() => onOpen(payment)}
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="truncate text-sm">{paymentName(payment)}</p>
                      {payment.direction === 'in' && <Chip tone="good">money in</Chip>}
                      {chip && <Chip tone={chip.tone}>{chip.label}</Chip>}
                    </div>
                    <p className="mt-0.5 text-xs text-ink-faint">
                      {formatDay(payment.day)} ·{' '}
                      {sourceLabel(payment)}
                      <PairNote payment={payment} />
                    </p>
                  </div>
                  <span
                    className={clsx(
                      'tabular shrink-0 text-sm font-medium',
                      payment.direction === 'in' ? 'text-success' : 'text-ink',
                    )}
                  >
                    {payment.direction === 'in' ? '+' : ''}
                    {formatCents(payment.amountCents, payment.currency)}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {adding && <PaymentModal onClose={() => setAdding(false)} onChanged={onChanged} />}
      {seeingAll && (
        <AllPaymentsModal
          overviewPayments={payments}
          displayCurrency={displayCurrency}
          onClose={() => setSeeingAll(false)}
          onOpen={onOpen}
          onEdit={(payment) => setEditing(payment)}
          onChanged={onChanged}
        />
      )}
      {/* After the full list in the tree: both are fixed at the same z-index, so the later
          sibling paints on top — the edit form opened from that list must cover it. */}
      {editing && (
        <PaymentModal existing={editing} onClose={() => setEditing(null)} onChanged={onChanged} />
      )}
    </Panel>
  );
}

/** The full capture history, grouped by day and paged, behind "See all". */
function AllPaymentsModal({
  overviewPayments,
  displayCurrency,
  onClose,
  onOpen,
  onEdit,
  onChanged,
}: {
  overviewPayments?: SheetPayment[];
  displayCurrency: string;
  onClose: () => void;
  onOpen: (payment: SheetPayment) => void;
  onEdit: (payment: SpendPayment) => void;
  onChanged: () => Promise<unknown>;
}) {
  const [visibleDays, setVisibleDays] = useState(DAY_PAGE);
  // One more day than shown says whether there are earlier ones; the rest stays on the server (LP-380).
  const all = useApi<SpendPayment[]>(`/spending/payments?days=${visibleDays + 1}`, { keepPreviousData: true });

  // The waterfall only decomposes the recent window, so an older payment is shown without a
  // reading rather than with a made-up one.
  const allocations = new Map<string, SpendAllocation[]>(
    (overviewPayments ?? []).map((payment) => [payment.id, payment.allocations ?? []]),
  );

  const rows = all.data ?? [];
  const recorded = rows.filter((payment) => payment.status !== 'unparsed');
  const days = groupByDay(recorded);
  const shownDays = days.slice(0, visibleDays);

  return (
    <Modal open wide onClose={onClose} title="Every payment">
      {all.isLoading && <Spinner label="Reading what was captured…" />}
      {all.error && <ErrorNote message={(all.error as Error).message} />}

      {all.data && days.length === 0 && (
        <EmptyState message="Nothing captured yet. Once your phone forwards a bank message it lands here." />
      )}

      {days.length > 0 && (
        <div className="space-y-5">
          {shownDays.map(({ day, payments: ofDay }) => (
            <div key={day}>
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 border-b border-border pb-1">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-ink-faint">
                  {formatDay(day)}
                </h3>
                <p className="tabular shrink-0 text-xs text-ink-faint">{capturedThatDay(ofDay)}</p>
              </div>
              <ul className="divide-y divide-border">
                {ofDay.map((payment) => (
                  <PaymentRow
                    key={payment.id}
                    payment={payment}
                    allocations={allocations.get(payment.id)}
                    displayCurrency={displayCurrency}
                    onOpen={() => onOpen({ ...payment, allocations: allocations.get(payment.id) })}
                    onEdit={() => onEdit(payment)}
                    onChanged={onChanged}
                  />
                ))}
              </ul>
            </div>
          ))}

          {days.length > shownDays.length && (
            <div className="flex justify-center">
              <button
                type="button"
                className="btn-ghost"
                onClick={() => setVisibleDays((current) => current + DAY_PAGE)}
              >
                Show earlier days
              </button>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

function PaymentRow({
  payment,
  allocations,
  displayCurrency,
  onOpen,
  onEdit,
  onChanged,
}: {
  payment: SpendPayment;
  allocations?: SpendAllocation[];
  displayCurrency: string;
  onOpen: () => void;
  onEdit: () => void;
  onChanged: () => Promise<unknown>;
}) {
  const { run, pending } = useAction();
  const incoming = payment.direction === 'in';
  const decided = payment.decision != null;

  const meta = [
    timeOf(payment.at),
    payment.cardLast4 ? `card ••${payment.cardLast4}` : null,
  ].filter(Boolean);

  return (
    <li className="flex items-start justify-between gap-3 py-2.5">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <p className="truncate text-sm font-medium">{paymentName(payment)}</p>
          {incoming && <Chip tone="good">money in</Chip>}
          {!incoming && payment.kind && <Chip>{KIND_LABEL[payment.kind]}</Chip>}
          <Chip>
            {sourceLabel(payment)}
          </Chip>
        </div>
        <p className="mt-0.5 text-xs text-ink-faint">
          {meta.join(' · ')}
          <PairNote payment={payment} />
        </p>

        {!incoming && allocations && allocations.length > 0 && (
          <button
            type="button"
            className="mt-1 block max-w-full truncate text-left text-xs text-ink-muted hover:text-ink"
            onClick={onOpen}
          >
            {allocations
              .map(
                (allocation) =>
                  `${allocation.label} ${formatCents(allocation.amountCents, displayCurrency)}`,
              )
              .join(' · ')}
            {allocations.some((allocation) => allocation.projected) ? (
              <EstimateMark still basis="Where the app thinks it went. Nothing has been confirmed." />
            ) : null}
          </button>
        )}
      </div>

      <div className="shrink-0 text-right">
        <p
          className={clsx(
            'tabular text-sm font-medium',
            incoming ? 'text-success' : 'text-ink',
          )}
        >
          {incoming ? '+' : ''}
          {formatCents(payment.amountCents, payment.currency)}
        </p>
        {payment.notReallySpentCents != null && payment.notReallySpentCents > 0 && (
          <p className="tabular text-[11px] text-ink-faint">
            {formatCents(payment.notReallySpentCents, payment.currency)} paid back
          </p>
        )}
        <div className="mt-1 flex justify-end gap-2">
          {!incoming && payment.status !== 'unparsed' && (
            <button
              type="button"
              className={clsx(
                'text-[11px]',
                decided ? 'text-ink-faint hover:text-ink' : 'text-accent hover:text-accent-hover',
              )}
              onClick={onOpen}
            >
              {decided ? 'decided' : 'what was this?'}
            </button>
          )}
          <button
            type="button"
            className="text-[11px] text-ink-faint hover:text-ink"
            onClick={onEdit}
          >
            edit
          </button>
          <button
            type="button"
            className="text-[11px] text-ink-faint hover:text-danger"
            disabled={pending}
            onClick={() =>
              void run(async () => {
                await api.delete(`/spending/payments/${payment.id}`);
                await onChanged();
              })
            }
          >
            ✕
          </button>
        </div>
      </div>
    </li>
  );
}

/**
 * "Anything missing?" — everything that might make the captured figures too small, in one quiet
 * panel: messages the parser could not read, and confirmations whose budget line has since been deleted. When nothing is wrong it collapses to
 * a single line.
 */
export function MissingPanel({
  unparsedCount,
  orphans,
  displayCurrency,
  onOpenPaymentId,
  onChanged,
}: {
  unparsedCount?: number;
  orphans?: OrphanedAllocation[];
  displayCurrency: string;
  onOpenPaymentId: (paymentId: string) => void;
  onChanged: () => Promise<unknown>;
}) {
  const [fixing, setFixing] = useState(false);
  const [reading, setReading] = useState(false);
  const queueCount = unparsedCount ?? 0;
  const foundOrphans = orphans ?? [];
  const allClear = queueCount === 0 && foundOrphans.length === 0;

  return (
    <Panel
      title="Anything missing?"
      actions={
        <Link href="/spending/tokens" className="btn-ghost text-xs">
          Payment capture
        </Link>
      }
    >
      {allClear ? (
        <p className="text-xs text-ink-muted">
          Every message was read.
        </p>
      ) : (
        <div className="space-y-2">
          {queueCount > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning-solid/40 bg-warning-solid/5 px-3 py-2">
              <p className="text-xs text-warning">
                {queueCount} message{queueCount === 1 ? '' : 's'} the app could not read. They count
                towards no figure until you fill them in.
              </p>
              <button type="button" className="btn-ghost shrink-0" onClick={() => setFixing(true)}>
                Fix {queueCount === 1 ? 'it' : 'them'}
              </button>
            </div>
          )}

          {foundOrphans.map((orphan, index) => (
            <div
              key={`${orphan.paymentId}-${orphan.forDay}-${index}`}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning-solid/40 bg-warning-solid/5 px-3 py-2"
            >
              <p className="text-xs text-warning">
                A confirmation lost its budget line —{' '}
                <span className="tabular">{formatCents(orphan.amountCents, displayCurrency)}</span>{' '}
                on {formatDay(orphan.forDay)} counts as unplanned until you decide again.
              </p>
              <button
                type="button"
                className="btn-ghost shrink-0"
                onClick={() => onOpenPaymentId(orphan.paymentId)}
              >
                Decide again
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="mt-3 flex flex-wrap gap-2">
        <Link href="/spending/import" className="btn-ghost text-xs">
          Add older messages
        </Link>
        <button type="button" className="btn-ghost text-xs" onClick={() => setReading(true)}>
          Other bank texts
        </button>
        <Link href="/spending/sorting" className="btn-ghost text-xs">
          Test the AI
        </Link>
      </div>

      {reading && <BankTextsModal onClose={() => setReading(false)} />}
      {fixing && (
        <UnparsedModal
          onClose={() => setFixing(false)}
          onChanged={async () => {
            await onChanged();
          }}
        />
      )}
    </Panel>
  );
}

/** LP-575: what the banks said that is no payment. Here to be seen and deleted; counts towards nothing. */
function BankTextsModal({ onClose }: { onClose: () => void }) {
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
function UnparsedModal({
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

      {/* Shown for existing rows too: a manual entry that named no card is invisible to the
          missing-message check, and this is where the owner fixes that after the fact. */}
      <Field
        label="Card last four"
        hint="Lets the missing-message check follow this card, and counts the payment against its balance."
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

/** Groups an already-newest-first list into days, keeping that order. */
function groupByDay(payments: SpendPayment[]): { day: string; payments: SpendPayment[] }[] {
  const days: { day: string; payments: SpendPayment[] }[] = [];
  for (const payment of payments) {
    const last = days[days.length - 1];
    if (last && last.day === payment.day) last.payments.push(payment);
    else days.push({ day: payment.day, payments: [payment] });
  }
  return days;
}

/**
 * A day's money out, per currency.
 *
 * Currencies are listed side by side rather than added up: without a rate for the day, one total
 * would be a made-up number (see `docs/modules/fx.md`).
 */
function capturedThatDay(payments: SpendPayment[]): string {
  const totals = new Map<string, number>();
  for (const payment of payments) {
    if (!isSpending(payment)) continue;
    totals.set(payment.currency, (totals.get(payment.currency) ?? 0) + payment.amountCents);
  }
  if (totals.size === 0) return '';
  return `${[...totals].map(([currency, cents]) => formatCents(cents, currency)).join(' · ')} captured`;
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
