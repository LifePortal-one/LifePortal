'use client';

import clsx from 'clsx';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { PostsList } from './posts';
import { SuggestedPages } from './follow';

/**
 * Home's feed with the `forYou` flag (issue #1): For You (public discovery, spec 018) and
 * Following (the Wall: your own posts, your friends' and, since spec 040, the public posts of the
 * pages you follow). The tab's id stays `friends`: it is what a session remembers.
 *
 * Both lists stay mounted once opened, so each keeps its own page, paging history and loaded
 * posts. The window scrolls the page; once the feed is scrolled into, switching restores the
 * other tab's own scroll position (or the top of the feed the first time). The strip is tap and
 * keyboard only, and marked `data-no-tab-swipe`, so it never fights the app's tab swiping.
 *
 * The strip is deliberately **not sticky**: when the header hides, anything pinned to the top
 * sits in the iOS status-bar band, which shows through hollow (see `--top-chrome` in
 * `global.css`). Scrolling up brings the header back; the strip is at the top of the feed.
 */
export const FEED_TABS = [
  { id: 'forYou', label: 'For You' },
  { id: 'friends', label: 'Following' },
] as const;
export type FeedTab = (typeof FEED_TABS)[number]['id'];
const STORAGE_KEY = 'home-feed-tab';

function storedTab(): FeedTab | null {
  try {
    const value = sessionStorage.getItem(STORAGE_KEY);
    return value === 'forYou' || value === 'friends' ? value : null;
  } catch {
    return null;
  }
}

export function HomeFeed() {
  const [tab, setTab] = useState<FeedTab>('forYou');
  const [opened, setOpened] = useState<Set<FeedTab>>(() => new Set(['forYou']));
  const section = useRef<HTMLElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const scrolls = useRef<Partial<Record<FeedTab, number>>>({});
  const pending = useRef(false);

  // The session's last choice. Read after mount: the server render cannot see sessionStorage.
  useEffect(() => {
    const stored = storedTab();
    if (stored && stored !== 'forYou') {
      setTab(stored);
      setOpened((set) => new Set(set).add(stored));
    }
  }, []);

  /** The window scroll at which the feed starts: the strip at the very top of the screen. */
  const pinAt = useCallback(() => {
    const node = section.current;
    if (!node) return 0;
    return node.getBoundingClientRect().top + window.scrollY;
  }, []);

  const select = useCallback(
    (next: FeedTab) => {
      if (next === tab) return;
      scrolls.current[tab] = window.scrollY;
      pending.current = true;
      setTab(next);
      setOpened((set) => (set.has(next) ? set : new Set(set).add(next)));
      try {
        sessionStorage.setItem(STORAGE_KEY, next);
      } catch {
        // Private mode: the choice just isn't remembered.
      }
    },
    [tab],
  );

  // After the switch renders, before paint: if the feed was scrolled into, land where this tab
  // was left (never above the top of the feed). Above that, the widgets are shared, so stay put.
  useLayoutEffect(() => {
    if (!pending.current) return;
    pending.current = false;
    const pin = pinAt();
    // Sitting exactly at the top of the feed counts as being in it (a pixel of rounding).
    if (window.scrollY >= pin - 1)
      window.scrollTo(0, Math.max(pin, scrolls.current[tab] ?? pin));
  }, [tab, pinAt]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const index = FEED_TABS.findIndex((t) => t.id === tab);
    const step =
      event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    const target =
      event.key === 'Home'
        ? FEED_TABS[0]
        : event.key === 'End'
          ? FEED_TABS[FEED_TABS.length - 1]
          : step
            ? FEED_TABS[(index + step + FEED_TABS.length) % FEED_TABS.length]
            : null;
    if (!target) return;
    event.preventDefault();
    select(target.id);
    strip.current
      ?.querySelector<HTMLButtonElement>(`#feed-tab-${target.id}`)
      ?.focus();
  }

  return (
    <section ref={section} id="wall" className="mt-2" aria-label="Feed">
      <div
        ref={strip}
        role="tablist"
        aria-label="Feed"
        data-no-tab-swipe
        onKeyDown={onKeyDown}
        className="desk-picture-glass -mx-gutter mb-3 flex gap-6 border-b border-border px-gutter desk:mx-0 desk:px-1"
      >
        {FEED_TABS.map((t) => {
          const selected = t.id === tab;
          return (
            <button
              key={t.id}
              id={`feed-tab-${t.id}`}
              type="button"
              role="tab"
              aria-selected={selected}
              aria-controls={`feed-panel-${t.id}`}
              tabIndex={selected ? 0 : -1}
              onClick={() => select(t.id)}
              className={clsx(
                '-mb-px border-b-2 py-2.5 text-sm font-medium transition-colors',
                selected
                  ? 'border-accent text-ink'
                  : 'border-transparent text-ink-muted hover:text-ink',
              )}
            >
              {t.label}
            </button>
          );
        })}
      </div>
      {FEED_TABS.map((t) => (
        <div
          key={t.id}
          id={`feed-panel-${t.id}`}
          role="tabpanel"
          aria-labelledby={`feed-tab-${t.id}`}
          hidden={t.id !== tab}
          // At least a screen tall, so a tab that is still loading (or short) can stay scrolled
          // to the top of the feed instead of the page snapping back up to the widgets.
          className="min-h-screen"
        >
          {opened.has(t.id) &&
            (t.id === 'forYou' ? (
              <PostsList
                feed="forYou"
                empty={
                  <div className="card space-y-3 p-6 text-sm text-ink-muted">
                    <p>
                      Nothing to discover yet. Public posts from people who chose to
                      be found will show up here.
                    </p>
                    <button
                      type="button"
                      className="btn-ghost"
                      onClick={() => select('friends')}
                    >
                      See who you follow
                    </button>
                  </div>
                }
              />
            ) : (
              <div className="space-y-3">
                <SuggestedPages />
                <PostsList
                  empty={
                    <div className="card p-6 text-sm text-ink-muted">
                      Nothing here yet. Posts from your friends and from the pages you follow
                      show up here.
                    </div>
                  }
                />
              </div>
            ))}
        </div>
      ))}
    </section>
  );
}
