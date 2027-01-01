// The app's icons: Material Symbols Rounded (`ms`, the symbol's name), in
// currentColor so an icon always takes the colour of the text it stands
// beside. Android's own icon family, the phone's first and every platform's
// since the desktop followed it (2026-10-24); self-hosted as a subset of the
// glyphs named here (public/fonts/material-symbols-rounded.woff2,
// app/material.css). `filled` sets its fill axis — the current place in the
// navigation, as Android draws it. A glyph that is a picture (Girovo's AI mark,
// an avatar) has no symbol and stays drawn. Every icon still carries its line
// drawing (a 24-unit grid, a 1.8 stroke, round caps and joins): what `Icon`
// draws without a symbol.
//
// Every icon is decorative (aria-hidden): meaning is carried by the visible
// label or the aria-label of the control that holds it, never by the glyph
// alone. No emoji anywhere in the interface — they render differently on every
// machine and cannot be coloured to the theme.

import { useId } from 'react';
import type { ReactNode, SVGProps } from 'react';
import type { AvatarId } from '@/lib/avatars';
import type { BuiltinCategoryId, CategoryId } from '@/lib/categories';
import { BIOMETRY } from '@/lib/i18n/messages/ios';
import { IS_IOS } from '@/lib/platform';

export type IconProps = Omit<SVGProps<SVGSVGElement>, 'children'> & {
  /** Rendered width and height in px. */
  size?: number | string;
  /** The Material Symbol drawn filled (the navigation's current place). */
  filled?: boolean;
};

const join = (...parts: Array<string | false | null | undefined>) => parts.filter(Boolean).join(' ');

export function Icon({
  size = 18, strokeWidth = 1.8, className, children, ms, filled, ...rest
}: IconProps & { children: ReactNode; ms?: string }) {
  if (ms) {
    // What the page keys on (`data-glyph`, `data-open`) rides along; the drawing's own attributes do not.
    const data = Object.fromEntries(Object.entries(rest).filter(([k]) => k.startsWith('data-')));
    return (
      <span
        {...data}
        aria-hidden="true"
        data-filled={filled || undefined}
        // iOS draws its own symbol for it (ios/App/Girovo/Symbols.swift).
        data-ms={IS_IOS ? ms : undefined}
        className={join('ms-icon shrink-0', className)}
        // The box is the glyph's own em (app/material.css), at any text size.
        style={{ fontSize: size, ...(rest.style as object) }}
      >
        {ms}
      </span>
    );
  }
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className={join('shrink-0', className)}
      {...rest}
    >
      {children}
    </svg>
  );
}

// ---------------------------------------------------------------------------
// The original set. Their default sizes are kept exactly, because screens not
// yet moved to the new layout size their rows around them.
// ---------------------------------------------------------------------------

const CHEVRON = {
  down: 'M6 9l6 6 6-6',
  up: 'M6 15l6-6 6 6',
  right: 'M9 6l6 6-6 6',
  left: 'M15 6l-6 6 6 6',
} as const;

const CHEVRON_MS = { down: 'expand_more', up: 'expand_less', right: 'chevron_right', left: 'chevron_left' } as const;

/** Points down by default; `.chev[data-open=false]` turns it to the right. */
export function ChevronIcon({ size = 14, dir = 'down', strokeWidth = 2.1, ...rest }: IconProps & { dir?: keyof typeof CHEVRON }) {
  return <Icon ms={CHEVRON_MS[dir]} size={size} strokeWidth={strokeWidth} {...rest}><path d={CHEVRON[dir]} /></Icon>;
}

export function CloseIcon({ size = 17, strokeWidth = 2, ...rest }: IconProps) {
  return <Icon ms="close" size={size} strokeWidth={strokeWidth} {...rest}><path d="M6 6l12 12M18 6L6 18" /></Icon>;
}

export function ShieldIcon({ size = 14, check = false, ...rest }: IconProps & { check?: boolean }) {
  return (
    <Icon ms={check ? 'verified_user' : 'shield'} size={size} {...rest}>
      <path d="M12 3l7 3v5.5c0 4.4-2.9 8.1-7 9.5-4.1-1.4-7-5.1-7-9.5V6l7-3z" />
      {check && <path d="M9 12l2.1 2.1L15.2 10" />}
    </Icon>
  );
}

/** Einstellungen: a cog round its hub. */
export function GearIcon({ size = 18, ...rest }: IconProps) {
  return (
    <Icon ms="settings" size={size} {...rest}>
      <path d="M10.05 4.97L10.58 2.51L13.42 2.51L13.95 4.97L15.59 5.65L17.71 4.28L19.72 6.29L18.35 8.41L19.03 10.05L21.49 10.58L21.49 13.42L19.03 13.95L18.35 15.59L19.72 17.71L17.71 19.72L15.59 18.35L13.95 19.03L13.42 21.49L10.58 21.49L10.05 19.03L8.41 18.35L6.29 19.72L4.28 17.71L5.65 15.59L4.97 13.95L2.51 13.42L2.51 10.58L4.97 10.05L5.65 8.41L4.28 6.29L6.29 4.28L8.41 5.65Z" />
      <circle cx="12" cy="12" r="3" />
    </Icon>
  );
}

/** A fingertip's ridges: fingerprint login (Android) — on an iPhone with Face ID, a face in its viewfinder. */
export function FingerprintIcon({ size = 18, ...rest }: IconProps) {
  if (IS_IOS && BIOMETRY === 'Face ID') {
    return (
      <Icon size={size} {...rest}>
        <path d="M8 3.5H6A2.5 2.5 0 0 0 3.5 6v2M16 3.5h2A2.5 2.5 0 0 1 20.5 6v2M8 20.5H6A2.5 2.5 0 0 1 3.5 18v-2M16 20.5h2a2.5 2.5 0 0 0 2.5-2.5v-2" />
        <path d="M8.5 9v1.5M15.5 9v1.5M12.2 9v3.6h-1M9 15.3a4.4 4.4 0 0 0 6 0" />
      </Icon>
    );
  }
  return (
    <Icon ms="fingerprint" size={size} {...rest}>
      <path d="M3.5 9.5a9 9 0 0 1 17 0" />
      <path d="M5.2 16c.4-1.1.6-2.3.6-3.5a6.2 6.2 0 0 1 12.4 0c0 2.6-.4 5.1-1.2 7.4" />
      <path d="M8.2 19.4c.6-1.9.9-4.1.9-6.9a2.9 2.9 0 0 1 5.8 0c0 1.4-.1 2.8-.3 4" />
      <path d="M12 12.5c0 3.4-.5 6.2-1.6 8.5" />
    </Icon>
  );
}

