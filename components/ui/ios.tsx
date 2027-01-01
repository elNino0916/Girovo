'use client';

// The iPhone's controls
//
// On the iPhone (IS_IOS) the primitives draw themselves from here instead of
// from Material's web components: iOS's button, segmented control, text
// field, switch, check mark and activity indicator, as plain HTML elements
// styled in app/ios-controls.css. Their props are the primitives' own, so no
// caller knows which of the two it got. Text fields and selects are native
// ones: the keyboard, the loupe, autofill and the menu a select opens are
// iOS's.

import type { ComponentProps, CSSProperties, KeyboardEvent as ReactKeyboardEvent, ReactNode, Ref } from 'react';
import { useLayoutEffect, useRef } from 'react';
import { haptic } from '../android/haptics';
import { ChevronIcon } from '../icons';
import type { ButtonProps, IconButtonProps } from './button';
import { cx } from './shared';

type Native<T extends keyof React.JSX.IntrinsicElements> = ComponentProps<T>;

// ---------------------------------------------------------------------------
// Waiting
// ---------------------------------------------------------------------------

/** iOS's activity indicator: eight spokes, the darkest one running round. */
export function IosSpinner({ size = 15, className }: { size?: number; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" data-spinner className={cx('ios-spinner shrink-0', className)}>
      {Array.from({ length: 8 }, (_, i) => (
        <rect key={i} x="10.7" y="1.6" width="2.6" height="6.4" rx="1.3" fill="currentColor" opacity={0.2 + (0.8 * i) / 7} transform={`rotate(${i * 45} 12 12)`} />
      ))}
    </svg>
  );
}

export function IosProgress({ value, label, valueText, className }: { value: number; label: string; valueText?: string; className?: string }) {
  const at = Math.max(0, Math.min(100, value));
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(at)}
      aria-valuetext={valueText}
      className={cx('ios-progress', className)}
    >
      <span style={{ width: `${at}%` }} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Pressed
// ---------------------------------------------------------------------------

export function IosButton({
  variant = 'secondary', size = 'md', block, busy, iconLeft, iconRight, className, children, disabled, type = 'button', ref, onClick, ...rest
}: ButtonProps) {
  const lead = busy ? <IosSpinner size={size === 'lg' ? 20 : 17} /> : iconLeft;
  return (
    <button
      {...rest}
      ref={ref as Ref<HTMLButtonElement>}
      onClick={onClick as unknown as Native<'button'>['onClick']}
      type={type}
      disabled={!!(disabled || busy)}
      aria-busy={busy || undefined}
      data-variant={variant}
      data-size={size}
      className={cx('ios-btn', block && 'w-full', className)}
    >
      {lead && <span className="ios-btn-icon">{lead}</span>}
      <span className="ios-btn-label">{children}</span>
      {iconRight && <span className="ios-btn-icon">{iconRight}</span>}
    </button>
  );
}

export function IosIconButton({
  className, tone = 'page', size = 'sm', type = 'button', title, children, ref, onClick, ...rest
}: IconButtonProps) {
  return (
    <button
      {...rest}
      ref={ref as Ref<HTMLButtonElement>}
      onClick={onClick as unknown as Native<'button'>['onClick']}
      type={type}
      data-icon-button={size}
      data-tone={tone}
      title={title ?? rest['aria-label']}
      className={cx('ios-icon-btn', className)}
    >
      {children}
    </button>
  );
}

/** A filter: a capsule, filled in the accent while it is on. */
export function IosChip({
  selected = false, icon, trailing, className, children, onClick, ref, ...rest
}: Omit<Native<'button'>, 'ref' | 'onClick'> & {
  ref?: Ref<HTMLElement>;
  onClick?: (e: MouseEvent) => void;
  selected?: boolean;
  icon?: ReactNode;
  trailing?: ReactNode;
}) {
  return (
    <button
      {...rest}
      ref={ref as Ref<HTMLButtonElement>}
      type="button"
      data-chip
      data-selected={selected || undefined}
      onClick={(e) => {
        haptic('select');
        (onClick as unknown as Native<'button'>['onClick'])?.(e);
      }}
      className={cx('ios-chip', className)}
    >
      {icon && <span className="ios-btn-icon">{icon}</span>}
      <span className="ios-btn-label">{children}</span>
      {trailing}
    </button>
  );
}

/**
 * The raised part of a row of choices, as an element of its own that slides
 * from one choice to the next: put `thumb` first in the row. It is where the
 * chosen button is, measured; a row that only changes its size moves it at once.
 */
export function useThumb(chosen: string) {
  const ref = useRef<HTMLSpanElement>(null);
  const placed = useRef(false);
  useLayoutEffect(() => {
    const el = ref.current;
    const row = el?.parentElement;
    if (!el || !row) return;
    const place = (slide: boolean) => {
      const at = row.querySelector<HTMLElement>(':scope > :is([aria-checked="true"], [aria-selected="true"])');
      el.hidden = !at;
      if (!at) return;
      if (!slide) el.style.transition = 'none';
      el.style.translate = `${at.offsetLeft}px ${at.offsetTop}px`;
      el.style.width = `${at.offsetWidth}px`;
      el.style.height = `${at.offsetHeight}px`;
      if (slide) return;
      void el.offsetWidth;
      el.style.transition = '';
    };
    place(placed.current);
    placed.current = true;
    // It reports once as it starts watching, which is no change of size.
    let seen = `${row.offsetWidth} ${row.offsetHeight}`;
    const ro = new ResizeObserver(() => {
      const size = `${row.offsetWidth} ${row.offsetHeight}`;
      if (size === seen) return;
      seen = size;
      place(false);
    });
    ro.observe(row);
    return () => ro.disconnect();
  }, [chosen]);
  return <span ref={ref} aria-hidden className="ios-thumb" />;
}

