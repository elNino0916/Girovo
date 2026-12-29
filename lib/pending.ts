// Vorgemerkte Umsätze against the statement that came after them.
//
// A Vorgemerkt list reaches the app one of two ways: fetched on request
// (HKVMK — it can take a TAN, so nothing ever refreshes it on its own), or
// sent by the bank beside the Umsätze of a statement read (Sparkassen do:
// lib/fints-statements.ts). Either list can be older than a statement loaded
// later in the same session, which may already hold some of its items as
// bookings: the Lastschrift announced this morning and booked at noon. Shown
// on, it would count twice — once inside the Kontostand that already includes
// it, once more as "Vorgemerkt", and twice in an exported file.
//
// Pure and dependency-free apart from sibling lib modules, so the
// `node --test` suite can run it under Node's own type stripping.

import { txKey } from './categories.ts';
import { dayKey, dayNumber } from './format.ts';
import type { SerializedTransaction } from './fints-types';

/**
 * How far a booking may be dated *before* its Vormerkposten and still be it.
 * Banks differ by a day or two in which date they put on either; a month
 * apart is the next instalment of the same debit, not this one.
 */
const EARLIER_BOOKING_DAYS = 3;

type Item = Pick<
  SerializedTransaction,
  'bankDay' | 'entryDate' | 'valueDate' | 'amount' | 'remoteIban' | 'remoteName' | 'e2eReference' | 'bankReference'
>;

/** SEPA's ways of saying "no reference". */
const realRef = (s: string | null | undefined) => {
  const v = String(s ?? '').trim();
  return v && v !== 'NOTPROVIDED' && v !== 'NONREF' ? v : '';
};

const cents = (n: number) => Math.round(Number(n) * 100);
const compactIban = (s: string | null | undefined) => String(s ?? '').replace(/\s+/g, '').toUpperCase();
const dayOf = (tx: Item) => dayNumber(dayKey(tx.entryDate || tx.valueDate));

/**
 * The same order by its end-to-end reference, whatever day either side
 * carries: a card Vormerkposten is dated the day of the purchase, its booking
 * a day or three later, so the day-bound txKey alone would miss it.
 */
const refKey = (tx: Item) => {
  const ref = realRef(tx.e2eReference);
  return ref ? `${ref}|${cents(tx.amount)}|${compactIban(tx.remoteIban)}` : '';
};

function push(index: Map<string, number[]>, key: string, i: number) {
  if (!key) return;
  const list = index.get(key);
  if (list) list.push(i);
  else index.set(key, [i]);
}

/**
 * The local day and the amount: what a Vormerkposten and its booking share
 * when the two come in different formats and carry no real reference.
 */
const dayAmountKey = (tx: Item) => {
  const day = dayKey(tx.entryDate || tx.valueDate);
  return day ? `${day}|${cents(tx.amount)}` : '';
};

/** Two real end-to-end references that differ: two orders, whatever else agrees. */
const otherOrder = (a: Item, b: Item) => {
  const ra = realRef(a.e2eReference);
  const rb = realRef(b.e2eReference);
  return !!ra && !!rb && ra !== rb;
};

/**
 * The Vormerkposten of `pending` that `booked` does not list as booked yet.
 *
 * A Vormerkposten counts as booked when a booking has the same txKey (day,
 * amount, counterparty, reference), or the same real end-to-end reference,
 * amount and counterparty IBAN at most a few days earlier or any time later,
 * or — the two formats apart — the same local day, amount and counterparty.
 * That last one because the formats agree on the day (txKey goes by the
 * bank's, whichever brought it) but not on the rest of the key: MT942 cuts a
 * name short where camt does not, one carries a bank reference the other
 * lacks, and a card payment has no end-to-end reference to go by instead.
 * The closest likeness is looked for first, across the whole list.
 * Each booking accounts for one Vormerkposten only — two identical card
 * payments on one day, one of them booked, leave the other one standing.
 *
 * Only meaningful against a statement fetched *after* the list, reaching the
 * day it was fetched; the caller decides that. The same array comes back when
 * nothing was booked, so a memo keyed on it does not recompute.
 */