export function SearchIcon({ size = 16, ...rest }: IconProps) {
  return <Icon ms="search" size={size} {...rest}><circle cx="11" cy="11" r="6.5" /><path d="M20 20l-4.3-4.3" /></Icon>;
}

/** A forward chevron (the old "arrow" — a disclosure into a list row). */
export function ArrowRightIcon({ size = 18, ...rest }: IconProps) {
  return <Icon ms="chevron_right" size={size} {...rest}><path d={CHEVRON.right} /></Icon>;
}

export function ClockIcon({ size = 17, ...rest }: IconProps) {
  return <Icon ms="schedule" size={size} {...rest}><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></Icon>;
}

export function RefreshIcon({ size = 15, ...rest }: IconProps) {
  return <Icon ms="refresh" size={size} {...rest}><path d="M20 12a8 8 0 1 1-2.3-5.6M20 4v4h-4" /></Icon>;
}

export function PowerIcon({ size = 15, ...rest }: IconProps) {
  return <Icon ms="power_settings_new" size={size} {...rest}><path d="M12 3v8" /><path d="M7.5 6.3a7.5 7.5 0 1 0 9 0" /></Icon>;
}

export function UserIcon({ size = 15, ...rest }: IconProps) {
  return (
    <Icon ms="person" size={size} {...rest}>
      <circle cx="12" cy="8.5" r="3.8" />
      <path d="M4.8 20c.7-3.7 3.7-5.8 7.2-5.8s6.5 2.1 7.2 5.8" />
    </Icon>
  );
}

// ---------------------------------------------------------------------------
// Interface
// ---------------------------------------------------------------------------

export function BellIcon(p: IconProps) {
  return (
    <Icon ms="notifications" {...p}>
      <path d="M18 16v-5a6 6 0 0 0-12 0v5l-1.5 2.5h15L18 16z" />
      <path d="M10 21a2.2 2.2 0 0 0 4 0" />
    </Icon>
  );
}

export function EyeIcon(p: IconProps) {
  return (
    <Icon ms="visibility" {...p}>
      <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z" />
      <circle cx="12" cy="12" r="2.8" />
    </Icon>
  );
}

export function EyeOffIcon(p: IconProps) {
  return (
    <Icon ms="visibility_off" {...p}>
      <path d="M3.5 3.5l17 17" />
      <path d="M10.4 5.7c.5-.1 1-.2 1.6-.2 6 0 9.5 6.5 9.5 6.5a17 17 0 0 1-2.7 3.6" />
      <path d="M6.6 7.4C4 9.2 2.5 12 2.5 12S6 18.5 12 18.5c1.6 0 3-.4 4.3-1.1" />
      <path d="M10 10.1a2.8 2.8 0 0 0 3.9 3.9" />
    </Icon>
  );
}

export function DownloadIcon(p: IconProps) {
  return <Icon ms="download" {...p}><path d="M12 4v11M7 10.5l5 5 5-5M5 19.5h14" /></Icon>;
}

/** A box of kept things: a backup of what this machine keeps. */
export function ArchiveIcon(p: IconProps) {
  return (
    <Icon ms="archive" {...p}>
      <rect x="3" y="4" width="18" height="4.5" rx="1.2" />
      <path d="M4.8 8.5V18a2 2 0 0 0 2 2h10.4a2 2 0 0 0 2-2V8.5M10 12.5h4" />
    </Icon>
  );
}

export function UploadIcon(p: IconProps) {
  return <Icon ms="upload" {...p}><path d="M12 15.5V4.5M7 9l5-5 5 5M5 19.5h14" /></Icon>;
}

export function QrIcon(p: IconProps) {
  return (
    <Icon ms="qr_code_2" {...p}>
      <rect x="3.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="1.5" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1.5" />
      <path d="M13.5 13.5h3v3M20.5 13.5v.01M13.5 20.5h.01M17 20.5h3.5V17" />
    </Icon>
  );
}

export function CopyIcon(p: IconProps) {
  return (
    <Icon ms="content_copy" {...p}>
      <rect x="8.5" y="8.5" width="12" height="12" rx="2" />
      <path d="M15.5 8.5V5.5a2 2 0 0 0-2-2h-8a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h3" />
    </Icon>
  );
}

export function CheckIcon(p: IconProps) {
  return <Icon ms="check" {...p}><path d="M5 12.5l4.5 4.5L19 7.5" /></Icon>;
}

/** Two opposing arrows — money moving from one place to another. */
/** Handing something to another app (Android's share sheet). */
export function ShareIcon(p: IconProps) {
  return (
    <Icon ms="share" {...p}>
      <circle cx="18" cy="5.5" r="2.5" />
      <circle cx="6" cy="12" r="2.5" />
      <circle cx="18" cy="18.5" r="2.5" />
      <path d="M8.2 10.8l7.6-4.1M8.2 13.2l7.6 4.1" />
    </Icon>
  );
}

/** A viewfinder: reading a code with the camera (Android's "GiroCode scannen"). */
export function ScanIcon(p: IconProps) {
  return <Icon ms="qr_code_scanner" {...p}><path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M7.5 12h9" /></Icon>;
}

export function TransferIcon(p: IconProps) {
  return <Icon ms="swap_horiz" {...p}><path d="M4 8h14M14.5 4.5L18 8l-3.5 3.5M20 16H6M9.5 12.5L6 16l3.5 3.5" /></Icon>;
}

