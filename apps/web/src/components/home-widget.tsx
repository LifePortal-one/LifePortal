'use client';

import clsx from 'clsx';
import { MACRO_COLORS } from '../lib/macro-colors';
import { useState, type MouseEvent, type ReactNode } from 'react';
import { haptic } from '../lib/haptics';
import Link from 'next/link';
import {
  MoreHorizontal,
  Plus,
  GripVertical,
  TrendingUp,
  Wallet,
  ListTodo,
  CalendarDays,
  Package,
  Landmark,
  Utensils,
  Dumbbell,
  Gift,
  Play,
} from 'lucide-react';
import type { NutritionSummary, WidgetCard } from '@life-portal/shared-types';
import type { SortableState } from './sortable-grid';
import { EstimateMark, ProgressBar, TONE_TEXT } from './ui';

export interface NutritionMetric {
  label: string;
  value: number;
  target?: number;
  unit: string;
  color: string;
  basis?: string;
  /**
   * LP-460: what to say when there is no target. Unset, "No goal". On a portal it is `''`: a missing
   * target there may only be one the person does not share, and "No goal" would claim they have none.
   */
  untargeted?: string;
}

/** The ring's or bar's spoken label: what was eaten, then what is left when there is anything to say. */
function spokenText(metric: NutritionMetric) {
  const left = remainingText(metric);
  return `${metric.label}: ${metric.value?.toLocaleString()} ${metric.unit} consumed.${left ? ` ${left}.` : ''}`;
}

/** `short` drops the unit: under a ring the unit is already inside it, and the line must fit. */
function remainingText(metric: NutritionMetric, short = false) {
  const { value, target, unit } = metric;
  if (!Number.isFinite(value)) return 'Loading…';
  if (target === undefined) return metric.untargeted ?? (short ? 'No goal' : 'No goal set');
  const remaining = Math.round((target - value) * 10) / 10;
  const amount = short ? Math.round(Math.abs(remaining)).toLocaleString() : `${Math.abs(remaining).toLocaleString()} ${unit}`;
  return `${amount} ${remaining < 0 ? 'over' : 'left'}`;
}

/** `explain`: "est" opens its reasoning on a tap. Only where the ring is not inside a card's link. */
export function NutritionRing({ metric, explain }: { metric: NutritionMetric; explain?: boolean }) {
  const { value, target, unit, label } = metric;
  const ratio =
    target !== undefined && target > 0
      ? Math.min(1, Math.max(0, value / target))
      : target === 0 && value > 0
        ? 1
        : 0;
  const over = target !== undefined && value > target;
  return (
    <div className="min-w-0 text-center">
      <div
        className="nutrition-ring"
        role="img"
        aria-label={spokenText(metric)}
      >
        <svg viewBox="0 0 80 80" aria-hidden="true">
          <circle
            cx="40"
            cy="40"
            r="35"
            fill="none"
            stroke="rgb(var(--border))"
            strokeWidth="5"
          />
          <circle
            cx="40"
            cy="40"
            r="35"
            fill="none"
            stroke={over ? 'rgb(var(--danger-solid))' : metric.color}
            strokeWidth="5"
            strokeLinecap="round"
            pathLength="100"
            strokeDasharray={`${ratio * 100} 100`}
            transform="rotate(-90 40 40)"
          />
        </svg>
        <span className="absolute inset-0 flex flex-col items-center justify-center tabular leading-tight">
          <strong className="nutrition-ring-value">
            {value?.toLocaleString() ?? '—'}
          </strong>
          <span className="text-[10px] text-ink-faint">{unit}</span>
        </span>
      </div>
      <p className="ring-label mt-1 truncate text-[10px] font-medium sm:text-xs">
        {label}
      </p>
      <p
        className={clsx(
          'ring-left text-[10px] leading-tight sm:text-[11px]',
          over ? 'text-danger' : 'text-ink-muted',
        )}
      >
        <span className="whitespace-nowrap">{remainingText(metric, true) || '\u00a0'}</span>
        {metric.basis && <EstimateMark basis={metric.basis} still={!explain} />}
      </p>
    </div>
  );
}

