'use client';

import clsx from 'clsx';
import { ArrowLeft, Bell, Camera, ChevronDown, ChevronRight, LogOut, Menu, SquarePlus, type LucideIcon } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { RAIL_MENU_EVENT, takeRailMenuRequest, useIsDesktop } from '../lib/desk';
import { createPortal } from 'react-dom';
import { MODULES, type ModuleId, type MyPages, type PortalState, type SocialProfile } from '@life-portal/shared-types';
import { useAuth } from '../lib/auth-context';
import { useApi } from '../lib/hooks';
import { IdentitySwitcher } from './identity-switcher';
import { wallpaperSrc } from './portal-wallpaper';
import { useSocialApi } from '../lib/social-hooks';
import { useOfflineCopy } from '../lib/offline/use-offline-copy';
import { keptStartupProfile } from '../lib/offline/startup';
import { onRailWallpaper, railWallpaperNow } from '../lib/rail-wallpaper';
import { useMenuSections, type MenuSection } from './menu-content';
import { WIDGET_ICONS } from './home-widget';
import { useActivityCount } from './notifications';
import { Wordmark } from './wordmark';

export interface RailItem {
  href: string;
  label: string;
  icon: LucideIcon;
  active: boolean;
  badge?: number | string;
}

/** Screens reached from Menu: while one is open, the rail shows Menu's list (owner, 2026-12-07). */
const MENU_PATHS = ['/menu', '/settings', '/library', '/setup', '/friends'];
const onMenuPath = (pathname: string) => MENU_PATHS.some((path) => pathname === path || pathname.startsWith(`${path}/`));

/**
 * LP-265: the desktop's navigation, a rail down the left edge (`desk:` only: a wide browser
 * window, never the native apps). With names always: 248 px, 300 px from 1280 px (owner,
 * 2026-12-07: with the wallpaper in it, an icon strip looked strange). The
 * phone's floating tab bar and the header's name and bell step aside for it. Always in the tree,
 * hidden below the desktop width, so the shell keeps one shape on every route.
 *
 * Owner, 2026-12-07: your profile comes first, set apart, with a dropdown to use the app as one of
 * your pages. Menu turns the rest of the rail into Menu's own list (the profile stays), with a
 * back arrow to the main screens; Menu's screens keep that list while they are open.
 */
