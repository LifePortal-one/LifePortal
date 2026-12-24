'use client';

import { ReportTip } from './bug-report';
import { PostDrafts } from './post-drafts';
import clsx from 'clsx';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  DEFAULT_WIDGET_SIZE,
  WIDGET_SIZES,
  type DashboardResponse,
  type MealSlot,
  type WidgetCard,
  type WidgetSize,
  type PortalState,
  type SocialProfile,
} from '@life-portal/shared-types';
import {
  arrangeWidgets,
  formatCents,
  moduleForPath,
} from '@life-portal/shared-domain';
import { HomeWidget } from './home-widget';
import { WidgetCarousel } from './widget-carousel';
import { LogFoodModal } from './log-food-modal';
import { WishForm } from './wishlist';
import { PostsList } from './posts';
import { HomeFeed } from './home-feed';
import { PortalWallpaperLayer } from './portal-wallpaper';
import { useOfflineCopy } from '../lib/offline/use-offline-copy';
import { keptDashboard, keptStartupProfile } from '../lib/offline/startup';
import { HomeSkeleton } from './skeletons';
import { useSocialApi } from '../lib/social-hooks';
import { SuggestedPages } from './follow';
import { useIsDesktop } from '../lib/desk';
import {
  EmptyState,
  ErrorNote,
  EstimateMark,
  Modal,
  Spinner,
} from './ui';
import { api } from '../lib/api';
import { RECOVERS, revalidate, useApi, useDefaultCurrency } from '../lib/hooks';
import { LoadProblem, LoadProblemBar } from './load-problem';
import { loadErrorKind } from '../lib/load-error';
import { mealContextNow, pastDayLabel, useToday } from '../lib/local-day';
import { useStartWorkout } from '../lib/training-offline';
import { useNutritionDay } from '../lib/nutrition-offline';


const SIZE_LABEL: Record<WidgetSize, string> = { half: 'Half', wide: 'Three quarters', full: 'Full width' };
const SIZE_SHARE: Record<WidgetSize, string> = { half: '50%', wide: '75%', full: '100%' };

