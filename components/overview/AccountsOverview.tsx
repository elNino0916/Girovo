'use client';

import { useEffect, useId, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { SHOWN_GROUPINGS, listedGroups, ownGroupFigure, ownGroupsOf, shownGrouping, type ShownGrouping } from '@/lib/account-groups';
import {
  GROUP_KINDS, groupAccounts, groupKindOf, groupSum, keptStandIns, liveValue, onScreenKeys, orderAccounts, overviewFigures,
  type AccountGroup, type AccountGroupKind, type AccountGrouping, type AccountValue, type StandIn,
} from '@/lib/account-overview';
import { isCardAccount, isDepot, namesList } from '@/lib/balances';
import { dayKey, fmtIban, fmtRange, isoDate } from '@/lib/format';
import { netWorthPoints } from '@/lib/kept-balances';
import type { SerializedAccount, SerializedTransaction } from '@/lib/fints-types';
import { intlLocale, msgs } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';
import { IS_ANDROID } from '@/lib/platform';
import { BankLogo } from '../BankLogo';
import { useFints, type BankEntry } from '../FintsProvider';
import { Money } from '../Money';
import { ChevronIcon, PlusIcon, RefreshIcon, SwapVertIcon } from '../icons';
import { PrivacyToggle } from '../shell/PrivacyToggle';
import { txText } from '../transactions/model';
import { Alert, Button, DotList, FilterChip, IconButton, Menu, MenuItemRadio, Overlay, Sheet, Skeleton, cx } from '../ui';
import { accountIdent, vaultNote } from './AccountIdentity';
import { AccountDisc, BankDisc } from './AccountMarks';
import { useLastBookingShown } from './row-prefs';
import { ArrangeSheet } from './ArrangeSheet';
import { useOwnGroups } from './own-groups';
import { BalanceChart, Sparkline } from './BalanceChart';

/**
 * The Übersicht's start once there is more than one account (issue #19):
 * every account of every bank in the view at a glance, the way a bank's
 * Kontenübersicht shows them — and, a press away, each account's own page
 * (AccountHero and its Umsätze, with the way back).
 *
 * Top to bottom, as the mock the owner answered the issue with
 * (.impeccable/mocks/issue-19): the Gesamtsaldo set flat like an account's
 * balance, with how many accounts at how many banks and how fresh it is;
 * Vermögen and Verbindlichkeiten once something is owed; the kinds as filter
 * chips; then the accounts under their groups (Girokonten, Sparen & Anlegen,
 * Karten & Kredite) with each group's sum, every row with its balance and
 * its last booking. "Konten anordnen" sets the order and the grouping
 * (ArrangeSheet.tsx, kept in the vault). With "Eigene" (Girovo Next,
 * lib/account-groups.ts) the accounts stand under the user's own groups,
 * as in the desktop's sidebar: a head folds and unfolds its group and
 * carries its sum, "Weitere Konten" last. From 640px the rows are a table
 * — Konto · Letzter Umsatz · Kontostand — footed by the Gesamtsaldo.
 *
 * The figures follow the Gesamtsaldo's rules (lib/account-overview.ts): only
 * euros, only once every account they are about is known, and what is left
 * out is named. Nothing is read on its own: each read can cost an approval,
 * so a balance this session does not know says so, and "Alle Salden abrufen"
 * fetches the rest, Depots included. A row opens its account's page, where
 * a figure that failed says why.
 */
export function AccountsOverview({ pane = false }: {
  /**
   * The left pane of the Übersicht side by side (from 1280px, Dashboard
   * SplitOverview): the figure as a lead, compact rows with each account's
   * last booking, the open account marked — no table, no back and forth.
   */
  pane?: boolean;
} = {}) {
  const {
    accounts: every, accountsHidden, balances, balanceAt, portfolios, portfolioLoading, portfolioErrors, txByAccount,
    banks, bankOf, logoFiles, accountLabel, privacy, busy, wait,
    loadAllBalances, loadingAllBalances, starting, loadBalance, selectAccount, isLoadedForAppliedRange,
    txErrors, balanceErrors, loadingAccount, balanceLoading, vault, vaultStatus, openAddBank,
    activeAccount,
  } = useFints();
  const t = useT();
  const words = t.insights.accounts;
  // The accounts the user hid (the eye in "Konten anordnen", the desktop's
  // layers) stay out of the list and the Gesamtsaldo. Never every one: with
  // all of them hidden the overview shows them all rather than nothing.
  const hiddenSet = new Set(accountsHidden);
  const shownAccounts = every.filter((a) => !hiddenSet.has(a.accountNumber));
  const accounts = shownAccounts.length ? shownAccounts : every;
  const hiddenCount = every.length - accounts.length;
  const titleId = useId();
  const noteId = useId();
  const figureRef = useRef<HTMLDivElement>(null);
  const [filter, setFilter] = useState<AccountGroupKind | null>(null);
  const [arranging, setArranging] = useState(false);
  const [noteOpen, setNoteOpen] = useState(false);
  const [curveOpen, setCurveOpen] = useState(false);
  // The phone's "Hinweise" sheet: what the one line under the Gesamtsaldo leaves out (issue #22).
  const [detailsOpen, setDetailsOpen] = useState(false);
  const curveId = useId();

  // The explanation answers a press on "Anordnen"; once the vault is readable it is moot.
  useEffect(() => {
    if (vaultStatus === 'ready') setNoteOpen(false);
  }, [vaultStatus]);

  // Back from an account's page: focus returns to its row, not to <body>.
  useEffect(() => {
    if (!lastOpened) return;
    document.querySelector<HTMLElement>(`[data-account-row="${CSS.escape(lastOpened)}"]`)?.focus({ preventScroll: false });
    lastOpened = null;
  }, []);

  const failureOf = (acct: string) => txErrors[acct] ?? balanceErrors[acct];
  const loadingNow = (a: SerializedAccount) => {
    const acct = a.accountNumber;
    return isDepot(a) ? portfolioLoading === acct : loadingAccount === acct || balanceLoading === acct;
  };
  // A logged-out bank's accounts are its own fact: nothing can fetch them now.
  const gone = (a: SerializedAccount) => bankOf(a)?.state === 'loggedOut';

  // The balances kept from earlier reads (lib/kept-balances.ts), unless the user said no.
  const kept = vault?.keepBalances === false ? undefined : vault?.keptBalances;

  /**
   * What the overview knows of an account's figure (lib/account-overview.ts
   * AccountValue): this session's read, else the one kept from an earlier
   * session — dated wherever it is shown, and replaced by the next read.
   */
  const valueOf = (a: SerializedAccount): AccountValue => {
    const live = liveValue(a, balances[a.accountNumber], portfolios[a.accountNumber]);
    const k = kept?.[a.accountNumber];
    // An account the bank never reads (a Bausparvertrag whose figure came
    // with the account list once) still shows the figure kept from then;
    // a Depot whose holdings came this session without a total does not.
    if (live.state === 'known' || !k || (live.state === 'never' && portfolios[a.accountNumber] !== undefined)) return live;
    return { state: 'known', cents: k.cents, currency: k.currency, kept: true };
  };
  const isKept = (a: SerializedAccount) => {
    const v = valueOf(a);
    return v.state === 'known' && !!v.kept;
  };

  // A bank not logged in counts with the balances kept from its last
  // session, where there are any (keptStandIns); only one with none keeps
  // the Gesamtsaldo open.
  const remembered = banks.filter((b) => b.state === 'remembered');
  const { standIns, stillAbsent: absent, banks: standInBanks, hidden: standInHidden } = keptStandIns(
    remembered.map((b) => ({ name: b.bank.name, blz: b.ref?.blz ?? b.bank.blz, accounts: b.ref?.accounts })),
    kept,
    onScreenKeys(every),
    hiddenSet,
  );
  const standInUnkept = standInBanks.reduce((n, b) => n + b.unkept, 0);
  const read = overviewFigures(accounts, valueOf, absent.length, standIns);
  // While the start's reads and logins run (the provider's `starting`), no sum yet: one placeholder, not a head that changes with every account.
  const figures = starting ? { ...read, total: null, liabilities: null } : read;
  const own = useOwnGroups();
  const grouping: AccountGrouping = vault?.accountGrouping ?? 'type';
  // "Eigene" is chosen (on this device or another): the user's groups, not accountGrouping's.
  const chosen: ShownGrouping = shownGrouping(vault);
  const ordered = orderAccounts(accounts, vault?.accountOrder);
  const kinds = GROUP_KINDS.filter((k) => accounts.some((a) => groupKindOf(a) === k));
  // A kind that left the view (a bank logged out and removed) is no filter any more.
  const shownFilter = filter && kinds.includes(filter) ? filter : null;
  const groups = groupAccounts(
    shownFilter ? ordered.filter((a) => groupKindOf(a) === shownFilter) : ordered,
    grouping,
    { kindOf: groupKindOf, bankOf: (a) => bankOf(a)?.key ?? 'primary', banks: banks.map((b) => b.key) },
  );
  // The user's groups with something to show; with a kind as the filter, that kind's accounts
  // only (and no kept balances of a bank not logged in, whose kinds nobody knows).
  const ownShown = own.on
    ? listedGroups(
      ownGroupsOf(shownFilter ? ordered.filter((a) => groupKindOf(a) === shownFilter) : ordered, own.groups, (a) => a.accountNumber),
      own.groups,
      shownFilter ? [] : standIns,
    )
    : [];
  // With accounts at more than one bank, each disc carries its bank's mark.
  const severalBanks = new Set(accounts.map((a) => bankOf(a)?.key ?? 'primary')).size > 1;

  // ---- what keeps the figures open, and what fetching can still do --------
  const names = (list: SerializedAccount[]) => namesList(list.map(accountLabel));
  const loggedOut = figures.missing.filter(gone);
  const failed = figures.missing.filter((a) => !gone(a) && !loadingNow(a) && failureOf(a.accountNumber));
  const notYet = figures.missing.filter((a) => !gone(a) && !loadingNow(a) && !failureOf(a.accountNumber));
  const unreadDepots = figures.excluded.filter((e) => e.reason === 'unread').map((e) => e.account);
  const excluded = namesList([
    ...figures.excluded.map(({ account, reason, currency }) => (
      reason === 'currency' ? `${accountLabel(account)} (${currency})` : accountLabel(account)
    )),
    // A bank not logged in: its kept balances in another currency, by the bank's name.
    ...standInBanks.flatMap((b) => b.foreign.map((c) => `${b.name} (${c})`)),
  ]);
  const facts: ReactNode[] = [
    failed.length > 0 && `${t.common.fetchFailed}: ${names(failed)}`,
    notYet.length > 0 && words.notYet(names(notYet)),
    loggedOut.length > 0 && `${t.banks.state.loggedOut}: ${names(loggedOut)}`,
    absent.length > 0 && t.banks.notLoggedIn(namesList(absent)),
  ].filter(Boolean);
  // What "Alle Salden abrufen" can still fetch: not a logged-out bank's — and
  // every figure shown from an earlier read, which a read of today replaces.
  const stale = figures.counted.filter(isKept);
  const fetchable = [...figures.missing, ...unreadDepots, ...stale].filter((a) => !gone(a));
  const busyTitle = busy ? (wait.open ? words.busyApproval : words.busyFetch) : undefined;
  const loadAll = () => {
    // The button gives way to the result: focus waits on the figure for it.
    figureRef.current?.focus({ preventScroll: true });
    loadAllBalances();
  };

  // "Stand": as fresh as the oldest figure the total is made of.
  const readTimes = figures.counted.map((a) => (isKept(a)
    ? Date.parse(kept?.[a.accountNumber]?.readAt ?? '')
    : isDepot(a)
      ? (portfolios[a.accountNumber] ? Date.parse(portfolios[a.accountNumber].readAt) : NaN)
      : balanceAt[a.accountNumber] ?? NaN)).concat(standIns.map((s) => Date.parse(s.readAt))).filter(Number.isFinite);
  // The Gesamtsaldo's curve: one figure a day from the days every figure was known.
  const curve = kept ? netWorthPoints(vault?.netWorth ?? [], isoDate(new Date())) : null;
  const stand = figures.total != null && readTimes.length ? t.transactions.pending.asOf(sinceShort(Math.min(...readTimes))) : null;
  // The phone's one line (issue #22): what else there is to say opens from a chip.
  const standInLine = standInBanks.length
    ? `${t.banks.standIn(namesList(standInBanks.map((b) => b.name)))}${standInUnkept > 0 ? `, ${t.banks.standInUnkept(standInUnkept)}` : ''}`
    : '';
  const notes = [
    hiddenCount + standInHidden > 0 ? words.hiddenCount(hiddenCount + standInHidden) : '',
    figures.total != null ? standInLine : '',
    figures.total != null && excluded ? t.insights.without(excluded) : '',
  ].filter(Boolean);
  // Vermögen and Verbindlichkeiten, once something is owed (otherwise the first is the Gesamtsaldo again).
  const owing = figures.total != null && figures.liabilities != null && figures.liabilities < 0;
  const assetsList = (className: string) => (
    <dl className={className}>
      <div>
        <dt className="text-[14px] leading-5 text-ink-2">{words.assets}</dt>
        <dd><Money value={(figures.assets ?? 0) / 100} tone="plain" className="text-[16px] leading-6 font-medium text-ink" /></dd>
      </div>
      <div>
        <dt className="text-[14px] leading-5 text-ink-2">{words.liabilities}</dt>
        <dd><Money value={(figures.liabilities ?? 0) / 100} tone="plain" className="text-[16px] leading-6 font-medium text-ink" /></dd>
      </div>
    </dl>
  );
  const bankCount = new Set([...accounts.map((a) => bankOf(a)?.key ?? 'primary'), ...banks.filter((b) => b.state === 'remembered').map((b) => b.key)]).size;

  const openArrange = () => {
    if (vaultStatus !== 'ready') setNoteOpen(true);
    else setArranging(true);
  };

  /** Opens an account's page, and asks for whatever its figure still lacks. */
  const open = (a: SerializedAccount) => {
    if (busy) return;
    // Its Umsätze are loaded but brought no balance (a range that ends before
    // today): only the balance enquiry can still add it.
    const enquire = !balances[a.accountNumber] && a.canBalance && a.canStatements && isLoadedForAppliedRange(a.accountNumber);
    lastOpened = a.accountNumber;
    selectAccount(a);
    if (enquire) void loadBalance(a);
  };

  // The banks that are not logged in, one row each with the way in. Grouped
  // by bank, a bank logged out during the session says so on its band.
  // A logged-out bank whose accounts are all hidden has no band: its row stays.
  const banded = new Set(chosen === 'bank' ? groups.map((g) => g.key) : []);
  const outside = banks.filter((b) => b.state === 'remembered' || (b.state === 'loggedOut' && !banded.has(b.key)));

  const row = (a: SerializedAccount) => (
    <AccountRow
      key={a.accountNumber}
      account={a}
      label={accountLabel(a)}
      entry={bankOf(a)}
      badge={severalBanks}
      value={valueOf(a)}
      keptAt={kept?.[a.accountNumber]?.readAt ?? null}
      last={lastBooking(txByAccount[a.accountNumber])}
      loading={loadingNow(a)}
      failed={!!(isDepot(a) ? portfolioErrors[a.accountNumber] : failureOf(a.accountNumber))}
      gone={gone(a)}
      busy={busy}
      busyTitle={busyTitle}
      pane={pane}
      selected={pane && activeAccount?.accountNumber === a.accountNumber}
      onOpen={() => open(a)}
    />
  );

  return (
    <section aria-labelledby={titleId} className="min-w-0">
      {/* A phone: the head on the brand field, the accounts on the sheet under it (app/material.css). The pane has neither. */}
      <div data-field-head={pane ? undefined : ''}>
      {/* Gesamtsaldo, with "Konten anordnen" and the eye at the row's end. */}
      <div className="-mr-2 flex min-h-12 items-center justify-between gap-2">
        <h2 id={titleId} className="text-[14px] leading-5 font-medium text-ink-2 sm:text-[16px] sm:leading-6">{words.total}</h2>
        <div className="flex shrink-0 items-center gap-1">
          <IconButton
            size="md"
            className={pane ? undefined : 'sm:hidden'}
            aria-label={words.arrange}
            aria-haspopup="dialog"
            aria-describedby={noteOpen ? noteId : undefined}
            onClick={openArrange}
          >
            <SwapVertIcon size={24} />
          </IconButton>
          <Button
            variant="tertiary"
            size="sm"
            className={pane ? 'hidden' : 'max-sm:hidden'}
            iconLeft={<SwapVertIcon size={18} />}
            aria-haspopup="dialog"
            aria-describedby={noteOpen ? noteId : undefined}
            onClick={openArrange}
          >
            {words.arrangeShort}
          </Button>
          {/* Figures from an earlier read, in the Android app on a phone: a pull on the page reads
              them again; this is the same for whoever does not pull (a screen reader, a keyboard). */}
          {IS_ANDROID && !pane && figures.total != null && fetchable.length > 0 && (
            <IconButton
              size="md"
              className="sm:hidden"
              aria-label={words.loadAll}
              title={busyTitle ?? `${words.loadAll} – ${t.common.mayNeedApproval}`}
              disabled={busy}
              onClick={loadAll}
            >
              <RefreshIcon size={22} />
            </IconButton>
          )}
          <PrivacyToggle />
        </div>
      </div>

      {noteOpen && (
        <Alert tone="info" role="status" className="mt-1 mb-3" onDismiss={() => setNoteOpen(false)}>
          <span id={noteId}>{vaultNote(vaultStatus)}</span>
        </Alert>
      )}

      <div className={pane ? undefined : 'sm:flex sm:items-end sm:justify-between sm:gap-6'}>
        <div ref={figureRef} tabIndex={-1} aria-busy={loadingAllBalances || undefined} className="min-w-0 outline-none">
          {figures.total != null ? (
            <div className="flex flex-wrap items-end justify-between gap-x-4">
              <p data-balance className={cx('min-w-0 leading-none', (privacy || figures.total >= 0) && 'text-headline')}>
                <Money
                  value={figures.total / 100}
                  tone="auto"
                  split
                  // In the pane a lead (36), so the open account's balance beside it stays the larger figure.
                  className={pane ? 'text-[36px] leading-[44px] font-medium' : 'text-[48px] leading-[56px] font-medium max-sm:text-[clamp(40px,12.6vw,52px)] max-sm:leading-[60px]'}
                  centsClassName="text-[0.58em]"
                />
              </p>
              {/* The Gesamtsaldo's days, opened in place — as an account's sparkline opens its Kontoverlauf. */}
              {curve && (
                <button
                  type="button"
                  aria-expanded={curveOpen}
                  aria-controls={curveId}
                  aria-label={words.netWorth}
                  onClick={() => setCurveOpen((o) => !o)}
                  className="grid h-12 w-[112px] shrink-0 place-items-center rounded-full outline-offset-2 transition-colors duration-150 hover:bg-[color-mix(in_srgb,var(--ink)_6%,transparent)]"
                >
                  <Sparkline points={curve} />
                </button>
              )}
            </div>
          ) : starting || loadingAllBalances ? (
            <>
              <Skeleton className="mt-1 h-12 w-56 max-w-full rounded-[6px]" />
              <p className="mt-2 text-[14px] leading-5 text-ink-2">{t.insights.hero.fetchingDots}</p>
            </>
          ) : (
            // No partial sum: what is missing, and the read that completes it.
            <div className="mt-1">
              <p className="text-[22px] leading-7 font-medium text-ink">{words.pending}</p>
              {facts.length > 0 && (
                <p className="mt-1 max-w-[60ch] text-[14px] leading-5 text-ink-2"><DotList items={facts} /></p>
              )}
              {fetchable.length > 0 && (
                <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5">
                  <Button size="sm" variant="secondary" iconLeft={<RefreshIcon size={16} />} disabled={busy} title={busyTitle} onClick={loadAll}>
                    {words.loadAll}
                  </Button>
                  <span className="text-[14px] leading-5 text-ink-2">{t.common.mayNeedApproval}</span>
                </div>
              )}
            </div>
          )}
          {/* The phone (issue #22): one line, the count and the Stand, and a chip when there is
              more to say; what it says opens in a small sheet (DetailsSheet below). From 640px, every line. */}
          {!pane && (
            <div className="mt-1 flex min-h-8 items-center justify-between gap-3 sm:hidden">
              <p className="tnum min-w-0 truncate text-[14px] leading-5 text-ink-2">
                {words.countShort(accounts.length)}
                {stand && ` · ${stand}`}
              </p>
              {(notes.length > 0 || (owing && !curve)) && (
                <Button
                  variant="secondary"
                  size="xs"
                  className="-mr-1 shrink-0"
                  iconRight={<ChevronIcon dir="right" size={16} />}
                  aria-haspopup="dialog"
                  aria-label={`${notes.length ? words.notes(notes.length) : words.details}, ${words.detailsTitle}`}
                  onClick={() => setDetailsOpen(true)}
                >
                  {notes.length ? words.notes(notes.length) : words.details}
                </Button>
              )}
            </div>
          )}
          <p className={cx('tnum mt-1 text-[14px] leading-5 text-ink-2', !pane && 'max-sm:hidden')}>
            {words.count(accounts.length, bankCount)}
            {/* Hidden accounts of a bank not logged in count too: they are left out of the total as well. */}
            {hiddenCount + standInHidden > 0 && ` · ${words.hiddenCount(hiddenCount + standInHidden)}`}
            {stand && ` · ${stand}`}
          </p>
          {figures.total != null && standInBanks.length > 0 && (
            <p className={cx('text-[14px] leading-5 text-ink-2', !pane && 'max-sm:hidden')}>{standInLine}</p>
          )}
          {figures.total != null && excluded && (
            <p className={cx('text-[14px] leading-5 text-ink-2', !pane && 'max-sm:hidden')} title={words.excludedHint}>{t.insights.without(excluded)}</p>
          )}
          {/* Figures from an earlier read: the way to today's, on a phone (wider, the refresh at the chip row's end).
              In the Android app a pull reads them again (PullToRefresh), with a refresh icon in the title row. */}
          {figures.total != null && fetchable.length > 0 && (pane || !IS_ANDROID) && (
            <div className={cx('mt-1 flex flex-wrap items-center gap-x-3', !pane && 'sm:hidden')}>
              <Button
                variant="tertiary"
                size="sm"
                className="-ml-3"
                iconLeft={<RefreshIcon size={16} />}
                busy={loadingAllBalances}
                disabled={busy}
                title={busyTitle}
                onClick={loadAll}
              >
                {words.loadAll}
              </Button>
              <span className="text-[14px] leading-5 text-ink-2">{t.common.mayNeedApproval}</span>
            </div>
          )}
        </div>

        {/* Vermögen and Verbindlichkeiten — once something is owed; otherwise the first is the Gesamtsaldo again. */}
        {owing && (
          <div className={pane ? undefined : 'max-sm:hidden'}>{assetsList(pane ? 'mt-3 flex gap-8' : 'mt-4 flex gap-10 sm:mt-0 sm:mb-1 sm:shrink-0 sm:gap-12')}</div>
        )}
      </div>

      {curveOpen && curve && (
        <figure id={curveId} className="mt-4">
          <figcaption className="mb-2 flex flex-wrap items-baseline justify-between gap-x-4">
            <span className="text-[14px] leading-5 font-medium text-ink">{words.netWorth}</span>
            <span className="tnum text-[14px] leading-5 text-ink-2">{fmtRange(curve[0].date, curve[curve.length - 1].date)}</span>
          </figcaption>
          <BalanceChart points={curve} card={false} />
          <p className="mt-1 text-[12px] leading-4 text-ink-2">{words.netWorthCaption}</p>
          {/* The phone: what the total is made of, under its curve (from 640px beside the figure). */}
          {owing && !pane && <div className="sm:hidden">{assetsList('mt-3 flex gap-10')}</div>}
        </figure>
      )}

      </div>

      {detailsOpen && (
        <Overlay open onClose={() => setDetailsOpen(false)} label={words.detailsTitle} align="bottom">
          <Sheet onClose={() => setDetailsOpen(false)}>
            <h2 className="text-[18px] leading-6 font-medium text-ink">{words.detailsTitle}</h2>
            <ul className="mt-3 flex flex-col gap-2">
              {notes.map((n) => <li key={n} className="text-[14px] leading-5 text-ink-2">{n}</li>)}
            </ul>
            {owing && !curve && assetsList('mt-4 flex gap-10')}
          </Sheet>
        </Overlay>
      )}

      {/* The kinds as filters; from 640px the grouping and "Alle Salden abrufen" at the row's end. */}
      <div data-field-sheet={pane ? undefined : ''}>
      {/* The padding is room for the chips' 48dp touch targets, which the scroller would clip. */}
      <div className="-mx-4 -my-2 flex items-center gap-2 overflow-x-auto px-4 py-2 [scrollbar-width:none] sm:mx-0 sm:mt-6 sm:mb-0 sm:overflow-visible sm:p-0 [&::-webkit-scrollbar]:hidden">
        {kinds.length > 1 && (
          <div role="group" aria-label={words.filterLabel} className={pane ? 'flex min-w-0 flex-wrap gap-2' : 'flex shrink-0 gap-2 sm:flex-wrap'}>
            <FilterChip selected={!shownFilter} onClick={() => setFilter(null)}>{words.all}</FilterChip>
            {kinds.map((k) => (
              <FilterChip key={k} selected={shownFilter === k} onClick={() => setFilter(shownFilter === k ? null : k)}>
                {words.groups[k]}
              </FilterChip>
            ))}
          </div>
        )}
        {/* The pane has the grouping in "Konten anordnen" and the read under the figure. */}
        {!pane && (
          <>
            <div className="flex-1 max-sm:hidden" />
            <Menu
              label={words.grouping}
              placement="bottom-end"
              minWidth={200}
              trigger={(p) => (
                <FilterChip {...p} menu className="max-sm:hidden">{words.groupings[chosen]}</FilterChip>
              )}
            >
              {SHOWN_GROUPINGS.map((g) => (
                <MenuItemRadio
                  key={g}
                  checked={chosen === g}
                  onSelect={() => {
                    if (vaultStatus !== 'ready') setNoteOpen(true);
                    else own.choose(g);
                  }}
                >
                  {words.groupings[g]}
                </MenuItemRadio>
              ))}
            </Menu>
            {fetchable.length > 0 && (
              <IconButton
                size="md"
                className="-mr-2 max-sm:hidden"
                aria-label={words.loadAll}
                title={busyTitle ?? `${words.loadAll} – ${t.common.mayNeedApproval}`}
                disabled={busy}
                onClick={loadAll}
              >
                <RefreshIcon size={20} />
              </IconButton>
            )}
          </>
        )}
      </div>

      {/* The table's heads, from 640px; the rows say the same to a screen reader. */}
      {!pane && (
        <div aria-hidden className={cx(TABLE, 'px-5 pt-5 pb-1 text-[12px] leading-4 font-medium text-ink-2 max-sm:hidden sm:-mx-5')}>
          <span className="col-span-2">{words.columns.account}</span>
          <span>{words.columns.last}</span>
          <span className="text-right">{words.columns.balance}</span>
          <span />
        </div>
      )}

      <div className={pane ? '-mx-4 pt-1' : '-mx-4 sm:-mx-5'}>
        {own.on ? ownShown.map((g) => (
          <OwnGroupList
            key={g.id}
            id={g.id}
            name={own.nameOf(g)}
            accounts={g.accounts}
            standIns={g.standIns}
            valueOf={valueOf}
            folded={own.folded.has(g.id)}
            onToggle={() => own.toggle(g.id)}
            pane={pane}
            render={row}
          />
        )) : groups.map((g) => (
          <AccountGroupList
            key={g.key}
            group={g}
            grouping={grouping}
            entry={grouping === 'bank' ? banks.find((b) => b.key === g.key) ?? null : null}
            sum={groupSum(g.accounts, valueOf)}
            pane={pane}
            render={row}
          />
        ))}

        {outside.map((entry) => (
          <LoginRow
            key={entry.key}
            entry={entry}
            logoFile={logoFiles[entry.bank.brand]}
            onLogin={() => openAddBank({ bank: entry.bank, userId: entry.ref?.userId })}
          />
        ))}
      </div>

      {/* The footing, from 640px: the Gesamtsaldo under a rule, as a statement sums up. */}
      {figures.total != null && !shownFilter && !pane && (
        <div className={cx(TABLE_FOOT, 'mt-2 border-t border-line pt-3 max-sm:hidden')}>
          <span className="text-[16px] leading-[22px] font-medium text-ink">{words.total}</span>
          <Money value={figures.total / 100} tone="auto" className="text-right text-[16px] leading-[22px] font-medium" />
          <span />
        </div>
      )}

      {/* Once the view holds more than one bank, the way to one more is here too from 640px. */}
      {banks.length > 1 && (
        <div className="mt-2 max-sm:hidden">
          <Button variant="tertiary" size="sm" className="-ml-3" iconLeft={<PlusIcon size={16} />} onClick={() => openAddBank()}>
            {t.banks.add}
          </Button>
        </div>
      )}
      </div>

      {arranging && <ArrangeSheet onClose={() => setArranging(false)} />}
    </section>
  );
}

/** The account whose page was opened last: its row takes focus when the overview comes back. */
let lastOpened: string | null = null;

// The desktop table's columns (the mock's): the disc, the account, the last
// booking, the figure, the chevron. Its foot shares the figure's column.
const TABLE = 'grid grid-cols-[40px_minmax(0,1fr)_minmax(0,300px)_180px_24px] items-center gap-x-4';
const TABLE_FOOT = 'grid grid-cols-[minmax(0,1fr)_180px_24px] items-baseline gap-x-4';

/** A group's head and its rows: a kind or a bank with its sum, or the rows alone. */
function AccountGroupList({ group, grouping, entry, sum, pane, render }: {
  group: AccountGroup<SerializedAccount>;
  grouping: AccountGrouping;
  entry: BankEntry | null;
  sum: number | null;
  pane: boolean;
  render: (a: SerializedAccount) => ReactNode;
}) {
  const t = useT();
  const { logoFiles, openAddBank } = useFints();
  const headId = useId();
  const title = group.kind ? t.insights.accounts.groups[group.kind] : entry?.bank.name ?? null;
  return (
    <section aria-labelledby={title ? headId : undefined} aria-label={title ? undefined : t.common.account.accounts}>
      {title && grouping !== 'none' && (
        <div className={pane
          ? 'flex items-baseline justify-between gap-x-4 px-4 pt-3 pb-1'
          : 'flex items-baseline gap-x-4 px-4 pt-4 pb-1 sm:grid sm:grid-cols-[minmax(0,1fr)_180px_24px] sm:px-5 sm:pt-[18px]'}
        >
          <h3 id={headId} className="flex min-w-0 flex-1 items-center gap-2 text-[14px] leading-5 font-medium text-ink-2">
            {entry && <BankLogo brand={entry.bank.brand} size="sm" file={logoFiles[entry.bank.brand]} />}
            <span className="min-w-0 truncate">{title}</span>
            {entry?.state === 'loggedOut' && (
              <span className="shrink-0 font-normal">· {t.banks.state.loggedOut}</span>
            )}
          </h3>
          {entry?.state === 'loggedOut' ? (
            <Button
              variant="tertiary"
              size="xs"
              className="-mr-2.5 shrink-0 justify-self-end"
              onClick={() => openAddBank({ bank: entry.bank, userId: entry.ref?.userId })}
            >
              {t.banks.loginAgain}
            </Button>
          ) : sum != null ? (
            <Money value={sum / 100} tone="plain" className="shrink-0 text-right text-[14px] leading-5 font-medium text-ink-2" />
          ) : <span />}
        </div>
      )}
      <ul className={cx(grouping === 'none' && 'pt-2')}>{group.accounts.map(render)}</ul>
    </section>
  );
}

/**
 * One of the user's own groups ("Eigene"): its head, a button that folds and
 * unfolds it (kept in the vault, so the same on every device), with the name
 * and the sum by the Gesamtsaldo's rules (lib/account-groups.ts
 * ownGroupFigure; the accounts here are the ones not hidden); what the sum
 * leaves out on a line under it; then its accounts, unless folded. The head
 * is 48px high for a finger and grows with the text: once name and sum no
 * longer share a line (a large text size), the sum takes the next one.
 */
function OwnGroupList({ id, name, accounts, standIns, valueOf, folded, onToggle, pane, render }: {
  id: string;
  name: string;
  accounts: SerializedAccount[];
  /** The group's accounts at a bank not logged in, by their kept balances. */
  standIns: StandIn[];
  valueOf: (a: SerializedAccount) => AccountValue;
  folded: boolean;
  onToggle: () => void;
  pane: boolean;
  render: (a: SerializedAccount) => ReactNode;
}) {
  const t = useT();
  const { accountLabel } = useFints();
  const listId = useId();
  const figure = ownGroupFigure(accounts, valueOf, () => false, standIns);
  const without = namesList(figure.excluded.map(({ account, reason, currency }) => (
    reason === 'currency' ? `${accountLabel(account)} (${currency})` : accountLabel(account)
  )));
  return (
    <section data-own-group={id} aria-label={name}>
      <h3 className={pane ? 'px-1 pt-1' : 'px-1 pt-1 sm:px-2'}>
        <button
          type="button"
          aria-expanded={!folded}
          aria-controls={listId}
          onClick={onToggle}
          className="row-focus flex min-h-12 w-full flex-wrap items-center gap-x-2 rounded-[16px] py-2 pr-3 pl-2 text-left text-ink-2 transition-colors duration-150 hover:bg-[color-mix(in_srgb,var(--ink)_6%,transparent)]"
        >
          <ChevronIcon dir={folded ? 'right' : 'down'} size={20} className="shrink-0" />
          <span className="min-w-0 flex-[1_1_6lh] text-[14px] leading-5 font-medium break-words">{name}</span>
          <span className={cx('ml-auto shrink-0 text-right text-[14px] leading-5 font-medium', !pane && 'sm:pr-10')}>
            {figure.sum != null
              ? <Money value={figure.sum / 100} tone="plain" />
              : figure.open ? <span aria-label={t.insights.accounts.notFetched}>–</span> : null}
          </span>
        </button>
      </h3>
      {without && (
        <p className={cx('-mt-1.5 pr-4 pb-1 pl-[38px] text-[12px] leading-4 text-ink-2', !pane && 'sm:pl-[46px]')} title={t.insights.accounts.excludedHint}>
          {t.insights.without(without)}
        </p>
      )}
      <ul id={listId} hidden={folded}>{accounts.map(render)}</ul>
    </section>
  );
}

/**
 * One account: what kind (the disc, its bank's mark on it when there are
 * several banks), what you call it, its bank and the end of its number, its
 * figure, and its last booking. A phone stacks it as three lines, the
 * figures right-aligned in one column; from 640px it is a row of the table.
 * The whole row opens the account's page.
 */
function AccountRow({
  account: a, label, entry, badge, value, keptAt, last, loading, failed, gone, busy, busyTitle, pane = false, selected = false, onOpen,
}: {
  /** The pane's compact row (AccountsOverview `pane`), the open account marked. */
  pane?: boolean;
  selected?: boolean;
  account: SerializedAccount;
  label: string;
  entry: BankEntry | null;
  badge: boolean;
  value: AccountValue;
  /** When a kept figure was read (ISO): said with it. */
  keptAt: string | null;
  last: SerializedTransaction | null;
  loading: boolean;
  failed: boolean;
  gone: boolean;
  busy: boolean;
  busyTitle?: string;
  onOpen: () => void;
}) {
  const t = useT();
  const words = t.insights.accounts;
  const { balances, portfolios, logoFiles } = useFints();
  const acct = a.accountNumber;
  const depot = isDepot(a);
  const kind = groupKindOf(a);
  const card = isCardAccount(a);
  const bal = balances[acct];
  const portfolio = portfolios[acct];
  const bank = entry?.bank.name ?? '';

  // The figure, or what it waits for. A credit's or loan's balance is
  // negative by nature: ink, not the red of an overdrawn Girokonto.
  // A figure kept from an earlier read: in the variant ink, with its "Stand".
  const keptStand = value.state === 'known' && value.kept && keptAt ? t.transactions.pending.asOf(sinceShort(Date.parse(keptAt))) : null;
  const figure: ReactNode = value.state === 'known' ? (
    <span className={keptStand ? 'text-ink-2' : undefined} title={keptStand ?? undefined}>
      <Money value={value.cents / 100} currency={value.currency} tone={kind === 'credit' || depot ? 'plain' : 'auto'} />
      {keptStand && <span className="sr-only"> ({keptStand})</span>}
    </span>
  ) : loading ? (
    <span className="inline-block py-0.5 align-middle">
      <Skeleton className="h-4 w-20 rounded-[4px]" />
      <span className="sr-only">{words.fetching}</span>
    </span>
  ) : gone ? (
    <span className="font-normal text-ink-2">{t.banks.state.loggedOut}</span>
  ) : value.state === 'never' ? (
    <span className="font-normal text-ink-2">{t.insights.hero.noBalance}</span>
  ) : failed ? (
    <span className="text-red">{t.common.fetchFailed}</span>
  ) : (
    <span className="font-normal text-ink-2">{words.notFetched}</span>
  );

  // What kind of figure it is, under it in the table.
  const available = bal?.availableAmount != null && Math.round(bal.availableAmount * 100) !== Math.round(bal.balance * 100)
    ? bal.availableAmount : null;
  const figureKind: ReactNode = value.state !== 'known' ? null
    : keptStand ? <span aria-hidden>{keptStand}</span>
    : depot ? t.depot.total
      : kind === 'credit' ? (card ? t.insights.hero.cardBalance : words.loanBalance)
        : available != null ? <>{t.insights.available} <Money value={available} currency={bal?.currency} tone="plain" /></> : null;

  // The bank, and what tells the account apart: the IBAN's end on a phone, all of it in the table.
  const ident = accountIdent(a);
  const short = depot && portfolio ? t.depot.holdings(portfolio.holdings.length)
    : ident.tail ? `${ident.kind === 'card' ? `${words.card} ` : ''}··· ${ident.tail}` : '';
  const long = depot && portfolio ? t.depot.holdings(portfolio.holdings.length)
    : a.iban ? fmtIban(a.iban) : short;
  const idClass = depot ? '' : 'iban text-[13px]';

  // The last booking: who and when, its amount beside it.
  // "Letzte Buchung zeigen" off: the rows carry the account alone (Einstellungen, row-prefs.ts).
  const lastShown = useLastBookingShown();
  const lastRow = lastShown ? last : null;
  const lastWhen = last ? when(last, 'short') : '';
  const lastName = last ? txText(last).name : '';
  const lastAmount = last ? <Money value={last.amount} currency={last.currency} signed tone="credit" /> : null;
  const depotNote = depot && portfolio ? t.depot.asOf(new Intl.DateTimeFormat(intlLocale(), { hour: '2-digit', minute: '2-digit' }).format(new Date(portfolio.readAt))) : null;

  if (pane) {
    // The pane's row: kind, name over the last booking (else the end of its number), figure.
    // The open account in Material's selected list item: the secondary container, round.
    const meta = selected ? 'text-[var(--md-on-secondary-container)]' : 'text-ink-2';
    return (
      <li>
        <button
          type="button"
          data-account-row={acct}
          onClick={onOpen}
          aria-current={selected || undefined}
          aria-disabled={busy || undefined}
          title={busyTitle}
          style={selected ? { ['--disc-ring' as string]: 'var(--md-secondary-container)' } : undefined}
          className={cx(
            'row-focus group grid min-h-[60px] w-full grid-cols-[40px_minmax(0,1fr)_auto] items-center gap-x-4 rounded-[16px] px-4 py-2 text-left transition-colors duration-150',
            selected
              ? 'bg-[var(--md-secondary-container)] text-[var(--md-on-secondary-container)]'
              : 'text-ink hover:bg-[color-mix(in_srgb,var(--ink)_6%,transparent)]',
            busy ? 'cursor-progress' : 'cursor-pointer',
          )}
        >
          <AccountDisc account={a} entry={badge ? entry : null} logoFile={entry ? logoFiles[entry.bank.brand] : undefined} selected={selected} />
          <span className="min-w-0">
            <span className="block truncate text-[16px] leading-[22px] font-medium">{label}</span>
            <span className={cx('block truncate text-[14px] leading-5', meta)}>
              {lastRow ? (
                <>
                  <span className="sr-only">{words.columns.last}: </span>
                  {lastName} · {lastWhen}
                </>
              ) : depotNote ?? (
                <>
                  {bank}
                  {short && <> · <span className={idClass}>{short}</span></>}
                </>
              )}
            </span>
          </span>
          <span className="text-right text-[16px] leading-[22px] font-medium">{figure}</span>
        </button>
      </li>
    );
  }

  return (
    <li>
      <button
        type="button"
        data-account-row={acct}
        onClick={onOpen}
        aria-disabled={busy || undefined}
        title={busyTitle}
        className={cx(
          'row-focus group w-full text-left transition-colors duration-150',
          'px-4 py-2.5 hover:bg-[color-mix(in_srgb,var(--ink)_6%,transparent)] sm:rounded-[16px] sm:px-5',
          busy ? 'cursor-progress' : 'cursor-pointer',
        )}
      >
        {/* A phone: name and figure, the end of the number, the last booking and its amount.
            With several banks the bank's mark is the disc; the kind is the group's head. */}
        <span className="grid grid-cols-[40px_minmax(0,1fr)_auto] gap-x-4 sm:hidden">
          {badge && entry ? (
            <BankDisc entry={entry} logoFile={logoFiles[entry.bank.brand]} className="row-span-3 mt-0.5" />
          ) : (
            <AccountDisc account={a} entry={null} className="row-span-3 mt-0.5" />
          )}
          <span className="col-start-2 truncate text-[16px] leading-[22px] font-medium text-ink">{label}</span>
          <span className="col-start-3 text-right text-[16px] leading-[22px] font-medium text-ink">{figure}</span>
          {/* The bank's name is the disc's mark (or the same on every row): said to a screen reader only, while the number tells the rows apart. */}
          <span className="col-span-2 col-start-2 flex min-w-0 items-baseline text-[14px] leading-5 text-ink-2">
            {short ? (
              <>
                <span className="sr-only">{bank}, </span>
                <span className={cx('min-w-0 truncate', idClass)}>{short}</span>
              </>
            ) : <span className="min-w-0 truncate">{bank}</span>}
          </span>
          {lastRow ? (
            <>
              <span className="col-start-2 flex min-w-0 items-baseline text-[14px] leading-5 text-ink-2">
                <span className="sr-only">{words.columns.last}: </span>
                <span className="min-w-0 truncate">{lastName}</span>
                <span className="shrink-0 whitespace-pre"> · {lastWhen}</span>
              </span>
              <span className="col-start-3 text-right text-[14px] leading-5 text-ink-2">{lastAmount}</span>
            </>
          ) : depotNote ? (
            <span className="col-span-2 col-start-2 truncate text-[14px] leading-5 text-ink-2">{depotNote}</span>
          ) : null}
        </span>

        {/* From 640px: a row of the table. */}
        <span className={cx(TABLE, 'max-sm:hidden')}>
          <AccountDisc account={a} entry={badge ? entry : null} logoFile={entry ? logoFiles[entry.bank.brand] : undefined} />
          <span className="min-w-0">
            <span className="block truncate text-[16px] leading-[22px] font-medium text-ink">{label}</span>
            {/* The whole IBAN, which never wraps: the bank is the disc's mark with several banks, its
                group's head by bank, and with one bank the same on every row — said to a screen reader only. */}
            <span className="block truncate text-[14px] leading-5 text-ink-2">
              <span className="sr-only">{bank}{long && ', '}</span>
              {long && <span className={idClass}>{long}</span>}
            </span>
          </span>
          <span className="min-w-0 text-[14px] leading-5">
            {last ? (
              <>
                <span className="sr-only">{words.columns.last}: </span>
                <span className="block truncate text-ink">{lastName}</span>
                <span className="block truncate text-ink-2">{when(last, 'long')} · {lastAmount}</span>
              </>
            ) : depotNote ? (
              <span className="block truncate text-ink-2">{depotNote}</span>
            ) : null}
          </span>
          <span className="text-right text-[16px] leading-[22px] font-medium text-ink">
            {figure}
            {figureKind && <span className="block text-[14px] leading-5 font-normal text-ink-2">{figureKind}</span>}
          </span>
          <ChevronIcon dir="right" size={24} className="text-ink-2 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-visible:opacity-100" />
        </span>
      </button>
    </li>
  );
}

/**
 * The newest booked item of an account's loaded (or kept) Umsätze, up to
 * today: a booking the bank dated ahead ("noch nicht gebucht") is the
 * account page's to show, unless there is nothing else.
 */
function lastBooking(txs: readonly SerializedTransaction[] | undefined): SerializedTransaction | null {
  if (!txs?.length) return null;
  const today = isoDate(new Date());
  let best: SerializedTransaction | null = null;
  let bestDay = '';
  let ahead: SerializedTransaction | null = null;
  for (const tx of txs) {
    const day = dayKey(tx.entryDate) || dayKey(tx.valueDate);
    if (day > today) {
      ahead ??= tx;
      continue;
    }
    if (day > bestDay) {
      best = tx;
      bestDay = day;
    }
  }
  return best ?? ahead;
}

/**
 * When a figure was read, short enough for the line under the Gesamtsaldo:
 * "14:02 Uhr" today, "gestern, 18:02 Uhr", "2.11., 18:02 Uhr" before.
 */
export function sinceShort(ms: number): string {
  const d = new Date(ms);
  const time = msgs().shell.clock(`${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`);
  const day = isoDate(d);
  if (day === isoDate(new Date())) return time;
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  const when = day === isoDate(yesterday)
    ? msgs().format.yesterday.toLocaleLowerCase(intlLocale())
    : new Intl.DateTimeFormat(intlLocale(), { day: 'numeric', month: 'numeric' }).format(d);
  return `${when}, ${time}`;
}

/** "Heute", "Gestern", "23.10." on a phone; "Fr., 23. Oktober" in the table. */
function when(tx: SerializedTransaction, style: 'short' | 'long'): string {
  const day = dayKey(tx.entryDate) || dayKey(tx.valueDate);
  if (!day) return '';
  const today = isoDate(new Date());
  const words = msgs().format;
  if (day === today) return words.today;
  const yesterday = new Date();
  yesterday.setDate(yesterday.getDate() - 1);
  if (day === isoDate(yesterday)) return words.yesterday;
  const date = new Date(`${day}T12:00:00`);
  return new Intl.DateTimeFormat(intlLocale(), style === 'short'
    ? { day: '2-digit', month: '2-digit' }
    : { weekday: 'short', day: 'numeric', month: 'long' }).format(date);
}

/**
 * A bank of the view that is not logged in: its mark, its name, where it
 * stands, and the one way in — to its login form, the login name filled in;
 * the PIN and the approval are still the user's. Said once, here.
 */
function LoginRow({ entry, logoFile, onLogin }: { entry: BankEntry; logoFile?: string; onLogin: () => void }) {
  const t = useT();
  const again = entry.state === 'loggedOut';
  return (
    <div className="flex min-h-16 items-center gap-4 px-4 py-2.5 sm:px-5">
      <span className="grid size-10 shrink-0 place-items-center [&>span]:max-w-full">
        <BankLogo brand={entry.bank.brand} size="sm" file={logoFile} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[16px] leading-[22px] font-medium text-ink" title={entry.bank.name}>{entry.bank.name}</span>
        <span className="block text-[14px] leading-5 text-ink-2">
          {again ? t.banks.state.loggedOut : t.banks.state.remembered}
        </span>
      </span>
      <Button
        variant="secondary"
        size="xs"
        className="shrink-0"
        aria-label={again ? undefined : t.banks.alsoLogin(entry.bank.name)}
        onClick={onLogin}
      >
        {again ? t.banks.loginAgain : t.banks.login}
      </Button>
    </div>
  );
}