export function DesktopRail({
  items,
  profile,
  pathname,
  access,
  createHref,
  canLog,
  plus,
}: {
  items: RailItem[];
  /** Your profile (or the page you act as): first, apart from the rest. */
  profile: { href: string; name: string; picture: ReactNode; active: boolean; badge?: number };
  pathname: string;
  access: PortalState['access'];
  createHref: string | null;
  canLog: boolean;
  plus: boolean;
}) {
  const activity = useActivityCount(access);
  // Back from Menu's list shows the main screens again without leaving the screen that is open.
  const [mainAnyway, setMainAnyway] = useState(false);
  useEffect(() => setMainAnyway(false), [pathname]);
  // Owner, 2026-12-07: on a desktop Menu is never a page; the rail itself becomes the menu, and
  // stays so until its back arrow, wherever its items lead.
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => {
    const open = () => {
      takeRailMenuRequest();
      setMenuOpen(true);
    };
    if (takeRailMenuRequest()) setMenuOpen(true);
    window.addEventListener(RAIL_MENU_EVENT, open);
    return () => window.removeEventListener(RAIL_MENU_EVENT, open);
  }, []);
  const menu = menuOpen || (onMenuPath(pathname) && !mainAnyway);
  // Only where the rail shows: a phone never loads the picture for it.
  const desktop = useIsDesktop();
  const picture = useRailPicture(!!access.social && desktop);
  return (
    <nav
      aria-label="Main navigation"
      className="desk-rail fixed inset-y-0 left-0 z-40 hidden w-[248px] flex-col border-r border-border bg-surface px-4 pb-5 pt-4 desk:flex wide:w-[300px]"
      data-nav="none"
      {...(picture ? { 'data-picture': '' } : {})}
    >
      {/* LP-265 (owner, 2026-12-07, variant B): the wallpaper lives here on a desktop, the same on
          every page; the pages stay plain. A veil of the theme's own surface keeps the rail legible. */}
      {picture && (
        <span aria-hidden className="pointer-events-none absolute inset-0 -z-10 overflow-hidden">
          {/* eslint-disable-next-line @next/next/no-img-element -- a preset or a signed link. */}
          <img src={picture} alt="" className="h-full w-full object-cover object-[50%_30%]" />
          <span className="absolute inset-0 bg-gradient-to-b from-surface/55 via-surface/65 to-surface/85" />
        </span>
      )}
      {/* Owner, 2026-12-07: close to the top and to your profile, not floating between them. */}
      <Link href="/" aria-label="LifePortal, Home" className="mb-2 flex h-10 shrink-0 items-center px-3">
        <span className="block">
          <Wordmark className="text-xl" plus={plus} />
        </span>
      </Link>
      <ProfileRow {...profile} />
      <div className="my-3 h-px shrink-0 bg-border" aria-hidden />
      {menu ? (
        <MenuList
          pathname={pathname}
          access={access}
          onBack={() => {
            setMenuOpen(false);
            setMainAnyway(true);
          }}
        />
      ) : (
        <>
          <ul className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
            {items.map((item) => (
              <li key={item.href}>
                <RailLink {...item} />
              </li>
            ))}
            {activity.available && (
              <li>
                <RailLink href="/activity" label="Activity" icon={Bell} active={pathname === '/activity'} badge={activity.count} />
              </li>
            )}
            {createHref && (
              <li>
                <RailLink href={createHref} label="Create" icon={SquarePlus} active={pathname === createHref} />
              </li>
            )}
            {canLog && (
              <li>
                <RailLink href="/log" label="Log food" icon={Camera} active={pathname === '/log'} />
              </li>
            )}
          </ul>
          <button
            type="button"
            title="Menu"
            onClick={() => setMenuOpen(true)}
            className="group flex h-12 shrink-0 items-center gap-4 rounded-xl px-3 text-[15px] text-ink-muted transition-colors hover:bg-ink/5 hover:text-ink"
          >
            <span className="flex h-7 w-7 shrink-0 items-center justify-center transition-transform group-active:scale-90">
              <Menu size={24} strokeWidth={1.9} aria-hidden />
            </span>
            <span className="inline">Menu</span>
          </button>
        </>
      )}
    </nav>
  );
}

/**
 * The rail's picture: the portal on screen's (someone else's), else your own wallpaper, read the
 * way Home reads it (the copy from the last start first).
 */
function useRailPicture(social: boolean): string | null {
  const meLive = useSocialApi<SocialProfile>(social ? '/social/me?preview=normal&widgets=none' : null);
  const me = useOfflineCopy('social:me:startup', meLive, { startup: true, keep: keptStartupProfile });
  const [visiting, setVisiting] = useState<string | null>(null);
  useEffect(() => {
    setVisiting(railWallpaperNow());
    return onRailWallpaper(setVisiting);
  }, []);
  if (!social) return null;
  const own = me.data?.wallpaper ? wallpaperSrc(me.data.wallpaper) : null;
  return visiting ?? own;
}

/**
 * Your profile at the top of the rail, and beside it (wide rail only) the dropdown for who you use
 * the app as: yourself or a page you manage, the same list as Menu's.
 */