export function Dashboard() {
  // Issue #34: Home reads again on its own after a failure (resume, reconnect, backoff).
  const portalLive = useApi<PortalState>('/portal');
  const portal = { ...portalLive, data: useOfflineCopy('shell:portal', portalLive, { startup: true, write: false }).data };
  // The same read as the tab bar's photo, so the wallpaper costs no extra request.
  const desktop = useIsDesktop();
  const meLive = useSocialApi<SocialProfile>(portal.data?.access.social ? '/social/me?preview=normal&widgets=none' : null);
  // LP-147: the wallpaper from the last start, at once.
  const me = useOfflineCopy('social:me:startup', meLive, { startup: true, keep: keptStartupProfile });
  const wallpaper = me.data?.wallpaper;
  // Spec 040: a page has no widgets; its Home is the feeds.
  const isPage = !!portal.data?.page;
  const dashboardLive = useApi<DashboardResponse>(isPage || !portal.data ? null : '/dashboard', RECOVERS);
  // LP-147: Home's Food and Training widgets from the last start draw at once (money never kept).
  const dashboardCopy = useOfflineCopy('shell:dashboard', dashboardLive, { startup: true, keep: keptDashboard });
  const { error, isLoading, mutate: reload } = dashboardLive;
  const data = dashboardCopy.data;
  // The day and meal by the person's clock at the tap: the cards may be a copy from yesterday.
  const [logging, setLogging] = useState<{ day: string; slot: MealSlot } | null>(null);
  // LP-487: the Wishlist card's plus opens "Add a wish" here, as Food's opens logging.
  const [wishing, setWishing] = useState(false);
  const currency = useDefaultCurrency();
  const today = useToday();
  const router = useRouter();
  // Play starts the plan's next workout the card names (issue #7), or an empty one.
  const { start: startWorkout, error: startError } = useStartWorkout();
  // The same key the log modal reads its rings from, so opening it costs one request.
  const { data: food } = useNutritionDay(
    logging ? `/nutrition?today=${logging.day}&day=${logging.day}` : null,
  );
  const [editing, setEditing] = useState(false);
  const [menuCard, setMenuCard] = useState<WidgetCard | null>(null);
  const [removing, setRemoving] = useState(false);
  const [pendingOrder, setPendingOrder] = useState<string[] | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  // A size just chosen shows at once; the saved one replaces it when the dashboard is read again.
  const [pendingSizes, setPendingSizes] = useState<Record<string, WidgetSize>>({});
  const cards = useMemo(() => {
    const ordered = pendingOrder ? arrangeWidgets(data?.cards ?? [], pendingOrder) : (data?.cards ?? []);
    return ordered.map((card) => (pendingSizes[card.id] ? { ...card, size: pendingSizes[card.id] } : card));
  }, [data?.cards, pendingOrder, pendingSizes]);

  async function resize(card: WidgetCard, size: WidgetSize) {
    setSaveError(null);
    setPendingSizes((current) => ({ ...current, [card.id]: size }));
    try {
      await api.put('/dashboard/size', { id: card.id, size });
      await revalidate('/dashboard');
    } catch {
      setSaveError('Could not save the new size. It will be back as it was on reload.');
    } finally {
      setPendingSizes(({ [card.id]: _done, ...rest }) => rest);
    }
  }

  const save = useCallback(async (order: string[]) => {
    setSaveError(null);
    try {
      await api.put('/dashboard/order', { order });
      await revalidate('/dashboard');
      await revalidate('/portal');
      setPendingOrder(null);
    } catch {
      setSaveError(
        'Could not save the new arrangement. It will be back where it was on reload.',
      );
    }
  }, []);

  const reset = async () => {
    setPendingOrder(null);
    await save([]);
  };

  async function removeWidget(card: WidgetCard) {
    const module = moduleForPath(card.href);
    if (!portal.data || !module) return;
    setRemoving(true);
    setSaveError(null);
    try {
      await api.put('/portal', {
        selectedModules: portal.data.selectedModules.filter(
          (id) => id !== module,
        ),
      });
      await Promise.all([revalidate('/portal'), revalidate('/dashboard')]);
      setMenuCard(null);
    } catch {
      setSaveError('Could not remove this widget. Please try again.');
    } finally {
      setRemoving(false);
    }
  }

  useEffect(() => {
    if (!editing) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setEditing(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editing]);

  if (isPage) {
    return (
      <div className="mx-auto max-w-3xl">
        <h1 className="sr-only">Home</h1>
        <PostDrafts />
        {portal.data?.access.forYou ? <HomeFeed /> : null}
      </div>
    );
  }
  if ((isLoading || !portal.data) && !data) return <HomeSkeleton />;
  if (!data) {
    if (!error) return null;
    // Home's cards mix money, stocks and work with food and training, so none of it is kept on
    // the device (spec 027). Offline, point at the parts that do work offline.
    const offline = loadErrorKind(error) === 'offline';
    return (
      <div className="pt-4">
        {/* LP-392: the wallpaper stays without a connection too. */}
        {wallpaper && <PortalWallpaperLayer wallpaper={wallpaper} variant="band" own />}
        <LoadProblem error={error} onRetry={() => void reload()}>
          {offline && (
            <>
              <p className="mt-2 text-danger/80">Home needs a connection: its figures aren’t kept on this device.</p>
              {(portal.data?.access.training || portal.data?.access.nutrition) && (
                <p className="mt-2 flex flex-wrap gap-3">
                  {portal.data?.access.training && (
                    <Link className="underline" href="/training">
                      Training works offline
                    </Link>
                  )}
                  {portal.data?.access.nutrition && (
                    <Link className="underline" href="/nutrition">
                      Food works offline
                    </Link>
                  )}
                </p>
              )}
            </>
          )}
        </LoadProblem>
      </div>
    );
  }
  const canReadPosts =
    portal.data?.access.social &&
    portal.data.access.nutrition &&
    portal.data.access.foodPosts;

  return (
    <div className="mx-auto max-w-3xl desk:max-w-[1080px] desk:pt-6">
      <h1 className="sr-only">Home</h1>
      {/* Your portal's wallpaper, fixed behind Home's top; the feed below is solid and slides over
          it as you scroll (owner, 2026-11-28). */}
      {wallpaper && <PortalWallpaperLayer wallpaper={wallpaper} variant="band" own />}
      <div className="pb-1">
      {/* A failed refresh keeps the cards that were loaded (issue #34). */}
      {error && <LoadProblemBar error={error} onRetry={() => void reload()} />}
      {(saveError || startError) && (
        <div className="mb-3" role="alert">
          <ErrorNote message={(saveError || startError) as string} />
        </div>
      )}
      {cards.length === 0 ? (
        <div className="card p-6">
          <EmptyState message="A little space for what matters to you. Choose a module to get started." />
          <Link href="/settings/modules" className="btn-primary mt-4">
            Add widgets
          </Link>
        </div>
      ) : (
        <WidgetCarousel
          cards={cards}
          editing={editing}
          onEditingChange={setEditing}
          onOrderChange={setPendingOrder}
          onCommit={(order) => void save(order)}
        >
          {(card, state) => (
            <HomeWidget
              card={card}
              nutrition={
                card.key === 'nutrition' ? data.summaries.nutrition : undefined
              }
              pastDay={card.key === 'nutrition' ? pastDayLabel(data.summaries.nutrition?.day, today) : undefined}
              state={state}
              onMenu={() => {
                setSaveError(null);
                setMenuCard(card);
              }}
              onRetry={() => reload()}
              onQuickAction={
                card.quickAction?.kind === 'log-food'
                  ? () => setLogging(mealContextNow())
                  : card.quickAction?.kind === 'start-workout'
                    ? () => startWorkout(card.quickAction?.plan)
                    : card.quickAction?.kind === 'resume-workout'
                      ? () => router.push('/training')
                      : card.quickAction?.kind === 'add-wish'
                        ? () => setWishing(true)
                        : undefined
              }
            />
          )}
        </WidgetCarousel>
      )}
      </div>

      {/* Over a wallpaper the feed is solid and full width, so it slides up over the fixed picture
          as you scroll, and the picture shows only above it. It also covers the page's bottom
          padding, so the picture never peeks out under the tab bar. LP-265: on a desktop the
          column would be a box over the picture; there the feed is cards over the picture's own
          fade to the page's colour. */}
      <div
        className={
          wallpaper
            ? // The owner's idea: the feed's own top edge fades from the page's colour to clear,
              // upwards, so the picture melts into the feed wherever it starts and as it scrolls.
              "relative -mx-[var(--page-gutter)] -mb-[calc(6rem+env(safe-area-inset-bottom))] min-h-[60vh] bg-surface px-[var(--page-gutter)] pb-[calc(6rem+env(safe-area-inset-bottom))] before:pointer-events-none before:absolute before:-z-10 before:inset-x-0 before:bottom-full before:h-40 before:bg-gradient-to-t before:from-surface before:to-transparent before:content-[''] desk:bg-transparent desk:before:hidden"
            : undefined
        }
      >
      {/* LP-265: at desktop width the feed and what is around it continue the widgets' grid: the
          feed under the first two widget columns, the side column under the third, with the same
          gap (owner, 2026-12-07: a centred feed beside a fixed column left odd gaps). */}
      <div className="desk:mt-4 desk:grid desk:grid-cols-3 desk:items-start desk:gap-3">
      <div className="min-w-0 desk:col-span-2">
      {/* LP-256: once, that anyone can report a problem (shake or Menu). */}
      {!isPage && <ReportTip />}
      {/* Spec 032: posts written offline, before they are published. */}
      {canReadPosts && <PostDrafts />}
      {canReadPosts && portal.data?.access.forYou && <HomeFeed />}
      {canReadPosts && !portal.data?.access.forYou && (
        <section
          id="wall"
          className="mt-5 scroll-mt-20"
          aria-label="Following feed"
        >
          <div className="mb-3 flex items-center justify-between text-xs text-ink-muted">
            <h2 className="font-medium">Following</h2>
          </div>
          <div className="space-y-3">
            <SuggestedPages />
            <PostsList />
          </div>
        </section>
      )}

      </div>
      <aside className="desk:sticky desk:top-6 desk:flex desk:flex-col desk:gap-3 desk:pt-4 desk:[&>*]:!mt-0" aria-label="Around your portal">
      {/* LP-265: on a desktop the side column suggests pages to follow (it hides itself when there
          are none), so it is not empty once setup is done. The phone keeps them in the feed. */}
      {portal.data?.access.social && portal.data.access.forYou && !isPage && (
        <div className="hidden desk:block">
          <SuggestedPages on={desktop} />
        </div>
      )}
      {portal.data && !portal.data.setupCompleted && (
        <Link
          href="/setup"
          className="desk-picture-glass mt-5 block rounded-xl border border-border p-4 text-sm text-ink-muted hover:text-ink"
        >
          Make this portal yours ·{' '}
          {portal.data.setupStep > 0
            ? 'Continue setup'
            : 'Review your modules and privacy'}{' '}
          →
        </Link>
      )}
      {(data.attention.length > 0 || data.netPositionCents !== undefined) && (
        <details className="desk-picture-glass mt-5 rounded-xl border border-border p-4 text-sm text-ink-muted">
          <summary className="cursor-pointer">Around your portal</summary>
          {data.netPositionCents !== undefined && (
            <p className="mt-3">
              Net position:{' '}
              <strong className="text-ink">
                {formatCents(data.netPositionCents, data.displayCurrency)}
              </strong>
              <EstimateMark basis="Cash + realistic item values + shares − debts." />
            </p>
          )}
          {data.attention.map((item, index) => (
            <Link
              key={index}
              href={item.href ?? '/'}
              className="mt-3 block hover:text-accent"
            >
              {item.message} →
            </Link>
          ))}
        </details>
      )}
      <DeskFooter />
      </aside>
      </div>

      {editing && (
        <div className="pointer-events-none fixed inset-x-0 bottom-16 z-40 flex justify-center p-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
          <div className="pointer-events-auto flex items-center gap-3 rounded-full border border-border bg-surface-raised/95 px-4 py-2 text-xs shadow-xl backdrop-blur">
            <span className="text-ink-muted">
              Drag widgets or use arrow keys
            </span>
            <button
              type="button"
              className="text-ink-muted hover:text-ink"
              onClick={() => void reset()}
            >
              Reset
            </button>
            <button
              type="button"
              className="btn-primary rounded-full"
              onClick={() => setEditing(false)}
            >
              Done
            </button>
          </div>
        </div>
      )}
      {menuCard && (
        <Modal
          open
          onClose={() => setMenuCard(null)}
          title={`${menuCard.title} widget`}
        >
          <div className="mb-3">
            <p className="mb-1.5 text-xs font-medium text-ink-muted">Size on Home</p>
            <div className="grid grid-cols-3 gap-2" role="group" aria-label="Size on Home">
              {WIDGET_SIZES.map((size) => {
                const current = cards.find((card) => card.id === menuCard.id)?.size ?? DEFAULT_WIDGET_SIZE;
                return (
                  <button
                    key={size}
                    type="button"
                    aria-pressed={current === size}
                    onClick={() => void resize(menuCard, size)}
                    className={clsx(
                      'flex flex-col items-center gap-1.5 rounded-xl border px-2 py-2.5 text-xs font-medium transition-colors',
                      current === size ? 'border-accent bg-accent-solid/10 text-accent' : 'border-border text-ink-muted hover:text-ink',
                    )}
                  >
                    {/* The strip in miniature: this card, and what is left for the next one. */}
                    <span className="flex h-5 w-full gap-0.5" aria-hidden>
                      <span className="rounded bg-current" style={{ width: SIZE_SHARE[size] }} />
                      {size !== 'full' && <span className="flex-1 rounded bg-current opacity-30" />}
                    </span>
                    {SIZE_LABEL[size]}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="grid gap-2">
            <button
              className="btn-ghost justify-start"
              onClick={() => {
                setMenuCard(null);
                setEditing(true);
              }}
            >
              Arrange widgets
            </button>
            <Link className="btn-ghost justify-start" href="/settings/modules">
              Add widgets
            </Link>
            <button
              className="btn-ghost justify-start text-danger"
              disabled={removing}
              onClick={() => void removeWidget(menuCard)}
            >
              {removing ? 'Removing…' : 'Remove widget'}
            </button>
          </div>
          <p className="mt-3 text-xs text-ink-faint">
            Removing a widget keeps its data. You can add it again anytime.
          </p>
          {saveError && <ErrorNote message={saveError} />}
        </Modal>
      )}
      {logging && (
        <LogFoodModal
          open
          onClose={() => setLogging(null)}
          foods={food?.foods ?? []}
          day={logging.day}
          today={today ?? logging.day}
          slot={logging.slot}
        />
      )}
      <WishForm
        open={wishing}
        onClose={() => setWishing(false)}
        initial={{ title: '', url: '', notes: '', currency, audience: null }}
        listAudience={portal.data?.moduleVisibility.wishlist ?? 'private'}
      />
      </div>
    </div>
  );
}

/** LP-265: the small print at the bottom of the desktop's side column, as other social sites have. */
function DeskFooter() {
  return (
    <p className="desk-picture-glass hidden flex-wrap gap-x-3 gap-y-1 px-1 pt-2 text-xs text-ink-muted desk:flex">
      <Link href="/pricing" className="hover:underline">Pricing</Link>
      <Link href="/privacy" className="hover:underline">Privacy</Link>
      <Link href="/terms" className="hover:underline">Terms</Link>
      <Link href="/rules" className="hover:underline">Community rules</Link>
      <Link href="/support" className="hover:underline">Support</Link>
      <span>© LifePortal</span>
    </p>
  );
}
