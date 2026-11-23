'use client';

import {
  ButtonHTMLAttributes,
  InputHTMLAttributes,
  ReactNode,
  SelectHTMLAttributes,
  TextareaHTMLAttributes,
  useEffect,
  useRef,
  useState,
} from 'react';
import { Icon, type IconName } from '@/components/icons';

/**
 * I-LEARN UI primitives — Campus visual system.
 * Contract: docs/agents/DESIGN-SYSTEM.md. Extend via the orchestrator.
 */

export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

/* ---------------------------------- Button --------------------------------- */

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'accent';
type ButtonSize = 'sm' | 'md' | 'lg';

const buttonVariants: Record<ButtonVariant, string> = {
  primary: 'bg-brand text-white hover:bg-brand-strong active:bg-brand-strong',
  secondary:
    'bg-white text-ink border border-hairline shadow-apple-sm hover:bg-surface active:bg-surface',
  ghost: 'text-ink-2 hover:bg-surface hover:text-ink active:bg-surface',
  danger: 'bg-danger text-white hover:opacity-90 active:opacity-85',
  accent: 'bg-accent text-white hover:bg-accent-hover active:bg-accent-hover',
};

const buttonSizes: Record<ButtonSize, string> = {
  sm: 'h-8 px-3 text-label gap-1.5 rounded-lg',
  md: 'h-10 px-4 text-body gap-2 rounded-apple',
  lg: 'h-12 px-6 text-body-lg gap-2 rounded-apple',
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
}

export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  className,
  children,
  disabled,
  ...props
}: ButtonProps) {
  return (
    <button
      {...props}
      disabled={disabled || loading}
      className={cn(
        'inline-flex select-none items-center justify-center whitespace-nowrap font-semibold',
        'transition-all duration-apple ease-apple',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2',
        'disabled:cursor-not-allowed disabled:opacity-40',
        buttonVariants[variant],
        buttonSizes[size],
        className,
      )}
    >
      {loading && <Spinner className="h-4 w-4" />}
      {children}
    </button>
  );
}

export function IconButton({
  icon,
  label,
  className,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & { icon: IconName; label: string }) {
  return (
    <button
      {...props}
      aria-label={label}
      title={label}
      className={cn(
        'inline-flex h-9 w-9 items-center justify-center rounded-apple text-ink-2',
        'transition-colors duration-apple ease-apple hover:bg-surface hover:text-ink active:bg-surface',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-1',
        'disabled:cursor-not-allowed disabled:opacity-40',
        className,
      )}
    >
      <Icon name={icon} className="h-[18px] w-[18px]" />
    </button>
  );
}

/* ---------------------------------- Fields --------------------------------- */

/**
 * `max-sm:text-[16px]` is load-bearing, not a preference. iOS Safari auto-zooms
 * the viewport whenever a focused input's font-size is under 16px — and, worse
 * than the zoom itself, it leaves the page zoomed afterwards. At 15px that fires
 * on every field of every form on a phone, which on the five-step admissions
 * wizard is genuinely disorienting. 16px below `sm` only; the desktop rhythm is
 * unchanged.
 */
const fieldBase =
  'w-full rounded-apple border border-hairline bg-field text-body-lg max-sm:text-[16px] font-medium text-ink ' +
  'placeholder:text-ink-3 transition-all duration-apple ease-apple ' +
  'focus:border-accent focus:ring-[3px] focus:ring-accent/15 focus:outline-none ' +
  'disabled:cursor-not-allowed disabled:bg-surface disabled:text-ink-3';

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cn(fieldBase, 'h-10 px-3.5', className)} />;
}

export function Textarea({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={cn(fieldBase, 'min-h-[96px] px-3.5 py-2.5', className)} />;
}

export function Select({
  className,
  children,
  ...props
}: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <div className="relative">
      <select
        {...props}
        className={cn(fieldBase, 'h-10 appearance-none pr-9 pl-3.5', className)}
      >
        {children}
      </select>
      <Icon
        name="chevronDown"
        className="pointer-events-none absolute top-1/2 right-3 h-4 w-4 -translate-y-1/2 text-ink-3"
      />
    </div>
  );
}