function ProfileRow({ href, name, picture, active, badge }: { href: string; name: string; picture: ReactNode; active: boolean; badge?: number }) {
  // The rail is in a phone's tree too, hidden: there it has no use for this (LP-376).
  const desktop = useIsDesktop();
  const pages = useApi<MyPages>(desktop ? '/pages' : null);
  const row = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<DOMRect | null>(null);
  // Only when there is someone else to be, or a page to create.
  const canSwitch = !!pages.data && (pages.data.pages.length > 0 || pages.data.remaining !== 0);
  return (
    <div ref={row} className="flex shrink-0 items-center gap-1">
      <Link
        href={href}
        title={name}
        aria-current={active ? 'page' : undefined}
        className={clsx(
          'group relative flex h-14 min-w-0 flex-1 items-center gap-3 rounded-xl px-2 text-[15px] transition-colors hover:bg-ink/5',
          active ? 'font-semibold text-ink' : 'text-ink',
        )}
      >
        <span className="relative flex h-9 w-9 shrink-0 items-center justify-center">
          {picture}
          {!!badge && <Badge value={badge} />}
        </span>
        <span className="min-w-0 block">
          <span className="block truncate font-semibold leading-tight">{name}</span>
          <span className="block truncate text-xs leading-tight text-ink-muted">Your portal</span>
        </span>
      </Link>
      {canSwitch && (
        <button
          type="button"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-ink-muted hover:bg-ink/5 hover:text-ink"
          aria-label="Use the app as"
          aria-haspopup="dialog"
          aria-expanded={!!open}
          onClick={() => setOpen(open ? null : (row.current?.getBoundingClientRect() ?? null))}
        >
          <ChevronDown size={18} className={clsx('transition-transform duration-200', open && 'rotate-180')} aria-hidden />
        </button>
      )}
      {open && <IdentityDropdown below={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

/** Dropped down under the profile row, like the chat's options: who you use the app as. */
function IdentityDropdown({ below, onClose }: { below: DOMRect; onClose: () => void }) {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const frame = requestAnimationFrame(() => setShown(true));
    const esc = (event: KeyboardEvent) => event.key === 'Escape' && onClose();
    document.addEventListener('keydown', esc);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('keydown', esc);
    };
  }, [onClose]);
  return createPortal(
    <div className="fixed inset-0 z-[55]">
      <button type="button" aria-label="Close" className="absolute inset-0 cursor-default" onClick={onClose} />
      <div
        role="dialog"
        aria-label="Use the app as"
        className={clsx(
          'card absolute max-h-[70vh] w-80 origin-top-left overflow-y-auto overscroll-contain rounded-2xl px-5 py-2 shadow-2xl transition-[transform,opacity] duration-200 ease-out',
          shown ? 'translate-y-0 scale-100 opacity-100' : '-translate-y-2 scale-95 opacity-0',
        )}
        style={{ top: below.bottom + 4, left: below.left }}
      >
        <p className="pt-2 text-xs font-semibold uppercase tracking-wide text-ink-faint">Use the app as</p>
        <IdentitySwitcher inSheet />
      </div>
    </div>,
    document.body,
  );
}

/** Menu's own list in the rail: a way back, its groups (the team's fold away), and Sign out. */
function MenuList({ pathname, access, onBack }: { pathname: string; access: PortalState['access']; onBack: () => void }) {
  const { sections: menuSections, portal, page } = useMenuSections();
  // Owner, 2026-12-07: your modules are the menu's last items (they only lead to the module).
  const modules = page
    ? []
    : MODULES.filter((module) => access[module.id] && (portal?.selectedModules ?? []).includes(module.id)).map((module) => ({
        href: module.href,
        label: module.name,
        icon: MODULE_ICONS[module.id],
      }));
  const sections: MenuSection[] = modules.length ? [...menuSections, { title: 'Modules', items: modules }] : menuSections;
  const { logout } = useAuth();
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <button type="button" onClick={onBack} title="Back" aria-label="Back" className="mb-2 flex h-11 shrink-0 items-center gap-4 rounded-xl px-3 text-[15px] font-semibold text-ink transition-colors hover:bg-ink/5">
        <span className="flex h-7 w-7 shrink-0 items-center justify-center">
          <ArrowLeft size={22} aria-hidden />
        </span>
        <span className="inline">Menu</span>
      </button>
      {/* Reaches the rail's edge, so its (thin, hover-only) scrollbar sits on the border. */}
      <div className="-mr-3 min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain pb-3 pr-3">
        {sections.map((section) => (
          <RailSection key={section.title} section={section} pathname={pathname} />
        ))}
      </div>
      <button
        type="button"
        title="Sign out"
        onClick={() => void logout()}
        className="flex h-11 shrink-0 items-center gap-4 rounded-xl px-3 text-[15px] text-ink-muted transition-colors hover:bg-ink/5 hover:text-ink"
      >
        <span className="flex h-7 w-7 shrink-0 items-center justify-center">
          <LogOut size={20} strokeWidth={1.9} aria-hidden />
        </span>
        <span className="inline">Sign out</span>
      </button>
    </div>
  );
}

