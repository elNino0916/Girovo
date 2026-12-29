'use client';

// The rows of the settings page (./Settings.tsx), and the two the Sitzung
// panel's list of banks shares with it (components/shell/ProfileMenu.tsx).
//
// The pages are Material 3 Expressive's grouped list, as Android's own settings
// draw it: each group's rows stand together on a tonal ground of their own
// ([data-settings-group], app/material.css) — 2px apart, the group's outer
// corners round, the inner ones nearly square. Every row has the one shape:
// a glyph, the name, what it is or what it is set to, and at its end its
// control — a switch, the current value, or the chevron of a row that opens
// something. A row that opens something is pressed whole; what an action
// does in full is said by the dialog it opens, right before it is done.

import { createContext, createElement, useContext, useId } from 'react';
import type { ReactNode } from 'react';
import type { SettingsTarget } from '@/lib/app-types';
import { ChevronIcon, ExternalIcon } from '../icons';
import { Menu, MenuItemRadio, Switch, cx } from '../ui';

/**
 * The level of a group's subheader: under the page's name on the desktop's
 * sheet (an h2), or right under the top app bar's on a phone (the h1).
 */
export const GroupHeading = createContext<'h2' | 'h3'>('h3');

/**
 * A group of rows on a page: under its subheader where the page has several
 * kinds of thing (Anmeldung, Dieses Gerät), and an optional note under it.
 */
export function SettingsGroup({
  title, setting, note, children,
}: { title?: string; setting?: SettingsTarget; note?: ReactNode; children: ReactNode }) {
  const id = useId();
  const level = useContext(GroupHeading);
  return (
    <section aria-labelledby={title ? id : undefined} data-setting={setting}>
      {title && createElement(level, { id, className: 'px-4 pb-2 text-[14px] leading-5 font-medium tracking-[0.1px] text-accent' }, title)}
      <div data-settings-group>{children}</div>
      {note && <p className="px-4 pt-2 text-[14px] leading-5 text-ink-2">{note}</p>}
    </section>
  );
}

/**
 * One page of Einstellungen in their list (a phone; the desktop's sidebar
 * lists them itself): its glyph on a disc in the primary container, its name,
 * and what is on it or how it is set. Pressed whole, it opens the page.
 */