/** "Konten anordnen": two arrows, up and down. */
export function SwapVertIcon(p: IconProps) {
  return <Icon ms="swap_vert" {...p}><path d="M8 18V5M4.5 8.5L8 5l3.5 3.5M16 6v13M12.5 15.5L16 19l3.5-3.5" /></Icon>;
}

/** A row's handle for dragging it to another place. */
export function DragIcon(p: IconProps) {
  return (
    <Icon ms="drag_indicator" {...p}>
      <circle cx="9" cy="6" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="15" cy="6" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="9" cy="12" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="15" cy="12" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="9" cy="18" r="1.2" fill="currentColor" stroke="none" />
      <circle cx="15" cy="18" r="1.2" fill="currentColor" stroke="none" />
    </Icon>
  );
}

/** Echtzeit. */
export function BoltIcon(p: IconProps) {
  return <Icon ms="bolt" {...p}><path d="M13.5 2.5L5 13.5h6.5l-1 8 8.5-11h-6.5l1-8z" /></Icon>;
}

export function ChartIcon(p: IconProps) {
  return <Icon ms="bar_chart" {...p}><path d="M4 4v15.5a.5.5 0 0 0 .5.5H20M8.5 16v-4M13 16V8M17.5 16v-6" /></Icon>;
}

export function TrendUpIcon(p: IconProps) {
  return <Icon ms="trending_up" {...p}><path d="M3.5 17.5l5.5-5.5 4 4 7.5-7.5M15 8.5h5.5V14" /></Icon>;
}

export function RepeatIcon(p: IconProps) {
  return (
    <Icon ms="repeat" {...p}>
      <path d="M17 3.5l3 3-3 3M4 11.5v-1a4 4 0 0 1 4-4h12" />
      <path d="M7 20.5l-3-3 3-3M20 12.5v1a4 4 0 0 1-4 4H4" />
    </Icon>
  );
}

export function CalendarIcon(p: IconProps) {
  return (
    <Icon ms="calendar_today" {...p}>
      <rect x="3.5" y="5" width="17" height="15.5" rx="2" />
      <path d="M3.5 10h17M8 3v4M16 3v4" />
    </Icon>
  );
}

export function FilterIcon(p: IconProps) {
  return <Icon ms="filter_alt" {...p}><path d="M4 5h16l-6.2 7.4V19l-3.6-1.8v-4.8L4 5z" /></Icon>;
}

export function TagIcon(p: IconProps) {
  return (
    <Icon ms="sell" {...p}>
      <path d="M3.5 12.6V4.5a1 1 0 0 1 1-1h8.1a1 1 0 0 1 .7.3l7.4 7.4a1 1 0 0 1 0 1.4l-8.1 8.1a1 1 0 0 1-1.4 0l-7.4-7.4a1 1 0 0 1-.3-.7z" />
      <circle cx="8" cy="8" r="1.4" />
    </Icon>
  );
}

export function PencilIcon(p: IconProps) {
  return <Icon ms="edit" {...p}><path d="M15.5 4.5l4 4-11 11-5 1 1-5 11-11zM13.5 6.5l4 4" /></Icon>;
}

/** A note the user wrote on a booking: a sheet with a turned corner and two lines. */
export function NoteIcon(p: IconProps) {
  return (
    <Icon ms="edit_note" {...p}>
      <path d="M5.5 3.5h13a1 1 0 0 1 1 1v9.5l-6 6h-8a1 1 0 0 1-1-1v-14.5a1 1 0 0 1 1-1z" />
      <path d="M19.5 14h-5a1 1 0 0 0-1 1v5M8.5 8.5h7M8.5 12h4" />
    </Icon>
  );
}

export function KeyboardIcon(p: IconProps) {
  return (
    <Icon ms="keyboard" {...p}>
      <rect x="2.5" y="6" width="19" height="12" rx="2" />
      <path d="M6.5 10h.01M10 10h.01M14 10h.01M17.5 10h.01M8 14h8" />
    </Icon>
  );
}

export function InfoIcon(p: IconProps) {
  return <Icon ms="info" {...p}><circle cx="12" cy="12" r="9" /><path d="M12 11v5.5M12 7.6h.01" /></Icon>;
}

export function AlertTriangleIcon(p: IconProps) {
  return (
    <Icon ms="warning" {...p}>
      <path d="M10.3 4.2L2.8 17.5a2 2 0 0 0 1.7 3h15a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0z" />
      <path d="M12 9.5v4M12 17h.01" />
    </Icon>
  );
}

export function CheckCircleIcon(p: IconProps) {
  return <Icon ms="check_circle" {...p}><circle cx="12" cy="12" r="9" /><path d="M8 12.4l2.8 2.8L16 10" /></Icon>;
}

/** Something to look at, not an error: an exclamation mark in a circle. */
export function AlertCircleIcon(p: IconProps) {
  return <Icon ms="error" {...p}><circle cx="12" cy="12" r="9" /><path d="M12 7.5v5.5M12 16.5h.01" /></Icon>;
}

export function XCircleIcon(p: IconProps) {
  return <Icon ms="cancel" {...p}><circle cx="12" cy="12" r="9" /><path d="M9.2 9.2l5.6 5.6M14.8 9.2l-5.6 5.6" /></Icon>;
}

export function HelpIcon(p: IconProps) {
  return (
    <Icon ms="help" {...p}>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.6 9.4a2.5 2.5 0 0 1 4.9.7c0 1.7-2.5 2.2-2.5 3.7M12 17h.01" />
    </Icon>
  );
}

export function MailIcon(p: IconProps) {
  return <Icon ms="mail" {...p}><rect x="3" y="5" width="18" height="14" rx="2" /><path d="M3.5 6.5l8.5 6.5 8.5-6.5" /></Icon>;
}

export function MoreIcon(p: IconProps) {
  return (
    <Icon ms="more_horiz" {...p}>
      <circle cx="5.5" cy="12" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none" />
      <circle cx="18.5" cy="12" r="1.3" fill="currentColor" stroke="none" />
    </Icon>
  );
}

