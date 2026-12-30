// Every contract Girovo asks a module through, with the kinds of the user's
// data its calls carry to the module (docs/modules.md, "Access").
//
// The kernel asks a module only for a contract listed here, and only when
// the module's signed manifest names every kind the contract carries
// (permissions.data). The kinds are Core's (src-tauri/core/src/manifest.rs
// DATA_KINDS); the user is shown them before a module is installed.

import { BOOKINGS_FILES } from './bookings-files.ts';
import { DOCUMENTS_READ } from './documents-read.ts';
import { PAGE_ANALYSIS, PAGE_PAYMENTS, TILE_ANALYSIS, TILE_PAYMENTS } from './host.ts';

export type DataKind = 'documents' | 'bookings' | 'accounts' | 'receipts' | 'balances' | 'contracts' | 'budgets';

export const CONTRACT_DATA: Readonly<Record<string, readonly DataKind[]>> = {
  // A file the user hands over to be read.
  [DOCUMENTS_READ]: ['documents'],
  // A bank's export on the way in, the Umsätze with their account on the way out.
  [BOOKINGS_FILES]: ['bookings', 'accounts'],
  // Opening a module's page hands it how Girovo looks and what the user pressed there, nothing of the user's data.
  [PAGE_ANALYSIS]: [],
  // The same in every other place. A tile in Analyse is also told which month the Analyse shows.
  [TILE_ANALYSIS]: [],
  [TILE_PAYMENTS]: [],
  [PAGE_PAYMENTS]: [],
};

/** The kinds `contract` carries that `granted` does not name. Null for a contract Girovo does not know. */
export function notGranted(contract: string, granted: readonly string[]): DataKind[] | null {
  const carried = Object.prototype.hasOwnProperty.call(CONTRACT_DATA, contract) ? CONTRACT_DATA[contract] : null;
  return carried ? carried.filter((kind) => !granted.includes(kind)) : null;
}
