'use client';

// The shell's launchers, decided once: the stage's Schnellzugriffe, the
// command palette and the keyboard shortcuts all call these, so "Kontoauszug"
// means the same period and the CSV export the same file wherever it is
// started.
//
// None of them talks to the bank. Überweisen and Geld anfordern open their
// sheets (the transfer still goes through its review, Namensabgleich and
// TAN); Kontoauszug and the export work on what is already loaded.

import { useCallback, useMemo } from 'react';
import type { TxFilter } from '@/lib/app-types';
import { csvFileName, tableToCsv, transactionsTable } from '@/lib/csv';
import { saveFile, textBlob } from '@/lib/download';
import { fmtRange } from '@/lib/format';
import type { SerializedAccount, SerializedTransaction } from '@/lib/fints-types';
import { intlLocale, msgs } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';
import { unclearTransfers } from '@/lib/session-log';
import { useFints } from '../FintsProvider';
import { BOOKINGS_FILES, BOOKINGS_FILES_MAJOR, writeCsvFile } from '../modules/files';
import { askForModule } from '../modules/ModuleAsk';
import { hasModulesBridge } from '../settings/modules-store';
import { newestFirst } from '../transactions/model';
import { trackUsage } from '../telemetry/usage';

/**
 * The one CSV export, for every place that offers it (the Umsätze tile's
 * Export menu, the palette).
 *
 * What goes in the file is what the Umsätze list shows: the active account's
 * booked Umsätze of the loaded period — or just those the list's filter
 * leaves — in the list's own order. Vorgemerkte are not in it: they are not
 * bookings yet, can still change or vanish, and once booked would turn up in
 * two exports. The count in the toast is the count beside the button. The
 * file name says the days it covers, and "_gefiltert" when a search, a
 * category or a direction narrowed it.
 *
 * "Gespeichert" is said only for a file that was written: the desktop app's
 * Save-As answers first, and a dismissed dialog says nothing. A browser
 * download is confirmed by the browser itself.
 */
export function useCsvExport() {
  const { activeAccount, bank, activeBank, accountLabel, categoryOf, noteOf, toast } = useFints();

  return useCallback(async (
    rows: readonly SerializedTransaction[],
    span: { from: string; to: string },
    opts: { filtered?: boolean } = {},
  ) => {
    if (!activeAccount || !rows.length) return;
    let csv: string;
    try {
      // What Girovo knows of each booking, as a table.
      const table = transactionsTable(rows, {
        account: activeAccount,
        // The account's own bank, with more than one in the view.
        bankName: (activeBank?.bank ?? bank)?.name ?? '',
        accountLabel: accountLabel(activeAccount),
        categoryOf,
        // The user's notes go into their own file, as the last column.
        noteOf,
      });
      // The file is written by the module that offers bookings.files where there are modules, by the app's own writer elsewhere.
      let written = hasModulesBridge() ? await writeCsvFile(table.header, table.rows) : tableToCsv(table.header, table.rows);
      if (written === 'missing') {
        // Not in use (removed, or its version held back): offered, and the export goes on once it is there.
        if (!(await askForModule({ contract: BOOKINGS_FILES, major: BOOKINGS_FILES_MAJOR, title: msgs().shell.csv.module.title, purpose: msgs().shell.csv.module }))) return;
        written = await writeCsvFile(table.header, table.rows);
        if (written === 'missing') throw new Error('the module did not come into use');
      }
      csv = written;
    } catch {
      toast(msgs().shell.csv.notCreated, 'error');
      return;
    }
    try {
      const outcome = await saveFile(csvFileName(activeAccount, span, opts), textBlob(csv, 'text/csv;charset=utf-8'));
      if (outcome === 'saved') {
        const n = rows.length;
        toast(msgs().shell.csv.saved(n, new Intl.NumberFormat(intlLocale()).format(n)), 'success');
        // Usage (with the user's yes): that a file was made — not what is in it, nor how many rows.
        trackUsage('export_created', { format: 'csv', kind: 'transactions' });
      }
    } catch (e) {
      toast((e as Error).message || msgs().shell.csv.notSaved, 'error');
    }
  }, [activeAccount, bank, activeBank, accountLabel, categoryOf, noteOf, toast]);
}

/**
 * "Show me" on one account's Umsätze: a palette hit, a look at a transfer
 * whose status is unclear. It never reads from the bank. The list moves to
 * that account only when the switch is answered from the cache; otherwise it
 * opens where it is, filtered all the same, and the filter's `lookup` makes
 * it name the account it could not show and offer the switch as a step of
 * its own (it may need an approval). An empty search on the wrong account
 * must never read as "not there" — least of all for an order that may have
 * moved money. `sentAt` (epoch ms): when that order went out, so a list
 * fetched before it says it cannot hold it yet.
 */