export function HomeIcon(p: IconProps) {
  return <Icon ms="home" {...p}><path d="M4 10.5L12 4l8 6.5V20a1 1 0 0 1-1 1h-4.5v-6h-5v6H5a1 1 0 0 1-1-1v-9.5z" /></Icon>;
}

export function WalletIcon(p: IconProps) {
  return (
    <Icon ms="account_balance_wallet" {...p}>
      <path d="M17.5 5H5.5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h14a1 1 0 0 0 1-1V9.5a1 1 0 0 0-1-1h-14a2 2 0 0 1-2-2" />
      <path d="M17.5 5v3.5" />
      <circle cx="16.5" cy="14.2" r="1.1" fill="currentColor" stroke="none" />
    </Icon>
  );
}

export function PiggyIcon(p: IconProps) {
  return (
    <Icon ms="savings" {...p}>
      <path d="M18.5 12.5a7 5.5 0 1 1-14 0 7 5.5 0 1 1 14 0z" />
      <path d="M18.5 11h1.2a.8.8 0 0 1 .8.8v1.5a.8.8 0 0 1-.8.8h-1.3M8.5 17.4v2.1M14.5 17.4v2.1M12.6 7.2L14 4.8l1.6 2.9M4.6 11.6C3.7 11.5 3 10.8 3 10M9.5 9.3h3" />
      <circle cx="16" cy="11.2" r=".9" fill="currentColor" stroke="none" />
    </Icon>
  );
}

export function CardIcon(p: IconProps) {
  return (
    <Icon ms="credit_card" {...p}>
      <rect x="2.5" y="5" width="19" height="14" rx="2.5" />
      <path d="M2.5 9.5h19M6 15h4" />
    </Icon>
  );
}

export function BuildingIcon(p: IconProps) {
  return (
    <Icon ms="apartment" {...p}>
      <path d="M4.5 20.5V5a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v15.5M14.5 9.5h4a1 1 0 0 1 1 1v10M3 20.5h18" />
      <path d="M8 8h3M8 11.5h3M8 15h3" />
    </Icon>
  );
}

/** A bank or a public institution: a pediment over columns. */
export function LandmarkIcon(p: IconProps) {
  return (
    <Icon ms="account_balance" {...p}>
      <path d="M3.5 9.2L12 4.5l8.5 4.7H3.5zM3 20.5h18M4.5 17.5h15" />
      <path d="M6.5 11.5v6M10 11.5v6M14 11.5v6M17.5 11.5v6" />
    </Icon>
  );
}

/** Two arrows apart: showing a picture large. */
export function ExpandIcon(p: IconProps) {
  return <Icon ms="open_in_full" {...p}><path d="M14 4h6v6M20 4l-7 7M10 20H4v-6M4 20l7-7" /></Icon>;
}

/** A camera: photographing a paper receipt (the document scanner). */
export function CameraIcon(p: IconProps) {
  return (
    <Icon ms="photo_camera" {...p}>
      <path d="M4 8.5h3.2L8.8 6h6.4l1.6 2.5H20a1 1 0 0 1 1 1V18a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9.5a1 1 0 0 1 1-1z" />
      <circle cx="12" cy="13.2" r="3.4" />
    </Icon>
  );
}

/** A page in a scanner's corners: reading an invoice's text ("Rechnung scannen"). */
export function DocScanIcon(p: IconProps) {
  return (
    <Icon ms="document_scanner" {...p}>
      <path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3" />
      <path d="M8.5 8.5h7M8.5 12h7M8.5 15.5h4.5" />
    </Icon>
  );
}

/** One amount going two ways: splitting a booking between people ("Aufteilen"). */
export function SplitIcon(p: IconProps) {
  return (
    <Icon ms="call_split" {...p}>
      <path d="M12 21v-7.5L6 7.5M6 12V7.5h4.5M12 13.5L18 7.5M18 12V7.5h-4.5" />
    </Icon>
  );
}

/** A flag at the end of the way: a Sparziel. */
/** A goal's flag, its cloth solid: drawn as an outline, at 18px it reads as an "F". */
export function FlagIcon(p: IconProps) {
  return (
    <Icon ms="flag" filled {...p}>
      <path d="M5.5 21.5V3.5" />
      <path d="M5.5 4.5h13l-3.25 4.5 3.25 4.5h-13z" fill="currentColor" />
    </Icon>
  );
}

export function PlusIcon(p: IconProps) {
  return <Icon ms="add" {...p}><path d="M12 5v14M5 12h14" /></Icon>;
}

export function MinusIcon(p: IconProps) {
  return <Icon ms="remove" {...p}><path d="M5 12h14" /></Icon>;
}

/** A document attached to something (a receipt on a booking). */
export function PaperclipIcon(p: IconProps) {
  return <Icon ms="attach_file" {...p}><path d="M20.5 11.5l-8.2 8.2a5 5 0 0 1-7.1-7.1l8.6-8.6a3.4 3.4 0 0 1 4.8 4.8l-8.6 8.6a1.7 1.7 0 0 1-2.4-2.4l7.9-7.9" /></Icon>;
}

/** Holds a moving graphic (the chipTAN flicker code). */
export function PauseIcon(p: IconProps) {
  return <Icon ms="pause" {...p}><path d="M9 5.5v13M15 5.5v13" /></Icon>;
}

/** Sets it moving again. */
export function ResumeIcon(p: IconProps) {
  return <Icon ms="play_arrow" {...p}><path d="M8 5.5v13l10.5-6.5L8 5.5z" /></Icon>;
}

export function BackIcon(p: IconProps) {
  // iOS points back with a chevron, Material with an arrow.
  return <Icon ms={IS_IOS ? 'chevron_left' : 'arrow_back'} {...p}><path d="M19.5 12h-15M10.5 6l-6 6 6 6" /></Icon>;
}

