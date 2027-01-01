'use client';

import clsx from 'clsx';
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
  type InputHTMLAttributes,
  type ReactNode,
  type Ref,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import type { Currency, WidgetTone } from '@life-portal/shared-types';
import { createPortal } from 'react-dom';
import { recentTapOrigin } from '../lib/tap-origin';
import { SUPPORTED_CURRENCIES } from '@life-portal/shared-types';
import { formatCents } from '@life-portal/shared-domain';

/** Tone → colour, in one place so "warn" looks the same on every screen. */
export const TONE_TEXT: Record<WidgetTone, string> = {
  neutral: 'text-ink',
  good: 'text-success',
  warn: 'text-warning',
  bad: 'text-danger',
};

export const TONE_CHIP: Record<WidgetTone, string> = {
  neutral: 'border-border text-ink-muted',
  good: 'border-success-solid/40 text-success bg-success-solid/10',
  warn: 'border-warning-solid/40 text-warning bg-warning-solid/10',
  bad: 'border-danger-solid/40 text-danger bg-danger-solid/10',
};

export function Panel({
  title,
  description,
  actions,
  children,
  className,
}: {
  title?: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={clsx('card p-5', className)}>
      {(title || actions) && (
        <header className="mb-4 flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <div className="min-w-0 flex-1">
            {title && <h2 className="text-sm font-semibold text-ink">{title}</h2>}
            {description && <p className="mt-0.5 text-xs text-ink-faint">{description}</p>}
          </div>
          {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

export function Chip({ tone = 'neutral', children }: { tone?: WidgetTone; children: ReactNode }) {
  return <span className={clsx('chip', TONE_CHIP[tone])}>{children}</span>;
}

export function Field({
  label,
  hint,
  error,
  children,
}: {
  label: string;
  hint?: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      {children}
      {hint && !error && <span className="mt-1 block text-xs text-ink-faint">{hint}</span>}
      {error && <span className="mt-1 block text-xs text-danger">{error}</span>}
    </label>
  );
}

/**
 * On several keyboard locales — Georgian included — the iOS decimal pad has a comma where the
 * dot should be, and `Number(',5')` is `NaN`, so fractions simply could not be typed. Every
 * decimal field in the app goes through this component, so the comma is turned into a dot here,
 * once, rather than at ten call sites that would each forget it eventually.
 */
export function Input(props: InputHTMLAttributes<HTMLInputElement> & { ref?: Ref<HTMLInputElement> }) {
  const { onChange, ...rest } = props;
  const handleChange =
    props.inputMode === 'decimal' && onChange
      ? (event: React.ChangeEvent<HTMLInputElement>) => {
          if (event.target.value.includes(',')) {
            event.target.value = event.target.value.replace(/,/g, '.');
          }
          onChange(event);
        }
      : onChange;
  return <input {...rest} onChange={handleChange} className={clsx('field', props.className)} />;
}

/**
 * A password field with a Show/Hide toggle (issue #27). The toggle is a real button with
 * `aria-pressed`, so screen readers announce the state; it never submits the form.
 */
export function PasswordInput(props: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  const [shown, setShown] = useState(false);
  return (
    <span className="relative block">
      <Input {...props} type={shown ? 'text' : 'password'} className={clsx('pr-16', props.className)} />
      <button
        type="button"
        className="absolute inset-y-0 right-0 px-3 text-xs font-medium text-ink-muted hover:text-ink"
        aria-pressed={shown}
        aria-label={shown ? 'Hide password' : 'Show password'}
        onClick={() => setShown((value) => !value)}
      >
        {shown ? 'Hide' : 'Show'}
      </button>
    </span>
  );
}

export function Textarea(props: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={clsx('field', props.className)} rows={props.rows ?? 3} />;
}

export function Select(props: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={clsx('field', props.className)} />;
}

/**
 * Money input that speaks whole currency units to the user and integer cents to the caller
 * (constitution principle II). Keeping the raw text in state lets the user type "1250." or
 * clear the box without it snapping back to 0 mid-keystroke.
 */
export function MoneyInput({
  valueCents,
  onChangeCents,
  currency = 'USD',
  onChangeCurrency,
  placeholder,
  required,
  id,
}: {
  valueCents: number | undefined;
  onChangeCents: (cents: number | undefined) => void;
  currency?: string;
  /**
   * Supply this and the field grows a currency picker.
   *
   * An amount is stored in the currency it was recorded in and only converted for display, so
   * anything that *creates* a record has to let the user say which currency that is. Without a
   * picker every form silently took the schema default, which is how a lari expense came to be
   * stored as dollars.
   */
  onChangeCurrency?: (currency: Currency) => void;
  placeholder?: string;
  required?: boolean;
  id?: string;
}) {
  const [text, setText] = useState(valueCents == null ? '' : String(valueCents / 100));
  const lastEmitted = useRef(valueCents);

  // Re-sync when the value changes from outside (a fetch landing, a form reset) but not
  // while the user is mid-edit, which would fight their typing.
  useEffect(() => {
    if (valueCents !== lastEmitted.current) {
      setText(valueCents == null ? '' : String(valueCents / 100));
      lastEmitted.current = valueCents;
    }
  }, [valueCents]);

  return (
    <div className="relative">
      <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-sm text-ink-faint">
        {CURRENCY_SIGN[currency] ?? currency}
      </span>
      <input
        id={id}
        className={clsx('field tabular pl-7', onChangeCurrency && 'pr-20')}
        inputMode="decimal"
        placeholder={placeholder ?? '0'}
        required={required}
        value={text}
        onChange={(event) => {
          // The iOS decimal pad offers a comma on many keyboard locales — same rule as `Input`.
          const next = event.target.value.replace(/,/g, '.');
          if (next !== '' && !/^\d*\.?\d{0,2}$/.test(next)) return;
          setText(next);
          const cents = next === '' ? undefined : Math.round(Number(next) * 100);
          lastEmitted.current = cents;
          onChangeCents(Number.isFinite(cents as number) ? cents : undefined);
        }}
      />
      {onChangeCurrency && (
        <select
          aria-label="Currency"
          className="field absolute right-1 top-1/2 w-auto -translate-y-1/2 border-none bg-transparent py-1 pl-1 pr-6 text-ink-muted"
          value={currency}
          onChange={(event) => onChangeCurrency(event.target.value as Currency)}
        >
          {[...SUPPORTED_CURRENCIES, ...(SUPPORTED_CURRENCIES.some((each) => each === currency) ? [] : [currency])].map((code) => (
            <option key={code} value={code}>
              {code}
            </option>
          ))}
        </select>
      )}
    </div>
  );
}

const CURRENCY_SIGN: Record<string, string> = { USD: '$', EUR: '€', GEL: '₾', GBP: '£', TRY: '₺' };

/** Right-aligned, tabular money for tables and stat rows. */
export function Money({
  cents,
  currency = 'USD',
  tone,
  className,
}: {
  cents: number | undefined | null;
  currency?: string;
  tone?: WidgetTone;
  className?: string;
}) {
  if (cents == null) return <span className="text-ink-faint">—</span>;
  return (
    <span className={clsx('tabular', tone && TONE_TEXT[tone], className)}>
      {formatCents(cents, currency)}
    </span>
  );
}

export function ProgressBar({ ratio, tone = 'good' }: { ratio: number; tone?: WidgetTone }) {
  const pct = Math.round(Math.min(1, Math.max(0, ratio)) * 100);
  const fill = {
    neutral: 'bg-ink-faint',
    good: 'bg-success-solid',
    warn: 'bg-warning-solid',
    bad: 'bg-danger-solid',
  }[tone];
  return (
    <div
      className="h-1.5 w-full overflow-hidden rounded-full bg-border"
      role="progressbar"
      aria-valuenow={pct}
    >
      <div
        className={clsx('h-full rounded-full transition-all', fill)}
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

/**
 * The open modals, bottom to top. Modals do stack — edit-a-payment opens over the full payment
 * list — and Escape must close only the top one, not every open modal at once.
 */
const modalStack: (() => void)[] = [];

export function Modal({
  open,
  onClose,
  title,
  children,
  onSubmit,
  submitLabel = 'Save',
  pending,
  error,
  wide,
  headerAction,
  hideCancel,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  /** A small control beside the title, e.g. the log modal's day picker. */
  headerAction?: ReactNode;
  children: ReactNode;
  onSubmit?: (event: FormEvent) => void;
  submitLabel?: string;
  pending?: boolean;
  error?: string | null;
  wide?: boolean;
  /** No Cancel beside the submit button: once the form is done and submit only closes it. */
  hideCancel?: boolean;
}) {
  useEffect(() => {
    if (!open) return;
    const close = onClose;
    modalStack.push(close);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && modalStack[modalStack.length - 1] === close) close();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      const index = modalStack.lastIndexOf(close);
      if (index >= 0) modalStack.splice(index, 1);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, onClose]);

  // Grows out of what was tapped to open it, like a portal widget's folder (owner, 2026-11-28).
  const panel = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState(false);
  useLayoutEffect(() => {
    if (!open) {
      setShown(false);
      return;
    }
    const node = panel.current;
    if (!node) return;
    const from = recentTapOrigin();
    const to = node.getBoundingClientRect();
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (!reduce) {
      node.style.transformOrigin = 'top left';
      node.style.transform =
        from && to.width && to.height
          ? `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})`
          : 'translateY(12px) scale(0.96)';
      node.style.opacity = from ? '1' : '0';
      node.getBoundingClientRect();
    }
    const frame = requestAnimationFrame(() => {
      node.style.transition = 'transform 320ms cubic-bezier(0.2, 0.9, 0.3, 1), opacity 200ms';
      node.style.transform = '';
      node.style.opacity = '';
      setShown(true);
    });
    return () => cancelAnimationFrame(frame);
  }, [open]);

  if (!open || typeof document === 'undefined') return null;

  // On <body>, never inside the page: a glass card (backdrop-filter) or a transformed tab would
  // otherwise become the box a `fixed` dialog is placed in, and trap it inside that card.
  return createPortal(
    <div className="fixed inset-0 z-[65] flex items-start justify-center overflow-y-auto p-4 pt-[10vh]" data-no-tab-swipe data-modal-scroll>
      {/* Backdrop click closes; the dialog stops propagation so inner clicks do not. */}
      <div
        className={clsx('fixed inset-0 bg-surface/50 backdrop-blur-xl transition-opacity duration-300', shown ? 'opacity-100' : 'opacity-0')}
        onClick={onClose}
        aria-hidden
      />
      <div
        ref={panel}
        className={clsx('card home-widget relative w-full rounded-3xl p-5 shadow-2xl', wide ? 'max-w-2xl' : 'max-w-md')}
        role="dialog"
        aria-modal="true"
        aria-label={title}
      >
        <div className="mb-4 flex items-center justify-between gap-2">
          <h3 className="min-w-0 break-words text-sm font-semibold">{title}</h3>
          {headerAction && <div className="ml-auto shrink-0">{headerAction}</div>}
          <button
            type="button"
            className="text-ink-faint hover:text-ink"
            onClick={onClose}
            aria-label="Close"
          >
            ✕
          </button>
        </div>
        {/* A form only when there is something to submit: a form modal opened from inside a
            plain one (the training picker's "Create exercise") would otherwise nest one <form> in
            another, which is invalid HTML and breaks the inner one. */}
        {onSubmit ? (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              onSubmit(event);
            }}
          >
            <div className="space-y-3">{children}</div>
            {error && (
              <p className="mt-3 rounded-lg border border-danger-solid/40 bg-danger-solid/10 px-3 py-2 text-xs text-danger">
                {error}
              </p>
            )}
            <div className="mt-5 flex justify-end gap-2">
              {!hideCancel && (
                <button type="button" className="btn-ghost" onClick={onClose}>
                  Cancel
                </button>
              )}
              <button type="submit" className="btn-primary" disabled={pending}>
                {pending ? 'Saving…' : submitLabel}
              </button>
            </div>
          </form>
        ) : (
          <div>
            <div className="space-y-3">{children}</div>
            {error && (
              <p className="mt-3 rounded-lg border border-danger-solid/40 bg-danger-solid/10 px-3 py-2 text-xs text-danger">
                {error}
              </p>
            )}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

export function EmptyState({ message, action }: { message: string; action?: ReactNode }) {
  return (
    <div className="rounded-lg border border-dashed border-border px-4 py-8 text-center">
      <p className="text-sm text-ink-faint">{message}</p>
      {action && <div className="mt-3 flex justify-center">{action}</div>}
    </div>
  );
}

export function Spinner({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-12 text-sm text-ink-faint">
      <span className="h-4 w-4 animate-spin rounded-full border-2 border-border border-t-info-solid" />
      {label}
    </div>
  );
}

export function ErrorNote({ message }: { message: string }) {
  return (
    <div role="alert" className="rounded-lg border border-danger-solid/40 bg-danger-solid/10 px-4 py-3 text-sm text-danger">
      {message}
    </div>
  );
}

/**
 * Marks a figure the system estimated rather than recorded, with the reasoning behind it
 * (constitution principle VI). A tap opens the reasoning, as a phone has no hover (LP-419); the
 * `title` still shows it to a mouse. `still` is for a mark inside a link or a button, such as a
 * card on Home, where a second control cannot go.
 */
export function EstimateMark({ basis, still }: { basis?: string; still?: boolean }) {
  const [open, setOpen] = useState(false);
  const look = 'estimate-mark ml-1 cursor-help align-super text-[10px] text-ink-faint';
  if (!basis || still)
    return (
      <span className={look} title={basis ?? 'Estimated, not recorded'}>
        est
      </span>
    );
  return (
    <>
      {/* The tap area is taller and wider than the word, without moving anything around it. */}
      <button
        type="button"
        className={clsx(look, "relative after:absolute after:-inset-y-3 after:-left-3 after:right-0 after:content-['']")}
        title={basis}
        aria-label="est: how this was worked out"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        est
      </button>
      {open && (
        <Modal open onClose={() => setOpen(false)} title="How this was worked out">
          <p className="break-words text-sm text-ink-muted">{basis}</p>
        </Modal>
      )}
    </>
  );
}
