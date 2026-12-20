'use client';

import clsx from 'clsx';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Camera, ExternalLink, Gift, Globe2, GripVertical, Lock, MessageCircle, Users } from 'lucide-react';
import type {
  Audience,
  Currency,
  PersonWishlist,
  ReservationMode,
  SocialPerson,
  WishLinkPreview,
  WishPerson,
  WishView,
} from '@life-portal/shared-types';
import { LET_GO_DAYS_BEFORE } from '@life-portal/shared-types';
import { addDays, firstLink, formatCents, formatDay, titleFromLink } from '@life-portal/shared-domain';
import { api } from '../lib/api';
import { revalidate, useApi } from '../lib/hooks';
import { todayLocal } from '../lib/local-day';
import { publicOrigin } from '../lib/native-build';
import { mealPhotoBase64 } from '../lib/media';
import { pictureOnDevice, readLinkOnDevice } from '../lib/device-link';
import { shareLink } from '../lib/share';
import { useSocialApi } from '../lib/social-hooks';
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

/** "Ana", "Ana and Beka", "Ana, Beka and 2 others". */
function namesOf(people: WishPerson[]): string {
  const names = people.map((person) => person.displayName);
  if (names.length <= 2) return names.join(' and ');
  if (names.length === 3) return `${names[0]}, ${names[1]} and ${names[2]}`;
  return `${names[0]}, ${names[1]} and ${names.length - 2} others`;
}

/** One line about who has the wish, as this viewer may know it. */
function ReservationLine({ wish, own }: { wish: WishView; own: boolean }) {
  const r = wish.reservation;
  const group = r?.group;
  if (wish.state === 'gifted') {
    if (r?.mine) return <span>{group ? 'Your group gave this' : 'You gave this'}{r.giftedAt ? ` on ${formatDay(r.giftedAt)}` : ''}</span>;
    if (group?.members?.length) return <span>From {namesOf(group.members)}</span>;
    if (r?.by) return <span className="inline-flex items-center gap-1.5"><Avatar person={r.by} size={16} />From {r.by.displayName}</span>;
    if (wish.receivedAt) return <span>{own ? 'You got it' : 'Received'} on {formatDay(wish.receivedAt)}</span>;
    return <span>Given</span>;
  }
  if (!r) return null;
  // Only the giver and the wisher are sent the day; the wisher reads it as when, never who.
  const day = r.giftBy ? ` · ${own ? 'by' : 'give by'} ${formatDay(r.giftBy)}` : '';
  if (r.mine && group) return <span>{group.size > 1 ? `Group gift of ${group.size}` : 'Group gift, only you so far'}{group.organiser ? ' · you organise it' : ''}{day}</span>;
  if (r.mine) return <span>You reserved it{r.mode === 'anonymous' ? ' anonymously' : ''}{day}</span>;
  if (group?.members?.length) return <span>{namesOf(group.members)} {group.members.length > 1 ? 'are' : 'is'} getting this together{day}</span>;
  if (group) return <span>{group.size > 1 ? `${group.size} people are` : 'Someone is'} getting this together{day}</span>;
  if (r.by) return <span className="inline-flex items-center gap-1.5"><Avatar person={r.by} size={16} />{r.by.displayName} is getting this{day}</span>;
  return <span>Someone is getting this{day}</span>;
}

/** The wish's picture, or a gift tile when it has none. */
function WishPicture({ wish, size = 48 }: { wish: WishView; size?: number }) {
  if (wish.image)
    return (
      <img
        src={wish.image.url}
        alt=""
        loading="lazy"
        width={size}
        height={size}
        className="shrink-0 rounded-xl bg-surface-raised object-cover"
        style={{ width: size, height: size }}
      />
    );
  return (
    <span
      className={clsx('flex shrink-0 items-center justify-center rounded-xl', wish.state === 'gifted' ? 'bg-success-solid/10 text-success' : 'bg-train-push/10 text-train-push')}
      style={{ width: size, height: size }}
    >
      <Gift size={size > 40 ? 20 : 18} aria-hidden />
    </span>
  );
}

