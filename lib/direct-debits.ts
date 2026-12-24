// Finding the bank's entry for a booking on screen: "Lastschrift zurückgeben"
// starts from the booking, the return from an entry of the bank's own list
// (lib/fints-returns.ts). Client-safe: no FinTS here.

import type { SerializedDirectDebit, SerializedTransaction } from './fints-types';
import { txCreditorId } from './categories.ts';
import { bankDay } from './format.ts';

/**
 * How long a booking offers the return: 13 months, the longest the law gives
 * (a debit without a mandate). Whether it still goes is the bank's to say.
 */
export const RETURN_DAYS = 395;

const DAY = 86_400_000;
const daysApart = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / DAY;

/** Whether a booking is money a collector took by direct debit, recently enough to go back. */
export function mayReturn(
  tx: Pick<SerializedTransaction, 'amount' | 'mandateReference' | 'bookingText' | 'entryDate' | 'valueDate' | 'bankDay'>,
  today: string,
): boolean {
  if (!(tx.amount < 0)) return false;
  // A mandate, or the bank's own word for it. A card payment collected as one (ELV) is a direct debit too.
  if (!tx.mandateReference?.trim() && !/lastschr|direct debit/i.test(tx.bookingText ?? '')) return false;
  const day = bankDay(tx);
  return !!day && daysApart(day, today) <= RETURN_DAYS;
}

const same = (a: string | null | undefined, b: string | null | undefined) => {
  const [x, y] = [a, b].map((s) => (s ?? '').replace(/\s+/g, '').toUpperCase());
  return !!x && x === y && x !== 'NOTPROVIDED';
};
/** Both name one, and not the same. */
const differ = (a: string | null | undefined, b: string | null | undefined) => {
  const named = (s: string | null | undefined) => !!s?.trim() && s.trim().toUpperCase() !== 'NOTPROVIDED';
  return named(a) && named(b) && !same(a, b);
};

const near = (tx: SerializedTransaction, list: readonly SerializedDirectDebit[]) => {
  const day = bankDay(tx);
  const cents = Math.round(-tx.amount * 100);
  return day ? list.filter((d) => Math.round(d.amount * 100) === cents && daysApart(d.bookedOn, day) <= 5) : [];
};

/** Whether an entry could be this booking by amount and day: then "not in the list" says too much. */
export const mayBeListed = (tx: SerializedTransaction, list: readonly SerializedDirectDebit[]) => near(tx, list).length > 0;

/**
 * The one entry that is this booking: the same amount within a few days, and
 * a mandate, end-to-end reference, creditor or IBAN in common, with no other
 * mandate or end-to-end reference: that is another debit. Several that
 * fit equally well are none: the user picks from the list then, the app does
 * not guess which of two debits goes back.
 */
export function matchDirectDebit(tx: SerializedTransaction, list: readonly SerializedDirectDebit[]): SerializedDirectDebit | null {
  const day = bankDay(tx);
  if (!day) return null;
  const creditor = txCreditorId(tx);
  const fits = near(tx, list)
    .filter((d) => !differ(d.e2eReference, tx.e2eReference) && !differ(d.mandateReference, tx.mandateReference))
    .map((d) => ({
      d,
      apart: daysApart(d.bookedOn, day),
      score: (same(d.e2eReference, tx.e2eReference) ? 4 : 0)
        + (same(d.mandateReference, tx.mandateReference) ? 2 : 0)
        + (same(d.creditorId, creditor) || same(d.iban, tx.remoteIban) ? 1 : 0),
    }))
    .filter((x) => x.score > 0)
    .sort((a, b) => b.score - a.score || a.apart - b.apart);
  const [first, second] = fits;
  if (!first || (second && second.score === first.score && second.apart === first.apart)) return null;
  return first.d;
}
