'use client';

import clsx from 'clsx';
import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ExternalLink, Gift, Globe2, Lock, Users } from 'lucide-react';
import type {
  Audience,
  Currency,
  PersonWishlist,
  ReservationMode,
  WishLinkPreview,
  WishPerson,
  WishView,
} from '@life-portal/shared-types';
import { addDays, firstLink, formatCents, formatDay } from '@life-portal/shared-domain';
import { api } from '../lib/api';
import { revalidate, useApi } from '../lib/hooks';
import { todayLocal } from '../lib/local-day';
import { publicOrigin } from '../lib/native-build';
import { shareLink } from '../lib/share';
import { EmptyState, ErrorNote, Field, Input, Modal, MoneyInput, Spinner, Textarea } from './ui';

/**
 * LP-457: the wishlist's pieces, shared by the Wishlist page, a portal's Wishlist folder and a
 * post carrying a wish. The day is the calendar day on this device (a reservation lapses after
 * the end of its day), not the food diary's day.
 */
export const wishToday = () => todayLocal(0);

export const AUDIENCE_LABEL: Record<Audience, string> = { private: 'Only me', friends: 'Friends', public: 'Everyone' };
const AUDIENCE_ICON: Record<Audience, typeof Lock> = { private: Lock, friends: Users, public: Globe2 };

export function wishLink(id: string): string {
  return `${publicOrigin()}/wishlist?wish=${id}`;
}