/** One macro as a line: its name, what was eaten, and a slim bar in its colour showing it against the goal. */
export function MacroBar({ metric }: { metric: NutritionMetric }) {
  const { label, value, target, unit, color } = metric;
  const ratio = target !== undefined && target > 0 ? Math.min(1, Math.max(0, value / target)) : 0;
  const over = target !== undefined && value > target;
  return (
    <li aria-label={spokenText(metric)}>
      <div className="flex items-baseline justify-between gap-1 text-[11px] leading-tight" aria-hidden>
        <span className="truncate font-medium">{label}</span>
        <span className={clsx('shrink-0 tabular', over ? 'text-danger' : 'text-ink-muted')}>
          {Number.isFinite(value) ? Math.round(value) : '–'} {unit}
        </span>
      </div>
      <div className="mt-0.5 h-1 overflow-hidden rounded-full bg-border" aria-hidden>
        <div className="h-full rounded-full" style={{ width: `${ratio * 100}%`, backgroundColor: over ? 'rgb(var(--danger-solid))' : color }} />
      </div>
    </li>
  );
}

export const WIDGET_ICONS = {
  nutrition: Utensils,
  stocks: TrendingUp,
  cashflow: Wallet,
  spending: Wallet,
  projects: ListTodo,
  board: ListTodo,
  personal: CalendarDays,
  items: Package,
  loans: Landmark,
  training: Dumbbell,
  wishlist: Gift,
};

/**
 * Each widget's own colour, for its icon tile and its quick action: identity only, never a
 * figure (green and red already mean good and bad on money, and the macros have their own
 * colours). These are the six theme-aware hues Training introduced (spec 024); the class names
 * are written out in full so Tailwind sees them.
 */
export const WIDGET_HUES: Record<WidgetCard['key'], { tile: string; hover: string }> = {
  nutrition: {
    tile: 'bg-train-legs/10 text-train-legs',
    hover: 'hover:bg-train-legs/20',
  },
  training: {
    tile: 'bg-train-arms/10 text-train-arms',
    hover: 'hover:bg-train-arms/20',
  },
  cashflow: {
    tile: 'bg-train-pull/10 text-train-pull',
    hover: 'hover:bg-train-pull/20',
  },
  spending: {
    tile: 'bg-train-cardio/10 text-train-cardio',
    hover: 'hover:bg-train-cardio/20',
  },
  stocks: {
    tile: 'bg-train-core/10 text-train-core',
    hover: 'hover:bg-train-core/20',
  },
  loans: {
    tile: 'bg-train-push/10 text-train-push',
    hover: 'hover:bg-train-push/20',
  },
  items: {
    tile: 'bg-train-core/10 text-train-core',
    hover: 'hover:bg-train-core/20',
  },
  personal: {
    tile: 'bg-train-cardio/10 text-train-cardio',
    hover: 'hover:bg-train-cardio/20',
  },
  projects: {
    tile: 'bg-train-pull/10 text-train-pull',
    hover: 'hover:bg-train-pull/20',
  },
  board: {
    tile: 'bg-train-pull/10 text-train-pull',
    hover: 'hover:bg-train-pull/20',
  },
  wishlist: {
    tile: 'bg-train-push/10 text-train-push',
    hover: 'hover:bg-train-push/20',
  },
};