/** Zurücküberweisen — sending something back the way it came. */
export function UndoIcon(p: IconProps) {
  return <Icon ms="undo" {...p}><path d="M9 14L4.5 9.5 9 5M4.5 9.5H15a5 5 0 0 1 0 10h-3" /></Icon>;
}

export function SunIcon(p: IconProps) {
  return (
    <Icon ms="light_mode" {...p}>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2.5v2M12 19.5v2M4.6 4.6L6 6M18 18l1.4 1.4M2.5 12h2M19.5 12h2M4.6 19.4L6 18M18 6l1.4-1.4" />
    </Icon>
  );
}

export function MoonIcon(p: IconProps) {
  return <Icon ms="dark_mode" {...p}><path d="M20 14.5A8.5 8.5 0 1 1 9.5 4a7 7 0 0 0 10.5 10.5z" /></Icon>;
}

export function MonitorIcon(p: IconProps) {
  return <Icon ms="desktop_windows" {...p}><rect x="3" y="4" width="18" height="12.5" rx="2" /><path d="M8.5 20.5h7M12 16.5v4" /></Icon>;
}

/** Farbe: a painter's palette. */
export function PaletteIcon(p: IconProps) {
  return (
    <Icon ms="palette" {...p}>
      <path d="M12 3.5a8.5 8.5 0 0 0 0 17c1.2 0 1.9-.9 1.9-1.9 0-1.3-1-1.5-1-2.6 0-.9.7-1.6 1.7-1.6h2a3.9 3.9 0 0 0 3.9-3.9C20.5 6.6 16.7 3.5 12 3.5z" />
      <path d="M7.5 12h.01M9.5 8.2h.01M14.5 8.2h.01" />
    </Icon>
  );
}

/** The phone's wallpaper, as the source of the app's colours. */
export function WallpaperIcon(p: IconProps) {
  return <Icon ms="wallpaper" {...p}><rect x="4" y="4" width="16" height="16" rx="2" /><path d="M7 16.5l3.2-4 2.3 2.8 1.7-2 2.8 3.2" /></Icon>;
}

/** The interface language. */
export function GlobeIcon(p: IconProps) {
  return (
    <Icon ms="language" {...p}>
      <circle cx="12" cy="12" r="8.75" />
      <path d="M3.25 12h17.5M12 3.25c2.4 2.5 3.6 5.4 3.6 8.75s-1.2 6.25-3.6 8.75c-2.4-2.5-3.6-5.4-3.6-8.75S9.6 5.75 12 3.25z" />
    </Icon>
  );
}

export function LogoutIcon(p: IconProps) {
  return <Icon ms="logout" {...p}><path d="M9.5 20.5h-3a2 2 0 0 1-2-2v-13a2 2 0 0 1 2-2h3M15.5 16.5L20 12l-4.5-4.5M20 12H9.5" /></Icon>;
}

export function ImageIcon(p: IconProps) {
  return (
    <Icon ms="image" {...p}>
      <rect x="3.5" y="3.5" width="17" height="17" rx="2.5" />
      <circle cx="9" cy="9" r="1.6" />
      <path d="M20.5 15.5l-4.8-4.8L5 21" />
    </Icon>
  );
}

export function TrashIcon(p: IconProps) {
  return (
    <Icon ms="delete" {...p}>
      <path d="M4 6.5h16M9.5 6.5v-2a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v2" />
      <path d="M6 6.5l.9 12.6a1.6 1.6 0 0 0 1.6 1.4h7a1.6 1.6 0 0 0 1.6-1.4L18 6.5M10 11v5.5M14 11v5.5" />
    </Icon>
  );
}

/** Supporting Girovo (Über Girovo → GitHub Sponsors). Drawn: the font subset has no "favorite" glyph, so the symbol showed as its name. */
export function HeartIcon(p: IconProps) {
  return <Icon {...p}><path d="M20.4 5.6a4.9 4.9 0 0 0-6.9 0L12 7.1l-1.5-1.5a4.9 4.9 0 0 0-6.9 6.9l1.5 1.5L12 20.9l6.9-6.9 1.5-1.5a4.9 4.9 0 0 0 0-6.9z" /></Icon>;
}

export function StarIcon(p: IconProps) {
  return <Icon ms="star" {...p}><path d="M12 3.5l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.9l-5.2 2.7 1-5.8-4.3-4.1 5.9-.9L12 3.5z" /></Icon>;
}

export function ReceiptIcon(p: IconProps) {
  return (
    <Icon ms="receipt_long" {...p}>
      <path d="M5.5 3.5h13v17l-2.2-1.4-2.1 1.4-2.2-1.4-2.2 1.4-2.1-1.4-2.2 1.4v-17z" />
      <path d="M9 8h6M9 11.5h6M9 15h3.5" />
    </Icon>
  );
}

/** A document — Kontoauszug, Beleg. */
export function FileIcon(p: IconProps) {
  return (
    <Icon ms="description" {...p}>
      <path d="M14 3.5H7a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8.5l-5-5z" />
      <path d="M14 3.5v5h5M9 13h6M9 16.5h4" />
    </Icon>
  );
}

/** Kept over time: "Umsätze auf diesem Rechner behalten" — a clock turned back. */
export function HistoryIcon(p: IconProps) {
  return <Icon ms="history" {...p}><path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3L4.5 9M4.5 4.5V9H9M12 8v4l2.8 1.7" /></Icon>;
}

/** Source code: Einstellungen → Über Girovo → Quellcode auf GitHub. */
export function CodeIcon(p: IconProps) {
  return <Icon ms="code" {...p}><path d="M8.5 7.5L4 12l4.5 4.5M15.5 7.5L20 12l-4.5 4.5M13.5 5l-3 14" /></Icon>;
}

