'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { IngestTokenSummary } from '@life-portal/shared-types';
import { addYears, formatDay, localDay } from '@life-portal/shared-domain';
import { AppShell, PageHeader } from '../../../components/app-shell';
import { EmptyState, ErrorNote, Panel, Spinner } from '../../../components/ui';
import { api } from '../../../lib/api';
import { useAction, useApi } from '../../../lib/hooks';
import { openShortcuts, PAYMENT_SHORTCUT_URL, paymentCapture, startPaymentCapture, stopPaymentCapture, type PaymentCapture } from '../../../lib/native-payments';

export default function PaymentCapturePage() {
  return (
    <AppShell>
      <CaptureScreen />
    </AppShell>
  );
}

function CaptureScreen() {
  const tokens = useApi<IngestTokenSummary[]>('/spending/tokens');
  const [capture, setCapture] = useState<PaymentCapture | null>(null);
  // The owner's day, resolved after mount: the server's day is not necessarily theirs.
  const [today, setToday] = useState<string | null>(null);
  useEffect(() => setToday(localDay(new Date())), []);
  useEffect(() => void paymentCapture().then(setCapture), []);

  if (tokens.isLoading || !capture) return <Spinner label="Checking your phone…" />;
  if (tokens.error) return <ErrorNote message={(tokens.error as Error).message} />;
  if (!tokens.data) return null;

  const live = tokens.data.filter((token) => !token.revokedAt && (!today || token.expiresAt >= today));
  const others = live.filter((token) => token.id !== capture.tokenId);

  return (
    <>
      <PageHeader
        title="Payment capture"
        actions={
          <Link href="/money" className="btn-ghost">
            Back to money
          </Link>
        }
      />
      <div className="space-y-5">
        {capture.supported ? (
          <PhoneCapture
            capture={capture}
            today={today}
            tokens={tokens.data}
            onChanged={async () => {
              // One copy of what the phone holds (LP-593): the list below filters on it, so a token
              // this iPhone just made must never show up there as another phone's.
              setCapture(await paymentCapture());
              await tokens.mutate();
            }}
          />
        ) : (
          <EmptyState message="Open this page in the iPhone app to log payments from your bank’s messages and Apple Pay." />
        )}
        {others.length > 0 && <OtherPhones tokens={others} onChanged={() => tokens.mutate()} />}
      </div>
    </>
  );
}

/**
 * LP-570: inside the iPhone app the phone keeps its own token, so the shortcut is two blocks with
 * nothing to copy. Shown only by an app build that has the "Log payment" action.
 */
function PhoneCapture({
  capture,
  today,
  tokens,
  onChanged,
}: {
  capture: PaymentCapture;
  today: string | null;
  tokens: IngestTokenSummary[];
  onChanged: () => Promise<unknown>;
}) {
  const { run, pending, error } = useAction();

  // A token revoked from another device leaves this phone holding one that no longer works.
  const token = tokens.find((each) => each.id === capture.tokenId && !each.revokedAt && (!today || each.expiresAt >= today));
  const change = (work: () => Promise<unknown>) =>
    void run(async () => {
      await work();
      await onChanged();
    });

  return (
    <Panel
      title="On this iPhone"
      description={
        !token
          ? 'Apple Pay payments logged from Wallet’s notifications. Needs iOS 27.'
          : token.lastUsedAt
            ? 'On. Payments are arriving from this iPhone.'
            : 'Ready. Now add the shortcut; nothing has arrived yet.'
      }
    >
      {error && <ErrorNote message={error} />}
      {token ? (
        <div className="space-y-4 text-sm text-ink-muted">
          <ol className="list-decimal space-y-2 pl-5">
            <li>
              Tap <strong className="text-ink">Add the shortcut</strong> below, then add it in
              Shortcuts. It listens to Wallet, TBC and Bank of Georgia.
            </li>
            <li>
              Open it, tap <strong className="text-ink">Edit</strong>, then the arrow on every
              trigger: <strong className="text-ink">Enabled</strong> on,{' '}
              <strong className="text-ink">Notify</strong> off. iOS adds a shared shortcut with its
              triggers off.
            </li>
            <li>Make a small Apple Pay payment: it should show up under Money.</li>
          </ol>
          <p className="text-xs">
            A payment that arrives both ways is counted once. Without a connection a payment is not logged, and Shortcuts says so.
          </p>
          <div className="flex flex-wrap gap-2">
            <a href={PAYMENT_SHORTCUT_URL} target="_blank" rel="noopener noreferrer" className="btn-primary">
              Add the shortcut
            </a>
            <button type="button" className="btn-ghost" onClick={() => void openShortcuts()}>
              Open Shortcuts
            </button>
            <button type="button" className="btn-ghost" disabled={pending} onClick={() => change(() => stopPaymentCapture(token.id))}>
              {pending ? 'Turning off…' : 'Turn off'}
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className="btn-primary" disabled={pending || !today} onClick={() => change(() => startPaymentCapture(addYears(today as string, 1)))}>
          {pending ? 'Turning on…' : 'Turn on payment capture'}
        </button>
      )}
    </Panel>
  );
}

/** LP-593: another phone, or a shortcut set up by hand before the ready-made one. Gone once turned off. */
function OtherPhones({ tokens, onChanged }: { tokens: IngestTokenSummary[]; onChanged: () => Promise<unknown> }) {
  const { run, pending, error } = useAction();
  return (
    <Panel title="Also allowed to send payments" description="Another phone, or an older shortcut. Turn off what you no longer use.">
      {error && <ErrorNote message={error} />}
      <ul className="divide-y divide-border">
        {tokens.map((token) => (
          <li key={token.id} className="flex items-center justify-between gap-3 py-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{token.label}</p>
              <p className="text-xs text-ink-muted">{token.lastUsedAt ? `Last payment ${formatDay(token.lastUsedAt.slice(0, 10))}` : 'Never used'}</p>
            </div>
            <button
              type="button"
              className="btn-ghost shrink-0 text-xs"
              disabled={pending}
              onClick={() =>
                void run(async () => {
                  await api.delete(`/spending/tokens/${token.id}`);
                  await onChanged();
                })
              }
            >
              Turn off
            </button>
          </li>
        ))}
      </ul>
    </Panel>
  );
}
