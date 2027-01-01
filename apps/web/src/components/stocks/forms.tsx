'use client';

import { useState } from 'react';
import type { Currency, FxContext, Loan, StockLot, StockTarget } from '@life-portal/shared-types';
import { canConvert, formatCents } from '@life-portal/shared-domain';
import { Field, Input, Modal, MoneyInput, Select } from '../ui';
import { api } from '../../lib/api';
import { useAction } from '../../lib/hooks';
import { shares, shownIn } from './figures';

/**
 * Records a sale — part of a lot or all of it — and decides where the money goes in the same
 * breath: all to the balance, all earmarked to a loan, or split. The earmarked share is excluded
 * from the cash-flow inflow (the loans widget's money, counted there); the rest lands as
 * spendable cash on the sale day.
 */
export function SellLotModal({
  lot,
  currency,
  fx,
  currentPriceCents,
  loans,
  today,
  onClose,
}: {
  lot: StockLot;
  currency: Currency;
  fx: FxContext;
  currentPriceCents?: number;
  loans: Loan[];
  today: string;
  onClose: () => void;
}) {
  const remaining = lot.quantity - (lot.soldQuantity ?? 0);
  const [form, setForm] = useState({
    quantity: String(remaining),
    priceCents: currentPriceCents as number | undefined,
    soldAt: today,
    /** '' means the balance; otherwise a loan id. */
    destination: lot.allocateToLoanId ?? '',
    /** Blank means "all of it" when a loan is picked. */
    toLoanCents: undefined as number | undefined,
  });
  const { run, pending, error } = useAction();
  const [notice, setNotice] = useState<string | null>(null);

  const quantity = Number(form.quantity);
  const grossCents =
    Number.isFinite(quantity) && quantity > 0 && form.priceCents != null
      ? Math.round(quantity * form.priceCents)
      : undefined;
  const loanShareCents =
    grossCents != null ? Math.min(grossCents, form.toLoanCents ?? grossCents) : undefined;

  return (
    <Modal
      open
      onClose={onClose}
      title={`Sell ${lot.symbol}`}
      submitLabel="Record the sale"
      pending={pending}
      error={error ?? notice}
      onSubmit={async () => {
        setNotice(null);
        if (!Number.isFinite(quantity) || quantity <= 0 || quantity > remaining) {
          setNotice(`Between more than nothing and ${remaining} shares.`);
          return;
        }
        if (form.priceCents == null || form.priceCents <= 0) {
          setNotice('The sale price has to be more than nothing.');
          return;
        }
        const ratio =
          form.destination && grossCents
            ? Math.min(1, Math.max(0, (loanShareCents ?? grossCents) / grossCents))
            : undefined;
        const ok = await run(() =>
          api.post(`/stocks/lots/${lot.id}/sell`, {
            quantity,
            pricePerShareCents: form.priceCents,
            soldAt: form.soldAt,
            // '' explicitly routes everything to the balance, clearing an old earmark.
            allocateToLoanId: form.destination,
            allocationRatio: ratio,
          }),
        );
        if (ok) onClose();
      }}
    >
      <p className="text-xs text-ink-muted">
        {shares(remaining)} left of this purchase, bought at{' '}
        {formatCents(lot.pricePerShareCents, currency)}. The sale shows up as cash on the day it
        happened.
      </p>
      <div className="grid grid-cols-2 gap-3">
        <Field label="How many shares" hint="Fractions are fine.">
          <Input
            type="number"
            step="0.0001"
            min="0"
            max={String(remaining)}
            required
            value={form.quantity}
            onChange={(e) => setForm({ ...form, quantity: e.target.value })}
          />
        </Field>
        <Field label="Sold on">
          <Input
            type="date"
            required
            value={form.soldAt}
            onChange={(e) => setForm({ ...form, soldAt: e.target.value })}
          />
        </Field>
      </div>
      <Field label="Price per share" hint="What the broker actually filled at.">
        <MoneyInput
          required
          valueCents={form.priceCents}
          onChangeCents={(cents) => setForm({ ...form, priceCents: cents })}
          currency={currency}
        />
      </Field>
      <Field label="Where the money goes">
        <Select
          value={form.destination}
          onChange={(e) => setForm({ ...form, destination: e.target.value, toLoanCents: undefined })}
        >
          <option value="">My balance</option>
          {loans.map((loan) => (
            <option key={loan.id} value={loan.id}>
              Towards {loan.lender}
            </option>
          ))}
        </Select>
      </Field>
      {form.destination && (
        <Field
          label="How much of it goes to the loan"
          hint="Leave blank for all of it. Anything less lands on your balance."
        >
          <MoneyInput
            valueCents={form.toLoanCents}
            onChangeCents={(cents) => setForm({ ...form, toLoanCents: cents })}
            currency={currency}
          />
        </Field>
      )}
      {grossCents != null && (
        <p className="tabular text-[13px] text-ink-muted">
          Sells for {formatCents(grossCents, currency)}{canConvert(currency, fx) && currency !== fx.displayCurrency ? ` (about ${shownIn(grossCents, currency, fx)})` : ''}
          {form.destination && loanShareCents != null ? (
            <>
              {' '}
              : {formatCents(loanShareCents, currency)} for the loan,{' '}
              {formatCents(grossCents - loanShareCents, currency)} to your balance.
            </>
          ) : (
            <>, all of it to your balance.</>
          )}
        </p>
      )}
      {form.destination && (
        <p className="text-xs text-ink-faint">
          This sets the money aside for the debt. Record the repayment itself under Debts when you send it.
        </p>
      )}
    </Modal>
  );
}