/** One wish in a list. `actions` sit under it; tapping the title opens it when `onOpen` is given. */
export function WishRow({ wish, own = false, onOpen, actions }: { wish: WishView; own?: boolean; onOpen?: () => void; actions?: ReactNode }) {
  const audience = wish.effectiveAudience;
  const AudienceIcon = audience ? AUDIENCE_ICON[audience] : null;
  const title = <span className="font-semibold text-ink">{wish.title}</span>;
  return (
    <li className="py-3">
      <div className="flex items-start gap-3">
        {onOpen ? (
          <button type="button" onClick={onOpen} aria-label={`Open ${wish.title}`} className="shrink-0">
            <WishPicture wish={wish} />
          </button>
        ) : (
          <WishPicture wish={wish} />
        )}
        <div className="min-w-0 flex-1">
          {wish.mostWanted && <span className="mb-0.5 block text-[11px] font-semibold uppercase tracking-wide text-accent">Most wanted</span>}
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
          {own &&
            wish.lapses?.slice(0, 2).map((lapse) => (
              <p key={`${lapse.giftBy}-${lapse.by.map((person) => person.userId).join()}`} className="mt-1 text-xs text-danger">
                {namesOf(lapse.by)} picked {formatDay(lapse.giftBy)} for it and let the day pass.
              </p>
            ))}
          {actions && <div className="mt-2 flex flex-wrap items-center gap-2">{actions}</div>}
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

/** LP-468: what saving does to a wish's picture. */
type Picture = { kind: 'shop'; url: string; preview: string } | { kind: 'file'; blob: Blob; preview: string } | { kind: 'remove' } | null;

function PicturePicker({
  shown,
  fromShop,
  onChoose,
  onUseShop,
  onRemove,
}: {
  shown?: string;
  fromShop: boolean;
  onChoose: () => void;
  onUseShop?: () => void;
  onRemove: () => void;
}) {
  return (
    <div>
      <span className="label">Picture</span>
      <div className="flex items-center gap-3">
        {shown ? (
          <img src={shown} alt="" className="h-20 w-20 shrink-0 rounded-xl bg-surface-raised object-cover" />
        ) : (
          <button type="button" onClick={onChoose} aria-label="Add a photo" className="flex h-20 w-20 shrink-0 items-center justify-center rounded-xl border border-dashed border-border text-ink-faint hover:text-ink">
            <Camera size={22} aria-hidden />
          </button>
        )}
        <div className="flex flex-col items-start gap-1 text-sm">
          <button type="button" className="font-medium text-accent hover:underline" onClick={onChoose}>
            {shown ? 'Choose another photo' : 'Add a photo'}
          </button>
          {onUseShop && (
            <button type="button" className="font-medium text-accent hover:underline" onClick={onUseShop}>
              Use the shop’s picture
            </button>
          )}
          {shown && (
            <button type="button" className="text-ink-muted hover:text-ink" onClick={onRemove}>
              No picture
            </button>
          )}
          {fromShop && <span className="text-xs text-ink-faint">From the shop’s page. It is copied, so it stays if the page changes.</span>}
        </div>
      </div>
    </div>
  );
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
  // LP-468: the picture as it will be after saving (null: as it is now), and the shop's, once read.
  const [picture, setPicture] = useState<Picture>(null);
  const [shop, setShop] = useState<{ url: string; preview: string } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (open) {
      setDraft(initial);
      setError(null);
      setLinkNote(null);
      setPicture(null);
      setShop(null);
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
      let page: WishLinkPreview | null = null;
      let refused: string | null = null;
      try {
        page = await api.post<WishLinkPreview>('/wishlist/link', { url: link });
      } catch (caught) {
        refused = caught instanceof Error ? caught.message : 'That page could not be read.';
      }
      // LP-479: a shop that turns our server away usually lets the phone in (native apps only).
      if (!page || (page.priceCents === undefined && !page.imageUrl)) {
        const local = await readLinkOnDevice(link);
        if (local && (local.title || local.priceCents !== undefined || local.imageUrl)) page = { ...page, ...local, title: local.title ?? page?.title };
      }
      const title = page?.title ?? titleFromLink(link);
      setDraft((now) => ({
        ...now,
        url: now.url && firstLink(now.url) !== link ? now.url : link,
        title: now.title || title || '',
        ...(now.priceCents === undefined && page?.priceCents !== undefined && page.currency ? { priceCents: page.priceCents, currency: page.currency } : {}),
      }));
      if (page?.imageUrl && page.imagePreview) {
        const found = { url: page.imageUrl, preview: page.imagePreview };
        setShop(found);
        // A wish without a picture takes the shop's; one that has a picture keeps it unless asked.
        if (!wish?.image) setPicture((now) => now ?? { kind: 'shop', ...found });
      } else if (page?.imageUrl && !wish?.image) {
        // Our server could not fetch it (or never saw the page): the phone's copy is uploaded as a photo.
        const blob = await pictureOnDevice(page.imageUrl);
        if (blob) setPicture((now) => now ?? { kind: 'file', blob, preview: URL.createObjectURL(blob) });
      }
      if (!page?.title && page?.priceCents === undefined) {
        setLinkNote(
          title
            ? `${refused ? 'That shop doesn’t let apps read its pages' : 'Nothing could be read from that page'}: the name is a guess from the link. Add the price and a photo yourself.`
            : (refused ?? 'Nothing could be read from that page: fill it in yourself.'),
        );
      }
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
      const withPicture = picture?.kind === 'shop' ? { ...body, imageUrl: picture.url } : body;
      const saved = wish
        ? await api.patch<WishView>(`/wishlist/${wish.id}?today=${wishToday()}`, withPicture)
        : await api.post<WishView>(`/wishlist?today=${wishToday()}`, withPicture);
      try {
        if (picture?.kind === 'file') await api.put(`/wishlist/${saved.id}/image?today=${wishToday()}`, { photo: await mealPhotoBase64(picture.blob, 1200) });
        if (picture?.kind === 'remove') await api.delete(`/wishlist/${saved.id}/image?today=${wishToday()}`);
      } catch (caught) {
        await refreshWishlist();
        setError(`The wish was saved, but not its photo: ${caught instanceof Error ? caught.message : 'try again'}`);
        return;
      }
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
        <Field label="Link" hint={reading ? 'Reading the page…' : (linkNote ?? 'Paste a shop link and its name, price and picture fill in.')}>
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
        <PicturePicker
          shown={picture?.kind === 'shop' || picture?.kind === 'file' ? picture.preview : picture?.kind === 'remove' ? undefined : wish?.image?.url}
          fromShop={picture?.kind === 'shop'}
          onChoose={() => fileInput.current?.click()}
          onUseShop={shop && picture?.kind !== 'shop' ? () => setPicture({ kind: 'shop', ...shop }) : undefined}
          onRemove={() => setPicture(wish?.image ? { kind: 'remove' } : null)}
        />
        <input
          ref={fileInput}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) setPicture({ kind: 'file', blob: file, preview: URL.createObjectURL(file) });
            event.target.value = '';
          }}
        />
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

function Choice({ checked, onClick, label, hint }: { checked: boolean; onClick: () => void; label: string; hint?: string }) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      onClick={onClick}
      className={clsx('rounded-xl border p-3 text-left', checked ? 'border-accent-solid bg-accent-solid/10' : 'border-border hover:border-ink-faint')}
    >
      <span className="block text-sm font-semibold text-ink">{label}</span>
      {hint && <span className="mt-0.5 block text-xs text-ink-muted">{hint}</span>}
    </button>
  );
}

