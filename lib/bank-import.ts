// Older Umsätze from the bank's own export, into the kept history.
//
// A bank serves its Umsätze over FinTS for a while and then not at all, and
// "Umsätze behalten" only keeps what arrives from the day it is switched on.
// Most online bankings still let the user download years of them — as CSV,
// as camt.053 or as MT940. This reads such a file so the days it covers can
// fill the kept history where it has none (lib/history.ts fillGaps): what the
// bank delivered over FinTS is never replaced by a file.
//
// The formats:
//   - CSV in the German banks' layouts: Sparkasse ("CSV-CAMT"), the
//     Volksbanken and Raiffeisenbanken (Atruvia), and those that write
//     Buchung/Valuta/Betrag much alike (ING, DKB, Commerzbank, comdirect,
//     Postbank) — found by the header's words, not by the bank's name —
//     and Girovo's own export (lib/csv.ts), in either language.
//   - MT940 and camt.052/053, read with lib-fints' own parsers on the server
//     (lib/bank-import-fints.ts); they carry the bank's balances, so the days
//     they cover are proven like a FinTS answer.
//
// What a file vouches for: a CSV has no balances and says nothing about the
// days at its ends, so the days it covers are its first booking's to its
// last's — a file filtered by a search would claim days it does not hold
// whole, which is why the dialog asks for an unfiltered export of a period.
// MT940 and CAMT say where they start and end (lib/history.ts deliveredSpan).
//
// Pure and node-test-safe: no path aliases, `.ts` on sibling imports.

import { bankNumberOf } from './account-key.ts';
import type { SerializedTransaction, StatementBlock } from './fints-types';
import type { AccountHistory, DaySpan, HistoryData } from './history';
import { buildBalanceHistory } from './balance-history.ts';
import { balanceRuns, bookingDay, deliveredSpan, newestFirst, sanitizeBooking } from './history.ts';
import { readCsv, type CsvFile } from './csv-read.ts';
import type { FileBooking } from './contracts/bookings-files.ts';

export type ImportFormat = 'csv' | 'mt940' | 'camt';

/** What a file holds, read: its bookings, the bank's balances where the format has them, and whose account it is. */
export type ParsedImport = {
  format: ImportFormat;
  txs: SerializedTransaction[];
  blocks: StatementBlock[];
  /** The account the file names, where it names one (IBAN or account number, no spaces). */
  account: string | null;
  /** Rows the file had that are no booking (a pending entry, a broken line). */
  skipped: number;
};

/** The largest file read: ten years of a busy account, as CSV, with room to spare. */
export const IMPORT_MAX_BYTES = 24 * 1024 * 1024;

// ---------------------------------------------------------------------------
// Telling the format
// ---------------------------------------------------------------------------

/** Which format a file is in, by what it says — never by its name. Null: none this reads. */
export function detectFormat(text: string): ImportFormat | null {
  const head = text.slice(0, 4096);
  if (/<Document[\s>][\s\S]*camt\.05[23]|<BkToCstmr(?:Stmt|AcctRpt)>/i.test(head) || /urn:iso:std:iso:20022:tech:xsd:camt\.05[23]/i.test(head)) return 'camt';
  if (/(^|\n|@@):20:/.test(head) && /:61:/.test(text.slice(0, 64 * 1024))) return 'mt940';
  if (/[;,\t]/.test(head) && /\d{1,2}\.\d{1,2}\.\d{2,4}|\d{4}-\d{2}-\d{2}/.test(text.slice(0, 64 * 1024))) return 'csv';
  return null;
}

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

export { readAmount, readDate } from './csv-read.ts';

const pad2 = (n: number) => String(n).padStart(2, '0');

/** A file the CSV reader read (the module's on the desktop, lib/csv-read.ts elsewhere), as this app keeps bookings: each one cleaned and bounded, newest first. A row that is no booking after all counts as skipped. */
export function fromCsvFile(file: CsvFile): ParsedImport {
  const txs: SerializedTransaction[] = [];
  let skipped = file.skipped;
  for (const row of file.bookings) {
    const booking = csvBooking(row);
    const tx = booking && sanitizeBooking(booking);
    if (tx) txs.push(tx);
    else skipped++;
  }
  return { format: 'csv', txs: newestFirst(txs), blocks: [], account: file.account, skipped };
}

/** The most bookings a file's reading is taken with: ten years of a busy account are a tenth of it. */
const IMPORT_MAX_BOOKINGS = 500_000;

/**
 * A CSV as a module read it (the contract bookings.files), held to its
 * form. What crosses from a module is data like any other that comes in:
 * nothing in it is trusted, and each booking is cleaned afterwards
 * (fromCsvFile). Null when it is no such reading.
 */
export function csvFileFrom(value: unknown): CsvFile | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (v.format !== 'csv' || !Array.isArray(v.bookings) || v.bookings.length > IMPORT_MAX_BOOKINGS) return null;
  const account = typeof v.account === 'string' && v.account.length <= 64 ? v.account.replace(/\s+/g, '').toUpperCase() : '';
  const skipped = typeof v.skipped === 'number' && Number.isSafeInteger(v.skipped) && v.skipped >= 0 ? v.skipped : 0;
  return { format: 'csv', bookings: v.bookings as CsvFile['bookings'], account: account || null, skipped };
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
/** No field of a bank's CSV is longer than this; a longer one is cut. */
const CSV_FIELD_MAX = 4096;
const CSV_TEXTS = ['purpose', 'bookingText', 'remoteName', 'remoteIban', 'remoteBic', 'creditorId', 'ultimateName', 'e2eReference', 'mandateReference'] as const;

