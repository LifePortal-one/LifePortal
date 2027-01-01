'use client';

import Link from 'next/link';
import { useState } from 'react';
import type { BankImportResult } from '@life-portal/shared-types';
import { formatCents, formatDay } from '@life-portal/shared-domain';
import { AppShell, PageHeader } from '../../../components/app-shell';
import { paymentName } from '../../../components/payments-panel';
import { ErrorNote, Panel, Textarea } from '../../../components/ui';
import { api } from '../../../lib/api';
import { useAction } from '../../../lib/hooks';
import { mutate } from '../../../lib/mutate';

const SHOWN = 100;

export default function ImportMessagesPage() {
  return (
    <AppShell>
      <ImportMessages />
    </AppShell>
  );
}

/** LP-578: older bank messages pasted together. Shown first, saved only on the second tap. */
function ImportMessages() {
  const [text, setText] = useState('');
  const [result, setResult] = useState<BankImportResult | null>(null);
  const { run, pending, error } = useAction();

  const send = (save: boolean) =>
    void run(async () => {
      setResult(await api.post<BankImportResult>('/spending/import', { text, save }));
      if (save) {
        setText('');
        await mutate((key) => typeof key === 'string' && (key.startsWith('/spending') || key.startsWith('/money') || key.startsWith('/dashboard')));
      }
    });

  return (
    <>
      <PageHeader
        title="Add older messages"
        subtitle="Each payment goes on the date printed in its message."
        actions={
          <Link href="/money" className="btn-ghost">
            Back to money
          </Link>
        }
      />
      <div className="space-y-5">
        <Panel title="Paste TBC and Bank of Georgia messages" description="As many as you like, one after another. What is already in the app is left out.">
          <Textarea
            aria-label="Bank messages"
            rows={10}
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              setResult(null);
            }}
          />
          {error && <ErrorNote message={error} />}
          <button type="button" className="btn-primary mt-3" disabled={pending || !text.trim()} onClick={() => send(false)}>
            {pending && !result ? 'Reading…' : 'Check them'}
          </button>
        </Panel>

        {!!result?.saved && (
          <Panel title="Now sort them" description="The AI looks at every shop, asks about the ones it is not sure of, and uses each answer for all payments there.">
            <Link href="/money/sorting" className="btn-primary">
              Sort my payments
            </Link>
          </Panel>
        )}

        {result && (
          <Panel
            title={result.saved ? `${result.saved} added` : result.fresh.length ? `${result.fresh.length} new` : 'Nothing new'}
            description={`${result.found} read${result.already ? `, ${result.already} already in the app` : ''}${result.skipped ? `, ${result.skipped} left out (ads, codes, notices)` : ''}`}
            actions={
              !result.saved && result.fresh.length > 0 ? (
                <button type="button" className="btn-primary" disabled={pending} onClick={() => send(true)}>
                  {pending ? 'Adding…' : `Add ${result.fresh.length}`}
                </button>
              ) : undefined
            }
          >
            <ul className="divide-y divide-border">
              {result.fresh.slice(0, SHOWN).map((payment, index) => (
                <li key={index} className="flex items-center justify-between gap-3 py-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm">{payment.kind ? paymentName(payment) : (payment.merchant ?? 'No shop named')}</p>
                    <p className="text-xs text-ink-faint">
                      {formatDay(payment.day)}
                      {payment.kind && payment.direction === 'out' && ' · not counted as spending until you say what it was for'}
                    </p>
                  </div>
                  <span className={payment.direction === 'in' ? 'tabular shrink-0 text-sm text-success' : 'tabular shrink-0 text-sm text-ink'}>
                    {payment.direction === 'in' ? '+' : ''}
                    {formatCents(payment.amountCents, payment.currency)}
                  </span>
                </li>
              ))}
            </ul>
            {result.fresh.length > SHOWN && <p className="mt-2 text-xs text-ink-faint">And {result.fresh.length - SHOWN} more.</p>}
          </Panel>
        )}

        {result && result.unread.length > 0 && (
          <Panel title={`${result.unread.length} not read`} description="Not saved. They mention money, but the app cannot read them.">
            <ul className="space-y-2">
              {result.unread.slice(0, SHOWN).map((each, index) => (
                <li key={index} className="whitespace-pre-wrap break-words rounded-lg border border-border bg-surface p-3 text-xs text-ink-muted">
                  {each}
                </li>
              ))}
            </ul>
          </Panel>
        )}
      </div>
    </>
  );
}
