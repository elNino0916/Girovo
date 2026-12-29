// The contract bookings.files, version 1 (docs/modules.md, "Contracts").
//
// What Girovo asks of whichever module knows the files Umsätze travel in:
// reading the CSV a bank's online banking exports, and writing Girovo's own
// CSV. The caller hands over a file's text or a table and gets plain data
// back. The module opens no file, keeps nothing and reaches no network.
//
// MT940 and camt files are not this contract's: they are the formats a bank
// answers in over FinTS, and Girovo reads them with the parser its banking
// uses, so a booking from a file and the same booking from the bank come out
// alike.
//
// A module that offers this is built against a copy of this file, never
// against the app. A change that an older caller or an older module could
// not live with is version 2 under a new file; a method added is 1.1.

export const BOOKINGS_FILES = 'bookings.files';
/** The major version this app speaks. */
export const BOOKINGS_FILES_MAJOR = 1;

/** The largest text `read` takes, in characters. */
export const BOOKINGS_FILES_MAX_CHARS = 24 * 1024 * 1024;
/** The most rows `write` takes. */
export const BOOKINGS_FILES_MAX_ROWS = 500_000;

/**
 * One booking as a file tells it. Every text is as the file has it; the
 * caller cleans and bounds it. An amount is signed: money out is negative.
 */
export type FileBooking = {
  /** yyyy-mm-dd. */
  entryDate: string;
  /** yyyy-mm-dd. */
  valueDate: string;
  amount: number;
  /** Three letters; "EUR" where the file names none. */
  currency: string;
  purpose: string;
  bookingText: string;
  remoteName: string;
  remoteIban: string;
  remoteBic: string;
  creditorId: string;
  ultimateName: string;
  e2eReference: string;
  mandateReference: string;
};

export type ReadInput = {
  /** The file's text, decoded. */
  text: string;
};

export type ReadOutput = {
  /** Null when the text is no export this module knows. */
  file: {
    format: 'csv';
    /** In the file's order. */
    bookings: FileBooking[];
    /** The account the file names (an IBAN or account number, no spaces), where it names one. */
    account: string | null;
    /** Rows that are no booking: a pending entry, a broken line. */
    skipped: number;
  } | null;
};

/**
 * One cell of a table to write, by what it is, so the module can write each
 * kind the way a spreadsheet reads it right:
 *   ['text', …]    words, a name, a purpose
 *   ['id', …]      an IBAN, a BIC, a reference: digits that are no number
 *   ['amount', …]  money; null leaves the cell empty
 *   ['day', …]     yyyy-mm-dd; '' leaves the cell empty
 */
export type Cell = ['text', string] | ['id', string] | ['amount', number | null] | ['day', string];

export type WriteInput = {
  format: 'csv';
  /** The column titles. */
  header: string[];
  rows: Cell[][];
};

export type WriteOutput = {
  /** The file's whole text, as it is saved. */
  text: string;
};

/** What a call can fail with, beside the kernel's own codes. */
export type BookingsFilesError = 'bookings.files.too-large' | 'bookings.files.bad-input';