/** iOS's segmented control: one track, the choice raised out of it. */
export function IosSegmented<T extends string>({
  options, value, onChange, size = 'md', block, className, 'aria-label': ariaLabel,
}: {
  options: { value: T; label: ReactNode; icon?: ReactNode; disabled?: boolean }[];
  value: T;
  onChange: (v: T) => void;
  size?: 'sm' | 'md';
  block?: boolean;
  className?: string;
  'aria-label': string;
}) {
  const refs = useRef<Array<HTMLButtonElement | null>>([]);
  const thumb = useThumb(value);
  const at = options.findIndex((o) => o.value === value);
  const pick = (v: T) => {
    if (v === value) return;
    haptic('select');
    onChange(v);
  };
  const onKeyDown = (e: ReactKeyboardEvent) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    for (let i = 1; i <= options.length; i++) {
      const n = (at + step * i + options.length * i) % options.length;
      if (options[n].disabled) continue;
      pick(options[n].value);
      refs.current[n]?.focus();
      return;
    }
  };
  return (
    <div role="radiogroup" aria-label={ariaLabel} data-size={size} onKeyDown={onKeyDown} className={cx('ios-segmented', block && 'w-full', className)}>
      {thumb}
      {options.map((o, i) => (
        <button
          key={o.value}
          ref={(el) => { refs.current[i] = el; }}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          tabIndex={o.value === value || (at < 0 && i === 0) ? 0 : -1}
          disabled={o.disabled}
          onClick={() => pick(o.value)}
        >
          {o.icon && <span className="ios-btn-icon">{o.icon}</span>}
          <span className="ios-btn-label">{o.label}</span>
        </button>
      ))}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Switched
// ---------------------------------------------------------------------------

export function IosSwitch({ onChange, className, ...rest }: Omit<Native<'input'>, 'onChange' | 'type'> & { onChange: (next: boolean) => void }) {
  return (
    <input
      {...rest}
      type="checkbox"
      role="switch"
      className={cx('ios-switch shrink-0', className)}
      onChange={(e) => {
        haptic('threshold');
        onChange(e.currentTarget.checked);
      }}
    />
  );
}

/** iOS's mark in a list of choices: an empty circle, or a filled one with a check. */
export function IosCheck({ onChange, className, ...rest }: Omit<Native<'input'>, 'onChange' | 'type'> & { onChange?: (next: boolean) => void }) {
  return (
    <input
      {...rest}
      type="checkbox"
      className={cx('ios-check shrink-0', className)}
      onChange={(e) => {
        haptic('select');
        onChange?.(e.currentTarget.checked);
      }}
    />
  );
}

// ---------------------------------------------------------------------------
// Typed
// ---------------------------------------------------------------------------

/**
 * A form's field: its name above it, always, never in the field where the
 * typing goes; the hint or what is wrong below it.
 */
export function IosField({
  id, label, note, error, required, trailing, labelHidden, className, children,
}: {
  id: string;
  label: ReactNode;
  /** The hint, or the error while there is one. */
  note?: { id: string; text: ReactNode };
  error?: boolean;
  required?: boolean;
  trailing?: ReactNode;
  labelHidden?: boolean;
  className: string;
  children: ReactNode;
}) {
  return (
    <div className={cx('ios-field', className)}>
      <div className={cx('ios-field-label', labelHidden && !trailing && 'sr-only')}>
        <label htmlFor={id} className={cx(labelHidden && 'sr-only')}>
          {label}
          {required && <span aria-hidden className="ml-0.5 text-ink-3">*</span>}
        </label>
        {trailing}
      </div>
      {children}
      {note && <p id={note.id} role={error ? 'alert' : undefined} data-error={error || undefined} className="ios-field-note">{note.text}</p>}
    </div>
  );
}

/** What a field is typed into: one filled, rounded box round the control, its prefix and its suffix. */
export function IosBox({
  leading, trailing, invalid, dense, className, children,
}: { leading?: ReactNode; trailing?: ReactNode; invalid?: boolean; dense?: boolean; className?: string; children: ReactNode }) {
  return (
    <span className={cx('ios-box', className ?? 'w-full')} data-invalid={invalid || undefined} data-dense={dense || undefined}>
      {leading && <span aria-hidden className="ios-box-side">{leading}</span>}
      {children}
      {trailing && <span className="ios-box-side" data-end>{trailing}</span>}
    </span>
  );
}

/** The native select: iOS opens its own menu for it. */
export function IosSelect({ boxClassName, invalid, dense, className, children, ref, ...rest }: Omit<Native<'select'>, 'ref'> & {
  ref?: Ref<HTMLElement>;
  boxClassName?: string;
  invalid?: boolean;
  dense?: boolean;
}) {
  return (
    <IosBox invalid={invalid} dense={dense} className={boxClassName}>
      <select {...rest} ref={ref as Ref<HTMLSelectElement>} className={className}>{children}</select>
      <span aria-hidden className="ios-box-side ios-select-mark" data-end style={{ pointerEvents: 'none' } as CSSProperties}>
        <ChevronIcon size={14} dir="up" />
        <ChevronIcon size={14} />
      </span>
    </IosBox>
  );
}
