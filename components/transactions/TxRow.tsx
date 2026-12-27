'use client';

import { memo } from 'react';
import { categoryLabel, txKey, type CategoryId, type CategoryPart } from '@/lib/categories';
import type { Merchant, SerializedTransaction } from '@/lib/fints-types';
import { useT } from '@/lib/i18n/react';
import { maskAmounts } from '@/lib/mask';
import { reservedAmount } from '@/lib/purpose-party';
import { BankText } from '../BankText';
import { CategoryIcon, NoteIcon, PaperclipIcon, PieIcon } from '../icons';
import { Money, usePrivacy } from '../Money';
import { useDesktopFrame } from '../shell/frame';
import { Skeleton, cx } from '../ui';
import { CounterpartyAvatar } from './Avatar';
import { rowNote, txText } from './model';

// Categories that say nothing a row needs to repeat: "Sonstiges" under every
// unrecognised booking would be noise, not information.
const QUIET_CATEGORIES = new Set<CategoryId>(['other', 'otherIn']);

/**
 * One booking in a list: who, what for, how much. A full-width button — the
 * whole row opens the detail drawer — with its focus ring drawn inside, so
 * the tile's clipped corners cannot cut it off.
 *
 * Memoised on its props: the parent resolves the merchant and the category,
 * so a row does not subscribe to the provider and does not re-render when an
 * unrelated part of the app changes. It does read the language (useT): a
 * change of it renders every row again, summary and category included.
 */
