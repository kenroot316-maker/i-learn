'use client';

import type { ReactNode } from 'react';
import { Icon, type IconName } from '@/components/icons';
import {
  Badge,
  Card,
  CardHeader,
  Field,
  Input,
  ProgressBar,
  Select,
  Textarea,
  cn,
} from '@/components/ui';
import { Notice } from '@/components/vote/bits';
import { copyText } from '@/lib/vote-receipt';
import { useState } from 'react';

/**
 * Shared pieces of the applicant half.
 *
 * `Notice` and the copy-to-clipboard fallback are imported from the vote portal
 * rather than reimplemented: the one-time-code pattern is already solved there,
 * and a second implementation of "copy a token on a phone that refuses the async
 * clipboard API" would be a second set of bugs.
 */

/* ------------------------------- progress -------------------------------- */

/**
 * The wizard's progress indicator.
 *
 * A **caption plus a `ProgressBar`**, never a dot stepper. A five-dot labelled
 * stepper has roughly 420px of intrinsic width — it cannot shrink, because the
 * labels are text — and it is the single most common way a mobile form acquires
 * a horizontal scrollbar. This reads the same information in a way that fits
 * 320px.
 */
export function StepProgress({
  step,
  total,
  caption,
}: {
  step: number;
  total: number;
  caption: string;
}) {
  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <p className="text-[14px] font-medium text-ink">{caption}</p>
        <p className="text-[12px] text-ink-3 tabular-nums">
          Step {step} of {total}
        </p>
      </div>
      <ProgressBar value={(step / total) * 100} className="mt-2.5" />
    </div>
  );
}

/* -------------------------------- choices -------------------------------- */

/**
 * A vertical radio group of full-width cards.
 *
 * Not a new primitive library — the same shape `CandidateCard` uses in the vote
 * portal (a plain `<button>` styled with the app's own vocabulary), because a
 * `<Select>` reading `NEW_STUDENT` would be a worse question than the one it is
 * meant to ask. Each option is `w-full`, so nothing here can widen the page.
 */
export function ChoiceGroup<T extends string>({
  name,
  options,
  value,
  onChange,
  columns = false,
}: {
  name: string;
  options: Array<{ value: T; label: string; blurb?: string; icon?: IconName }>;
  value: T | '';
  onChange: (next: T) => void;
  /** Two-up on wider screens only; still one per row on a phone. */
  columns?: boolean;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={name}
      className={cn('grid gap-2', columns && 'sm:grid-cols-2')}
    >
      {options.map((option) => {
        const selected = value === option.value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={selected}
            onClick={() => onChange(option.value)}
            className={cn(
              'flex w-full items-start gap-3 rounded-2xl border bg-white px-4 py-3.5 text-left',
              'transition-all duration-apple ease-apple',
              'focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:outline-none',
              selected ? 'border-ink ring-1 ring-ink' : 'border-hairline hover:border-ink/25',
            )}
          >
            {option.icon && (
              <Icon name={option.icon} className="mt-0.5 h-[18px] w-[18px] shrink-0 text-ink-2" />
            )}
            <span className="min-w-0 flex-1">
              <span className="block text-[15px] font-medium text-ink">{option.label}</span>
              {option.blurb && (
                <span className="mt-0.5 block text-[13px] leading-relaxed text-ink-2">
                  {option.blurb}
                </span>
              )}
            </span>
            <span
              aria-hidden="true"
              className={cn(
                'mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors duration-apple ease-apple',
                selected ? 'border-ink bg-ink text-white' : 'border-hairline bg-white',
              )}
            >
              {selected && <Icon name="check" className="h-3 w-3" />}
            </span>
          </button>
        );
      })}
    </div>
  );
}

/* --------------------------------- tokens -------------------------------- */

/**
 * A long token — a reference or a tracking code.
 *
 * `break-all` inside a `flex-wrap` container, so a 22-character code wraps
 * instead of setting a minimum width the viewport has to honour. The copy button
 * drops below the code rather than sitting beside it on a narrow screen.
 */
export function TokenBlock({
  label,
  value,
  hint,
  tone = 'plain',
}: {
  label: string;
  value: string;
  hint?: string;
  tone?: 'plain' | 'strong';
}) {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);

  async function copy() {
    const ok = await copyText(value);
    setCopied(ok);
    setFailed(!ok);
  }

  return (
    <div>
      <p className="text-[11px] font-medium tracking-[0.06em] text-ink-3 uppercase">{label}</p>
      <div
        className={cn(
          'mt-1.5 flex flex-wrap items-center gap-3 rounded-xl border px-4 py-3.5',
          tone === 'strong' ? 'border-ink/15 bg-surface/80' : 'border-hairline bg-surface/60',
        )}
      >
        <code className="min-w-0 flex-1 font-mono text-[15px] break-all text-ink select-all">
          {value}
        </code>
        <button
          type="button"
          onClick={() => void copy()}
          className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg border border-hairline bg-white px-3 text-[13px] font-medium text-ink shadow-apple-sm transition-colors hover:bg-surface"
        >
          <Icon name={copied ? 'check' : 'clipboard'} className="h-3.5 w-3.5" />
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      {failed && (
        <p className="mt-2 text-[12px] text-ink-3">
          Your browser blocked the clipboard — select the code above and copy it manually.
        </p>
      )}
      {hint && <p className="mt-2 text-[12px] leading-relaxed text-ink-3">{hint}</p>}
    </div>
  );
}

/* ------------------------------ form fields ------------------------------- */

