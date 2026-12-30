// What of the user's data a module is handed through Girovo's own contracts
// (lib/contracts/host.ts), and how a module's asks are read.
//
// Everything a module sends is taken for what it is: someone else's words.
// An ask that does not fit is refused with a plain reason; a text for the
// screen or the paper is cut to a length and kept as text.
//
// What goes out is plain data made here, field by field. Nothing of a
// booking that Girovo does not name here reaches a module: no reference of
// the bank's, no mandate, no session.
//
// Pure and node-test-safe: no path aliases, `.ts` on sibling imports.

import type { CategoryOf } from './analytics';
import type { SerializedAccount, SerializedTransaction } from './fints-types';
import { bookingDay, categoryPieces } from './analytics.ts';
import { bankNumberOf } from './account-key.ts';
import { allCategories, categoryLabel, counterpartyName, txKey } from './categories.ts';
import type {
  BookingsAsk, HostAccount, HostBooking, HostCategory, HostReceipt, LoadAsk, SaveAsk, SheetAsk, ZipAsk,
} from './contracts/host.ts';
import { dayKey, prettyBookingText, repairBankText } from './format.ts';
import { parsePurpose, purposeLines } from './sepa-purpose.ts';

/** A refusal Girovo words for the module: it keeps its code and message on the way (lib/kernel/host.ts asError). */
export class AskRefused extends Error {
  readonly code: string;
  readonly retry = 'never' as const;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'AskRefused';
    this.code = code;
  }
}

const refuse = (contract: string, message: string): never => {
  throw new AskRefused(`${contract}.bad-input`, message);
};

const plain = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const DAY = /^(?:19|2[01])\d{2}-\d{2}-\d{2}$/;
/** A day there is: "2025-02-31" is none. */
const isDay = (v: unknown): v is string => {
  if (typeof v !== 'string' || !DAY.test(v)) return false;
  const at = new Date(`${v}T12:00:00Z`);
  return !Number.isNaN(at.getTime()) && at.toISOString().slice(0, 10) === v;
};
/**
 * A text of a module's for the screen or the paper: one line, cut. Without
 * the marks that turn a text's direction, and without the blank that has no
 * width, so that what is read is what was written. What joins letters and
 * emoji stays.
 */
export const line = (v: unknown, max = 200): string =>
  (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/[\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '').trim().slice(0, max) : '');

/** A file's name of a module's: one line, cut in its stem so that its ending stays. */
function fileLine(v: unknown, max = 200): string {
  const name = line(v, 1000);
  if (name.length <= max) return name;
  const dot = name.lastIndexOf('.');
  const ending = dot > 0 && name.length - dot <= 12 ? name.slice(dot) : '';
  return `${whole(name.slice(0, max - ending.length)).trimEnd()}${ending}`;
}

/** A cut text without half a character at its end. */
const whole = (text: string): string => text.replace(/[\ud800-\udbff]$/, '');

/** A file's whole name, at most this long: what saves it (lib/download.ts safeFileName) cuts later, and would cut the ending off. */
const MAX_FILE = 160;

/** The name with the ending a file of this kind has, whatever ending the module gave it: the last thing in the name, also after every cut. */
function withEnding(name: string, ending: string): string {
  const stem = name.toLowerCase().endsWith(ending) ? name.slice(0, -ending.length) : name.replace(/\.[A-Za-z0-9]{1,10}$/, '');
  return `${whole(stem.slice(0, MAX_FILE - ending.length)).trimEnd() || '_'}${ending}`;
}
/** A figure in whole cents, of a size money has. */
const amount = (v: unknown): number => (typeof v === 'number' && Math.abs(v) < 1e13 ? Math.round(v * 100) / 100 : 0);
const list = (v: unknown, max: number): unknown[] => (Array.isArray(v) ? v.slice(0, max) : []);

/**
 * The names bookings go to a module by. Girovo's own key for a booking is
 * built from the bank's reference among other things, and that is nothing a
 * module is handed. So each booking gets a name of this session that says
 * nothing about it, and Girovo turns it back when the module names it.
 */
export class BookingNames {
  private readonly byKey = new Map<string, string>();
  private readonly byName = new Map<string, string>();
  /** Names of one session are no names in another: a module that kept one finds nothing behind it. */
  private readonly session: string;