export const TxRow = memo(function TxRow({
  tx, merchant, category, parts, userNote, receipt = false, pending = false, inDay = false, layer = null, onOpen,
}: {
  /** In a list grouped by Buchungstag: the day's header names a Buchungstag still ahead, so the row does not. */
  inDay?: boolean;
  tx: SerializedTransaction;
  /**
   * Gemini Nano's brand for this counterparty (Android), which txText already
   * shows as the name — a prop only so the row redraws when it arrives later.
   */
  brand?: string | null;
  merchant: Merchant | null;
  category?: CategoryId | null;
  /** The shares of a booking the user split up (lib/splits.ts), largest first — the row names them all. */
  parts?: readonly CategoryPart[];
  /** The user's own note on the booking (lib/notes.ts): marked beside the name, read in the drawer. */
  userNote?: string;
  /** A receipt is attached to it (lib/doc-store.ts): marked beside the name, opened in the drawer. */
  receipt?: boolean;
  pending?: boolean;
  /** The account it belongs to, in a ledger of several (Konten als Ebenen): its colour's dot and its name before the amount. */
  layer?: { name: string; color: string } | null;
  onOpen: (tx: SerializedTransaction) => void;
}) {
  const t = useT();
  const frame = useDesktopFrame();
  const { name, summary, bankName } = txText(tx);
  const credit = tx.amount > 0;
  // A card reservation booked as 0,00 shows the sum it holds, muted: not taken yet.
  const reserved = reservedAmount(tx);
  // A booked row leaves its Wertstellung to its details; a Buchungstag still
  // ahead it keeps — that one changes what the row means.
  const fullNote = rowNote(tx, pending);
  // A Vormerkposten under its day says what it is; in the section of the
  // Vorgemerkten, which has no day, its Wertstellung.
  const note = pending && inDay && fullNote
    ? { ...fullNote, text: t.common.booking.pending }
    : (!pending && fullNote?.kind === 'value') || (inDay && fullNote?.kind === 'booking') ? null : fullNote;
  // A phone's line holds the category and how the money moved — the bank
  // text's first word when it is one ("girocard", "Geldautomat"), never a
  // reference or a mandate ("Spotify P2C8F1A9D2"); the rest is the drawer's.
  const firstToken = summary ? summary.split(' · ')[0] : '';
  const method = firstToken && firstToken.length <= 20 && !/\d{3,}|[A-Z0-9]{6,}/.test(firstToken) ? firstToken : '';
  // A split booking always says so: the shares are the user's own doing.
  const split = parts && parts.length > 1 ? parts : null;
  const showCategory = category && (split || !QUIET_CATEGORIES.has(category));
  const categoryText = split
    ? t.transactions.split.summary(categoryLabel(split[0].id), categoryLabel(split[1].id), split.length - 2)
    : category ? categoryLabel(category) : '';
  const categoryTitle = split ? t.transactions.split.summaryLabel(split.map((p) => categoryLabel(p.id))) : categoryText;

  // The desktop's frame: a desktop's row, one line at 44px — the name, then
  // the category and how the money moved, then (in a ledger of several) the
  // account, then the amount. The bank's prose waits for the detail.
  if (frame) {
    // A row without a category to show says how the money moved, or the
    // quiet category it has ("Sonstiges") — never the bank's reference prose.
    const about = showCategory
      ? [categoryText, method].filter(Boolean).join(' · ')
      : method || (category ? categoryLabel(category) : '');
    const meta = pending && note ? [note.text, about].filter(Boolean).join(' · ') : about;
    return (
      <button
        type="button"
        data-tx-row
        data-pending={pending || undefined}
        data-tx-key={txKey(tx)}
        onClick={() => onOpen(tx)}
        title={note?.title}
        className="row-focus flex min-h-11 w-full items-center gap-3 px-5 py-1 text-left transition-colors duration-150 hover:bg-[color-mix(in_srgb,var(--inset)_55%,var(--surface))]"
      >
        <CounterpartyAvatar
          tx={tx}
          merchant={merchant}
          name={name}
          credit={credit}
          pending={pending}
          size="sm"
          bare
          glyph={showCategory ? (split ? <PieIcon size={20} /> : <CategoryIcon id={category} size={20} />) : undefined}
        />
        <span className="flex w-[32%] min-w-0 shrink-0 items-center gap-1.5">
          <span
            className="min-w-0 truncate text-[16px] leading-[22px] font-medium text-ink"
            title={bankName && bankName !== name ? t.transactions.row.perBank(bankName) : undefined}
          >
            {name}
          </span>
          {userNote && <NoteMark note={userNote} />}
          {receipt && (
            <span className="inline-flex shrink-0 text-ink-3">
              <PaperclipIcon size={14} />
              <span className="sr-only">{t.docs.receipts.marker}</span>
            </span>
          )}
        </span>
        <span className="min-w-0 flex-1 truncate text-[14px] leading-5 text-ink-2" title={split ? categoryTitle : undefined}>
          {split && <span className="sr-only">{categoryTitle}</span>}
          {meta && <span aria-hidden={split ? true : undefined}>{meta}</span>}
          {note && !pending && <span className="sr-only">{`, ${note.text}`}</span>}
        </span>
        {layer && (
          <span data-tx-layer className="flex w-[132px] shrink-0 items-center gap-2 text-[14px] leading-5 text-ink-2">
            <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: layer.color }} />
            <span className="min-w-0 truncate">{layer.name}</span>
          </span>
        )}
        <span className="w-[112px] shrink-0 text-right">
          <span className="sr-only">{reserved ? t.transactions.card.reserved : credit ? t.common.booking.credit : t.common.booking.debit}</span>
          {reserved
            ? <Money value={reserved.amount} currency={reserved.currency} signed tone="plain" className="text-[14px] leading-5 font-medium text-ink-3" />
            : <Money value={tx.amount} currency={tx.currency} signed tone="credit" {...quietCents(credit)} className="text-[16px] leading-[22px] font-medium" />}
        </span>
      </button>
    );
  }

  return (
    <button
      type="button"
      // Hooks for the design preview and tests: a row to click, and which booking it is.
      data-tx-row
      data-pending={pending || undefined}
      data-tx-key={txKey(tx)}
      onClick={() => onOpen(tx)}
      className={cx(
        // Hover is a half-step of the day band's fill, so a hovered row never
        // reads as one more header.
        'row-focus flex w-full items-center gap-4 text-left transition-colors duration-150',
        'hover:bg-[color-mix(in_srgb,var(--inset)_55%,var(--surface))]',
        'min-h-[64px] px-4 py-3 max-sm:py-2.5 sm:px-5',
      )}
    >
      <CounterpartyAvatar
        tx={tx}
        merchant={merchant}
        name={name}
        credit={credit}
        pending={pending}
        size="sm"
        bare
        // The category's glyph is the row's face; a person keeps their initials.
        glyph={showCategory ? (split ? <PieIcon size={24} /> : <CategoryIcon id={category} size={24} />) : undefined}
      />

      <span className="min-w-0 flex-1">
        {/* The tidied name; hovering shows what the bank's FinTS answer said. */}
        <span className="flex min-w-0 items-center gap-1.5">
          <span
            className="min-w-0 truncate text-[15px] leading-snug font-semibold text-ink"
            title={bankName && bankName !== name ? t.transactions.row.perBank(bankName) : undefined}
          >
            {name}
          </span>
          {userNote && <NoteMark note={userNote} />}
          {receipt && (
            <span className="inline-flex shrink-0 text-ink-3">
              <PaperclipIcon size={14} />
              <span className="sr-only">{t.docs.receipts.marker}</span>
            </span>
          )}
        </span>
        {(summary || showCategory) && (
          <span
            className={cx(
              'mt-0.5 flex min-w-0 items-center text-[13px] leading-snug text-ink-3',
              // A phone: one line, and what does not fit beside the category
              // wraps onto a second line that is never shown — whole or not at all.
              // One line high in the line's own unit, so it grows with the system's text size.
              showCategory && 'max-sm:h-[1lh] max-sm:flex-wrap max-sm:overflow-hidden',
            )}
          >
            {/* The category first — its glyph is the row's face — then the
                bank's prose, which gives way when the line runs out. The
                dot between them is spaced as the bank's own " · " are. */}
            {showCategory && (
              <span title={categoryTitle} className={cx('min-w-0 truncate', summary && 'max-w-[80%] shrink-0')}>
                {split ? <><span className="sr-only">{categoryTitle}</span><span aria-hidden>{categoryText}</span></> : categoryText}
              </span>
            )}
            {summary && showCategory && <span aria-hidden className="shrink-0 whitespace-pre max-sm:hidden"> · </span>}
            {/* Bank prose: an amount in it is masked with the row's own. */}
            {summary && <span className={cx('min-w-0 truncate', showCategory && 'max-sm:hidden')}><BankText text={summary} /></span>}
            {/* A phone: the way the money moved, beside the category. */}
            {showCategory && method && <span aria-hidden className="shrink-0 whitespace-pre sm:hidden"> · {method}</span>}
          </span>
        )}
      </span>

      {layer && (
        <span data-tx-layer className="flex w-[150px] shrink-0 items-center gap-2 text-[14px] leading-5 text-ink-2">
          <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ background: layer.color }} />
          <span className="min-w-0 truncate">{layer.name}</span>
        </span>
      )}
      <span className="shrink-0 pl-1 text-right">
        <span className="sr-only">{reserved ? t.transactions.card.reserved : credit ? t.common.booking.credit : t.common.booking.debit}</span>
        <Money
          value={reserved ? reserved.amount : tx.amount}
          currency={reserved ? reserved.currency : tx.currency}
          signed
          tone={reserved ? 'plain' : 'credit'}
          {...(reserved ? undefined : quietCents(credit))}
          className={cx('block text-[15px] leading-snug font-semibold', reserved && 'text-ink-3')}
        />
        {note && (
          <span title={note.title} className="tnum mt-0.5 block text-[12.5px] leading-snug text-ink-3">
            {note.text}
          </span>
        )}
      </span>
    </button>
  );
});