/**
 * `Field` + `Input` with the value/onChange boilerplate folded in.
 *
 * Every one of these is `w-full` by inheritance from `fieldBase` — there is no
 * width prop and no `size` prop, because on this half a control that is not the
 * full width of the column is a control that can widen the page on a phone.
 */
export function TextField({
  label,
  value,
  onChange,
  error,
  hint,
  required,
  type = 'text',
  placeholder,
  inputMode,
  autoComplete,
  maxLength,
  className,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  error?: string | null;
  hint?: string;
  required?: boolean;
  type?: string;
  placeholder?: string;
  inputMode?: 'text' | 'numeric' | 'tel' | 'email' | 'url' | 'search' | 'decimal';
  autoComplete?: string;
  maxLength?: number;
  className?: string;
}) {
  return (
    <Field label={label} error={error} hint={hint} required={required} className={className}>
      <Input
        type={type}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        inputMode={inputMode}
        autoComplete={autoComplete}
        maxLength={maxLength}
      />
    </Field>
  );
}

export function SelectField({
  label,
  value,
  onChange,
  options,
  placeholder = 'Choose one',
  error,
  hint,
  required,
  className,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  options: Array<{ value: string; label: string }>;
  placeholder?: string | null;
  error?: string | null;
  hint?: string;
  required?: boolean;
  className?: string;
}) {
  return (
    <Field label={label} error={error} hint={hint} required={required} className={className}>
      <Select value={value} onChange={(e) => onChange(e.target.value)}>
        {placeholder !== null && <option value="">{placeholder}</option>}
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>
    </Field>
  );
}

export function TextAreaField({
  label,
  value,
  onChange,
  error,
  hint,
  required,
  placeholder,
  className,
}: {
  label: string;
  value: string;
  onChange: (next: string) => void;
  error?: string | null;
  hint?: string;
  required?: boolean;
  placeholder?: string;
  className?: string;
}) {
  return (
    <Field label={label} error={error} hint={hint} required={required} className={className}>
      <Textarea value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
    </Field>
  );
}

/* --------------------------------- detail -------------------------------- */

export function DetailGrid({ children }: { children: ReactNode }) {
  return <dl className="grid gap-4 sm:grid-cols-2">{children}</dl>;
}

export function Detail({
  label,
  value,
  wide = false,
}: {
  label: string;
  value: ReactNode;
  wide?: boolean;
}) {
  return (
    <div className={cn('min-w-0', wide && 'sm:col-span-2')}>
      <dt className="text-[11px] font-medium tracking-[0.06em] text-ink-3 uppercase">{label}</dt>
      {/* break-words, not truncate: an email or an address that is cut off is
          information the family cannot act on. */}
      <dd className="mt-1 text-[14px] break-words text-ink">{value || '—'}</dd>
    </div>
  );
}

/* -------------------------------- contact -------------------------------- */

/**
 * The way out, on every page where something could not be found.
 *
 * A phone number is the honest escape hatch: a code that will not work is a
 * problem only a person can solve, and a dead-end error page is where a family
 * gives up on enrolling.
 */
export function ContactCard({
  contact,
  title = 'The way out',
  lead,
}: {
  contact: { office?: string | null; phone?: string | null; email?: string | null; hours?: string | null };
  title?: string;
  lead?: string;
}) {
  const office = contact.office?.trim() || "Registrar's Office";
  return (
    <Card>
      <CardHeader
        title={title}
        sub={lead ?? 'If anything here does not look right, talk to a person.'}
      />
      <div className="space-y-3 px-5 pb-5">
        {contact.phone && (
          <p className="flex items-start gap-2.5 text-[14px] text-ink">
            <Icon name="phone" className="mt-0.5 h-4 w-4 shrink-0 text-ink-3" />
            <span className="min-w-0">
              <a href={`tel:${contact.phone.replace(/\s+/g, '')}`} className="font-medium">
                {contact.phone}
              </a>
              <span className="block text-[12px] text-ink-3">{office}</span>
            </span>
          </p>
        )}
        {contact.email && (
          <p className="flex items-start gap-2.5 text-[14px] text-ink">
            <Icon name="mail" className="mt-0.5 h-4 w-4 shrink-0 text-ink-3" />
            <a href={`mailto:${contact.email}`} className="min-w-0 font-medium break-all">
              {contact.email}
            </a>
          </p>
        )}
        {contact.hours && (
          <p className="flex items-start gap-2.5 text-[14px] text-ink-2">
            <Icon name="clock" className="mt-0.5 h-4 w-4 shrink-0 text-ink-3" />
            <span className="min-w-0">{contact.hours}</span>
          </p>
        )}
        {!contact.phone && !contact.email && (
          <p className="text-[14px] leading-relaxed text-ink-2">
            Please call or visit the {office} during school hours — they can look this up for you.
          </p>
        )}
      </div>
    </Card>
  );
}

/* --------------------------------- misc ---------------------------------- */

export function InfoLine({
  icon = 'infoCircle',
  children,
}: {
  icon?: IconName;
  children: ReactNode;
}) {
  return (
    <p className="flex items-start gap-2.5 text-[13px] leading-relaxed text-ink-2">
      <Icon name={icon} className="mt-0.5 h-4 w-4 shrink-0 text-ink-3" />
      <span className="min-w-0">{children}</span>
    </p>
  );
}

export function StatusBadge({
  tone,
  children,
}: {
  tone?: 'gray' | 'green' | 'amber' | 'blue';
  children: ReactNode;
}) {
  return <Badge tone={tone ?? 'gray'}>{children}</Badge>;
}

export { Notice };
