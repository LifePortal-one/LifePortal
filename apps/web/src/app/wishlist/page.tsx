'use client';

import Link from 'next/link';
import { Suspense, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import type { Audience, OwnWishlist, PersonWishlist, ReservedByMe, WishPerson, WishView } from '@life-portal/shared-types';
import { firstLink, formatCents } from '@life-portal/shared-domain';
import { AppShell, PageHeader } from '../../components/app-shell';
import { EmptyState, ErrorNote, Panel, Spinner } from '../../components/ui';
import {
  AudiencePicker,
  draftOf,
  PersonWishlistView,
  refreshWishlist,
  ReorderWishes,
  ReserveSheet,
  shareWish,
  ViewerActions,
  WishForm,
  WishRow,
  WishSections,
  wishToday,
  type WishDraft,
} from '../../components/wishlist';
import { api } from '../../lib/api';
import { revalidate, useApi, useDefaultCurrency } from '../../lib/hooks';

/**
 * LP-457: the Wishlist. Without parameters, your own list and the gifts you are giving.
 * `?user=<id>`: someone's list as you may see it. `?wish=<id>`: one wish (a shared link).
 * `?url=` / `?text=` / `?title=`: a link shared into the app (the web app's share target), which
 * opens "Add a wish" with the link read.
 */
export default function WishlistPage() {
  return (
    <AppShell>
      <Suspense fallback={<Spinner />}>
        <Wishlist />
      </Suspense>
    </AppShell>
  );
}

function Wishlist() {
  const params = useSearchParams();
  const user = params.get('user');
  const wish = params.get('wish');
  if (wish) return <OneWish id={wish} />;
  if (user) return <TheirList userId={user} />;
  return <OwnList shared={firstLink(params.get('url')) ?? firstLink(params.get('text'))} sharedTitle={params.get('title') ?? ''} />;
}

function OwnList({ shared, sharedTitle }: { shared?: string; sharedTitle: string }) {
  const router = useRouter();
  const currency = useDefaultCurrency();
  const { data, error, isLoading } = useApi<OwnWishlist>(`/wishlist?today=${wishToday()}`);
  const [adding, setAdding] = useState<{ draft: WishDraft; read: boolean } | null>(null);
  const [editing, setEditing] = useState<WishView | null>(null);
  const [reordering, setReordering] = useState(false);
  const [audienceError, setAudienceError] = useState<string | null>(null);

  // A link shared into the app: open "Add a wish" with it once, then take it out of the address.
  useEffect(() => {
    if (!shared) return;
    setAdding({ draft: { title: sharedTitle.trim().slice(0, 160), url: shared, notes: '', currency, audience: null }, read: true });
    router.replace('/wishlist');
  }, [shared]);

  if (isLoading) return <Spinner />;
  if (error) return <ErrorNote message={(error as Error).message} />;
  if (!data) return null;

  const setAudience = async (audience: Audience) => {
    setAudienceError(null);
    try {
      await api.put('/portal', { moduleVisibility: { wishlist: audience } });
      await Promise.all([refreshWishlist(), revalidate('/portal'), revalidate('/social/me')]);
    } catch (caught) {
      setAudienceError(caught instanceof Error ? caught.message : 'That was not saved.');
    }
  };
  const { summary } = data;
  const add = () => setAdding({ draft: { title: '', url: '', notes: '', currency, audience: null }, read: false });
  const wishedFor = data.wishes.filter((wish) => wish.state === 'open');

  return (
    <>
      <PageHeader
        title="Wishlist"
        actions={
          <button type="button" className="btn-primary" onClick={add}>
            Add a wish
          </button>
        }
      />
      <div className="space-y-5">
        <Panel title="Who sees your wishlist" description="Each wish can also have its own. Friends and others can reserve what they see, so nobody buys the same gift twice.">
          <AudiencePicker value={data.audience} onChange={(audience) => void setAudience(audience)} label="Who sees your wishlist" />
          {audienceError && <p className="mt-2 text-xs text-danger">{audienceError}</p>}
        </Panel>

        <Panel
          title="Your wishes"
          description={
            summary.openValueCents !== undefined
              ? `${summary.openCount} wished for, about ${formatCents(summary.openValueCents, summary.currency)}`
              : `${summary.openCount} wished for`
          }
        >
          {data.wishes.length === 0 ? (
            <EmptyState
              message="Nothing on your list yet. Add what you would love to get, or share a shop's page to LifePortal."
              action={
                <button type="button" className="btn-primary" onClick={add}>
                  Add a wish
                </button>
              }
            />
          ) : reordering ? (
            <ReorderWishes wishes={wishedFor} rest={data.wishes.filter((wish) => wish.state !== 'open')} onDone={() => setReordering(false)} />
          ) : (
            <>
              {wishedFor.length > 1 && (
                <button type="button" className="text-sm font-medium text-accent hover:underline" onClick={() => setReordering(true)}>
                  Put them in order
                </button>
              )}
              <WishSections wishes={data.wishes} render={(wish) => <WishRow key={wish.id} wish={wish} own onOpen={() => setEditing(wish)} />} />
            </>
          )}
        </Panel>

        <GivingPanel />
      </div>

      <WishForm open={!!adding} onClose={() => setAdding(null)} initial={adding?.draft ?? { title: '', url: '', notes: '', currency, audience: null }} listAudience={data.audience} readLink={adding?.read} />
      <WishForm
        open={!!editing}
        onClose={() => setEditing(null)}
        wish={editing ?? undefined}
        initial={editing ? draftOf(editing) : { title: '', url: '', notes: '', currency, audience: null }}
        listAudience={data.audience}
        extra={editing && <OwnerActions wish={editing} onDone={() => setEditing(null)} />}
      />
    </>
  );
}

/** Under the edit form: received, post to your portal, share, delete. */
function OwnerActions({ wish, onDone }: { wish: WishView; onDone: () => void }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setNote(null);
    try {
      await fn();
      await refreshWishlist();
      onDone();
    } catch (caught) {
      setNote(caught instanceof Error ? caught.message : 'That did not work.');
    } finally {
      setBusy(false);
    }
  };
  const received = wish.state === 'gifted' && !!wish.receivedAt;
  return (
    <div className="space-y-2 border-t border-border pt-4">
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={busy}
          className="btn-ghost px-3 py-1.5 text-sm"
          onClick={() => void act(() => api.put(`/wishlist/${wish.id}/received?today=${wishToday()}`, { received: !received }))}
        >
          {received ? 'Not received after all' : 'I got it'}
        </button>
        <button type="button" disabled={busy} className="btn-ghost px-3 py-1.5 text-sm" onClick={() => router.push(`/new?wish=${wish.id}`)}>
          Post to my portal
        </button>
        <button
          type="button"
          disabled={busy}
          className="btn-ghost px-3 py-1.5 text-sm"
          onClick={() =>
            void shareWish(wish).then((result) => setNote(result === 'copied' ? 'Link copied.' : result === 'failed' ? 'The link could not be shared.' : null))
          }
        >
          Share
        </button>
        {confirmDelete ? (
          <button type="button" disabled={busy} className="btn-danger px-3 py-1.5 text-sm" onClick={() => void act(() => api.delete(`/wishlist/${wish.id}`))}>
            Delete it
          </button>
        ) : (
          <button type="button" disabled={busy} className="btn-ghost px-3 py-1.5 text-sm" onClick={() => setConfirmDelete(true)}>
            Delete
          </button>
        )}
      </div>
      {wish.reservation && wish.state === 'reserved' && (
        <p className="text-xs text-ink-faint">
          {wish.reservation.group?.members?.length
            ? `${wish.reservation.group.members.map((member) => member.displayName).join(', ')} are giving this together.`
            : wish.reservation.by
              ? `${wish.reservation.by.displayName} reserved this.`
              : 'Someone reserved this anonymously.'}{' '}
          If you got it, “I got it” marks it given.
        </p>
      )}
      {note && <p className="text-xs text-ink-muted">{note}</p>}
    </div>
  );
}