export function Field({
  label,
  hint,
  error,
  required,
  children,
  className,
}: {
  label: string;
  hint?: string;
  error?: string | null;
  required?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={className}>
      <label className="mb-1.5 block text-label font-semibold text-ink-2">
        {label}
        {required && <span className="ml-0.5 text-danger">*</span>}
      </label>
      {children}
      {error ? (
        <p className="mt-1.5 text-label text-danger">{error}</p>
      ) : hint ? (
        <p className="mt-1.5 text-label text-ink-3">{hint}</p>
      ) : null}
    </div>
  );
}

/** iOS-style switch — use for feature flags and settings toggles. */
export function Toggle({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative inline-flex h-[26px] w-[44px] shrink-0 items-center rounded-full',
        'transition-colors duration-apple ease-apple focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2',
        checked ? 'bg-[#34c759]' : 'bg-black/15',
        disabled && 'cursor-not-allowed opacity-40',
      )}
    >
      <span
        className={cn(
          'ml-[2px] h-[22px] w-[22px] rounded-full bg-white shadow-[0_1px_3px_rgba(0,0,0,0.25)]',
          'transition-transform duration-apple ease-apple',
          checked && 'translate-x-[18px]',
        )}
      />
    </button>
  );
}

/* ----------------------------------- Card ---------------------------------- */

export function Card({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <div className={cn('rounded-2xl border border-hairline bg-white shadow-panel', className)}>{children}</div>
  );
}

export function CardHeader({
  title,
  sub,
  action,
  className,
}: {
  title: ReactNode;
  sub?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        // `flex-wrap` and a wrapping action group, not `shrink-0` on a single-line row:
        // a card header whose action is four filter chips (measured 357px inside a
        // 390px viewport with 20px card padding, /faculty/attendance, 2026-10-14) has
        // nowhere to go on a phone and widens the page instead of breaking the line.
        // Callers must ALSO give their action group `flex-wrap`: a flex container that
        // does not wrap can never shrink below the SUM of its children, so this outer
        // wrap alone cannot rescue it.
        'flex flex-wrap items-start justify-between gap-x-4 gap-y-3 px-5 pt-5 pb-4',
        className,
      )}
    >
      <div className="min-w-0">
        <h2 className="text-section-title tracking-tight text-ink">{title}</h2>
        {sub && <p className="mt-0.5 text-[13px] text-ink-2">{sub}</p>}
      </div>
      {action && <div className="ml-auto flex min-w-0 flex-wrap items-center gap-2">{action}</div>}
    </div>
  );
}

/* ---------------------------------- Badge ---------------------------------- */

export type BadgeTone = 'gray' | 'green' | 'red' | 'amber' | 'blue' | 'purple';

const badgeTones: Record<BadgeTone, string> = {
  // Text-only labels: status meaning stays in the text color, not a tinted chip.
  gray: 'text-ink-2',
  green: 'text-success',
  red: 'text-danger',
  amber: 'text-warning',
  blue: 'text-accent',
  purple: 'text-purple-600',
};

