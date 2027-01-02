'use client';

import clsx from 'clsx';
import { useState } from 'react';
import type { RepaidFit, RepaidOption, SpendPayment } from '@life-portal/shared-types';
import { formatCents, formatDay, chargedCents, repaidCents, spentCents } from '@life-portal/shared-domain';
import { useApi } from '../../lib/hooks';
import { paymentName } from '../payments-panel';
import { ErrorNote, Input, Spinner } from '../ui';
import { Line, Note } from './parts';

/** What a repayment is of a payment, as said before its amount. */
export const FIT: Record<RepaidFit, string> = { all: 'All', half: 'Half', third: 'A third', quarter: 'A quarter' };

/** "₾150 paid back, your part ₾149"; nothing when nobody paid any of it back. */
export const repaidText = (payment: SpendPayment) => (payment.repaid?.length ? `${formatCents(repaidCents(payment), payment.currency)} paid back, your part ${formatCents(spentCents(payment), payment.currency)}` : undefined);

const AT_ONCE = 5;

/**
 * LP-624: joins money that came in to what it was for. Opened from money in, it lists payments and
 * several can be picked; from a payment, it lists money in and one tap is the answer.
 */
export function RepaidPicker({ payment, pending, onPick, onBack }: { payment: SpendPayment; pending: boolean; onPick: (ids: string[]) => void; onBack: () => void }) {
  const incoming = payment.direction === 'in';
  const options = useApi<RepaidOption[]>(`/money/repaid/${payment.id}`);
  const [picked, setPicked] = useState<string[]>(() => (payment.move?.for ?? []).map((each) => each.paymentId));
  const [search, setSearch] = useState('');
  const [all, setAll] = useState(false);
  const words = search.trim().toLowerCase();
  const found = (options.data ?? []).filter(({ payment: each }) => !words || `${paymentName(each)} ${formatDay(each.day)} ${each.amountCents / 100}`.toLowerCase().includes(words));
  const shown = all || words ? found : found.filter((each, place) => place < AT_ONCE || picked.includes(each.payment.id));
  const only = picked.length === 1 ? options.data?.find((each) => each.payment.id === picked[0])?.payment : undefined;
  const left = only && only.currency === payment.currency ? Math.max(0, chargedCents(only) - repaidCents({ repaid: only.repaid?.filter((each) => each.id !== payment.id) }) - payment.amountCents) : undefined;
  const tap = (id: string) => (incoming ? setPicked((old) => (old.includes(id) ? old.filter((each) => each !== id) : [...old, id])) : onPick([id]));

  return (
    <div className="space-y-3">
      <div>
        <p className="text-sm font-medium">{incoming ? 'What was it for?' : 'Which money was it?'}</p>
        <Note>{incoming ? 'Pick what you paid. Only your own part of it then counts as spending. Pick several if this pays back more than one.' : 'Pick what came in for this. Only your own part then counts as spending.'}</Note>
      </div>
      {options.error && <ErrorNote message={(options.error as Error).message} />}
      {!options.data && !options.error && <Spinner label="Looking…" />}
      {(options.data?.length ?? 0) > AT_ONCE && <Input type="search" aria-label="Find a payment" placeholder={incoming ? 'Shop, day or amount' : 'Name, day or amount'} value={search} onChange={(event) => setSearch(event.target.value)} />}
      {options.data && !found.length && <Note>{words ? 'Nothing like that.' : incoming ? 'No spending from the three months before it.' : 'No money came in after it that is not explained already. For cash, or a refund, write the amount under “Edit or paid back”.'}</Note>}
      <div className="space-y-2">
        {shown.map(({ payment: each, fits }) => {
          const on = picked.includes(each.id);
          const others = incoming ? repaidCents({ repaid: each.repaid?.filter((one) => one.id !== payment.id) }) : 0;
          return (
            <button key={each.id} type="button" aria-pressed={incoming ? on : undefined} disabled={pending} className={clsx('block min-h-11 w-full rounded-xl border px-3 py-2', on ? 'border-accent-solid bg-accent-solid/10' : 'border-border')} onClick={() => tap(each.id)}>
              <Line
                name={paymentName(each)}
                sub={<>{formatDay(each.day)}{fits && <span className="font-semibold text-accent"> · {incoming ? `This is ${FIT[fits].toLowerCase()} of it` : `${FIT[fits]} of this`}</span>}{others > 0 && ` · ${formatCents(others, each.currency)} paid back by others`}</>}
                amount={`${each.direction === 'in' ? '+' : ''}${formatCents(each.amountCents, each.currency)}`}
              />
            </button>
          );
        })}
      </div>
      {!words && !all && found.length > shown.length && <button type="button" className="min-h-11 w-full text-sm text-accent" onClick={() => setAll(true)}>Show all {found.length}</button>}
      {left !== undefined && <p className="text-[15px] font-medium">Your part: {formatCents(left, payment.currency)}</p>}
      <div className={clsx('grid gap-2', incoming && 'grid-cols-2')}>
        <button type="button" className="btn-ghost min-h-11" onClick={onBack}>Back</button>
        {incoming && <button type="button" className="btn-primary min-h-11" disabled={pending || !picked.length} onClick={() => onPick(picked)}>Save</button>}
      </div>
    </div>
  );
}