  constructor(session = Math.random().toString(36).slice(2, 8)) {
    this.session = session;
  }

  nameOf(key: string): string {
    let name = this.byKey.get(key);
    if (!name) {
      name = `b${this.session}-${this.byKey.size + 1}`;
      this.byKey.set(key, name);
      this.byName.set(name, key);
    }
    return name;
  }

  /** Girovo's key for a name it gave out, or undefined. */
  keyOf(name: string): string | undefined {
    return this.byName.get(name);
  }
}

type Account = Pick<SerializedAccount, 'accountNumber' | 'iban' | 'accountType' | 'canStatements'>;

/**
 * Tells the bookings of an account apart, also two the bank reports alike
 * (the same day, amount and words): each gets a name of its own. Counted
 * over all of the account's bookings in their order, so the same booking has
 * the same name whatever span is asked for.
 */
function bookingIds(account: string, txs: readonly SerializedTransaction[]): string[] {
  const seen = new Map<string, number>();
  return txs.map((tx) => {
    const key = txKey(tx);
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    return `${account}\u0000${key}\u0000${n}`;
  });
}

// ---------------------------------------------------------------------------
// girovo.bookings
// ---------------------------------------------------------------------------

export function hostAccounts<A extends Account>(
  accounts: readonly A[],
  spans: Record<string, { from?: string | null; to?: string | null } | null | undefined>,
  label: (account: A) => string,
): HostAccount[] {
  return accounts.map((a) => {
    const span = spans[a.accountNumber];
    const from = span?.from ? dayKey(span.from) : '';
    const to = span?.to ? dayKey(span.to) : '';
    return {
      id: a.accountNumber,
      label: label(a),
      // Where the bank names no IBAN, the account's number as the bank writes it.
      iban: String(a.iban || bankNumberOf(a.accountNumber)).replace(/\s+/g, ''),
      bookings: a.canStatements !== false && a.accountType !== 'SecuritiesAccount',
      loaded: isDay(from) && isDay(to) ? { from, to } : null,
    };
  });
}

export function hostCategories(glyph: (id: string) => string): HostCategory[] {
  return allCategories().map((c) => ({
    id: c.id,
    label: categoryLabel(c.id),
    direction: c.direction === 'both' ? null : c.direction,
    custom: !!c.custom,
    neutral: !!c.neutral,
    icon: glyph(c.id),
  }));
}

/** Who a booking is with and what for, as Girovo's lists say it. */
function words(tx: SerializedTransaction): { name: string; purpose: string } {
  return {
    name: counterpartyName(tx) || prettyBookingText(tx.bookingText),
    purpose: purposeLines(parsePurpose(repairBankText(tx.purpose)).text).join(' '),
  };
}

export function readBookingsAsk(ask: unknown): BookingsAsk {
  if (!plain(ask) || !isDay(ask.from) || !isDay(ask.to) || ask.from > ask.to) return refuse('girovo.bookings', 'from and to are days, yyyy-mm-dd, in order');
  const accounts = ask.accounts == null ? undefined : list(ask.accounts, 500).filter((a): a is string => typeof a === 'string');
  return { from: ask.from, to: ask.to, accounts };
}