/** A debit's cents stand back a tone, so the euros line up as the figure; a credit stays one green. */
const quietCents = (credit: boolean) => (credit ? undefined : { split: true, centsClassName: 'text-ink-2' } as const);

/**
 * The mark of a booking the user wrote a note on: a quiet glyph after the
 * name, "Mit Notiz" to a screen reader, the note itself as its tooltip — with
 * the amounts in it masked while "Beträge ausblenden" is on. Its own
 * component, so only the mark (not the memoised row) follows that mode.
 */
function NoteMark({ note }: { note: string }) {
  const t = useT();
  const privacy = usePrivacy();
  return (
    <span className="inline-flex shrink-0 text-ink-3" title={privacy ? maskAmounts(note) : note}>
      <NoteIcon size={14} />
      <span className="sr-only">{t.budgets.notes.marker}</span>
    </span>
  );
}

/** A placeholder row shaped like the real one — avatar, two lines, an amount. */
export function TxRowSkeleton({ width = 60, compact = false }: { width?: number; compact?: boolean }) {
  return (
    <div aria-hidden className={cx('flex items-center gap-4', compact ? 'min-h-[60px] px-4 py-2.5' : 'min-h-[64px] px-4 py-3 sm:px-5')}>
      <Skeleton circle className={cx('shrink-0', compact ? 'size-10' : 'size-8')} />
      <div className="min-w-0 flex-1">
        <Skeleton className="h-3.5 rounded-full" width={`${width}%`} />
        <Skeleton className="mt-2 h-3 rounded-full" width={`${Math.max(22, width - 20)}%`} />
      </div>
      <Skeleton className="h-3.5 w-16 rounded-full" />
    </div>
  );
}