/** Everything the wishlist shows, read again after a change. */
export function refreshWishlist(): Promise<unknown> {
  return Promise.all([revalidate('/wishlist'), revalidate('/dashboard')]);
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

export function AudiencePicker({ value, onChange, label = 'Who can see it' }: { value: Audience; onChange: (audience: Audience) => void; label?: string }) {
  return (
    <div className="inline-flex rounded-full border border-border bg-surface-raised p-1" role="radiogroup" aria-label={label}>
      {(['private', 'friends', 'public'] as const).map((each) => {
        const Icon = AUDIENCE_ICON[each];
        return (
          <button
            key={each}
            type="button"
            role="radio"
            aria-checked={value === each}
            onClick={() => onChange(each)}
            className={clsx(
              'inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-medium transition',
              value === each ? 'bg-accent-solid text-on-accent' : 'text-ink-muted hover:text-ink',
            )}
          >
            <Icon size={14} aria-hidden />
            {AUDIENCE_LABEL[each]}
          </button>
        );
      })}
    </div>
  );
}

function Avatar({ person, size = 20 }: { person: WishPerson; size?: number }) {
  return person.avatarUrl ? (
    <img src={person.avatarUrl} alt="" width={size} height={size} className="shrink-0 rounded-full object-cover" style={{ width: size, height: size }} />
  ) : (
    <span className="flex shrink-0 items-center justify-center rounded-full bg-ink/10 text-[10px] font-semibold text-ink-muted" style={{ width: size, height: size }} aria-hidden>
      {person.displayName.slice(0, 1).toUpperCase()}
    </span>
  );
}

/** One line about who has the wish, as this viewer may know it. */
function ReservationLine({ wish, own }: { wish: WishView; own: boolean }) {
  const r = wish.reservation;
  if (wish.state === 'gifted') {
    if (r?.mine) return <span>You gave this{r.giftedAt ? ` on ${formatDay(r.giftedAt)}` : ''}</span>;
    if (r?.by) return <span className="inline-flex items-center gap-1.5"><Avatar person={r.by} size={16} />From {r.by.displayName}</span>;
    if (wish.receivedAt) return <span>{own ? 'You got it' : 'Received'} on {formatDay(wish.receivedAt)}</span>;
    return <span>Given</span>;
  }
  if (!r) return null;
  if (r.mine) return <span>You reserved it{r.mode === 'anonymous' ? ' anonymously' : ''}{r.giftBy ? ` · give by ${formatDay(r.giftBy)}` : ''}</span>;
  if (r.by) return <span className="inline-flex items-center gap-1.5"><Avatar person={r.by} size={16} />{r.by.displayName} is getting this</span>;
  return <span>Someone is getting this</span>;
}

/** One wish in a list. `actions` sit under it; tapping the title opens it when `onOpen` is given. */
export function WishRow({ wish, own = false, onOpen, actions }: { wish: WishView; own?: boolean; onOpen?: () => void; actions?: ReactNode }) {
  const audience = wish.effectiveAudience;
  const AudienceIcon = audience ? AUDIENCE_ICON[audience] : null;
  const title = <span className="font-semibold text-ink">{wish.title}</span>;
  return (
    <li className="py-3">
      <div className="flex items-start gap-3">
        <span className={clsx('mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl', wish.state === 'gifted' ? 'bg-success-solid/10 text-success' : 'bg-train-push/10 text-train-push')}>
          <Gift size={18} aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline justify-between gap-3">
            {onOpen ? (
              <button type="button" onClick={onOpen} className="min-w-0 text-left hover:text-accent">
                {title}
              </button>
            ) : (
              <span className="min-w-0">{title}</span>
            )}
            {wish.priceCents !== undefined && <span className="shrink-0 text-sm font-semibold tabular text-ink">{formatCents(wish.priceCents, wish.currency)}</span>}
          </div>
          {wish.notes && <p className="mt-0.5 line-clamp-3 whitespace-pre-line text-sm text-ink-muted">{wish.notes}</p>}
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-faint">
            {wish.url && (
              <a href={wish.url} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 text-accent hover:underline">
                <ExternalLink size={12} aria-hidden />
                {hostOf(wish.url)}
              </a>
            )}
            {own && AudienceIcon && audience && (
              <span className="inline-flex items-center gap-1" title={wish.audience ? 'This wish has its own audience' : 'Follows your list'}>
                <AudienceIcon size={12} aria-hidden />
                {AUDIENCE_LABEL[audience]}
                {!wish.audience && ' (list)'}
              </span>
            )}
            <ReservationLine wish={wish} own={own} />
          </div>
          {actions && <div className="mt-2 flex flex-wrap gap-2">{actions}</div>}
        </div>
      </div>
    </li>
  );
}

function Section({ title, count, children }: { title: string; count: number; children: ReactNode }) {
  if (!count) return null;
  return (
    <section>
      <h3 className="mt-4 text-xs font-semibold uppercase tracking-wide text-ink-faint">
        {title} <span className="font-normal normal-case tracking-normal">{count}</span>
      </h3>
      <ul className="divide-y divide-border">{children}</ul>
    </section>
  );
}

/** The three lists every wishlist has: still wished for, reserved, received. */
export function WishSections({ wishes, render }: { wishes: WishView[]; render: (wish: WishView) => ReactNode }) {
  const open = wishes.filter((wish) => wish.state === 'open');
  const reserved = wishes.filter((wish) => wish.state === 'reserved');
  const gifted = wishes.filter((wish) => wish.state === 'gifted');
  return (
    <div>
      <Section title="Wished for" count={open.length}>{open.map(render)}</Section>
      <Section title="Reserved" count={reserved.length}>{reserved.map(render)}</Section>
      <Section title="Received" count={gifted.length}>{gifted.map(render)}</Section>
    </div>
  );
}

// ---------------------------------------------------------------- adding and editing

export interface WishDraft {
  title: string;
  url: string;
  notes: string;
  priceCents?: number;
  currency: Currency;
  /** `null`: follows the list. */
  audience: Audience | null;
}

export function draftOf(wish: WishView): WishDraft {
  return {
    title: wish.title,
    url: wish.url ?? '',
    notes: wish.notes ?? '',
    priceCents: wish.priceCents,
    currency: wish.currency,
    audience: wish.audience ?? null,
  };
}

/**
 * Adds a wish, or edits one. A link pasted into it is read once (the shop's title and price fill
 * in what is still empty), which is also what a link shared into the app does.
 */
export function WishForm({
  open,
  onClose,
  initial,
  wish,
  listAudience,
  readLink,
  extra,
}: {
  open: boolean;
  onClose: () => void;
  initial: WishDraft;
  /** Editing this one; absent when adding. */
  wish?: WishView;
  listAudience: Audience;
  /** Read the link in `initial.url` as soon as the form opens (a shared link). */
  readLink?: boolean;
  /** More controls under the form when editing (received, post, share, delete). */
  extra?: ReactNode;
}) {
  const [draft, setDraft] = useState<WishDraft>(initial);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [linkNote, setLinkNote] = useState<string | null>(null);
  const lastRead = useRef<string | null>(null);
  useEffect(() => {
    if (open) {
      setDraft(initial);
      setError(null);
      setLinkNote(null);
      lastRead.current = null;
    }
    // Only when it opens: the draft is the person's while it is open.
  }, [open]);

  const read = async (url: string) => {
    const link = firstLink(url);
    if (!link || lastRead.current === link) return;
    lastRead.current = link;
    setReading(true);
    setLinkNote(null);
    try {
      const page = await api.post<WishLinkPreview>('/wishlist/link', { url: link });
      setDraft((now) => ({
        ...now,
        url: now.url && firstLink(now.url) !== link ? now.url : link,
        title: now.title || page.title || '',
        ...(now.priceCents === undefined && page.priceCents !== undefined && page.currency ? { priceCents: page.priceCents, currency: page.currency } : {}),
      }));
      if (!page.title && page.priceCents === undefined) setLinkNote('Nothing could be read from that page: fill it in yourself.');
    } catch (caught) {
      setLinkNote(caught instanceof Error ? caught.message : 'That page could not be read.');
    } finally {
      setReading(false);
    }
  };
  useEffect(() => {
    if (open && readLink && initial.url) void read(initial.url);
  }, [open, readLink]);

  const submit = async () => {
    if (!draft.title.trim()) return setError('Give it a name.');
    setPending(true);
    setError(null);
    try {
      const url = draft.url.trim();
      const body = {
        title: draft.title.trim(),
        notes: draft.notes.trim(),
        currency: draft.currency,
        ...(wish
          ? { url, priceCents: draft.priceCents ?? null, audience: draft.audience }
          : { ...(url ? { url } : {}), ...(draft.priceCents !== undefined ? { priceCents: draft.priceCents } : {}), ...(draft.audience ? { audience: draft.audience } : {}) }),
      };
      if (wish) await api.patch(`/wishlist/${wish.id}?today=${wishToday()}`, body);
      else await api.post(`/wishlist?today=${wishToday()}`, body);
      await refreshWishlist();
      onClose();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The wish was not saved.');
    } finally {
      setPending(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={wish ? 'Edit wish' : 'Add a wish'}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
      submitLabel={wish ? 'Save' : 'Add'}
      pending={pending}
      error={error}
    >
      <div className="space-y-4">
        <Field label="Link" hint={reading ? 'Reading the page…' : (linkNote ?? 'Paste a shop link and its name and price fill in.')}>
          <Input
            type="url"
            inputMode="url"
            placeholder="https://"
            value={draft.url}
            onChange={(event) => setDraft({ ...draft, url: event.target.value })}
            onPaste={(event) => {
              const text = event.clipboardData.getData('text');
              if (firstLink(text)) setTimeout(() => void read(text), 0);
            }}
            onBlur={() => void read(draft.url)}
          />
        </Field>
        <Field label="What is it">
          <Input value={draft.title} maxLength={160} onChange={(event) => setDraft({ ...draft, title: event.target.value })} placeholder="A good book, those headphones…" />
        </Field>
        <Field label="Price" hint="About how much it costs, to help whoever gets it.">
          <MoneyInput
            valueCents={draft.priceCents}
            onChangeCents={(priceCents) => setDraft((now) => ({ ...now, priceCents }))}
            currency={draft.currency}
            onChangeCurrency={(currency) => setDraft((now) => ({ ...now, currency }))}
          />
        </Field>
        <Field label="Notes" hint="Size, colour, which edition: anything that helps.">
          <Textarea rows={3} maxLength={2000} value={draft.notes} onChange={(event) => setDraft({ ...draft, notes: event.target.value })} />
        </Field>
        <div>
          <span className="label">Who can see it</span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setDraft({ ...draft, audience: null })}
              className={clsx('rounded-full border px-3 py-1.5 text-sm', draft.audience === null ? 'border-accent-solid bg-accent-solid/10 text-accent' : 'border-border text-ink-muted hover:text-ink')}
            >
              Like my list ({AUDIENCE_LABEL[listAudience]})
            </button>
            <AudiencePicker value={draft.audience ?? listAudience} onChange={(audience) => setDraft({ ...draft, audience })} />
          </div>
        </div>
        {extra}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- reserving

/** Reserve a wish: openly, or anonymously until a day. */
export function ReserveSheet({ wish, ownerName, onClose }: { wish: WishView | null; ownerName: string; onClose: () => void }) {
  const [mode, setMode] = useState<ReservationMode>('visible');
  const [giftBy, setGiftBy] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const today = wishToday();
  useEffect(() => {
    if (!wish) return;
    setMode(wish.reservation?.mine ? wish.reservation.mode : 'visible');
    setGiftBy(wish.reservation?.mine ? (wish.reservation.giftBy ?? '') : '');
    setError(null);
  }, [wish]);
  const submit = async () => {
    if (!wish) return;
    if (mode === 'anonymous' && !giftBy) return setError('Choose the day you will give it.');
    setPending(true);
    setError(null);
    try {
      await api.put(`/wishlist/wishes/${wish.id}/reservation?today=${today}`, { mode, ...(giftBy ? { giftBy } : {}) });
      await refreshWishlist();
      onClose();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'It was not reserved.');
    } finally {
      setPending(false);
    }
  };
  return (
    <Modal
      open={!!wish}
      onClose={onClose}
      title={wish?.reservation?.mine ? 'Your reservation' : 'Reserve this gift'}
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
      submitLabel={wish?.reservation?.mine ? 'Save' : 'Reserve'}
      pending={pending}
      error={error}
    >
      {wish && (
        <div className="space-y-4">
          <p className="text-sm text-ink-muted">
            <span className="font-semibold text-ink">{wish.title}</span>, for {ownerName}. Nobody else can reserve it while you have it.
          </p>
          <div className="grid gap-2" role="radiogroup" aria-label="How to reserve">
            {(
              [
                ['visible', 'With my name', `Everyone who sees the wish sees it is you, ${ownerName} included.`],
                ['anonymous', 'Anonymously', 'Nobody sees who. Choose the day you will give it: after that day it is free again unless it was marked given.'],
              ] as const
            ).map(([value, label, hint]) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={mode === value}
                onClick={() => setMode(value)}
                className={clsx('rounded-xl border p-3 text-left', mode === value ? 'border-accent-solid bg-accent-solid/10' : 'border-border hover:border-ink-faint')}
              >
                <span className="block text-sm font-semibold text-ink">{label}</span>
                <span className="mt-0.5 block text-xs text-ink-muted">{hint}</span>
              </button>
            ))}
          </div>
          <Field label={mode === 'anonymous' ? 'I will give it by' : 'I will give it by (optional)'} hint={mode === 'visible' ? 'Without a day, it stays yours until you let it go.' : undefined}>
            <Input type="date" min={today} max={addDays(today, 400)} value={giftBy} onChange={(event) => setGiftBy(event.target.value)} />
          </Field>
        </div>
      )}
    </Modal>
  );
}

/** The buttons a viewer has on someone else's wish. */
export function ViewerActions({ wish, onReserve }: { wish: WishView; onReserve: (wish: WishView) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await refreshWishlist();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'That did not work.');
    } finally {
      setBusy(false);
    }
  };
  const today = wishToday();
  if (wish.canReserve)
    return (
      <button type="button" className="btn-primary px-3 py-1.5 text-sm" onClick={() => onReserve(wish)}>
        Reserve
      </button>
    );
  if (wish.reservation?.mine && wish.state === 'reserved')
    return (
      <>
        <button type="button" disabled={busy} className="btn-primary px-3 py-1.5 text-sm" onClick={() => void act(() => api.post(`/wishlist/wishes/${wish.id}/given?today=${today}`, {}))}>
          I gave it
        </button>
        <button type="button" disabled={busy} className="btn-ghost px-3 py-1.5 text-sm" onClick={() => onReserve(wish)}>
          Change
        </button>
        <button type="button" disabled={busy} className="btn-ghost px-3 py-1.5 text-sm" onClick={() => void act(() => api.delete(`/wishlist/wishes/${wish.id}/reservation`))}>
          Let it go
        </button>
        {error && <span className="w-full text-xs text-danger">{error}</span>}
      </>
    );
  return null;
}