export function hostBookings(
  ask: BookingsAsk,
  data: {
    accounts: readonly Account[];
    txByAccount: Record<string, readonly SerializedTransaction[] | undefined>;
    categoryOf: CategoryOf;
    noteOf: (tx: SerializedTransaction) => string | undefined;
    names: BookingNames;
  },
): HostBooking[] {
  const out: HostBooking[] = [];
  const wanted = ask.accounts ? new Set(ask.accounts) : null;
  for (const a of data.accounts) {
    if (wanted && !wanted.has(a.accountNumber)) continue;
    const txs = data.txByAccount[a.accountNumber] ?? [];
    const ids = bookingIds(a.accountNumber, txs);
    for (let i = 0; i < txs.length; i += 1) {
      const tx = txs[i];
      const day = bookingDay(tx);
      if (day < ask.from || day > ask.to) continue;
      const result = data.categoryOf(tx);
      const pieces = categoryPieces(tx, data.categoryOf);
      const split = pieces.length > 1 || Math.round(Number(tx.amount) * 100) !== pieces.reduce((sum, p) => sum + p.cents, 0);
      const value = tx.valueDate ? dayKey(tx.valueDate) : '';
      out.push({
        key: data.names.nameOf(ids[i]),
        account: a.accountNumber,
        day,
        valueDay: isDay(value) ? value : '',
        amount: Number(tx.amount),
        currency: tx.currency || 'EUR',
        ...words(tx),
        iban: String(tx.remoteIban || '').replace(/\s+/g, ''),
        category: result.id,
        ...(split ? { parts: pieces.map((p) => ({ category: p.id, amount: p.cents / 100 })) } : {}),
        note: data.noteOf(tx) ?? '',
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// girovo.receipts
// ---------------------------------------------------------------------------

export function readNamesAsk(ask: unknown): string[] {
  if (!plain(ask) || !Array.isArray(ask.bookings)) return refuse('girovo.receipts', 'bookings is a list of booking keys');
  return list(ask.bookings, 50_000).filter((k): k is string => typeof k === 'string');
}

/** The receipts kept with the bookings a module names: their names only. */
export function hostReceipts(
  bookings: readonly string[],
  data: {
    txByAccount: Record<string, readonly SerializedTransaction[] | undefined>;
    receiptsOf: (tx: SerializedTransaction) => readonly { id: string; name: string }[];
    names: BookingNames;
  },
): HostReceipt[] {
  // Only names Girovo gave out mean a booking.
  const wanted = new Map<string, string>();
  for (const name of bookings) {
    const key = data.names.keyOf(name);
    if (key) wanted.set(key, name);
  }
  const out: HostReceipt[] = [];
  for (const [account, txs] of Object.entries(data.txByAccount)) {
    if (!txs) continue;
    const ids = bookingIds(account, txs);
    for (let i = 0; i < txs.length; i += 1) {
      const name = wanted.get(ids[i]);
      if (!name) continue;
      // A receipt is kept with a booking as the bank reports it: of two bookings reported alike, both have it.
      for (const doc of data.receiptsOf(txs[i])) out.push({ id: doc.id, booking: name, name: doc.name });
    }
  }
  return out;
}

/** What a text inside a ZIP may be: a table or plain words. Nothing a double click would run or a browser would open. */
const TEXT_ENDINGS = /\.(?:csv|txt)$/i;

export function readZipAsk(ask: unknown): ZipAsk {
  if (!plain(ask) || !fileLine(ask.name)) return refuse('girovo.receipts', 'a zip needs a name');
  if ((Array.isArray(ask.texts) && ask.texts.length > 20) || (Array.isArray(ask.receipts) && ask.receipts.length > 5000)) return refuse('girovo.receipts', 'a zip holds at most 20 texts and 5000 receipts');
  const texts = list(ask.texts, 20).map((t) => (plain(t) && TEXT_ENDINGS.test(fileLine(t.name)) && typeof t.text === 'string' ? { name: fileLine(t.name), text: t.text } : null));
  const receipts = list(ask.receipts, 5000).map((r) => (plain(r) && typeof r.id === 'string' && fileLine(r.name) ? { id: r.id, name: fileLine(r.name) } : null));
  if (texts.includes(null) || receipts.includes(null)) {
    return refuse('girovo.receipts', 'every text has a name that ends in .csv or .txt and a text, every receipt an id and a name');
  }
  const size = texts.reduce((sum, t) => sum + t!.text.length, 0);
  if (size > MAX_TEXT) return refuse('girovo.receipts', 'the texts are too large');
  return { name: withEnding(fileLine(ask.name), '.zip'), texts: texts as ZipAsk['texts'], receipts: receipts as ZipAsk['receipts'] };
}

/** A receipt's name inside the ZIP with the ending of the file Girovo keeps: a module names a receipt, never its kind. */
export function receiptEntryName(wanted: string, kept: string): string {
  const ending = /\.[A-Za-z0-9]{1,10}$/.exec(kept)?.[0] ?? '';
  return ending ? withEnding(wanted, ending.toLowerCase()) : wanted.replace(/\.[A-Za-z0-9]{1,10}$/, '');
}

// ---------------------------------------------------------------------------
// girovo.bank, girovo.files, girovo.print
// ---------------------------------------------------------------------------

export function readLoadAsk(ask: unknown): LoadAsk {
  if (!plain(ask) || typeof ask.account !== 'string' || !isDay(ask.from) || !isDay(ask.to) || ask.from > ask.to) {
    return refuse('girovo.bank', 'a load names an account and two days, yyyy-mm-dd, in order');
  }
  return { account: ask.account, from: ask.from, to: ask.to };
}

/** A module's own file, at most this many characters. */
const MAX_TEXT = 20_000_000;

export function readSaveAsk(ask: unknown): SaveAsk {
  if (!plain(ask) || !fileLine(ask.name) || typeof ask.text !== 'string' || ask.type !== 'text/csv') {
    return refuse('girovo.files', 'a file has a name, a text and the type text/csv');
  }
  if (ask.text.length > MAX_TEXT) return refuse('girovo.files', 'the text is too large');
  // A table is saved as a table, whatever the module called it.
  return { name: withEnding(fileLine(ask.name), '.csv'), type: ask.type, text: ask.text };
}

/** The rows a sheet may have, all groups together. */
const MAX_ROWS = 50_000;
/** How the files of Girovo's own documents begin, in both languages (lib/i18n/messages/transactions.ts doc.*File). */
const OWN_FILES = /^(?:kontoauszug|buchungsbeleg|mitteilung|account_statement|transaction_receipt|bank_message|girovo)/i;

/** A module's sheet, held to its form: every text one line of a length, every list of a length. */
export function readSheetAsk(ask: unknown): SheetAsk {
  if (!plain(ask) || !line(ask.title) || !isDay(ask.from) || !isDay(ask.to) || ask.from > ask.to) return refuse('girovo.print', 'a sheet has a title and the days it covers, in order');
  // Counted before anything is made of them.
  const groupsGiven = Array.isArray(ask.groups) ? ask.groups : [];
  let given = 0;
  for (const g of groupsGiven.slice(0, 500)) given += plain(g) && Array.isArray(g.rows) ? g.rows.length : 0;
  if (groupsGiven.length > 500 || given > MAX_ROWS) return refuse('girovo.print', 'the sheet has too many rows');
  const overview = plain(ask.overview)
    ? {
        heading: line(ask.overview.heading),
        label: line(ask.overview.label),
        count: line(ask.overview.count),
        rows: list(ask.overview.rows, 500).filter(plain).map((r) => ({ label: line(r.label), count: Math.max(0, Math.round(amount(r.count))), amount: amount(r.amount) })),
      }
    : undefined;
  const groups = list(ask.groups, 500).filter(plain).map((g) => ({
    heading: line(g.heading),
    totalLabel: line(g.totalLabel),
    total: amount(g.total),
    rows: list(g.rows, MAX_ROWS).filter(plain).map((r) => {
      const day = isDay(r.day) ? r.day : '';
      return {
        day,
        name: line(r.name),
        purpose: line(r.purpose, 600),
        iban: line(r.iban, 40).replace(/[^A-Za-z0-9]/g, ''),
        amount: amount(r.amount),
        note: line(r.note),
      };
    }),
  }));
  // Plain letters: it becomes part of a file's name. The names of Girovo's own documents are Girovo's.
  // i18n-data-next-line (part of a file's name, never shown as a text)
  const stem = 'Modul';
  const file = line(ask.file, 60).replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || stem;
  return {
    file: OWN_FILES.test(file) ? `${stem}_${file}` : file,
    title: line(ask.title, 80),
    facts: list(ask.facts, 6).filter(plain).map((f) => ({ label: line(f.label, 40), value: line(f.value, 80) })).filter((f) => f.label && f.value),
    from: ask.from,
    to: ask.to,
    lead: line(ask.lead),
    accounts: list(ask.accounts, 200).filter(plain).filter((a) => typeof a.id === 'string').map((a) => ({ id: a.id as string, note: line(a.note) })),
    overview,
    groups,
    notes: list(ask.notes, 10).map((n) => line(n, 400)).filter(Boolean),
    end: line(ask.end),
  };
}
