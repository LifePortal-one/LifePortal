'use client';

import clsx from 'clsx';
import { useState } from 'react';
import { SUPPORTED_CURRENCIES, type Currency } from '@life-portal/shared-types';
import { api } from '../../lib/api';
import { revalidate, revalidateLinked, useAction } from '../../lib/hooks';
import { ErrorNote, Modal } from '../ui';
import { Note, refreshMoney } from './parts';

const NAME: Partial<Record<Currency, [string, string]>> = { GEL: ['₾', 'Lari'], USD: ['$', 'US dollar'], EUR: ['€', 'Euro'] };

/** LP-604: which currency the totals are in, and a tap to change it: the same setting as in Settings. */
export function CurrencySwitch({ currency }: { currency: Currency }) {
  const [open, setOpen] = useState(false);
  const { run, pending, error } = useAction();
  const pick = (next: Currency) =>
    void run(async () => {
      if (next === currency) return;
      await api.put('/settings', { displayCurrency: next });
      await Promise.all([revalidate('/settings'), refreshMoney(), revalidateLinked()]);
    }, { revalidate: false }).then((ok) => ok && setOpen(false));
  return (
    <>
      <button type="button" aria-label={`Shown in ${NAME[currency]?.[1] ?? currency}. Change currency`} className="flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border border-border bg-surface px-3.5 text-sm font-semibold text-ink" onClick={() => setOpen(true)}>
        {NAME[currency]?.[0]} {currency}
        <span aria-hidden className="text-ink-muted">▾</span>
      </button>
      {open && (
        <Modal open onClose={() => setOpen(false)} title="Show totals in">
          {error && <ErrorNote message={error} />}
          <div className="space-y-2">
            {SUPPORTED_CURRENCIES.map((each) => (
              <button key={each} type="button" aria-pressed={each === currency} disabled={pending} className={clsx('btn flex min-h-11 w-full items-center gap-3 border text-left text-[15px] text-ink', each === currency ? 'border-accent-solid' : 'border-border')} onClick={() => pick(each)}>
                <span aria-hidden className="w-5 text-center text-lg font-semibold">{NAME[each]?.[0]}</span>
                <span className="flex-1">{NAME[each]?.[1]}</span>
                {each === currency && <span aria-hidden className="text-accent">✓</span>}
              </button>
            ))}
          </div>
          <Note>Totals change everywhere in the app. What you hold stays in its own currency.</Note>
        </Modal>
      )}
    </>
  );
}