/**
 * Reserve a wish: openly or anonymously, alone or as a group gift. A day, once picked, is never
 * moved (LP-468), so the sheet says what that means before anyone commits to one.
 */
export function ReserveSheet({ wish, ownerName, onClose }: { wish: WishView | null; ownerName: string; onClose: () => void }) {
  const [mode, setMode] = useState<ReservationMode>('visible');
  const [giftBy, setGiftBy] = useState('');
  const [together, setTogether] = useState(false);
  const [openGroup, setOpenGroup] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const today = wishToday();
  const onlyVisible = wish?.onlyVisible === true;
  useEffect(() => {
    if (!wish) return;
    setMode('visible');
    setGiftBy('');
    setTogether(false);
    setOpenGroup(false);
    setError(null);
  }, [wish]);
  const submit = async () => {
    if (!wish) return;
    if (!onlyVisible && mode === 'anonymous' && !giftBy) return setError('Choose the day you will give it.');
    setPending(true);
    setError(null);
    try {
      await api.put(`/wishlist/wishes/${wish.id}/reservation?today=${today}`, {
        mode: onlyVisible ? 'visible' : mode,
        ...(giftBy && !onlyVisible ? { giftBy } : {}),
        ...(together ? { group: true, open: openGroup } : {}),
      });
      await refreshWishlist();
      onClose();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'It was not reserved.');
    } finally {
      setPending(false);
    }
  };
  const letGoBy = giftBy ? addDays(giftBy, -LET_GO_DAYS_BEFORE) : '';
  return (
    <Modal
      open={!!wish}
      onClose={onClose}
      title="Reserve this gift"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
      submitLabel={together ? 'Start the group gift' : 'Reserve'}
      pending={pending}
      error={error}
    >
      {wish && (
        <div className="space-y-4">
          <p className="text-sm text-ink-muted">
            <span className="font-semibold text-ink">{wish.title}</span>, for {ownerName}. Nobody else can reserve it while you have it.
          </p>
          {onlyVisible ? (
            <p className="rounded-xl bg-warning-solid/10 p-3 text-sm text-ink">
              You held this before and let it go, so you can take it again only in your own name and without a day.
            </p>
          ) : (
            <>
              <div className="grid gap-2" role="radiogroup" aria-label="How to reserve">
                <Choice checked={mode === 'visible'} onClick={() => setMode('visible')} label="With my name" hint={`Everyone who sees the wish sees it is you, ${ownerName} included.`} />
                <Choice
                  checked={mode === 'anonymous'}
                  onClick={() => setMode('anonymous')}
                  label="Anonymously"
                  hint={`Nobody sees who until the day you pick has passed. Then ${ownerName} sees who it was from.`}
                />
              </div>
              <Field label={mode === 'anonymous' ? 'I will give it by' : 'I will give it by (optional)'} hint={mode === 'visible' && !giftBy ? 'Without a day, it stays yours until you let it go.' : undefined}>
                <Input type="date" min={today} max={addDays(today, 400)} value={giftBy} onChange={(event) => setGiftBy(event.target.value)} />
              </Field>
              {giftBy && (
                <div className="rounded-xl border border-warning-solid/40 bg-warning-solid/10 p-3 text-sm text-ink">
                  <p className="font-semibold">This day can’t be changed later.</p>
                  <p className="mt-1 text-ink-muted">
                    {letGoBy >= today ? `You can let it go until ${formatDay(letGoBy)}. After that you can only give it.` : 'It is too close to let it go later: you can only give it.'} If{' '}
                    {formatDay(giftBy)} passes without it, the wish opens again and {ownerName} sees it was you.
                  </p>
                </div>
              )}
            </>
          )}
          <label className="flex items-start gap-3 rounded-xl border border-border p-3">
            <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0 accent-[rgb(var(--accent-solid))]" checked={together} onChange={(event) => setTogether(event.target.checked)} />
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-ink">Give it together</span>
              <span className="mt-0.5 block text-xs text-ink-muted">
                Others who can see this wish can chip in. People in the group see each other; {ownerName} never sees that it can be joined.
              </span>
            </span>
          </label>
          {together && (
            <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Who may join">
              <Choice checked={!openGroup} onClick={() => setOpenGroup(false)} label="I let people in" hint="They ask; you decide." />
              <Choice checked={openGroup} onClick={() => setOpenGroup(true)} label="Anyone can join" hint="Whoever can see the wish." />
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

/** The buttons a viewer has on someone else's wish. */
export function ViewerActions({ wish, onReserve, ownerName }: { wish: WishView; onReserve: (wish: WishView) => void; ownerName?: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [groupOpen, setGroupOpen] = useState(false);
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
  const r = wish.reservation;
  const group = r?.group;
  const errorLine = error && <span className="w-full text-xs text-danger">{error}</span>;
  if (wish.canReserve)
    return (
      <button type="button" className="btn-primary px-3 py-1.5 text-sm" onClick={() => onReserve(wish)}>
        Reserve
      </button>
    );
  // Someone else's group gift this viewer may join or asked to.
  if (group && !group.member && wish.state === 'reserved') {
    if (group.requested)
      return (
        <>
          <span className="text-xs text-ink-muted">You asked to join this group gift.</span>
          <button type="button" disabled={busy} className="btn-ghost px-3 py-1.5 text-sm" onClick={() => void act(() => api.delete(`/wishlist/wishes/${wish.id}/group/join?today=${today}`))}>
            Take it back
          </button>
          {errorLine}
        </>
      );
    if (group.canJoin)
      return (
        <>
          <button type="button" disabled={busy} className="btn-primary px-3 py-1.5 text-sm" onClick={() => void act(() => api.post(`/wishlist/wishes/${wish.id}/group/join?today=${today}`, {}))}>
            {group.open || group.invited ? 'Chip in' : 'Ask to chip in'}
          </button>
          {group.invited && <span className="text-xs text-ink-muted">You were invited.</span>}
          {errorLine}
        </>
      );
    return null;
  }
  if (r?.mine && wish.state === 'reserved')
    return (
      <>
        <button type="button" disabled={busy} className="btn-primary px-3 py-1.5 text-sm" onClick={() => void act(() => api.post(`/wishlist/wishes/${wish.id}/given?today=${today}`, {}))}>
          {group ? 'We gave it' : 'I gave it'}
        </button>
        {group ? (
          <button type="button" disabled={busy} className="btn-ghost inline-flex items-center gap-1.5 px-3 py-1.5 text-sm" onClick={() => setGroupOpen(true)}>
            <Users size={14} aria-hidden />
            The group{group.requests?.length ? ` · ${group.requests.length} asking` : ''}
          </button>
        ) : (
          <button type="button" disabled={busy} className="btn-ghost px-3 py-1.5 text-sm" onClick={() => void act(() => api.post(`/wishlist/wishes/${wish.id}/group?today=${today}`, { open: false }))}>
            Make it a group gift
          </button>
        )}
        {r.canLetGo && !group && (
          <button type="button" disabled={busy} className="btn-ghost px-3 py-1.5 text-sm" onClick={() => void act(() => api.delete(`/wishlist/wishes/${wish.id}/reservation?today=${today}`))}>
            Let it go
          </button>
        )}
        {!r.canLetGo && r.giftBy && <span className="w-full text-xs text-ink-faint">Too close to {formatDay(r.giftBy)} to let it go: only giving it is left.</span>}
        {errorLine}
        {group && <GroupSheet wish={wish} ownerName={ownerName ?? 'them'} open={groupOpen} onClose={() => setGroupOpen(false)} />}
      </>
    );
  return null;
}

/**
 * LP-468: a group gift as its members see it: who is in and what they said they would put in,
 * who asks to join (the organiser decides), inviting friends, the chat and leaving. No money moves
 * through the app.
 */
function GroupSheet({ wish, ownerName, open, onClose }: { wish: WishView; ownerName: string; open: boolean; onClose: () => void }) {
  const router = useRouter();
  const group = wish.reservation?.group;
  const me = useApi<{ id: string }>('/auth/me').data;
  const mine = group?.members?.find((member) => member.userId === me?.id);
  const [pledge, setPledge] = useState<number | undefined>(mine?.pledgeCents);
  const [inviting, setInviting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const friends = useSocialApi<{ people: SocialPerson[] }>(open && inviting ? '/social/connections?kind=friends&skip=0&widgets=none' : null);
  useEffect(() => {
    if (open) {
      setPledge(mine?.pledgeCents);
      setInviting(false);
      setError(null);
      setNote(null);
    }
  }, [open]);
  if (!group) return null;
  const today = wishToday();
  const base = `/wishlist/wishes/${wish.id}/group`;
  const act = async (fn: () => Promise<unknown>, done?: string) => {
    setBusy(true);
    setError(null);
    setNote(null);
    try {
      await fn();
      await refreshWishlist();
      if (done) setNote(done);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'That did not work.');
    } finally {
      setBusy(false);
    }
  };
  const canInvite = group.organiser || group.open;
  const memberIds = new Set((group.members ?? []).map((member) => member.userId));
  const invitable = (friends.data?.people ?? []).filter((person) => !memberIds.has(person.userId) && person.userId !== wish.ownerId && !person.isPage);
  return (
    <Modal open={open} onClose={onClose} title="Group gift" hideCancel>
      <div className="space-y-5">
        <p className="text-sm text-ink-muted">
          <span className="font-semibold text-ink">{wish.title}</span>, for {ownerName}
          {wish.priceCents !== undefined && <> · {formatCents(wish.priceCents, wish.currency)}</>}
          {group.pledgedCents !== undefined && <> · {formatCents(group.pledgedCents, wish.currency)} said so far</>}
          {wish.reservation?.giftBy && <> · give by {formatDay(wish.reservation.giftBy)}</>}
        </p>

        <section>
          <h3 className="label">In the group</h3>
          <ul className="divide-y divide-border">
            {(group.members ?? []).map((member) => (
              <li key={member.userId} className="flex items-center gap-3 py-2">
                <Avatar person={member} size={28} />
                <span className="min-w-0 flex-1 truncate text-sm text-ink">
                  {member.userId === me?.id ? 'You' : member.displayName}
                  {member.organiser && <span className="ml-1.5 text-xs text-ink-faint">organiser</span>}
                </span>
                {member.pledgeCents !== undefined && <span className="shrink-0 text-sm tabular text-ink-muted">{formatCents(member.pledgeCents, wish.currency)}</span>}
              </li>
            ))}
          </ul>
        </section>

        {group.organiser && !!group.requests?.length && (
          <section>
            <h3 className="label">Asking to join</h3>
            <ul className="divide-y divide-border">
              {group.requests.map((person) => (
                <li key={person.userId} className="flex flex-wrap items-center gap-2 py-2">
                  <Avatar person={person} size={28} />
                  <span className="min-w-0 flex-1 truncate text-sm text-ink">{person.displayName}</span>
                  <button type="button" disabled={busy} className="btn-primary px-3 py-1 text-sm" onClick={() => void act(() => api.put(`${base}/requests/${person.userId}?today=${today}`, { approve: true }))}>
                    Let in
                  </button>
                  <button type="button" disabled={busy} className="btn-ghost px-3 py-1 text-sm" onClick={() => void act(() => api.put(`${base}/requests/${person.userId}?today=${today}`, { approve: false }))}>
                    No
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}

        <Field label="What I will put in" hint="Only the group sees it. Nothing is paid through the app.">
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1">
              <MoneyInput valueCents={pledge} onChangeCents={setPledge} currency={wish.currency} />
            </div>
            <button
              type="button"
              disabled={busy || pledge === mine?.pledgeCents}
              className="btn-ghost shrink-0 px-3 py-2 text-sm"
              onClick={() => void act(() => api.put(`${base}/pledge?today=${today}`, { cents: pledge ?? null }), 'Saved.')}
            >
              Save
            </button>
          </div>
        </Field>

        {group.organiser && (
          <div>
            <span className="label">Who may join</span>
            <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Who may join">
              <Choice checked={!group.open} onClick={() => group.open && void act(() => api.patch(`${base}?today=${today}`, { open: false }))} label="I let people in" />
              <Choice checked={group.open} onClick={() => !group.open && void act(() => api.patch(`${base}?today=${today}`, { open: true }))} label="Anyone can join" />
            </div>
          </div>
        )}

        {canInvite && (
          <section>
            {inviting ? (
              <>
                <h3 className="label">Invite a friend</h3>
                {friends.isLoading ? (
                  <Spinner />
                ) : invitable.length ? (
                  <ul className="max-h-56 divide-y divide-border overflow-y-auto">
                    {invitable.map((person) => (
                      <li key={person.userId} className="flex items-center gap-3 py-2">
                        <Avatar person={person} size={28} />
                        <span className="min-w-0 flex-1 truncate text-sm text-ink">{person.displayName}</span>
                        <button
                          type="button"
                          disabled={busy}
                          className="btn-ghost px-3 py-1 text-sm"
                          onClick={() => void act(() => api.post(`${base}/invites?today=${today}`, { userId: person.userId }), `${person.displayName} can join now.`)}
                        >
                          Invite
                        </button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-ink-muted">No friends left to invite.</p>
                )}
                <p className="mt-1 text-xs text-ink-faint">Only friends who can see this wish can be invited. They join without asking.</p>
              </>
            ) : (
              <button type="button" className="text-sm font-medium text-accent hover:underline" onClick={() => setInviting(true)}>
                Invite a friend
              </button>
            )}
          </section>
        )}

        <div className="flex flex-wrap gap-2 border-t border-border pt-4">
          <button
            type="button"
            disabled={busy}
            className="btn-primary inline-flex items-center gap-1.5 px-3 py-1.5 text-sm"
            onClick={() =>
              void act(async () => {
                const chat = await api.post<{ conversationId: string }>(`${base}/chat?today=${today}`, {});
                onClose();
                router.push(`/messages/${chat.conversationId}`);
              })
            }
          >
            <MessageCircle size={14} aria-hidden />
            {group.conversationId ? 'Open the chat' : 'Start a chat'}
          </button>
          {wish.reservation?.canLetGo && (
            <button
              type="button"
              disabled={busy}
              className="btn-ghost px-3 py-1.5 text-sm"
              onClick={() =>
                void act(async () => {
                  await api.delete(`${base}/members/me?today=${today}`);
                  onClose();
                })
              }
            >
              {(group.members?.length ?? 1) > 1 ? 'Leave the group' : 'Let it go'}
            </button>
          )}
        </div>
        {!wish.reservation?.canLetGo && wish.reservation?.giftBy && (
          <p className="text-xs text-ink-faint">It is too close to {formatDay(wish.reservation.giftBy)} to leave: only giving it is left.</p>
        )}
        {note && <p className="text-xs text-ink-muted">{note}</p>}
        {error && <p className="text-xs text-danger">{error}</p>}
      </div>
    </Modal>
  );
}

// ---------------------------------------------------------------- ordering (LP-468)

/**
 * The wishes still wished for, dragged into the wisher's order by their handles; the first is
 * "most wanted". Saving sends the whole order. The grid's rules for touch apply: a non-passive
 * `touchmove` registered at mount, and `data-no-tab-swipe` so a drag never swipes tabs.
 */
export function ReorderWishes({ wishes, rest, onDone }: { wishes: WishView[]; rest: WishView[]; onDone: () => void }) {
  const [order, setOrder] = useState(() => wishes.map((wish) => wish.id));
  const [drag, setDrag] = useState<{ id: string; startY: number; dy: number; from: number } | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const rowHeight = useRef(64);
  const dragging = useRef(false);
  useEffect(() => {
    const node = list.current;
    if (!node) return;
    const hold = (event: TouchEvent) => {
      if (dragging.current) event.preventDefault();
    };
    node.addEventListener('touchmove', hold, { passive: false });
    return () => node.removeEventListener('touchmove', hold);
  }, []);
  const byId = new Map(wishes.map((wish) => [wish.id, wish]));
  const move = (id: string, to: number) =>
    setOrder((now) => {
      const next = now.filter((each) => each !== id);
      next.splice(Math.max(0, Math.min(to, next.length)), 0, id);
      return next;
    });
  const save = async () => {
    setPending(true);
    setError(null);
    try {
      await api.put('/wishlist/order', { ids: [...order, ...rest.map((wish) => wish.id)] });
      await refreshWishlist();
      onDone();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The order was not saved.');
    } finally {
      setPending(false);
    }
  };
  return (
    <div>
      <p className="text-sm text-ink-muted">Drag by the handle. The one on top is shown as most wanted.</p>
      <ul ref={list} data-no-tab-swipe className="mt-2 divide-y divide-border">
        {order.map((id, index) => {
          const wish = byId.get(id);
          if (!wish) return null;
          const lifted = drag?.id === id;
          const offset = lifted ? drag.dy - (index - drag.from) * rowHeight.current : 0;
          return (
            <li
              key={id}
              className={clsx('relative flex items-center gap-3 py-2', lifted ? 'z-10 rounded-xl bg-surface shadow-lg' : 'transition-transform')}
              style={lifted ? { transform: `translateY(${offset}px)` } : undefined}
            >
              <WishPicture wish={wish} size={40} />
              <span className="min-w-0 flex-1">
                {index === 0 && <span className="block text-[11px] font-semibold uppercase tracking-wide text-accent">Most wanted</span>}
                <span className="block truncate text-sm font-semibold text-ink">{wish.title}</span>
              </span>
              <span className="flex shrink-0 items-center">
                <button
                  type="button"
                  aria-label={`Move ${wish.title} up`}
                  disabled={index === 0}
                  className="px-2 py-2 text-ink-faint hover:text-ink disabled:opacity-30"
                  onClick={() => move(id, index - 1)}
                >
                  ↑
                </button>
                <span
                  role="button"
                  tabIndex={-1}
                  aria-label={`Drag ${wish.title}`}
                  className="cursor-grab touch-none select-none px-2 py-2 text-ink-faint active:cursor-grabbing"
                  onPointerDown={(event) => {
                    event.currentTarget.setPointerCapture(event.pointerId);
                    const row = event.currentTarget.closest('li');
                    if (row) rowHeight.current = row.getBoundingClientRect().height || 64;
                    dragging.current = true;
                    setDrag({ id, startY: event.clientY, dy: 0, from: index });
                  }}
                  onPointerMove={(event) => {
                    if (!drag || drag.id !== id) return;
                    const dy = event.clientY - drag.startY;
                    const target = Math.max(0, Math.min(order.length - 1, drag.from + Math.round(dy / rowHeight.current)));
                    if (target !== index) move(id, target);
                    setDrag({ ...drag, dy });
                  }}
                  onPointerUp={() => {
                    dragging.current = false;
                    setDrag(null);
                  }}
                  onPointerCancel={() => {
                    dragging.current = false;
                    setDrag(null);
                  }}
                >
                  <GripVertical size={18} aria-hidden />
                </span>
              </span>
            </li>
          );
        })}
      </ul>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button type="button" disabled={pending} className="btn-primary px-3 py-1.5 text-sm" onClick={() => void save()}>
          {pending ? 'Saving…' : 'Save the order'}
        </button>
        <button type="button" disabled={pending} className="btn-ghost px-3 py-1.5 text-sm" onClick={onDone}>
          Cancel
        </button>
        {error && <span className="w-full text-xs text-danger">{error}</span>}
      </div>
    </div>
  );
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
      <WishSections wishes={data.wishes} render={(wish) => <WishRow key={wish.id} wish={wish} actions={<ViewerActions wish={wish} onReserve={setReserving} ownerName={data.owner.displayName} />} />} />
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
        <WishRow wish={data} own={own} actions={own ? undefined : <ViewerActions wish={data} onReserve={setReserving} ownerName={data.owner.displayName} />} />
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