export function Badge({
  children,
  tone = 'gray',
  className,
}: {
  children: ReactNode;
  tone?: BadgeTone;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center text-meta font-semibold whitespace-nowrap',
        badgeTones[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}

/* ---------------------------------- Table ---------------------------------- */

export function TableWrap({ children, className }: { children: ReactNode; className?: string }) {
  return (
    // `relative` is load-bearing, not cosmetic. A cell carrying a screen-reader label
    // (`<span className="sr-only">`, which Tailwind defines as `position: absolute`)
    // sits at the far right of the table's intrinsic 681px. With no positioned ancestor
    // it takes BODY as its containing block, and an absolutely-positioned box is clipped
    // only by ancestors in its own containing-block chain — so it escaped this
    // `overflow-x-auto` entirely and widened the document. Measured 2026-10-14 on
    // /admin/users at a 400px viewport: html.scrollWidth 646 with the page scrolling
    // 256px sideways, and `overflow: hidden` here changed *nothing* (the box was never
    // inside this clip to begin with). Making the wrapper positioned puts such boxes
    // back under it, where they are clipped as intended.
    <div
      className={cn(
        'relative overflow-x-auto rounded-2xl border border-hairline bg-white',
        className,
      )}
    >
      {children}
    </div>
  );
}

export function Table({ children, className }: { children: ReactNode; className?: string }) {
  return <table className={cn('w-full text-body', className)}>{children}</table>;
}

export function THead({ children }: { children: ReactNode }) {
  return (
    <thead className="border-b border-hairline bg-surface text-left text-[11px] font-semibold tracking-[0.06em] text-ink-2 uppercase">
      {children}
    </thead>
  );
}

export function TH({
  children,
  className,
  align = 'left',
}: {
  children?: ReactNode;
  className?: string;
  align?: 'left' | 'right' | 'center';
}) {
  return (
    <th
      className={cn(
        'px-4 py-3 font-semibold',
        align === 'right' && 'text-right',
        align === 'center' && 'text-center',
        className,
      )}
    >
      {children}
    </th>
  );
}

export function TBody({ children }: { children: ReactNode }) {
  return <tbody className="divide-y divide-hairline">{children}</tbody>;
}

export function TR({
  children,
  className,
  onClick,
}: {
  children: ReactNode;
  className?: string;
  onClick?: () => void;
}) {
  return (
    <tr
      onClick={onClick}
      className={cn(
        'transition-colors duration-apple ease-apple hover:bg-surface/60',
        onClick && 'cursor-pointer',
        className,
      )}
    >
      {children}
    </tr>
  );
}

export function TD({
  children,
  className,
  align = 'left',
  colSpan,
}: {
  children?: ReactNode;
  className?: string;
  align?: 'left' | 'right' | 'center';
  colSpan?: number;
}) {
  return (
    <td
      colSpan={colSpan}
      className={cn(
        'px-4 py-3.5 text-table text-ink',
        align === 'right' && 'text-right tabular-nums',
        align === 'center' && 'text-center',
        className,
      )}
    >
      {children}
    </td>
  );
}

/* ---------------------------------- Modal ---------------------------------- */

export function Modal({
  open,
  onClose,
  title,
  sub,
  children,
  footer,
  width = 'max-w-md',
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  sub?: string;
  children: ReactNode;
  footer?: ReactNode;
  width?: string;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 overflow-y-auto">
      <div
        className="fixed inset-0 animate-fade-in bg-black/40"
        onClick={onClose}
        aria-hidden="true"
      />
      <div className="relative flex min-h-full items-center justify-center p-4">
        <div
          role="dialog"
          aria-modal="true"
          aria-label={title}
          className={cn(
            // The panel is capped to the viewport and the BODY scrolls, so a long
            // form keeps its title and its submit button on screen. Without this
            // the panel just grows: `items-center` then centres a too-tall box and
            // strands both ends off-screen with nothing to scroll — measured
            // 2026-10-14 on "New task" as a 1087px panel at top=-183 in a 720px
            // window, with 0 scrollers anywhere inside the overlay.
            // 100vh, not 100dvh: a browser that rejects the calc would drop
            // max-h entirely and silently restore the bug.
            'relative flex max-h-[calc(100vh-1.5rem)] sm:max-h-[calc(100vh-2rem)] w-full animate-fade-rise flex-col rounded-2xl bg-white shadow-apple-lg',
            width,
          )}
        >
          <div className="flex shrink-0 items-start justify-between gap-4 px-6 pt-6">
            <div>
              <h2 className="text-section-title tracking-tight">{title}</h2>
              {sub && <p className="mt-1 text-[13px] text-ink-2">{sub}</p>}
            </div>
            <IconButton icon="x" label="Close" onClick={onClose} />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">{children}</div>
          {footer && (
            <div className="flex shrink-0 justify-end gap-2 rounded-b-2xl border-t border-hairline bg-surface px-6 py-4">
              {footer}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ----------------------------------- Menu ---------------------------------- */

export interface MenuItem {
  label: string;
  icon?: IconName;
  danger?: boolean;
  onSelect?: () => void;
}

export function Menu({
  items,
  children,
  align = 'right',
}: {
  items: MenuItem[];
  children: ReactNode;
  align?: 'left' | 'right';
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  return (
    <div ref={ref} className="relative">
      <span
        role="button"
        tabIndex={0}
        onClick={() => setOpen((v) => !v)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') setOpen((v) => !v);
        }}
        className="inline-flex cursor-pointer"
      >
        {children}
      </span>
      {open && (
        <div
          className={cn(
            'absolute top-[calc(100%+6px)] z-50 min-w-[180px] animate-fade-rise rounded-xl border border-hairline bg-white p-1.5 shadow-apple-lg',
            align === 'right' ? 'right-0' : 'left-0',
          )}
        >
          {items.map((item) => (
            <button
              key={item.label}
              onClick={() => {
                setOpen(false);
                item.onSelect?.();
              }}
              className={cn(
                'flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm',
                'transition-colors duration-apple ease-apple',
                item.danger
                  ? 'text-danger hover:bg-danger/5'
                  : 'text-ink hover:bg-surface',
              )}
            >
              {item.icon && <Icon name={item.icon} className="h-4 w-4" />}
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/* ----------------------------------- Tabs ---------------------------------- */

/** macOS segmented control. */
export function Tabs<T extends string>({
  tabs,
  value,
  onChange,
  className,
}: {
  tabs: ReadonlyArray<{ value: T; label: string }>;
  value: T;
  onChange: (next: T) => void;
  className?: string;
}) {
  return (
    <div
      role="tablist"
      className={cn('inline-flex max-w-full items-center gap-0.5 overflow-x-auto rounded-[9px] bg-surface p-[2px]', className)}
    >
      {tabs.map((t) => (
        <button
          key={t.value}
          role="tab"
          aria-selected={value === t.value}
          onClick={() => onChange(t.value)}
          className={cn(
            'h-8 shrink-0 rounded-[7px] px-3.5 text-label font-semibold',
            'transition-all duration-apple ease-apple',
            value === t.value
              ? 'bg-white text-ink shadow-apple-sm'
              : 'text-ink-2 hover:text-ink',
          )}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

/* ------------------------------ States & misc ------------------------------ */

export function EmptyState({
  icon,
  title,
  body,
  action,
}: {
  icon: IconName;
  title: string;
  body?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
      <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-surface text-ink-3">
        <Icon name={icon} className="h-6 w-6" />
      </div>
      <h3 className="mt-4 text-card-title font-semibold tracking-tight">{title}</h3>
      {body && <p className="mt-1 max-w-sm text-label text-ink-2">{body}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function Spinner({ className = 'h-5 w-5' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className={cn('animate-spin text-current', className)}
      aria-label="Loading"
      role="status"
    >
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.2" strokeWidth="2.5" />
      <path
        d="M21 12a9 9 0 0 0-9-9"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('animate-pulse rounded-apple bg-surface', className)} />;
}

export function SkeletonLines({ lines = 3 }: { lines?: number }) {
  return (
    <div className="space-y-2.5">
      {Array.from({ length: lines }).map((_, i) => (
        <Skeleton key={i} className={cn('h-4', i === lines - 1 ? 'w-2/3' : 'w-full')} />
      ))}
    </div>
  );
}

export function Avatar({
  name,
  size = 'md',
  className,
}: {
  name: string;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}) {
  const sizes = {
    sm: 'h-7 w-7 text-meta',
    md: 'h-9 w-9 text-label',
    lg: 'h-12 w-12 text-body-lg',
  };
  const initials = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join('');
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-full bg-ink font-medium text-white select-none',
        sizes[size],
        className,
      )}
    >
      {initials || '—'}
    </span>
  );
}

export function StatCard({
  label,
  value,
  icon,
  hint,
}: {
  label: string;
  value: ReactNode;
  icon?: IconName;
  hint?: string;
}) {
  return (
    <div data-workspace-stat-card className="min-w-0">
      <Card className="h-full p-4 sm:p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-label font-semibold text-ink-2">{label}</p>
            <p data-workspace-kpi className="mt-1.5 text-kpi font-bold tracking-tight text-ink tabular-nums">
              {value}
            </p>
            {hint && <p className="mt-2 text-meta text-ink-3">{hint}</p>}
          </div>
          {icon && (
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-surface text-ink-2">
              <Icon name={icon} className="h-[18px] w-[18px]" />
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}

export function ProgressBar({ value, className }: { value: number; className?: string }) {
  const pct = Math.max(0, Math.min(100, value));
  return (
    <div className={cn('h-1.5 w-full overflow-hidden rounded-full bg-surface', className)}>
      <div
        className="h-full rounded-full bg-ink transition-all duration-apple ease-apple"
        style={{ width: `${pct}%` }}
      />
    </div>
  );
}

export function ErrorNote({ children }: { children: ReactNode }) {
  if (!children) return null;
  return (
    <div className="flex items-start gap-2.5 rounded-xl border border-danger/15 bg-danger/5 px-4 py-3 text-[13px] text-danger">
      <Icon name="alertCircle" className="mt-0.5 h-4 w-4 shrink-0" />
      <span>{children}</span>
    </div>
  );
}