/**
 * One booking of a reading, as a CSV row can say it: the days as days, an
 * amount, and the texts a CSV has columns for. Anything else a reading
 * carries is dropped here, so what the kept history knows of a booking
 * beyond that (the bank's own day, what was read out of a purpose) can only
 * come from the bank. Null for what is no booking.
 */
function csvBooking(value: unknown): FileBooking | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (typeof v.entryDate !== 'string' || !DAY.test(v.entryDate) || typeof v.amount !== 'number' || !Number.isFinite(v.amount)) return null;
  const text = (field: unknown) => (typeof field === 'string' ? field.slice(0, CSV_FIELD_MAX) : '');
  const currency = text(v.currency).trim().toUpperCase();
  return {
    entryDate: v.entryDate,
    valueDate: typeof v.valueDate === 'string' && DAY.test(v.valueDate) ? v.valueDate : v.entryDate,
    amount: v.amount,
    currency: /^[A-Z]{3}$/.test(currency) ? currency : 'EUR',
    ...(Object.fromEntries(CSV_TEXTS.map((field) => [field, text(v[field])])) as Pick<FileBooking, (typeof CSV_TEXTS)[number]>),
  };
}

/** Reads a bank's CSV export with the reader this app carries. */
export function parseCsvExport(text: string): ParsedImport {
  return fromCsvFile(readCsv(text));
}

// ---------------------------------------------------------------------------
// Into the kept history
// ---------------------------------------------------------------------------

/**
 * The days a parsed file vouches for: for MT940 and CAMT what their balances
 * say (deliveredSpan, as for a FinTS answer), for a CSV its first booking's
 * day to its last's. Never today or later — the bank's own answer covers
 * those. Null when it vouches for none.
 */
export function importSpan(parsed: ParsedImport, today: string): DaySpan | null {
  const days = parsed.txs.map(bookingDay).filter(Boolean).sort();
  if (!days.length) return null;
  const yesterday = (() => {
    const [y, m, d] = today.split('-').map(Number);
    const t = new Date(y, m - 1, d - 1);
    return `${t.getFullYear()}-${pad2(t.getMonth() + 1)}-${pad2(t.getDate())}`;
  })();
  if (parsed.blocks.length) {
    const span = deliveredSpan({ asked: { from: days[0], to: yesterday }, txs: parsed.txs, blocks: parsed.blocks, today: yesterday });
    return span;
  }
  const to = days[days.length - 1] < yesterday ? days[days.length - 1] : yesterday;
  return days[0] <= to ? { from: days[0], to } : null;
}

/**
 * The parsed file as a kept history of one account, ready to fill gaps
 * (lib/history-store.ts fillKeptGaps): its bookings on the days it vouches
 * for, and the balances its own figures prove there.
 */
export function importHistory(parsed: ParsedImport, accountNumber: string, today: string): { data: HistoryData; span: DaySpan } | null {
  const span = importSpan(parsed, today);
  if (!span) return null;
  const txs = parsed.txs.filter((t) => {
    const d = bookingDay(t);
    return d >= span.from && d <= span.to;
  });
  // Only what the file's own balances prove, as for a FinTS answer (lib/history.ts mergeDelivery).
  let balances: AccountHistory['balances'] = [];
  if (parsed.blocks.length) {
    const proof = buildBalanceHistory({ txs, blocks: parsed.blocks, range: span });
    if (proof.verified) balances = balanceRuns(new Map(proof.points.map((p) => [p.date, Math.round(p.balance * 100)])));
  }
  return {
    span,
    data: {
      version: 1,
      accounts: { [accountNumber]: { txs: newestFirst(txs), coverage: [span], balances } },
      updatedAt: new Date(0).toISOString(),
    },
  };
}

/**
 * Which of the view's accounts a file is for: the one whose IBAN or account
 * number it names. Null when it names none of them — the user picks then.
 */
export function matchAccount(
  named: string | null,
  accounts: readonly { accountNumber: string; iban?: string | null }[],
  blz?: string | null,
): string | null {
  const v = String(named ?? '').replace(/\s+/g, '').toUpperCase();
  if (!v) return null;
  const byIban = accounts.find((a) => String(a.iban ?? '').replace(/\s+/g, '').toUpperCase() === v);
  if (byIban) return byIban.accountNumber;
  // Matched by number only: a file that names another bank (the BLZ of its
  // German IBAN, or of MT940's "BLZ/Kontonummer") is not this login's account
  // of the same number. This login's BLZ, and those inside its accounts'
  // IBANs (a merged bank's older ones), count as its own.
  const namedBlz = /^DE\d{2}(\d{8})\d{10}$/.exec(v)?.[1] ?? /^(\d{8})\/\d+$/.exec(v)?.[1] ?? null;
  if (blz && namedBlz) {
    const own = new Set([blz, ...accounts.map((a) => /^DE\d{2}(\d{8})/.exec(String(a.iban ?? '').replace(/\s+/g, '').toUpperCase())?.[1] ?? '')]);
    if (!own.has(namedBlz)) return null;
  }
  const byNumber = accounts.filter((a) => {
    const number = bankNumberOf(a.accountNumber);
    return number === v || v.endsWith(number.padStart(10, '0'));
  });
  // The same number at two banks ("123" and a further bank's "123@BLZ"):
  // the one whose BLZ the file names, else the first bank's own.
  const blzOf = (key: string) => (key.includes('@') ? key.slice(key.lastIndexOf('@') + 1) : '');
  const atThatBank = byNumber.find((a) => blzOf(a.accountNumber) && v.startsWith(blzOf(a.accountNumber)));
  const own = byNumber.find((a) => !blzOf(a.accountNumber));
  return (atThatBank ?? own ?? byNumber[0])?.accountNumber ?? null;
}