/** The gifts you reserved for other people. */
function GivingPanel() {
  const { data } = useApi<ReservedByMe>(`/wishlist/reserved?today=${wishToday()}`);
  const [reserving, setReserving] = useState<(WishView & { owner: WishPerson }) | null>(null);
  if (!data?.wishes.length) return null;
  const waiting = data.wishes.filter((wish) => wish.state === 'reserved');
  const given = data.wishes.filter((wish) => wish.state === 'gifted');
  return (
    <Panel title="Gifts you are giving" description={waiting.length ? `${waiting.length} to give` : 'All given'}>
      <ul className="divide-y divide-border">
        {[...waiting, ...given].map((wish) => (
          <div key={wish.id}>
            <Link href={`/wishlist?user=${wish.owner.userId}`} className="mt-3 block text-xs font-medium text-ink-faint hover:text-accent">
              For {wish.owner.displayName}
            </Link>
            <WishRow wish={wish} actions={<ViewerActions wish={wish} onReserve={() => setReserving(wish)} ownerName={wish.owner.displayName} />} />
          </div>
        ))}
      </ul>
      <ReserveSheet wish={reserving} ownerName={reserving?.owner.displayName ?? ''} onClose={() => setReserving(null)} />
    </Panel>
  );
}

function TheirList({ userId }: { userId: string }) {
  const me = useApi<{ id: string }>('/auth/me').data;
  const { data } = useApi<PersonWishlist>(`/wishlist/people/${userId}?today=${wishToday()}`);
  if (me && me.id === userId) return <OwnList sharedTitle="" />;
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold tracking-tight">{data ? `${data.owner.displayName}'s wishlist` : 'Wishlist'}</h1>
      <Panel>
        <PersonWishlistView ownerId={userId} />
      </Panel>
    </div>
  );
}

function OneWish({ id }: { id: string }) {
  const { data, error, isLoading } = useApi<WishView & { owner: WishPerson }>(`/wishlist/wishes/${id}?today=${wishToday()}`);
  const [reserving, setReserving] = useState<WishView | null>(null);
  if (isLoading) return <Spinner />;
  if (error || !data) return <EmptyState message="This wish is not available." />;
  const own = !!data.effectiveAudience;
  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold tracking-tight">{own ? 'Your wish' : `A wish of ${data.owner.displayName}'s`}</h1>
      <Panel>
        <ul>
          <WishRow wish={data} own={own} actions={own ? undefined : <ViewerActions wish={data} onReserve={setReserving} ownerName={data.owner.displayName} />} />
        </ul>
        <Link href={own ? '/wishlist' : `/wishlist?user=${data.ownerId}`} className="text-sm font-medium text-accent hover:underline">
          {own ? 'Your wishlist' : `All of ${data.owner.displayName}'s wishes`}
        </Link>
      </Panel>
      <ReserveSheet wish={reserving} ownerName={data.owner.displayName} onClose={() => setReserving(null)} />
    </div>
  );
}