/**
 * Girovo's AI mark ("Strich-Funke", owner's pick 2026-11-11,
 * .impeccable/mocks/decision/next-ai/mark/; balanced on 2026-11-14,
 * .impeccable/mocks/decision/ai-brand/logos2.html 3): a twinkle drawn with
 * the G€ plate's rounded strokes, four bars, the upright ones a little longer
 * than the level ones, and two short diagonals at full strength, in one colour (--ai-mark, app/material.css: Girovo Next's violet,
 * a brand colour, so no wallpaper reaches it). It marks what Girovo's AI
 * wrote or does: Fragen, the month recap, the asking bars, Einstellungen.
 * Drawn, not a font glyph: a picture, like the plate.
 */
/** The AI mark's strokes, for whatever draws it (AiMarkIcon, "Girovo AI ist bereit"). */
export const AI_MARK_ARMS = ['M12 8.4V1.8', 'M15.2 12h5.4', 'M12 15.6v6.6', 'M8.8 12H3.4'] as const;
export const AI_MARK_BARS = 'M12 1.8v6.6M12 15.6v6.6M3.4 12h5.4M15.2 12h5.4';
export const AI_MARK_BAR_WIDTH = 2.9;
export const AI_MARK_DIAGONALS = 'M16.6 5.4l-1.5 1.5M7.4 18.6l1.5-1.5';
export const AI_MARK_DIAGONAL_WIDTH = 2.4;

export function AiMarkIcon({ size = 18, className, ...rest }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      aria-hidden="true"
      className={join('shrink-0 text-[var(--ai-mark)]', className)}
      {...rest}
    >
      <path d={AI_MARK_BARS} strokeWidth={AI_MARK_BAR_WIDTH} />
      <path d={AI_MARK_DIAGONALS} strokeWidth={AI_MARK_DIAGONAL_WIDTH} />
    </svg>
  );
}

/**
 * Girovo API's mark ("Klammern", owner's pick 2026-11-14,
 * .impeccable/mocks/decision/ai-wordmark/pair.html): two angle brackets
 * around a point, the sign for code, in the AI mark's rounded strokes but
 * none of its four arms (the first pick, "Knoten", read too much like it
 * beside it in the sidebar). Girovo's blue (--api-mark, app/material.css), a
 * brand colour like the AI mark's violet.
 */