/** One widget on Home's strip: a single card that always shows its whole summary. */
export function HomeWidget({
  card,
  nutrition,
  state,
  onMenu,
  onQuickAction,
  onRetry,
  readOnly = false,
  audience,
  aside,
  pastDay,
}: {
  card: WidgetCard;
  nutrition?: NutritionSummary;
  state: SortableState;
  onMenu?: () => void;
  /** May return a promise: the button shows it is working until it settles. */
  onQuickAction?: () => void | Promise<unknown>;
  /** LP-512: reads Home again, for a card whose numbers could not be worked out. */
  onRetry?: () => void | Promise<unknown>;
  /**
   * Spec 046: on a portal. The same card, showing only: no links, no buttons. Whoever holds it
   * (the portal grid) opens it or arranges it.
   */
  readOnly?: boolean;
  /** Spec 046: who the card is shared with, shown in place of the buttons on a portal. */
  audience?: string;
  /** LP-456: on your own portal, the button that previews the card as others see it. */
  aside?: ReactNode;
  /** LP-443: the food figures are of an earlier day than today (a kept copy): said in place of "Today". */
  pastDay?: string;
}) {
  const Icon = WIDGET_ICONS[card.key];
  const hue = WIDGET_HUES[card.key];
  const showGoalsLink = !!nutrition && !nutrition.targetsAvailable && !readOnly;
  const metrics: NutritionMetric[] | undefined = nutrition && [
    {
      label: 'Calories',
      value: nutrition.eatenKcal,
      target: nutrition.targetKcal,
      unit: 'kcal',
      color: MACRO_COLORS.kcal,
      basis: nutrition.targetBasis?.calories,
    },
    {
      label: 'Protein',
      value: nutrition.proteinEatenG,
      target: nutrition.proteinTargetG,
      unit: 'g',
      color: MACRO_COLORS.protein,
      basis: nutrition.targetBasis?.protein,
    },
    {
      label: 'Carbs',
      value: nutrition.carbEatenG,
      target: nutrition.carbTargetG,
      unit: 'g',
      color: MACRO_COLORS.carbs,
      basis: nutrition.targetBasis?.carbs,
    },
    {
      label: 'Fat',
      value: nutrition.fatEatenG,
      target: nutrition.fatTargetG,
      unit: 'g',
      color: MACRO_COLORS.fat,
      basis: nutrition.targetBasis?.fat,
    },
  ].map((metric) => (readOnly ? { ...metric, untargeted: '' } : metric));
  // In edit mode the links stay links with their click cancelled: replacing the node under the
  // finger would cancel the touch that is dragging it (see sortable-grid.tsx).
  const open = (event: MouseEvent) => {
    if (state.editing || readOnly) event.preventDefault();
  };
  return (
    <article
      className={clsx(
        'card home-widget flex h-full flex-col overflow-hidden rounded-2xl px-3 pb-2 pt-2.5 sm:px-4',
        state.editing && !state.dragging && 'widget-jiggle',
        state.dragging && 'border-accent shadow-xl',
      )}
      style={
        state.editing && !state.dragging
          ? { animationDelay: `${(state.index % 4) * 90}ms` }
          : undefined
      }
    >
      <div className="mb-1.5 flex w-full items-center justify-between gap-2">
        <Link
          href={card.href}
          draggable={false}
          tabIndex={state.editing || readOnly ? -1 : undefined}
          onClick={open}
          className={clsx('flex items-center text-sm font-semibold hover:text-accent', pastDay ? 'gap-1' : 'gap-2')}
        >
          <span
            className={clsx(
              'widget-icon flex h-8 w-8 shrink-0 items-center justify-center rounded-xl',
              hue.tile,
            )}
          >
            <Icon size={17} aria-hidden />
          </span>
          <span className="widget-title truncate">{card.title}</span>
          {card.key === 'nutrition' && !card.failed && (
            <span
              // "Today" goes when there is no room for it; another day never does.
              className={clsx('shrink-0 text-xs font-normal', pastDay ? 'text-ink-muted' : 'widget-today text-ink-faint')}
              title={nutrition?.fromPlans?.length ? `Targets from ${nutrition.fromPlans.join(', ')}` : undefined}
            >
              {pastDay ?? (nutrition?.fromPlans?.length ? 'Today · your plan' : 'Today')}
            </span>
          )}
        </Link>
        <div className="flex shrink-0 items-center gap-1">
          {readOnly && audience && <span className="shrink-0 text-[10px] text-ink-faint">{audience}</span>}
          {readOnly && aside}
          {!readOnly && !state.editing && onQuickAction && (
            <QuickActionButton
              label={card.quickAction?.label ?? 'Log food'}
              className={clsx(hue.tile, hue.hover)}
              onPress={onQuickAction}
            >
              {card.quickAction?.kind === 'log-food' || card.quickAction?.kind === 'add-wish' || !card.quickAction ? (
                <Plus size={19} aria-hidden />
              ) : (
                <Play size={17} aria-hidden />
              )}
            </QuickActionButton>
          )}
          {!readOnly && (
          <button
            type="button"
            data-widget-action
            aria-label={`${card.title} widget options`}
            className="widget-action widget-menu flex h-8 w-7 items-center justify-center rounded-lg text-ink-muted hover:bg-surface"
            onClick={onMenu}
          >
            {state.editing ? (
              <GripVertical size={17} aria-hidden />
            ) : (
              <MoreHorizontal size={19} aria-hidden />
            )}
          </button>
          )}
        </div>
      </div>
      {card.failed ? <CardFailed title={card.title} onRetry={state.editing ? undefined : onRetry} /> : (
      <Link
        href={card.href}
        draggable={false}
        tabIndex={state.editing || readOnly ? -1 : undefined}
        title={`View ${card.title} details`}
        onClick={open}
        className="flex min-h-0 flex-1 flex-col overflow-hidden [justify-content:safe_center]"
      >
        {metrics ? (
          <>
            <div
              className={clsx(
                'widget-rings grid grid-cols-4 items-start gap-1 sm:gap-3',
                showGoalsLink && 'above-goals-link',
              )}
            >
              {metrics.map((metric) => (
                <NutritionRing key={metric.label} metric={metric} />
              ))}
            </div>
            {/* A half-width card (shown by a container query in global.css, in place of the four
                rings): calories as one ring, the three macros as bars beside it. */}
            <div className="widget-food-compact items-center gap-2.5">
              <div className="w-[62px] shrink-0">
                <NutritionRing metric={metrics[0]} />
              </div>
              <ul className="min-w-0 flex-1 space-y-1.5">
                {metrics.slice(1).map((metric) => (
                  <MacroBar key={metric.label} metric={metric} />
                ))}
              </ul>
            </div>
          </>
        ) : (
          <>
            {card.subtitle && (
              <p className="widget-subtitle mb-2 truncate text-xs text-ink-muted">
                {card.subtitle}
              </p>
            )}
            <dl className="widget-stats grid grid-cols-3 gap-2">
              {card.stats.map((stat) => (
                <div key={stat.label}>
                  <dd
                    className={clsx(
                      'widget-stat-value break-words text-base font-bold leading-tight tabular sm:text-lg',
                      TONE_TEXT[stat.tone ?? 'neutral'],
                    )}
                  >
                    {stat.value}
                    {stat.estimated && <EstimateMark />}
                  </dd>
                  <dt
                    className="widget-stat-label mt-1 truncate text-[11px] leading-tight text-ink-faint sm:text-xs"
                    title={stat.label}
                  >
                    {stat.label}
                  </dt>
                </div>
              ))}
            </dl>
            {card.progress !== undefined && (
              <div className="mt-3">
                <ProgressBar ratio={card.progress} />
              </div>
            )}
          </>
        )}
      </Link>
      )}
      {card.alert && !metrics && (
        <div className="mt-2 line-clamp-1 text-[11px] leading-tight text-ink-muted">
          {card.alert}
        </div>
      )}
      {showGoalsLink && (
        <Link
          className="mt-1 text-center text-[11px] text-accent"
          href="/nutrition?tab=you"
        >
          Set nutrition goals →
        </Link>
      )}
    </article>
  );
}