/** Someone's wishlist as you may see it: in their portal's folder, or on the Wishlist page. */
export function PersonWishlistView({ ownerId, preview }: { ownerId: string; preview?: 'friend' | 'stranger' | 'normal' }) {
  const as = preview && preview !== 'normal' ? `&preview=${preview}` : '';
  const { data, error, isLoading } = useApi<PersonWishlist>(`/wishlist/people/${ownerId}?today=${wishToday()}${as}`);
  const [reserving, setReserving] = useState<WishView | null>(null);
  if (isLoading) return <Spinner />;
  if (error) return <ErrorNote message={(error as Error).message} />;
  if (!data) return null;
  if (!data.wishes.length) return <EmptyState message={`${data.owner.displayName} has no wishes you can see yet.`} />;
  return (
    <>
      <WishSections wishes={data.wishes} render={(wish) => <WishRow key={wish.id} wish={wish} actions={<ViewerActions wish={wish} onReserve={setReserving} />} />} />
      <ReserveSheet wish={reserving} ownerName={data.owner.displayName} onClose={() => setReserving(null)} />
    </>
  );
}

/** A wish inside a post: read on its own, with its own audience, every time it is shown. */
export function WishEmbed({ wishId }: { wishId: string }) {
  const { data, error } = useApi<WishView & { owner: WishPerson }>(`/wishlist/wishes/${wishId}?today=${wishToday()}`);
  const [reserving, setReserving] = useState<WishView | null>(null);
  // Someone who may not see the wish sees the post without it (the API leaves `wishId` out for them).
  if (error) return null;
  if (!data) return null;
  const own = !!data.effectiveAudience;
  return (
    <div className="rounded-xl border border-border px-3">
      <ul>
        <WishRow wish={data} own={own} actions={own ? undefined : <ViewerActions wish={data} onReserve={setReserving} />} />
      </ul>
      <Link href={own ? '/wishlist' : `/wishlist?user=${data.ownerId}`} className="mb-2 block text-xs font-medium text-accent hover:underline">
        {own ? 'Your wishlist' : `All of ${data.owner.displayName}'s wishes`}
      </Link>
      <ReserveSheet wish={reserving} ownerName={data.owner.displayName} onClose={() => setReserving(null)} />
    </div>
  );
}

export async function shareWish(wish: WishView): Promise<'shared' | 'copied' | 'failed'> {
  const url = wishLink(wish.id);
  const result = await shareLink({ title: wish.title, url });
  if (result !== 'unavailable') return 'shared';
  try {
    await navigator.clipboard.writeText(url);
    return 'copied';
  } catch {
    return 'failed';
  }
}
