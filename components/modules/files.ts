// The desktop's way to the files Umsätze travel in: a bank's CSV export read,
// Girovo's CSV written. Until Girovo 8 the app did both itself. Now it asks
// for the contract bookings.files (lib/contracts/bookings-files.ts), which
// the Import and export module offers: the installer brings it, it runs
// behind the kernel's wall, and it is handed a file's text or a table and
// nothing else (docs/modules.md, "Code modules").
//
// Where there are no modules (the phone, a browser), the app's own reader
// and writer serve (lib/csv-read.ts, lib/csv.ts). Where there are and none
// in use offers the contract, both calls answer 'missing' and the place that
// asked offers the module.

import { BOOKINGS_FILES, BOOKINGS_FILES_MAJOR, type Cell, type ReadOutput, type WriteOutput } from '@/lib/contracts/bookings-files';
import type { CsvFile } from '@/lib/csv-read';
import { NoProvider, openContract } from '@/lib/kernel/modules';
import { currentModules } from '../settings/modules-store';

export { BOOKINGS_FILES, BOOKINGS_FILES_MAJOR };
/** The module's error for a text larger than it reads (the contract's limit). */
export const BOOKINGS_FILES_TOO_LARGE = 'bookings.files.too-large';

/** A large file takes its time on a slow computer. */
const WORK_MS = 60_000;

async function files() {
  try {
    return await openContract(await currentModules(), BOOKINGS_FILES, BOOKINGS_FILES_MAJOR);
  } catch (err) {
    if (err instanceof NoProvider) return null;
    throw err;
  }
}

/** A booking without its empty texts: the server puts them back (lib/history.ts sanitizeBooking). */
const lean = (booking: CsvFile['bookings'][number]) => Object.fromEntries(Object.entries(booking).filter(([, value]) => value !== '')) as CsvFile['bookings'][number];

/** A bank's CSV export, read by the module. Null file: the text is no export it knows. */
export async function readCsvFile(text: string): Promise<{ file: CsvFile | null } | 'missing'> {
  const remote = await files();
  if (!remote) return 'missing';
  const { file } = await remote.call<ReadOutput>('read', { text }, { timeoutMs: WORK_MS });
  return { file: file ? { ...file, bookings: file.bookings.map(lean) } : null };
}

/** A table as the CSV file's text, written by the module. */
export async function writeCsvFile(header: string[], rows: Cell[][]): Promise<string | 'missing'> {
  const remote = await files();
  if (!remote) return 'missing';
  const { text } = await remote.call<WriteOutput>('write', { format: 'csv', header, rows }, { timeoutMs: WORK_MS });
  if (typeof text !== 'string') throw new Error('the module wrote no text');
  return text;
}