export function unbookedPending<T extends Item>(pending: readonly T[], booked: readonly Item[]): readonly T[] {
  if (!pending.length || !booked.length) return pending;
  const byTxKey = new Map<string, number[]>();
  const byRef = new Map<string, number[]>();
  const byDayAmount = new Map<string, number[]>();
  booked.forEach((b, i) => {
    push(byTxKey, txKey(b), i);
    push(byRef, refKey(b), i);
    push(byDayAmount, dayAmountKey(b), i);
  });
  const used = new Set<number>();
  const take = (candidates: number[] | undefined, ok: (i: number) => boolean = () => true) => {
    const hit = candidates?.find((i) => !used.has(i) && ok(i));
    if (hit === undefined) return false;
    used.add(hit);
    return true;
  };

  // One way of telling at a time, the strictest first: a looser match never
  // takes the booking that is another Vormerkposten's to the letter.
  const gone = pending.map((p) => take(byTxKey.get(txKey(p))));
  pending.forEach((p, n) => {
    const key = refKey(p);
    if (gone[n] || !key) return;
    const day = dayOf(p);
    gone[n] = take(byRef.get(key), (i) => {
      const bookedDay = dayOf(booked[i]);
      // Undated on either side: the reference, amount and IBAN still agree.
      return Number.isNaN(day) || Number.isNaN(bookedDay) || bookedDay >= day - EARLIER_BOOKING_DAYS;
    });
  });
  pending.forEach((p, n) => {
    if (gone[n]) return;
    gone[n] = take(byDayAmount.get(dayAmountKey(p)), (i) => sameParty(p, booked[i]) && !otherOrder(p, booked[i]));
  });
  const left = pending.filter((_, n) => !gone[n]);
  return left.length === pending.length ? pending : left;
}

/** One account's Vorgemerkt list from one source, and when it was read (epoch ms). */
export type PendingRead<T> = { txs: readonly T[]; loadedAt: number };

/**
 * The list the bank sent with the Umsätze, after a statement read at `at`.
 *
 * `sent` is what that answer carried beside the Umsätze — undefined when it
 * carried no such part, null when it carried one that could not be read. A
 * bank that sent a list before and sends none with a read reaching today has
 * nothing vorgemerkt any more. A read of a past range says nothing about
 * today, and an unreadable part says nothing at all: the earlier list stands,
 * as old as it is, and the same object comes back.
 */
export function afterStatementRead<T>(
  prev: PendingRead<T> | undefined,
  sent: readonly T[] | null | undefined,
  reachesToday: boolean,
  at: number,
): PendingRead<T> | undefined {
  if (sent) return { txs: sent, loadedAt: at };
  if (sent === undefined && prev && reachesToday) return { txs: [], loadedAt: at };
  return prev;
}

/** One account's Vorgemerkte as shown, and how they stand against its newest statement. */
export type PendingView<T> = {
  txs: readonly T[];
  /** How fresh the rows shown are: when the older list among those that contribute rows was read. */
  loadedAt: number;
  /** A statement read after a list that contributes rows reaches that list's day. */
  behindStatement: boolean;
  /** How many listed items that statement already shows as booked (and are gone here). */
  booked: number;
  /** When either list was last read — rows or not: whether a read has landed. */
  readAt: number;
};

/** How many days apart two sources may date the same Vormerkposten. */
const SAME_ITEM_DAYS = 2;