/** LP-512: in place of the numbers of the one card that could not load; the others are as usual. */
function CardFailed({ title, onRetry }: { title: string; onRetry?: () => void | Promise<unknown> }) {
  const [busy, setBusy] = useState(false);
  return (
    <div role="status" className="flex min-h-0 flex-1 flex-col items-center justify-center gap-1.5 text-center">
      <p className="text-xs text-danger">{title} could not load.</p>
      {onRetry && (
        <button
          type="button"
          data-widget-action
          className="widget-action min-h-8 rounded-lg px-3 text-xs font-medium text-accent hover:bg-surface disabled:opacity-60"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            void Promise.resolve(onRetry()).catch(() => undefined).finally(() => setBusy(false));
          }}
        >
          {busy ? 'Trying…' : 'Try again'}
        </button>
      )}
    </div>
  );
}

/**
 * LP-168: a widget's one quick action, with the feel of a native button: a light tap from the
 * phone and a press-in the moment the finger lands (not on release), a spring back when it lifts,
 * and a spinner while what it started is still working, so a tap never looks ignored.
 */
function QuickActionButton({
  label,
  className,
  onPress,
  children,
}: {
  label: string;
  className: string;
  onPress: () => void | Promise<unknown>;
  children: ReactNode;
}) {
  const [pressed, setPressed] = useState(false);
  const [busy, setBusy] = useState(false);
  const release = () => setPressed(false);
  return (
    <button
      type="button"
      data-widget-action
      aria-label={label}
      title={label}
      aria-busy={busy || undefined}
      disabled={busy}
      className={clsx(
        'widget-action relative flex h-8 w-8 select-none items-center justify-center rounded-xl [-webkit-tap-highlight-color:transparent] motion-reduce:transition-none',
        pressed ? 'scale-[0.86] brightness-90 transition-transform duration-75 ease-out' : 'scale-100 transition-transform duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)]',
        className,
      )}
      onPointerDown={() => {
        setPressed(true);
        haptic('select');
      }}
      onPointerUp={release}
      onPointerCancel={release}
      onPointerLeave={release}
      onClick={() => {
        if (busy) return;
        const result = onPress();
        if (result && typeof (result as Promise<unknown>).then === 'function') {
          setBusy(true);
          void (result as Promise<unknown>).finally(() => setBusy(false));
        }
      }}
    >
      <span className={clsx('flex transition-opacity', busy && 'opacity-0')}>{children}</span>
      {busy && (
        <span
          className="absolute h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent motion-reduce:animate-none"
          aria-hidden
        />
      )}
    </button>
  );
}