export function useShowOnAccount() {
  const { activeAccount, busy, isLoadedForAppliedRange, selectAccount, showTransactions } = useFints();
  return useCallback((account: SerializedAccount | undefined, filter: Partial<TxFilter>, sentAt?: number) => {
    if (!account) {
      showTransactions(filter);
      return;
    }
    const elsewhere = account.accountNumber !== activeAccount?.accountNumber;
    if (elsewhere && !busy && isLoadedForAppliedRange(account.accountNumber)) selectAccount(account);
    showTransactions({
      ...filter,
      lookup: { accountNumber: account.accountNumber, ...(sentAt && Number.isFinite(sentAt) ? { sentAt } : {}) },
    });
  }, [activeAccount, busy, isLoadedForAppliedRange, selectAccount, showTransactions]);
}

/**
 * The look before a logout (or an update's restart, which is one) over
 * transfers whose status is unclear — the safe answer of that decision. One
 * order: its payee's Umsätze, on its own account (useShowOnAccount). Several:
 * Mitteilungen, where each has its own way to look.
 */
export function useLookAtUnclear() {
  const { activity, accounts, setInboxOpen } = useFints();
  const t = useT();
  const showOnAccount = useShowOnAccount();
  const unclear = useMemo(() => unclearTransfers(activity), [activity]);
  const one = unclear.length === 1 ? unclear[0] : null;
  const look = useCallback(() => {
    if (!one) {
      setInboxOpen(true);
      return;
    }
    showOnAccount(accounts.find((a) => a.accountNumber === one.accountNumber), { query: one.iban }, Date.parse(one.at));
  }, [one, accounts, setInboxOpen, showOnAccount]);
  return { unclear, one, look, lookLabel: one ? t.shell.lookAtUnclear.one : t.shell.lookAtUnclear.several };
}

export type ShellActions = ReturnType<typeof useShellActions>;

export function useShellActions() {
  const {
    accounts, activeAccount, transactions, statementInfo, loadingAccount,
    accountLabel, toast, openTransfer, openShare, printStatement, setPaletteOpen,
  } = useFints();
  const t = useT();
  const saveCsv = useCsvExport();

  const acct = activeAccount?.accountNumber ?? null;
  const info = acct ? statementInfo[acct] : undefined;
  // What the documents describe is what was fetched — never a control's range.
  const loaded = !!activeAccount && !!transactions && !!info && loadingAccount !== acct;
  const rangeLabel = info ? fmtRange(info.from, info.to) : '';
  const booked = loaded ? (transactions?.length ?? 0) : 0;

  const canTransfer = useMemo(() => accounts.some((a) => a.canTransfer), [accounts]);
  const canShare = useMemo(() => accounts.some((a) => !!a.iban), [accounts]);

  const transfer = useCallback(() => openTransfer(), [openTransfer]);
  const share = useCallback(() => openShare(), [openShare]);

  // Why there is no Kontoauszug yet, in words a press can show — a disabled
  // button would only say it in a tooltip, which keyboard and touch never see.
  const statementHint = !activeAccount || loaded ? ''
    : !activeAccount.canStatements
      ? t.shell.statementHint.noTransactions
      : loadingAccount === acct
        ? t.shell.statementHint.loading
        : t.shell.statementHint.notLoaded;

  const statement = useCallback(() => {
    if (!loaded || !info) {
      if (statementHint) toast(statementHint, 'info');
      return;
    }
    printStatement(info.from, info.to);
  }, [loaded, info, printStatement, statementHint, toast]);

  /** Every booked Umsatz of the loaded period — "Alle Umsätze als CSV". */
  const exportCsv = useCallback(() => {
    if (!loaded || !transactions || !info) return;
    void saveCsv(newestFirst(transactions), { from: info.from, to: info.to });
  }, [loaded, transactions, info, saveCsv]);

  /**
   * The Umsätze search, for "/": the search view (components/CommandPalette.tsx),
   * the Übersicht's head, which finds the bookings among everything else.
   */
  const focusSearch = useCallback(() => setPaletteOpen(true), [setPaletteOpen]);

  return {
    canTransfer, transfer,
    canShare, share,
    canStatement: loaded, statement,
    /** Why the Kontoauszug is not there yet ('' once it is). */
    statementHint,
    /** "GiroKomfort, 05.07.–03.10.2026" — whose statement, and which period. */
    statementSubject: activeAccount && rangeLabel ? `${accountLabel(activeAccount)}, ${rangeLabel}` : '',
    /** A file with nothing but a header row helps nobody. */
    canExport: booked > 0, exportCsv,
    /** Whether the active account's statement is loaded (a statement may be empty). */
    loaded,
    focusSearch,
    /** "05.07.–03.10.2026" — the loaded period of the active account, or ''. */
    rangeLabel,
  };
}
