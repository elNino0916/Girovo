'use client';

// The small marks the account rows share: the account's kind on its disc,
// and the bank's mark at a few pixels (also on an account's head).

import { compactMark } from '@/lib/brands';
import type { SerializedAccount } from '@/lib/fints-types';
import { BankChip } from '../BankLogo';
import type { BankEntry } from '../FintsProvider';
import { AccountTypeIcon } from '../icons';
import { cx } from '../ui';

/**
 * The one cell is as big as the plate allows, never as the mark would like:
 * without it a mark taller than wide (Sparkasse) grew past the plate's foot
 * and was cut off there.
 */
const FIT = 'grid-cols-[minmax(0,1fr)] grid-rows-[minmax(0,1fr)]';

/**
 * The account's kind on the booking rows' disc (Container High, the variant
 * ink) — and, with accounts at more than one bank, the bank's mark on its
 * edge: a compact logo on its white plate, else the brand's chip.
 */
export function AccountDisc({ account, entry, logoFile, selected = false, className }: {
  account: SerializedAccount; entry: BankEntry | null; logoFile?: string; selected?: boolean; className?: string;
}) {
  return (
    <span
      aria-hidden
      className={cx(
        'relative grid size-10 shrink-0 place-items-center rounded-full',
        // On the selected row's container the disc is a tint of its ink, as Material's selected list item draws it.
        selected
          ? 'bg-[color-mix(in_srgb,var(--md-on-secondary-container)_12%,transparent)] text-[var(--md-on-secondary-container)]'
          : 'bg-inset text-ink-2',
        className,
      )}
    >
      <AccountTypeIcon type={account.accountType} product={account.product} size={20} />
      {entry && (
        <BankMark
          entry={entry}
          logoFile={logoFile}
          className="absolute -right-[3px] -bottom-[3px] size-[18px] rounded-full shadow-[0_0_0_2px_var(--disc-ring,var(--paper))]"
        />
      )}
    </span>
  );
}

/**
 * The bank's mark as an account row's own disc, at the disc's 40px (issue
 * #22: with accounts at several banks, the bank tells the rows apart better
 * than the kind, which the group's head already names). The compact logo on
 * its white plate, else the brand's chip.
 */
export function BankDisc({ entry, logoFile, className }: { entry: BankEntry; logoFile?: string; className?: string }) {
  const brand = entry.bank.brand;
  const logo = compactMark(brand, logoFile);
  return (
    <span
      aria-hidden
      data-invert={logo?.invert}
      data-on-dark={logo?.onDark}
      className={cx(
        'grid size-10 shrink-0 place-items-center overflow-hidden rounded-full',
        FIT,
        logo ? 'logo-img p-[7px] shadow-[0_0_0_1px_var(--line)]' : '',
        className,
      )}
    >
      {logo ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={`/logos/${logo.file}`} alt="" draggable={false} className="size-full object-contain" />
      ) : (
        <BankChip brand={brand} className="size-full" />
      )}
    </span>
  );
}

/**
 * A bank's mark at a few pixels: its compact logo on the white plate (the
 * file itself, or the mark cut from a wordmark's file), else the brand's chip
 * — a wordmark would be unreadable this small (lib/brands.ts compactMark).
 * `className` sets size and shape.
 */
export function BankMark({ entry, logoFile, className }: { entry: BankEntry; logoFile?: string; className: string }) {
  const brand = entry.bank.brand;
  const logo = compactMark(brand, logoFile);
  return (
    <span
      aria-hidden
      title={entry.bank.name}
      data-invert={logo?.invert}
      data-on-dark={logo?.onDark}
      className={cx('grid shrink-0 place-items-center overflow-hidden', FIT, logo && 'logo-img p-[3px]', className)}
    >
      {logo ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={`/logos/${logo.file}`} alt="" draggable={false} className="size-full object-contain" />
      ) : (
        <BankChip brand={brand} className="size-full" />
      )}
    </span>
  );
}