export function ApiMarkIcon({ size = 18, className, ...rest }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={join('shrink-0 text-[var(--api-mark)]', className)}
      {...rest}
    >
      <path d="M8.6 6.2 3.4 12l5.2 5.8M15.4 6.2 20.6 12l-5.2 5.8" strokeWidth={2.7} />
      <circle cx="12" cy="12" r="1.7" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function ExternalIcon(p: IconProps) {
  return (
    <Icon ms="open_in_new" {...p}>
      <path d="M14 4.5h5.5V10M19.5 4.5L11 13" />
      <path d="M18 14v4.5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 4 18.5v-11A1.5 1.5 0 0 1 5.5 6H10" />
    </Icon>
  );
}

/** The phone a decoupled TAN is confirmed on. */
export function PhoneIcon(p: IconProps) {
  return <Icon ms="smartphone" {...p}><rect x="6.5" y="2.5" width="11" height="19" rx="2.5" /><path d="M11 18.5h2" /></Icon>;
}

export function LockIcon(p: IconProps) {
  return <Icon ms="lock" {...p}><rect x="4.5" y="10.5" width="15" height="10" rx="2" /><path d="M8 10.5v-3a4 4 0 0 1 8 0v3" /></Icon>;
}

// ---------------------------------------------------------------------------
// Categories and account types — pictograms for content, never for chrome.
// ---------------------------------------------------------------------------

export function BriefcaseIcon(p: IconProps) {
  return (
    <Icon ms="work" {...p}>
      <rect x="3" y="7" width="18" height="13" rx="2" />
      <path d="M9 7V5.5A1.5 1.5 0 0 1 10.5 4h3A1.5 1.5 0 0 1 15 5.5V7M3 12.5h18" />
    </Icon>
  );
}

/** Money arriving into a tray — "Sonstige Eingänge". */
export function InflowIcon(p: IconProps) {
  return <Icon ms="move_to_inbox" {...p}><path d="M12 4v10M8 10l4 4 4-4M4 15v3.5A1.5 1.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5V15" /></Icon>;
}

export function BasketIcon(p: IconProps) {
  return (
    <Icon ms="shopping_basket" {...p}>
      <path d="M3.5 9.5h17l-1.6 9.1a1.5 1.5 0 0 1-1.5 1.2H6.6a1.5 1.5 0 0 1-1.5-1.2L3.5 9.5z" />
      <path d="M7.5 9.5L10 4.5M16.5 9.5L14 4.5M9.5 13v3.5M14.5 13v3.5" />
    </Icon>
  );
}

export function CarIcon(p: IconProps) {
  return (
    <Icon ms="directions_car" {...p}>
      <rect x="3.5" y="11.5" width="17" height="5.5" rx="1.5" />
      <path d="M5.5 11.5l1.6-4.3a1.5 1.5 0 0 1 1.4-1h7a1.5 1.5 0 0 1 1.4 1l1.6 4.3M6.5 17v2M17.5 17v2M7 14.2h.01M17 14.2h.01" />
    </Icon>
  );
}

export function BagIcon(p: IconProps) {
  return <Icon ms="shopping_bag" {...p}><path d="M5.5 8h13l-1 12.5h-11L5.5 8zM9 8V6.5a3 3 0 0 1 6 0V8" /></Icon>;
}

/** Gastronomie and going out. */
export function CutleryIcon(p: IconProps) {
  return <Icon ms="restaurant" {...p}><path d="M6 3.5V8a2.5 2.5 0 0 0 5 0V3.5M8.5 3.5v17M17.5 20.5v-17c-2 1-3 3.5-3 6.5v3h3" /></Icon>;
}

/** Freizeit: a ticket — for the cinema, a concert, a game, a day out. */
export function TicketIcon(p: IconProps) {
  return (
    <Icon ms="confirmation_number" {...p}>
      <path d="M3 9a3 3 0 0 0 0 6v2.5A1.5 1.5 0 0 0 4.5 19h15a1.5 1.5 0 0 0 1.5-1.5V15a3 3 0 0 1 0-6V6.5A1.5 1.5 0 0 0 19.5 5h-15A1.5 1.5 0 0 0 3 6.5V9z" />
      <path d="M14 5v2M14 11v2M14 17v2" />
    </Icon>
  );
}

export function PlayIcon(p: IconProps) {
  return (
    <Icon ms="play_circle" {...p}>
      <rect x="3" y="5" width="18" height="14" rx="2.5" />
      <path d="M10 9.2v5.6l4.7-2.8L10 9.2z" />
    </Icon>
  );
}

export function HeartPulseIcon(p: IconProps) {
  return (
    <Icon ms="monitor_heart" {...p}>
      <path d="M12 20s-7.5-4.6-7.5-10A4.3 4.3 0 0 1 12 7.4 4.3 4.3 0 0 1 19.5 10c0 5.4-7.5 10-7.5 10z" />
      <path d="M7.5 12.5h2.2l1.3-2 2 4 1.3-2h2.2" />
    </Icon>
  );
}

export function UmbrellaIcon(p: IconProps) {
  return <Icon ms="umbrella" {...p}><path d="M12 3.5a9 9 0 0 1 9 8.5H3a9 9 0 0 1 9-8.5zM12 12v6.5a2 2 0 0 1-4 0" /></Icon>;
}

export function PercentIcon(p: IconProps) {
  return <Icon ms="percent" {...p}><path d="M19 5L5 19" /><circle cx="7" cy="7" r="2.2" /><circle cx="17" cy="17" r="2.2" /></Icon>;
}

export function BanknoteIcon(p: IconProps) {
  return (
    <Icon ms="payments" {...p}>
      <rect x="2.5" y="6" width="19" height="12" rx="2" />
      <circle cx="12" cy="12" r="2.6" />
      <path d="M6 9.5h.01M18 14.5h.01" />
    </Icon>
  );
}

export function PieIcon(p: IconProps) {
  return <Icon ms="pie_chart" {...p}><path d="M12 3.5a8.5 8.5 0 1 0 8.5 8.5H12V3.5z" /><path d="M15 3.9a8.5 8.5 0 0 1 5.1 5.1H15V3.9z" /></Icon>;
}

export function DotsCircleIcon(p: IconProps) {
  return (
    <Icon ms="more_horiz" {...p}>
      <circle cx="12" cy="12" r="9" />
      <path d="M8 12h.01M12 12h.01M16 12h.01" strokeWidth={2.4} />
    </Icon>
  );
}

const CATEGORY_ICONS: Record<BuiltinCategoryId, (p: IconProps) => ReactNode> = {
  income: BriefcaseIcon,
  otherIn: InflowIcon,
  transfer: TransferIcon,
  housing: HomeIcon,
  groceries: BasketIcon,
  mobility: CarIcon,
  shopping: BagIcon,
  dining: CutleryIcon,
  leisure: TicketIcon,
  media: PlayIcon,
  health: HeartPulseIcon,
  insurance: UmbrellaIcon,
  taxes: LandmarkIcon,
  cash: BanknoteIcon,
  fees: PercentIcon,
  savings: PiggyIcon,
  other: DotsCircleIcon,
};

/**
 * The pictogram for a booking category. A category of the user's own wears a
 * tag; an id nobody knows falls back to "Sonstiges".
 */
export function CategoryIcon({ id, ...rest }: IconProps & { id: CategoryId }) {
  const Glyph = CATEGORY_ICONS[id as BuiltinCategoryId] ?? (String(id).startsWith('c_') ? TagIcon : DotsCircleIcon);
  return <Glyph {...rest} />;
}

/**
 * The name of a category's glyph in the icon face, for a module's page
 * (lib/kernel/page-kit.ts "g-symbol"): what CategoryIcon draws, as a word.
 * The pictograms are plain functions of their props, so one can be asked.
 */
export function categoryGlyph(id: string): string {
  const Glyph = CATEGORY_ICONS[id as BuiltinCategoryId] ?? (id.startsWith('c_') ? TagIcon : DotsCircleIcon);
  const drawn = Glyph({}) as { props?: { ms?: unknown } } | null;
  return typeof drawn?.props?.ms === 'string' ? drawn.props.ms : 'more_horiz';
}

export type AccountKind =
  | 'giro' | 'savings' | 'fixed' | 'securities' | 'loan' | 'card' | 'fund' | 'homeSavings' | 'insurance' | 'other';

// lib-fints names (lib/format.ts ACCOUNT_TYPES keys).
const KIND_BY_TYPE: Record<string, AccountKind> = {
  CheckingAccount: 'giro',
  SavingsAccount: 'savings',
  FixedDepositAccount: 'fixed',
  SecuritiesAccount: 'securities',
  LoanMortgageAccount: 'loan',
  CreditCardAccount: 'card',
  HomeSavingsContract: 'homeSavings',
  InsurancePolicy: 'insurance',
  InvestmentCompanyFund: 'fund',
  Miscellaneous: 'other',
};

// The numeric FinTS Kontoart (HIUPD), in decades: 1–9 Kontokorrent, 10–19
// Spar, 20–29 Festgeld, 30–39 Depot, 40–49 Darlehen, 50–59 Kreditkarte,
// 60–69 Fonds, 70–79 Bauspar, 80–89 Versicherung, 90–99 Sonstige.
const KIND_BY_DECADE: AccountKind[] = [
  'giro', 'savings', 'fixed', 'securities', 'loan', 'card', 'fund', 'homeSavings', 'insurance', 'other',
];

/**
 * What kind of account this is, for its pictogram. The product name wins
 * where it is specific — banks file a Tagesgeld under whatever Kontoart their
 * core system has, but nobody names a Girokonto "Tagesgeld Plus".
 */
export function accountKind(type: string | null | undefined, product?: string | null): AccountKind {
  const p = String(product ?? '').toLowerCase();
  if (p) {
    if (/bauspar/.test(p)) return 'homeSavings';
    if (/tagesgeld|spar|sparbuch|extra ?konto/.test(p)) return 'savings';
    if (/festgeld|termingeld/.test(p)) return 'fixed';
    if (/depot/.test(p)) return 'securities';
    if (/kreditkarte|visa|master ?card|credit ?card|\bcard\b/.test(p)) return 'card';
    if (/darlehen|kredit|baufinanz|hypothek/.test(p)) return 'loan';
    if (/giro|kontokorrent|girokonto/.test(p)) return 'giro';
  }
  const t = String(type ?? '').trim();
  if (KIND_BY_TYPE[t]) return KIND_BY_TYPE[t];
  if (/^\d{1,2}$/.test(t)) return KIND_BY_DECADE[Math.floor(Number(t) / 10)] ?? 'other';
  return 'other';
}

const ACCOUNT_ICONS: Record<AccountKind, (p: IconProps) => ReactNode> = {
  giro: WalletIcon,
  savings: PiggyIcon,
  fixed: LockIcon,
  securities: TrendUpIcon,
  loan: PercentIcon,
  card: CardIcon,
  fund: PieIcon,
  homeSavings: HomeIcon,
  insurance: UmbrellaIcon,
  other: LandmarkIcon,
};

/** The pictogram for an account, from its FinTS account type (and product name, when given). */
export function AccountTypeIcon({ type, product, ...rest }: IconProps & { type: string; product?: string | null }) {
  const Glyph = ACCOUNT_ICONS[accountKind(type, product)];
  return <Glyph {...rest} />;
}

// ---------------------------------------------------------------------------
// Profile pictures (lib/avatars.ts): what a user can put on their profile
// chip instead of their initials. The same grid, stroke and caps as the rest
// of the family, so a picture sits in the masthead like any other glyph.
// ---------------------------------------------------------------------------

const AVATAR_GLYPHS: Record<Exclude<AvatarId, 'piggy' | 'star'>, ReactNode> = {
  cat: (
    <>
      <path d="M4.6 10.4V4.8l4.1 2.8c1-.4 2.1-.6 3.3-.6s2.3.2 3.3.6l4.1-2.8v5.6c.9 1.2 1.4 2.5 1.4 3.9 0 3.6-3.9 6.2-8.8 6.2s-8.8-2.6-8.8-6.2c0-1.4.5-2.7 1.4-3.9z" />
      <circle cx="9" cy="13.4" r="1" fill="currentColor" stroke="none" />
      <circle cx="15" cy="13.4" r="1" fill="currentColor" stroke="none" />
      <path d="M11.1 16.2h1.8L12 17.2z" fill="currentColor" strokeWidth={1} />
    </>
  ),
  leaf: <path d="M5 19c0-8.6 5-14.1 14.5-14.5C19.5 14 14.5 19 6.5 19H5zM3.5 20.5L13 11" />,
  flower: (
    <>
      <path d="M7.5 5L10 7.5 12 4.5l2 3L16.5 5v5a4.5 4.5 0 0 1-9 0V5zM12 14.5v6.5" />
      <path d="M12 18.6c-2.5 0-4.2-1.5-4.2-3.7 2.5 0 4.2 1.5 4.2 3.7z" />
    </>
  ),
  mountain: (
    <>
      <path d="M2.5 19.5L9.2 7l4.4 8 2.6-4 5.3 8.5h-19zM7.4 10.5l1.4 1.2 1.3-1.1 1.2 1 .8-1.1" />
      <circle cx="18" cy="5.5" r="1.6" />
    </>
  ),
  wave: (
    <path d="M3 7.5c1.5-1.2 3-1.2 4.5 0s3 1.2 4.5 0 3-1.2 4.5 0 3 1.2 4.5 0M3 12c1.5-1.2 3-1.2 4.5 0s3 1.2 4.5 0 3-1.2 4.5 0 3 1.2 4.5 0M3 16.5c1.5-1.2 3-1.2 4.5 0s3 1.2 4.5 0 3-1.2 4.5 0 3 1.2 4.5 0" />
  ),
  coffee: (
    <path d="M4.5 10H16v4.5a4.5 4.5 0 0 1-4.5 4.5H9a4.5 4.5 0 0 1-4.5-4.5V10zM16 11.5h1.5a2.25 2.25 0 0 1 0 4.5h-1.9M8.2 3.8c-.7.8-.7 1.7 0 2.5M11.2 3.8c-.7.8-.7 1.7 0 2.5M14.2 3.8c-.7.8-.7 1.7 0 2.5" />
  ),
  music: (
    <>
      <path d="M9 17.5V5.5l10-2v12" />
      <circle cx="6.6" cy="17.5" r="2.4" />
      <circle cx="16.6" cy="15.5" r="2.4" />
    </>
  ),
  rocket: (
    <>
      <path d="M12 2.8c3.3 2.1 4.8 5.4 4.8 9.4L15.2 16H8.8l-1.6-3.8c0-4 1.5-7.3 4.8-9.4z" />
      <circle cx="12" cy="9.3" r="1.7" />
      <path d="M7.6 12.8L5 15.4v2.8l3.4-1.6M16.4 12.8l2.6 2.6v2.8l-3.4-1.6M10.4 18.6c.3 1.3.8 2.1 1.6 2.7.8-.6 1.3-1.4 1.6-2.7" />
    </>
  ),
  anchor: (
    <>
      <circle cx="12" cy="5" r="2" />
      <path d="M12 7v13.5M8.5 10.5h7M4.5 13.5c0 4 3.4 7 7.5 7s7.5-3 7.5-7M3 15l1.5-1.5L6 15M18 15l1.5-1.5L21 15" />
    </>
  ),
};

/** A profile picture by its id (lib/avatars.ts). */
export function AvatarGlyph({ id, ...p }: IconProps & { id: AvatarId }) {
  if (id === 'piggy') return <PiggyIcon {...p} />;
  if (id === 'star') return <StarIcon {...p} />;
  return <Icon {...p}>{AVATAR_GLYPHS[id]}</Icon>;
}
