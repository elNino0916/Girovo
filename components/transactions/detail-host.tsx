'use client';

// One Umsatzdetails drawer for the whole overview.
//
// Overlays render in place (never portalled — they must stay inside the
// print:hidden wrapper), and a sticky element is its own stacking context, so
// a drawer rendered from inside one could slide under the masthead. The
// drawer is therefore hosted by the Umsätze list in the main column; whoever
// opens a booking only asks for it.

import { useEffect, useSyncExternalStore } from 'react';
import type { SerializedAccount, SerializedTransaction } from '@/lib/fints-types';
import { rowKey } from './model';
import { TxDetail } from './TxDetail';

type Shown = { tx: SerializedTransaction; pending: boolean; account?: SerializedAccount } | null;

let shown: Shown = null;
let hosts = 0;
const listeners = new Set<() => void>();

const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

/**
 * Opens the drawer on a booking — `pending` for a Vormerkposten. `account`:
 * the booking's own, where it may not be the active one (the frame's ledger
 * of several accounts); its receipt, Beleg and transfers then follow it.
 */
export function openTxDetail(tx: SerializedTransaction, pending = false, account?: SerializedAccount): void {
  shown = { tx, pending, account };
  emit();
}

export function closeTxDetail(): void {
  if (!shown) return;
  shown = null;
  emit();
}

export function TxDetailHost() {
  const current = useSyncExternalStore(subscribe, () => shown, () => null);

  useEffect(() => {
    hosts++;
    emit();
    return () => {
      hosts--;
      // The last host gone (a logout, an account without Umsätze): nothing
      // may reopen later on a booking from a session that has ended.
      if (hosts === 0) shown = null;
      emit();
    };
  }, []);

  if (!current) return null;
  // Keyed by the booking, so the drawer's own state (the category choice)
  // never carries over to the next one.
  return <TxDetail key={rowKey(current.tx)} tx={current.tx} pending={current.pending} account={current.account} onClose={closeTxDetail} />;
}