export function LotModal({
  open,
  onClose,
  today,
  loans,
}: {
  open: boolean;
  onClose: () => void;
  today: string;
  loans: Loan[];
}) {
  const [form, setForm] = useState({
    symbol: '',
    quantity: '',
    pricePerShareCents: undefined as number | undefined,
    purchaseDate: today,
    source: 'purchase',
    allocateToLoanId: '',
  });
  const { run, pending, error } = useAction();

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Add a purchase"
      submitLabel="Add purchase"
      pending={pending}
      error={error}
      onSubmit={async () => {
        const ok = await run(() =>
          api.post('/stocks/lots', {
            symbol: form.symbol.toUpperCase(),
            quantity: Number(form.quantity),
            pricePerShareCents: form.pricePerShareCents ?? 0,
            purchaseDate: form.purchaseDate,
            source: form.source,
            allocateToLoanId: form.allocateToLoanId || undefined,
          }),
        );
        if (ok) onClose();
      }}
    >
      <p className="text-xs text-ink-muted">
        Add each purchase on its own, so every price you paid is kept.
      </p>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Symbol">
          <Input
            required
            placeholder="EPAM"
            value={form.symbol}
            onChange={(e) => setForm({ ...form, symbol: e.target.value.toUpperCase() })}
          />
        </Field>
        <Field label="How many shares" hint="Fractions are fine.">
          <Input
            type="number"
            step="0.0001"
            min="0"
            required
            value={form.quantity}
            onChange={(e) => setForm({ ...form, quantity: e.target.value })}
          />
        </Field>
      </div>
      <Field label="Price paid per share" hint="In dollars, as it trades. After any discount.">
        <MoneyInput
          required
          valueCents={form.pricePerShareCents}
          onChangeCents={(cents) => setForm({ ...form, pricePerShareCents: cents })}
        />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Bought on">
          <Input
            type="date"
            required
            value={form.purchaseDate}
            onChange={(e) => setForm({ ...form, purchaseDate: e.target.value })}
          />
        </Field>
        <Field label="Where from">
          <Select value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value })}>
            <option value="purchase">Bought myself</option>
            <option value="espp">EPAM share plan</option>
            <option value="rsu">Granted (RSU)</option>
          </Select>
        </Field>
      </div>
      <Field label="When sold, the money is for">
        <Select
          value={form.allocateToLoanId}
          onChange={(e) => setForm({ ...form, allocateToLoanId: e.target.value })}
        >
          <option value="">Nothing in particular</option>
          {loans.map((loan) => (
            <option key={loan.id} value={loan.id}>
              {loan.lender}
            </option>
          ))}
        </Select>
      </Field>
    </Modal>
  );
}

export function TargetModal({
  symbol,
  currency,
  existing,
  suggested,
  onClose,
}: {
  symbol: string;
  currency: string;
  existing?: StockTarget;
  suggested?: number;
  onClose: () => void;
}) {
  const [targetPriceCents, setTargetPriceCents] = useState<number | undefined>(
    existing?.targetPriceCents ?? suggested,
  );
  const [horizonMonths, setHorizonMonths] = useState(String(existing?.horizonMonths ?? 12));
  const [rationale, setRationale] = useState(existing?.rationale ?? '');
  const { run, pending, error } = useAction();

  return (
    <Modal
      open
      onClose={onClose}
      title={`Target price for ${symbol}`}
      pending={pending}
      error={error}
      onSubmit={async () => {
        const ok = await run(() =>
          api.put('/stocks/targets', {
            symbol,
            targetPriceCents,
            horizonMonths: Number(horizonMonths),
            rationale: rationale || undefined,
          }),
        );
        if (ok) onClose();
      }}
    >
      <p className="text-xs text-ink-muted">
        The price you would sell at. It replaces the suggested one, and your debt plans use it.
      </p>
      <Field label="Target price per share">
        <MoneyInput valueCents={targetPriceCents} onChangeCents={setTargetPriceCents} currency={currency} />
      </Field>
      <Field label="Within how many months" hint="Your debts use it as the date of the sale, in the best case.">
        <Input
          type="number"
          min="1"
          max="120"
          required
          value={horizonMonths}
          onChange={(e) => setHorizonMonths(e.target.value)}
        />
      </Field>
      <Field label="Why this number">
        <Input value={rationale} onChange={(e) => setRationale(e.target.value)} />
      </Field>
    </Modal>
  );
}

export function QuoteModal({ symbol, currency, onClose }: { symbol: string; currency: Currency; onClose: () => void }) {
  const [pricePerShareCents, setPricePerShareCents] = useState<number | undefined>(undefined);
  const [fiftyTwoWeekHighCents, setFiftyTwoWeekHighCents] = useState<number | undefined>(undefined);
  const { run, pending, error } = useAction();

  return (
    <Modal
      open
      onClose={onClose}
      title={`Set the price for ${symbol}`}
      pending={pending}
      error={error}
      onSubmit={async () => {
        const ok = await run(() =>
          api.put('/stocks/quote', { symbol, currency, pricePerShareCents, fiftyTwoWeekHighCents }),
        );
        if (ok) onClose();
      }}
    >
      <p className="text-xs text-ink-muted">
        Saved as today&apos;s price and added to the price chart.
      </p>
      <Field label="Price per share">
        <MoneyInput required valueCents={pricePerShareCents} onChangeCents={setPricePerShareCents} currency={currency} />
      </Field>
      <Field label="Highest price in the last year" hint="Optional. It makes the suggested target better.">
        <MoneyInput valueCents={fiftyTwoWeekHighCents} onChangeCents={setFiftyTwoWeekHighCents} currency={currency} />
      </Field>
    </Modal>
  );
}