export function PageItem({ page, icon, title, summary, alert, onClick }: {
  /** Which page: the iPhone gives each its tile's colour (app/ios-controls.css). */
  page: string; icon: ReactNode; title: ReactNode; summary?: ReactNode; alert?: boolean; onClick: () => void;
}) {
  return (
    <button type="button" data-item data-pressable onClick={onClick} className={cx(ITEM, 'min-h-[72px]')}>
      <span
        aria-hidden
        data-page-tile={page}
        className="relative grid size-10 shrink-0 place-items-center rounded-full bg-[var(--md-primary-container)] text-[var(--md-on-primary-container)] [&>svg]:size-[22px]"
      >
        {icon}
        {/* Something on the page needs a look (the saved data cannot be read). */}
        {alert && <span className="absolute -top-0.5 -right-0.5 size-3 rounded-full bg-red ring-2 ring-[var(--md-surface-container)]" />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[16px] leading-6 font-medium text-ink">{title}</span>
        {summary && <span className={cx('line-clamp-2 block text-[14px] leading-5', alert ? 'text-red' : 'text-ink-2')}>{summary}</span>}
      </span>
    </button>
  );
}

type ItemProps = {
  /** The row's glyph, drawn at 22px in the secondary ink. */
  icon?: ReactNode;
  title: ReactNode;
  /** What the setting is, or what it is set to: a line or two. */
  summary?: ReactNode;
  /** At the row's end: a value, a tag. A row that opens something gets its chevron by itself. */
  trailing?: ReactNode;
  /** A wide control or a state under the text (a segmented choice on a phone, a download's progress). */
  below?: ReactNode;
  setting?: SettingsTarget;
  /** The title in Soll Red: something here needs a look (the saved data cannot be read). */
  alert?: boolean;
  /** The on-device AI's rows (Gemini Nano, Frag deine Umsätze' switch): on the AI wash, as Android marks its AI features. */
  tone?: 'ai';
  /** Not usable yet: the whole row at Material's 38%, its glyph, name and line alike. */
  disabled?: boolean;
};

/** A disabled row's content: Material's 38%, the same for every part of it. */
const DIM = 'opacity-[.38]';

const ITEM = 'flex min-h-14 w-full items-center gap-4 px-4 py-3 text-left';

function Glyph({ children, dim }: { children: ReactNode; dim?: boolean }) {
  // The glyphs are Material Symbols (components/icons.tsx), sized by their font: 22px whatever size they were given.
  return <span aria-hidden className={cx('grid size-6 shrink-0 place-items-center self-center text-ink-2 [&>svg]:size-[22px] [&_.ms-icon]:text-[22px]!', dim && DIM)}>{children}</span>;
}

function Text({ title, titleId, summary, summaryId, below, alert, dim }: {
  title: ReactNode; titleId?: string; summary?: ReactNode; summaryId?: string; below?: ReactNode; alert?: boolean; dim?: boolean;
}) {
  return (
    <span className={cx('min-w-0 flex-1', dim && DIM)}>
      <span id={titleId} className={cx('block text-[16px] leading-6', alert ? 'text-red' : 'text-ink')}>{title}</span>
      {summary && <span id={summaryId} className="block text-[14px] leading-5 text-ink-2">{summary}</span>}
      {below}
    </span>
  );
}

/** A row that states something and offers nothing to press (the phone's integrity, the version). */
export function SettingItem({ icon, title, summary, trailing, below, setting, alert, tone, disabled }: ItemProps) {
  return (
    <div data-item data-setting={setting} data-tone={tone} aria-disabled={disabled || undefined} className={ITEM}>
      {icon && <Glyph dim={disabled}>{icon}</Glyph>}
      <Text title={title} summary={summary} below={below} alert={alert} dim={disabled} />
      {trailing && <span className={cx('shrink-0', disabled && DIM)}>{trailing}</span>}
    </div>
  );
}

/** A row pressed whole: it opens its dialog (or a page), and says so with its chevron. */
export function ActionItem({
  icon, title, summary, trailing, below, setting, alert, tone, onClick, action, haspopup = 'dialog',
}: ItemProps & {
  onClick: () => void;
  /** What a press does, for a screen reader, where the title names a state ("Gerät gemerkt" → "Vergessen …"). */
  action?: string;
  haspopup?: 'dialog' | false;
}) {
  return (
    <button
      type="button"
      data-item
      data-pressable
      data-setting={setting}
      data-tone={tone}
      aria-haspopup={haspopup || undefined}
      onClick={onClick}
      className={ITEM}
    >
      {icon && <Glyph>{icon}</Glyph>}
      <Text
        title={action ? <>{title}<span className="sr-only">{`: ${action}`}</span></> : title}
        summary={summary}
        below={below}
        alert={alert}
      />
      {trailing && <span className="shrink-0">{trailing}</span>}
      <ChevronIcon dir="right" size={18} className="-mr-1 shrink-0 text-ink-2" />
    </button>
  );
}

/** A page outside the app, opened in the browser (src-tauri/src/shell.rs sends it there). */
export function LinkItem({ icon, title, summary, href, opensExternally }: {
  icon?: ReactNode; title: ReactNode; summary?: ReactNode; href: string; opensExternally: string;
}) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" data-item data-pressable className={ITEM}>
      {icon && <Glyph>{icon}</Glyph>}
      <Text title={<>{title}<span className="sr-only">{` ${opensExternally}`}</span></>} summary={summary} />
      <ExternalIcon size={16} className="shrink-0 text-ink-2" />
    </a>
  );
}

/**
 * A setting that is on or off. The whole row is the switch's label, so a
 * press anywhere on it turns it; the summary is the switch's description.
 */
export function SwitchItem({
  icon, title, summary, below, setting, tone, checked, onChange, disabled,
}: ItemProps & { checked: boolean; onChange: (next: boolean) => void; disabled?: boolean }) {
  const id = useId();
  const switchId = `sw${id}`;
  const summaryId = summary ? `${switchId}-sum` : undefined;
  return (
    <div data-item data-pressable={disabled ? undefined : ''} data-setting={setting} data-tone={tone} className={cx(ITEM, 'relative')}>
      {icon && <Glyph dim={disabled}>{icon}</Glyph>}
      {/* Disabled, name and line dim together (the switch dims itself): never a grey name over a bright line. */}
      <span className={cx('min-w-0 flex-1', disabled && DIM)}>
        {/* Its ::after covers the row: the label's press is the row's. */}
        <label
          htmlFor={switchId}
          className={cx(
            'block text-[16px] leading-6 text-ink after:absolute after:inset-0 after:content-[""]',
            disabled ? 'cursor-not-allowed' : 'cursor-pointer',
          )}
        >
          {title}
        </label>
        {summary && <span id={summaryId} className="block text-[14px] leading-5 text-ink-2">{summary}</span>}
        {below && <span className="relative z-10 block">{below}</span>}
      </span>
      <Switch
        id={switchId}
        checked={checked}
        onChange={onChange}
        disabled={disabled}
        describedBy={summaryId}
        className="relative z-10"
      />
    </div>
  );
}

/**
 * A page's main switch, as Android heads a feature's page with it: one wide
 * pill above the page's groups that turns the whole feature on or off (Girovo
 * AI, Girovo API). On, it stands on Girovo AI's violet container (`tone`
 * 'api': Girovo API's, the primary container, Girovo's blue); off, on the
 * highest container; disabled, its name at 38%. The whole pill is the switch's label.
 * What is under it (why it cannot turn on, what stays private) is its
 * description, by `describedBy`.
 */