const squashName = (s: string | null | undefined) => String(s ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** The same counterparty: by IBAN where both name one, else by name — MT942 cuts names short, camt does not. */
function sameParty(a: Item, b: Item): boolean {
  const ia = compactIban(a.remoteIban);
  const ib = compactIban(b.remoteIban);
  if (ia && ib) return ia === ib;
  const na = squashName(a.remoteName);
  const nb = squashName(b.remoteName);
  return !!na && !!nb && (na.startsWith(nb) || nb.startsWith(na));
}

/**
 * The items of `extra` that `listed` — another source's list of Vormerkposten
 * — does not have. Not txKey: the sources date the same item differently
 * (a Buchungstag where the other has only the Valuta) and name its
 * counterparty at different lengths. Same amount, and the
 * same real reference or the same counterparty a few days apart; each listed
 * item accounts for one extra item only.
 */
export function notListed<T extends Item>(extra: readonly T[], listed: readonly Item[]): readonly T[] {
  if (!extra.length || !listed.length) return extra;
  const used = new Set<number>();
  const left = extra.filter((e) => {
    const day = dayOf(e);
    const ref = refKey(e);
    const hit = listed.findIndex((l, i) => {
      if (used.has(i) || cents(l.amount) !== cents(e.amount)) return false;
      if (ref && ref === refKey(l)) return true;
      const listedDay = dayOf(l);
      const near = Number.isNaN(day) || Number.isNaN(listedDay) || Math.abs(listedDay - day) <= SAME_ITEM_DAYS;
      return near && sameParty(e, l);
    });
    if (hit < 0) return true;
    used.add(hit);
    return false;
  });
  return left.length === extra.length ? extra : left;
}

/**
 * One account's Vorgemerkte against its newest statement read.
 *
 * `noted`: the list the bank sent with a statement read; `fetched`: the list
 * fetched on its own (HKVMK). A list older than a statement that reaches its
 * day loses what that statement shows as booked (unbookedPending). A list
 * that came *with* the statement — read at the same moment — is taken as the
 * bank sorted it: two identical card payments, one of them booked, are two.
 *
 * With both lists, the one fetched on its own adds only what the other does
 * not list; an empty one never hides the other's items. Its freshness then
 * counts only when it adds rows: a later empty answer does not vouch for the
 * other list's items, and an older list with nothing to add does not age them.
 */
export function pendingView<T extends Item>(
  sources: { noted?: PendingRead<T>; fetched?: PendingRead<T> },
  statement: { loadedAt: number; to: string; booked: readonly Item[] } | undefined,
): PendingView<T> | undefined {
  const live = (read: PendingRead<T>): PendingView<T> => {
    const behindStatement = !!statement && statement.loadedAt > read.loadedAt
      && statement.to >= dayKey(read.loadedAt);
    const txs = behindStatement ? unbookedPending(read.txs, statement!.booked) : read.txs;
    return { txs, loadedAt: read.loadedAt, behindStatement, booked: read.txs.length - txs.length, readAt: read.loadedAt };
  };
  const noted = sources.noted && live(sources.noted);
  const fetched = sources.fetched && live(sources.fetched);
  if (!noted || !fetched) return noted || fetched;
  const readAt = Math.max(noted.readAt, fetched.readAt);
  const extra = notListed(fetched.txs, noted.txs);
  if (!extra.length) return { ...noted, readAt };
  const shown = noted.txs.length ? [noted, fetched] : [fetched];
  return {
    txs: [...noted.txs, ...extra],
    loadedAt: Math.min(...shown.map((v) => v.loadedAt)),
    behindStatement: shown.some((v) => v.behindStatement),
    booked: noted.booked + fetched.booked,
    readAt,
  };
}

// ---------------------------------------------------------------------------
// What the check for new Umsätze (lib/background-check.ts) remembers of them.

/** A Vormerkposten the check has met: enough to know it again, and its booking. */
export type KnownPending = Item & {
  /** Said in a notice: its booking is no news any more. */
  told?: true;
  /** Its booking arrived. */
  booked?: true;
};

const KNOWN_DAYS = 45;
const KNOWN_MAX = 200;
const TEXT_MAX = 140;
/** How long after its Vormerkposten a booking without a reference may still be it: card payments take days. */
const LATER_BOOKING_DAYS = 14;

/** An item as it is kept, or null for what is none. */
export function readKnown(v: unknown): KnownPending | null {
  if (!v || typeof v !== 'object') return null;
  const r = v as Record<string, unknown>;
  const str = (k: string) => (typeof r[k] === 'string' ? (r[k] as string).slice(0, TEXT_MAX) : '');
  if (typeof r.amount !== 'number' || !Number.isFinite(r.amount)) return null;
  const entryDate = str('entryDate');
  const valueDate = str('valueDate');
  if (!entryDate && !valueDate) return null;
  return {
    ...(str('bankDay') ? { bankDay: str('bankDay') } : {}),
    entryDate, valueDate, amount: r.amount, remoteIban: str('remoteIban'), remoteName: str('remoteName'),
    e2eReference: str('e2eReference'), bankReference: str('bankReference'),
    ...(r.told === true ? { told: true as const } : {}), ...(r.booked === true ? { booked: true as const } : {}),
  } as KnownPending;
}

/** The kept items with `more` met now: one already kept stays one, and what either says of it holds. */
export function mergeKnown(kept: readonly KnownPending[], more: readonly KnownPending[], now = Date.now()): KnownPending[] {
  const out = [...kept];
  const used = new Set<number>();
  for (const m of more) {
    const at = out.findIndex((k, i) => i < kept.length && !used.has(i) && notListed([m], [k]).length === 0);
    if (at < 0) {
      out.push(m);
      continue;
    }
    used.add(at);
    out[at] = { ...out[at], ...(m.told ? { told: true as const } : {}), ...(m.booked ? { booked: true as const } : {}) };
  }
  const oldest = dayNumber(dayKey(now)) - KNOWN_DAYS;
  return out.filter((k) => !(dayOf(k) < oldest)).slice(-KNOWN_MAX);
}

/**
 * The kept item a new booking is, by its place in `kept`, or -1. Looser than
 * unbookedPending: a card payment without a reference books days later, and
 * hearing of it twice is the worse mistake here.
 */
export function pendingOf(kept: readonly KnownPending[], booking: Item): number {
  const ref = refKey(booking);
  const day = dayOf(booking);
  const open = (k: KnownPending) => !k.booked && cents(k.amount) === cents(booking.amount);
  const exact = kept.findIndex((k) => open(k) && (txKey(k) === txKey(booking) || (!!ref && ref === refKey(k))));
  if (exact >= 0) return exact;
  return kept.findIndex((k) => {
    if (!open(k) || otherOrder(k, booking) || !sameParty(k, booking)) return false;
    const after = day - dayOf(k);
    return Number.isNaN(after) || (after >= -EARLIER_BOOKING_DAYS && after <= LATER_BOOKING_DAYS);
  });
}