const MODULE_ICONS: Record<ModuleId, LucideIcon> = {
  nutrition: WIDGET_ICONS.nutrition,
  money: WIDGET_ICONS.cashflow,
  stocks: WIDGET_ICONS.stocks,
  loans: WIDGET_ICONS.loans,
  items: WIDGET_ICONS.items,
  personal: WIDGET_ICONS.personal,
  projects: WIDGET_ICONS.projects,
  epam: WIDGET_ICONS.board,
  training: WIDGET_ICONS.training,
  wishlist: WIDGET_ICONS.wishlist,
};

const FOLD_KEY = 'lp.menu.open:';

function RailSection({ section, pathname }: { section: MenuSection; pathname: string }) {
  // The same folding as Menu's screen, remembered under the same key.
  const [open, setOpen] = useState(section.folded !== 'closed');
  useEffect(() => {
    if (!section.folded) return;
    try {
      const kept = localStorage.getItem(FOLD_KEY + section.title);
      if (kept !== null) setOpen(kept === '1');
    } catch {
      /* private mode: as it starts */
    }
  }, [section.title, section.folded]);
  const toggle = () => {
    const next = !open;
    setOpen(next);
    try {
      localStorage.setItem(FOLD_KEY + section.title, next ? '1' : '0');
    } catch {
      /* not remembered */
    }
  };
  return (
    <section>
      {section.folded ? (
        <button type="button" aria-expanded={open} onClick={toggle} className="mb-1 flex w-full items-center gap-1 px-3 text-[11px] font-semibold uppercase tracking-wide text-ink-faint hover:text-ink-muted">
          <ChevronRight size={12} className={clsx('transition-transform', open && 'rotate-90')} aria-hidden />
          <span className="flex-1 text-left">{section.title}</span>
          {!open && <span className="font-normal normal-case tracking-normal">{section.items.length}</span>}
        </button>
      ) : (
        <h2 className="mb-1 px-3 text-[11px] font-semibold uppercase tracking-wide text-ink-faint">{section.title}</h2>
      )}
      {open && (
        <ul className="flex flex-col gap-0.5">
          {section.items.map((item) => (
            <li key={item.href}>
              {item.onClick ? (
                <button type="button" title={item.label} onClick={item.onClick} className="flex h-10 w-full items-center gap-4 rounded-xl px-3 text-left text-[14px] text-ink-muted transition-colors hover:bg-ink/5 hover:text-ink">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center">
                    <item.icon size={20} strokeWidth={1.9} aria-hidden />
                  </span>
                  <span className="truncate inline">{item.label}</span>
                </button>
              ) : (
                <RailLink href={item.href} label={item.label} icon={item.icon} active={pathname === item.href.split('?')[0]} badge={item.badge} small />
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function Badge({ value }: { value: number | string }) {
  return (
    <span className="absolute -right-1.5 -top-1 min-w-[18px] rounded-full bg-danger-solid px-1 text-center text-[10px] font-semibold leading-[18px] text-white">
      {typeof value === 'number' && value > 99 ? '99+' : value}
    </span>
  );
}

function RailLink({ href, label, icon: Icon, active, badge, small = false }: { href: string; label: string; icon: LucideIcon; active: boolean; badge?: number | string; small?: boolean }) {
  return (
    <Link
      href={href}
      title={label}
      aria-current={active ? 'page' : undefined}
      className={clsx(
        'group relative flex items-center gap-4 rounded-xl px-3 transition-colors hover:bg-ink/5',
        small ? 'h-10 text-[14px]' : 'h-12 text-[15px]',
        active ? 'bg-ink/5 font-semibold text-ink' : 'text-ink-muted hover:text-ink',
      )}
    >
      <span className="relative flex h-7 w-7 shrink-0 items-center justify-center transition-transform group-active:scale-90">
        <Icon size={small ? 20 : 24} strokeWidth={active ? 2.5 : 1.9} aria-hidden />
        {!!badge && <Badge value={badge} />}
      </span>
      <span className="truncate inline">{label}</span>
    </Link>
  );
}