export function MainSwitch({
  title, checked, onChange, disabled, describedBy, setting, tone = 'ai',
}: {
  title: ReactNode; checked: boolean; onChange: (next: boolean) => void; disabled?: boolean; describedBy?: string; setting?: SettingsTarget;
  tone?: 'ai' | 'api';
}) {
  const id = useId();
  const switchId = `main${id}`;
  return (
    <div
      data-main-switch
      data-tone={tone}
      data-on={checked || undefined}
      data-disabled={disabled || undefined}
      data-setting={setting}
      className={cx(
        'relative flex min-h-[72px] items-center gap-4 rounded-full py-3 pr-4 pl-6 transition-colors',
        !checked ? 'bg-[var(--md-surface-container-highest)] text-ink'
          : tone === 'api' ? 'bg-[var(--md-primary-container)] text-[var(--md-on-primary-container)]'
            : 'bg-[var(--ai-container)] text-[var(--ai-on-container)]',
        !disabled && 'cursor-pointer',
      )}
    >
      <label
        htmlFor={switchId}
        className={cx(
          'min-w-0 flex-1 text-[18px] leading-6 font-medium after:absolute after:inset-0 after:rounded-full after:content-[""]',
          disabled ? `cursor-not-allowed ${DIM}` : 'cursor-pointer',
        )}
      >
        {title}
      </label>
      <Switch id={switchId} checked={checked} onChange={onChange} disabled={disabled} describedBy={describedBy} className="relative z-10" />
    </div>
  );
}

/**
 * One of a few values: the row names the setting and says its value at its
 * end; a press opens Material's menu of the choices, the chosen one checked.
 */
export function ChoiceItem<T extends string | number>({
  icon, title, summary, setting, value, choices, onChange,
}: Omit<ItemProps, 'trailing' | 'below'> & {
  value: T;
  choices: Array<{ value: T; label: string }>;
  onChange: (next: T) => void;
}) {
  const current = choices.find((c) => c.value === value);
  return (
    <Menu
      placement="bottom-end"
      minWidth={160}
      trigger={(props) => (
        <button type="button" data-item data-pressable data-setting={setting} {...props} className={ITEM}>
          {icon && <Glyph>{icon}</Glyph>}
          <Text title={title} summary={summary} />
          <span className="flex shrink-0 items-center gap-1.5 text-[14px] leading-snug text-ink-2">
            {current?.label}
            <ChevronIcon size={16} />
          </span>
        </button>
      )}
    >
      {choices.map((c) => (
        <MenuItemRadio key={c.value} checked={c.value === value} onSelect={() => onChange(c.value)}>
          {c.label}
        </MenuItemRadio>
      ))}
    </Menu>
  );
}

/**
 * A choice of two or three shown at once (Sprache, Darstellung): Material's
 * connected buttons at the row's end — under its name on a phone, where both
 * would not fit one line.
 */
export function SegmentedItem({
  icon, title, summary, setting, wide, disabled, children,
}: Omit<ItemProps, 'trailing' | 'below'> & { wide?: boolean; disabled?: boolean; children: ReactNode }) {
  // Disabled, glyph, name and line dim together as a switch row's do; the caller disables the buttons.
  return (
    <div data-item data-setting={setting} className={cx(ITEM, 'flex-wrap gap-y-3')}>
      {icon && <Glyph dim={disabled}>{icon}</Glyph>}
      <Text title={title} summary={summary} dim={disabled} />
      {/* Under the name (on the text's edge) once the row is too narrow for both. */}
      <span
        className={cx(
          'shrink-0',
          wide ? 'max-sm:ml-10 max-sm:basis-full' : 'max-[359.98px]:ml-10 max-[359.98px]:basis-full',
        )}
      >
        {children}
      </span>
    </div>
  );
}

/** A row that opens something: Updates, Tastenkürzel (the Sitzung panel's way to Einstellungen too). */
export const ROW = '-mx-1.5 min-h-12 items-center gap-3 rounded-[8px] px-3 text-left text-[14px] text-ink hover:bg-inset';

/** A fact about this machine with its one action: a bank of the view, in the Sitzung panel. */
export function MachineRow({
  icon, title, hint, action, setting,
}: { icon: ReactNode; title: string; hint: string; action?: ReactNode; setting?: SettingsTarget }) {
  return (
    <div data-setting={setting} className="mt-3 flex items-center gap-3">
      {icon}
      <div className="min-w-0 flex-1">
        <p className="text-[14px] leading-snug font-semibold text-ink">{title}</p>
        <p className="mt-0.5 text-[13px] leading-snug text-ink-3">{hint}</p>
      </div>
      {action}
    </div>
  );
}
