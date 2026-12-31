'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { IngestTokenCreated, IngestTokenSummary } from '@life-portal/shared-types';
import { addYears, formatDay, localDay, relativeDays } from '@life-portal/shared-domain';
import { AppShell, PageHeader } from '../../../components/app-shell';
import {
  Chip,
  EmptyState,
  ErrorNote,
  Field,
  Input,
  Modal,
  Panel,
  Spinner,
} from '../../../components/ui';
import { api, externalApiUrl } from '../../../lib/api';
import { useAction, useApi } from '../../../lib/hooks';
import { openShortcuts, paymentCapture, startPaymentCapture, stopPaymentCapture, type PaymentCapture } from '../../../lib/native-payments';

const ingestUrl = () => `${externalApiUrl()}/spending/ingest`;

export default function IngestTokensPage() {
  return (
    <AppShell>
      <IngestTokens />
    </AppShell>
  );
}

function IngestTokens() {
  const tokens = useApi<IngestTokenSummary[]>('/spending/tokens');
  const [creating, setCreating] = useState(false);
  // Held in memory only, and only until the owner dismisses it: this value exists nowhere else.
  const [revealed, setRevealed] = useState<IngestTokenCreated | null>(null);
  // The owner's day, resolved after mount — the server's day is not necessarily theirs.
  const [today, setToday] = useState<string | null>(null);

  useEffect(() => setToday(localDay(new Date())), []);

  if (tokens.isLoading) return <Spinner label="Checking your tokens…" />;
  if (tokens.error) return <ErrorNote message={(tokens.error as Error).message} />;
  if (!tokens.data) return null;

  const live = tokens.data.filter((token) => !token.revokedAt);
  const working = live.some((token) => token.lastUsedAt);

  return (
    <>
      <PageHeader
        title="Message capture"
        subtitle="One token per phone. It is how a Shortcut proves a forwarded message is yours."
        actions={
          <>
            <Link href="/cashflow" className="btn-ghost">
              Back to free money
            </Link>
            <button type="button" className="btn-primary" onClick={() => setCreating(true)}>
              New token
            </button>
          </>
        }
      />

      <div className="space-y-5">
        <PhoneCapture today={today} tokens={tokens.data} onChanged={() => tokens.mutate()} />

        {revealed && <Revealed created={revealed} onDismiss={() => setRevealed(null)} />}

        <Panel
          title="Tokens"
          description={
            working
              ? 'A token with a recent last-used is your proof that capture is still running.'
              : 'Nothing has ever forwarded a message with these.'
          }
        >
          {tokens.data.length === 0 ? (
            <EmptyState
              message="No tokens yet. Nothing can send you a message until one exists."
              action={
                <button type="button" className="btn-primary" onClick={() => setCreating(true)}>
                  Create one
                </button>
              }
            />
          ) : (
            <ul className="divide-y divide-border">
              {tokens.data.map((token) => (
                <TokenRow
                  key={token.id}
                  token={token}
                  today={today}
                  onChanged={() => tokens.mutate()}
                />
              ))}
            </ul>
          )}
        </Panel>

        <SetupInstructions token={revealed?.token} />
      </div>

      {creating && (
        <CreateTokenModal
          today={today}
          onClose={() => setCreating(false)}
          onCreated={async (created) => {
            setRevealed(created);
            await tokens.mutate();
          }}
        />
      )}
    </>
  );
}

/**
 * What "Describe a shortcut" builds from. It refuses any other app's action ("To create a shortcut
 * using LifePortal, you'll need to use the editor", iOS 27), so a prompt must not name ours: it stops
 * at one text, and the person adds Log payment as the last block. The triggers are explained in
 * docs/modules/spending.md ("Capture").
 */
const SHORTCUT_PROMPTS = [
  { title: 'Apple Pay', prompt: 'When I receive a notification from Wallet, make a text with its title, subtitle and body, each on its own line.' },
  { title: 'TBC messages', prompt: 'When I receive a message that contains “Nashti”, make a text with the content of the message.' },
  { title: 'Bank of Georgia messages', prompt: 'When I receive a message from 4444, make a text with the content of the message.' },
];

/**
 * LP-570: inside the iPhone app the phone keeps its own token, so the shortcut is two blocks with
 * nothing to copy. Shown only by an app build that has the "Log payment" action.
 */
function PhoneCapture({ today, tokens, onChanged }: { today: string | null; tokens: IngestTokenSummary[]; onChanged: () => Promise<unknown> }) {
  const [capture, setCapture] = useState<PaymentCapture | null>(null);
  const { run, pending, error } = useAction();
  useEffect(() => void paymentCapture().then(setCapture), []);
  if (!capture?.supported) return null;

  // A token revoked from another device leaves this phone holding one that no longer works.
  const token = tokens.find((each) => each.id === capture.tokenId && !each.revokedAt && (!today || each.expiresAt >= today));
  const change = (work: () => Promise<unknown>) =>
    void run(async () => {
      await work();
      setCapture(await paymentCapture());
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
            : 'Ready. Now make the shortcut; nothing has arrived yet.'
      }
    >
      {error && <ErrorNote message={error} />}
      {token ? (
        <div className="space-y-4 text-sm text-ink-muted">
          <p>One shortcut for Apple Pay, and one per bank as the fallback. For each:</p>
          <ol className="list-decimal space-y-2 pl-5">
            <li>
              In Shortcuts, tap <strong className="text-ink">+</strong> and paste its prompt into{' '}
              <strong className="text-ink">Describe a shortcut</strong>.
            </li>
            <li>
              Tap <strong className="text-ink">Edit</strong> and add{' '}
              <strong className="text-ink">Log payment</strong> from LifePortal as the last action.
              Its <strong className="text-ink">Notification</strong> should be the text above it; if
              it is empty, tap it and choose that text.
            </li>
            <li>
              Turn off <strong className="text-ink">Confirm Before Run</strong> and allow it to run
              while locked. Turn off <strong className="text-ink">Notify</strong> to see no banner.
            </li>
          </ol>
          <ul className="space-y-3">
            {SHORTCUT_PROMPTS.map(({ title, prompt }) => (
              <li key={title} className="rounded-lg border border-border bg-surface-sunken p-3">
                <div className="flex items-center justify-between gap-3">
                  <p className="font-medium text-ink">{title}</p>
                  <CopyButton value={prompt} label="Copy prompt" />
                </div>
                <p className="mt-2 select-text text-xs">{prompt}</p>
              </li>
            ))}
          </ul>
          <p className="text-xs">
            Without Apple Intelligence, add the same blocks by hand. A payment that arrives both ways
            is counted once. Without a connection a payment is not logged, and Shortcuts says so.
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-primary" onClick={() => void openShortcuts()}>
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

/**
 * The one moment the plain token exists outside the phone.
 *
 * Loud on purpose: only a bcrypt hash is stored, so a token lost here is lost for good and the
 * only remedy is minting another.
 */
function Revealed({ created, onDismiss }: { created: IngestTokenCreated; onDismiss: () => void }) {
  return (
    <section className="card border-success-solid/50 bg-success-solid/5 p-5">
      <h2 className="text-sm font-semibold text-success">
        Copy this now — it will never be shown again
      </h2>
      <p className="mt-1 text-xs text-ink-muted">
        Only a hash of it is stored, so nothing here or anywhere else can show it to you a second
        time. Paste it into the Shortcut before you leave this page; if you lose it, the fix is a
        new token, not a lookup.
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <div className="min-w-0 flex-1">
          <Input readOnly value={created.token} aria-label="Ingest token" />
        </div>
        <CopyButton value={created.token} label="Copy token" />
      </div>

      <div className="mt-3 flex items-center gap-2">
        <button type="button" className="btn-ghost" onClick={onDismiss}>
          I have saved it
        </button>
        <span className="text-xs text-ink-faint">{created.label}</span>
      </div>
    </section>
  );
}

function TokenRow({
  token,
  today,
  onChanged,
}: {
  token: IngestTokenSummary;
  today: string | null;
  onChanged: () => Promise<unknown>;
}) {
  const { run, pending, error } = useAction();
  const revoked = Boolean(token.revokedAt);
  const expired = today != null && token.expiresAt < today;

  return (
    <li className="flex flex-wrap items-start justify-between gap-3 py-3">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <p className="truncate text-sm font-medium">{token.label}</p>
          {revoked && <Chip tone="bad">revoked</Chip>}
          {!revoked && expired && <Chip tone="bad">expired</Chip>}
        </div>

        {/*
         * Last used is the column that matters: it is the only evidence that the automation on
         * the phone is still firing, and it is stamped only when a message actually lands.
         */}
        {token.lastUsedAt ? (
          <p className="mt-0.5 text-xs text-success">
            Last message {formatDay(token.lastUsedAt.slice(0, 10))}
            {today && ` · ${relativeDays(today, token.lastUsedAt.slice(0, 10))}`}
          </p>
        ) : (
          <p className="mt-0.5 text-xs text-warning">
            Not used yet — capture is not working. Nothing has ever sent a message with this token.
          </p>
        )}

        <p className="mt-0.5 text-xs text-ink-faint">
          {revoked
            ? `Revoked ${formatDay(token.revokedAt as string)}`
            : `${expired ? 'Expired' : 'Expires'} ${formatDay(token.expiresAt)}`}
        </p>
        {error && <p className="mt-1 text-xs text-danger">{error}</p>}
      </div>

      {!revoked && (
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
          {pending ? 'Revoking…' : 'Revoke'}
        </button>
      )}
    </li>
  );
}

function CreateTokenModal({
  today,
  onClose,
  onCreated,
}: {
  today: string | null;
  onClose: () => void;
  onCreated: (created: IngestTokenCreated) => Promise<unknown>;
}) {
  const [label, setLabel] = useState('');
  const [expiresAt, setExpiresAt] = useState(today ? addYears(today, 1) : '');
  const { run, pending, error } = useAction();

  return (
    <Modal
      open
      onClose={onClose}
      title="New capture token"
      submitLabel="Create token"
      pending={pending}
      error={error}
      onSubmit={async () => {
        const ok = await run(async () => {
          const created = await api.post<IngestTokenCreated>('/spending/tokens', {
            label,
            expiresAt,
          });
          await onCreated(created);
        });
        if (ok) onClose();
      }}
    >
      <Field label="What is it for" hint="Name the phone, so a lost one is obvious to revoke.">
        <Input
          required
          maxLength={60}
          placeholder="iPhone"
          value={label}
          onChange={(event) => setLabel(event.target.value)}
        />
      </Field>

      <Field label="Expires" hint="A year out by default. Capture stops dead on this date.">
        <Input
          required
          type="date"
          min={today ?? undefined}
          value={expiresAt}
          onChange={(event) => setExpiresAt(event.target.value)}
        />
      </Field>
    </Modal>
  );
}

/** The Shortcut, written out step by step, because it is set up once and forgotten. */
function SetupInstructions({ token }: { token?: string }) {
  return (
    <Panel
      title="Setting up the iOS Shortcut"
      description="One automation per bank. Ten minutes, once, and then it runs itself."
    >
      <div className="space-y-4 text-sm text-ink-muted">
        <div className="rounded-lg border border-border bg-surface p-3">
          <p className="label">Endpoint</p>
          <div className="flex flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 break-all text-xs text-ink">{ingestUrl()}</code>
            <CopyButton value={ingestUrl()} label="Copy URL" />
          </div>
          {token ? (
            <div className="mt-3">
              <p className="label">Token</p>
              <div className="flex flex-wrap items-center gap-2">
                <code className="min-w-0 flex-1 break-all text-xs text-ink">{token}</code>
                <CopyButton value={token} label="Copy token" />
              </div>
            </div>
          ) : (
            <p className="mt-2 text-xs text-ink-faint">
              Create a token above and its value appears here to copy, once.
            </p>
          )}
        </div>

        <ol className="list-decimal space-y-2 pl-5 text-xs">
          <li>
            Open <strong className="text-ink">Shortcuts</strong> and go to the{' '}
            <strong className="text-ink">Automation</strong> tab.
          </li>
          <li>
            Tap <strong className="text-ink">+</strong>, then{' '}
            <strong className="text-ink">Message</strong>.
          </li>
          <li>
            Set <strong className="text-ink">Sender</strong> to{' '}
            <code className="text-ink">4444</code> for Bank of Georgia. For TBC the sender is{' '}
            <code className="text-ink">TBC SMS</code>, but iOS tends to strip the space when you
            type it — if it becomes <code className="text-ink">TBCSMS</code>, skip the sender and
            set <strong className="text-ink">Message Contains</strong> to{' '}
            <code className="text-ink">Nashti</code> instead: every TBC payment message carries it,
            and codes or marketing do not. The app never checks the sender — this filter only
            decides when your phone fires. One automation per bank either way.
          </li>
          <li>
            Choose <strong className="text-ink">Run Immediately</strong> and turn{' '}
            <strong className="text-ink">Notify When Run</strong> off, so a message arriving does
            not interrupt you.
          </li>
          <li>
            Tap <strong className="text-ink">New Blank Automation</strong>.
          </li>
          <li>
            Add <strong className="text-ink">Get Contents of URL</strong> and paste the endpoint
            above into it.
          </li>
          <li>
            Open its arrow and set <strong className="text-ink">Method</strong> to{' '}
            <strong className="text-ink">POST</strong>.
          </li>
          <li>
            Under <strong className="text-ink">Headers</strong>, add{' '}
            <code className="text-ink">X-Ingest-Token</code> with your token as the value, and{' '}
            <code className="text-ink">Content-Type</code> with{' '}
            <code className="text-ink">application/json</code>.
          </li>
          <li>
            Set <strong className="text-ink">Request Body</strong> to{' '}
            <strong className="text-ink">JSON</strong> and add these four fields:
            <ul className="mt-1 space-y-1 pl-1">
              <li>
                <code className="text-ink">source</code> — Text —{' '}
                <code className="text-ink">sms</code>
              </li>
              <li>
                <code className="text-ink">bank</code> — Text —{' '}
                <code className="text-ink">bog</code> or <code className="text-ink">tbc</code>,
                matching the sender this automation listens to
              </li>
              <li>
                <code className="text-ink">raw</code> — Text — the{' '}
                <strong className="text-ink">Shortcut Input</strong> variable, set to{' '}
                <strong className="text-ink">Content</strong>
              </li>
              <li>
                <code className="text-ink">at</code> — Text — the{' '}
                <strong className="text-ink">Current Date</strong> variable. For the payment to land
                on the right day, tap the blue variable and set{' '}
                <strong className="text-ink">Date Format</strong> to{' '}
                <strong className="text-ink">ISO 8601</strong> with{' '}
                <strong className="text-ink">ISO 8601 Time</strong> turned on — left on its default,
                iOS sends a human-readable date the server cannot read, and the payment is filed
                under the moment it arrived instead. Nothing is lost either way.
              </li>
            </ul>
          </li>
          <li>
            Save, then repeat the whole thing for the other bank with its own sender and{' '}
            <code className="text-ink">bank</code> value.
          </li>
        </ol>

        <p className="text-xs text-ink-faint">
          The next bank message that arrives will show up on the{' '}
          <Link href="/cashflow" className="text-accent hover:underline">
            free money page
          </Link>{' '}
          and stamp this token&rsquo;s last-used. A message the parser cannot read is still kept —
          it queues there for you rather than being dropped.
        </p>
      </div>
    </Panel>
  );
}

function CopyButton({ value, label }: { value: string; label: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');

  useEffect(() => {
    if (state === 'idle') return;
    const timer = setTimeout(() => setState('idle'), 2500);
    return () => clearTimeout(timer);
  }, [state]);

  return (
    <button
      type="button"
      className="btn-ghost shrink-0 text-xs"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setState('copied');
        } catch {
          // Clipboard access needs a secure context; over plain HTTP there is nothing to do but
          // tell the owner to select the text themselves.
          setState('failed');
        }
      }}
    >
      {state === 'copied' ? 'Copied' : state === 'failed' ? 'Select it by hand' : label}
    </button>
  );
}
