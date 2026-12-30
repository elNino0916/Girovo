'use client';

// "Umsatzanalyse" — where the money went, read from the bookings that are
// already loaded. Nothing on this tab asks the bank for anything except the
// one explicit "Umsätze für 12 Monate abrufen" button, which goes through the
// same applyRange path (and the same TAN gate) as the Umsätze period control.
//
// Every figure states its basis: which account(s), which days, how many
// bookings, and that Umbuchungen between the user's own accounts were not
// counted. Figures that are averages say over how many complete months.
// The 12-month button is the tab's one control that asks the bank, so the
// approval note stands beside it. Every "show me those bookings" opens the
// Umsätze list on exactly the days the figure counted.
//
// On Android with Gemini Nano, "Frag deine Umsätze" (components/insights/Ask.tsx)
// heads the tab: a question read into a search, answered from these bookings.
//
// Two of the user's own things sit beside the figures: the Monatsbudgets
// (components/insights/Budgets.tsx), compared with the month on view, and
// the Kategorie-Check (components/insights/CategoryCheck.tsx), how the
// automatic categories fared with the bookings in view. Both are worked out
// here too, and neither leaves the machine.
//
// The period and the accounts live in the provider, not here: a look at the
// Umsätze and back finds the analysis where it was left.

import { GoalsSection } from './overview/SavingsGoal';
import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { CategoryProgress } from './android/CategoryProgress';
import { useFints } from './FintsProvider';
import { Money, usePrivacy } from './Money';
import { Button, DotList, EmptyState, ErrorState, Segmented, Spinner } from './ui';
import type { Counterparty } from '@/lib/analytics';
import { bookingDay, periodTotals } from '@/lib/analytics';
import type { TxFilter } from '@/lib/app-types';
import { namesList } from '@/lib/balances';
import { averageByCategory } from '@/lib/budgets';
import type { CategoryId } from '@/lib/categories';
import { categoryDef, categoryLabel, counterpartyName, intermediaryName } from '@/lib/categories';
import type { SerializedTransaction } from '@/lib/fints-types';
import { dayKey, fmtAmountInput, fmtIban, fmtMonth, fmtRange, prettyBookingText } from '@/lib/format';
import { TILE_ANALYSIS, type AnalysisView } from '@/lib/contracts/host';
import { hostBudgetForm, hostBudgets } from '@/lib/module-screens';
import { useT } from '@/lib/i18n/react';
import {
  WHOLE_RANGE, averageExpense, defaultPeriod, firstBookingDay, loadedPeers, useMonths, usePeriodFigures, useScopeData,
} from './insights/analysis-model';
import {
  AnalysisSkeleton, CategoryBreakdown, LargestExpenses, MonthlyComparison, PeriodPicker, TopPayees,
  periodLabel,
} from './insights/AnalysisParts';
import { AnalysisAskHead } from './insights/AskThread';
import { BudgetDialog, BudgetTile } from './insights/Budgets';
import { TaxYearTile } from './insights/TaxYear';
import { categoryGlyph } from './icons';
import { setAnalysisLink, type AnalysisLink } from './modules/analysis-link';
import { ModuleSurfaces } from './modules/ModuleSurface';
import { AnalysisModuleTiles } from './modules/ModuleTiles';
import { hasModulesBridge } from './settings/modules-store';
import { CategoryCheckDrawer, CategoryCheckSummary, useCategoryCheck } from './insights/CategoryCheck';
import { useRecurringModel } from './insights/recurring-model';
import { LoadHistoryButton, YEAR_SPAN, fmtDayKey, spanDays, useShowInList } from './insights/shared';
import { useLayers } from './overview/layers';
import { useDesktopFrame } from './shell/frame';

/** One of the figures beside the lead: a label over its value on a wide window, a line of the two on a phone; a note under the label. */
function SummaryFigure({ label, sub, children }: { label: React.ReactNode; sub?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2 sm:flex-col sm:items-start sm:justify-start sm:gap-0.5 sm:py-0">
      <dt className="min-w-0 text-[14px] leading-5 text-ink-2">
        <span className="block">{label}</span>
        {sub && <span className="block text-[12px] leading-4 sm:hidden">{sub}</span>}
      </dt>
      <dd className="shrink-0 text-[16px] leading-6 font-medium text-ink">
        {children}
        {/* Under the value there, so the figures of the row stay on one line. */}
        {sub && <span className="hidden text-[12px] leading-4 font-normal text-ink-2 sm:block">{sub}</span>}
      </dd>
    </div>
  );
}

export function Analysis() {
  const {
    activeAccount, accounts, transactions, txByAccount, statementInfo, categoryOf, loadingAccount, txError,
    busy, accountLabel, showTransactions, refreshAccount,
    analysisPeriod, setAnalysisPeriod, analysisScope, setAnalysisScope,
    vault, vaultStatus, setBudgets,
  } = useFints();
  const headingId = useId();
  const privacy = usePrivacy();
  const t = useT();
  const words = t.insights.analysis;
  // In the desktop app the Monatsbudgets are a module's tile (lib/contracts/host.ts "tile.analysis"): what it is
  // handed is what is on view here, read when the module asks (components/modules/analysis-link.ts).
  const modular = hasModulesBridge();
  const linkNow = useRef<AnalysisLink | null>(null);
  linkNow.current = null;
  useEffect(() => (modular ? setAnalysisLink(() => linkNow.current) : undefined), [modular]);

  // The desktop's frame: the ticked accounts are the basis ("Konten als
  // Ebenen") — several make the analysis across accounts, one its own.
  const frame = useDesktopFrame();
  const { shown } = useLayers();
  // The basis among the ticked: the active account when it is one of them
  // and loaded, else the first loaded ticked one, else the active one if
  // ticked, else the first ticked. Never an unticked account.
  const activeShown = !!activeAccount && shown.some((a) => a.accountNumber === activeAccount.accountNumber);
  const loadedOf = (a: { accountNumber: string }) => !!txByAccount[a.accountNumber] || (a === activeAccount && !!transactions);
  const framedBase = !frame
    ? activeAccount
    : (activeShown && activeAccount && loadedOf(activeAccount) ? activeAccount : null)
      ?? shown.find(loadedOf)
      ?? (activeShown ? activeAccount : shown[0] ?? null);
  const data = useScopeData(frame
    ? {
      scope: shown.length > 1 ? 'all' : 'account',
      activeAccount: framedBase,
      accounts: shown,
      transactions: framedBase ? txByAccount[framedBase.accountNumber] ?? (framedBase === activeAccount ? transactions : null) : null,
      txByAccount,
      statementInfo,
    }
    : { scope: analysisScope, activeAccount, accounts, transactions, txByAccount, statementInfo });
  const months = useMonths(data, categoryOf);
  // Until the user picks one, the last complete month: the question is
  // "where did the money go this month", and households think in months.
  const period = analysisPeriod ?? defaultPeriod(months);

  // Recognised contracts and cash withdrawals are shown elsewhere (Verträge,
  // Top-Empfänger); "Größte Einzelausgaben" is for the one-off ones.
  const recurring = useRecurringModel();
  const contractTxs = useMemo(() => {
    const set = new Set<SerializedTransaction>();
    for (const s of [...recurring.income, ...recurring.expense, ...recurring.ended]) for (const tx of s.transactions) set.add(tx);
    return set;
  }, [recurring.income, recurring.expense, recurring.ended]);
  const notOneOff = useCallback(
    (tx: SerializedTransaction) => contractTxs.has(tx) || categoryOf(tx).id === 'cash',
    [contractTxs, categoryOf],
  );

  const figures = usePeriodFigures(data, months, period, categoryOf, notOneOff);
  const average = useMemo(() => averageExpense(months), [months]);

  // A period that no longer exists (another account, a new range) falls back
  // to the default instead of showing an empty month.
  useEffect(() => {
    if (analysisPeriod && analysisPeriod !== WHOLE_RANGE && months.length && !months.some((m) => m.month === analysisPeriod)) {
      setAnalysisPeriod(null);
    }
  }, [months, analysisPeriod, setAnalysisPeriod]);

  // Said once the figures above have changed — a month picked in the chart
  // below the fold re-scopes tiles the eye may not see. What was picked is
  // kept (a month, or null for the whole range), not the sentence: that is
  // said in the language on screen.
  const [announcedMonth, setAnnouncedMonth] = useState<{ month: string | null } | null>(null);
  const choosePeriod = useCallback((p: string) => {
    setAnalysisPeriod(p);
    const m = months.find((x) => x.month === p);
    setAnnouncedMonth((prev) => (prev && prev.month === (m?.month ?? null) ? prev : { month: m?.month ?? null }));
  }, [setAnalysisPeriod, months]);
  const announced = announcedMonth ? words.nowShowing(announcedMonth.month ? fmtMonth(announcedMonth.month) : null) : '';

  const peers = useMemo(
    () => loadedPeers(activeAccount, accounts, txByAccount, statementInfo).peers,
    [activeAccount, accounts, txByAccount, statementInfo],
  );

  const categoryName = useCallback((tx: SerializedTransaction) => categoryLabel(categoryOf(tx).id), [categoryOf]);

  const openOn = useShowInList();

  // ---- Monatsbudgets and the Kategorie-Check ------------------------------
  const budgets = vault?.budgets;
  const hasBudgets = !!budgets && Object.keys(budgets).length > 0;
  const [budgetsOpen, setBudgetsOpen] = useState(false);
  const [checkOpen, setCheckOpen] = useState(false);
  // What a category cost in an average complete month — a guide in the
  // budget dialog, worked out only while it is open.
  const averages = useMemo(() => {
    if (!budgetsOpen || !data) return new Map<CategoryId, number>();
    const opts = { categoryOf, currency: data.currency };
    const complete = months.filter((m) => m.complete);
    return averageByCategory(complete.map((m) => periodTotals(data.txs, { ...opts, from: m.from, to: m.to }).byCategory));
  }, [budgetsOpen, data, months, categoryOf]);
  // The check covers what the toolbar covers: the accounts in scope, the period picked.
  const checkTxs = useMemo(() => {
    if (!data || !figures) return [];
    return data.txs.filter((tx) => {
      const day = bookingDay(tx);
      return day >= figures.from && day <= figures.to;
    });
  }, [data, figures]);
  const check = useCategoryCheck(checkTxs);

  // The days every drill-down carries: the list then holds exactly the
  // bookings the figure counted. Left out when they are the whole loaded
  // range of the account the list shows.
  const ownInfo = activeAccount ? statementInfo[activeAccount.accountNumber] : undefined;
  const drill = useMemo((): Partial<TxFilter> => {
    if (!figures || !data) return {};
    const whole = !!ownInfo && figures.from === ownInfo.from && figures.to === ownInfo.to;
    return {
      ...(whole ? {} : { from: figures.from, to: figures.to }),
      ...(data.scope === 'all' ? { acrossAccounts: true } : {}),
    };
  }, [figures, data, ownInfo]);

  const showCategory = useCallback((id: CategoryId) => {
    // A category that can go either way (fees, "Sonstiges") is shown from its
    // spending side, the side this tile counted.
    showTransactions(categoryDef(id).direction === 'both' ? { ...drill, category: id, dir: 'out' } : { ...drill, category: id });
  }, [showTransactions, drill]);

  // The payee's debits — and, when the row's figure has refunds netted into
  // it, those too, so the list holds exactly the bookings the row counted.
  // Cash is a category, not a payee; a shop paid through PayPal is found by
  // its name in the purpose, not by PayPal's IBAN.
  const showPayee = useCallback((p: Counterparty) => {
    const dir = p.offsets > 0 ? {} : { dir: 'out' as const };
    if (p.cash) {
      openOn(p.sample, { ...drill, category: 'cash', dir: 'out' });
      return;
    }
    openOn(p.sample, { ...drill, ...dir, query: p.iban ? fmtIban(p.iban) : p.name });
  }, [openOn, drill]);

  // One booking, found again in the list by its counterparty and its exact
  // signed amount — the search box then says plainly what it is showing.
  // With "Beträge ausblenden" on, the amount stays out of that visible box:
  // the counterparty (by IBAN where there is one) and the direction narrow
  // the list instead, and its amounts stay masked.
  const showBooking = useCallback((tx: SerializedTransaction) => {
    const who = counterpartyName(tx) || prettyBookingText(tx.bookingText);
    if (privacy) {
      // An intermediary's IBAN would find every shop it serves; the shop's name finds this one.
      const iban = intermediaryName(tx) ? '' : (tx.remoteIban || '').trim();
      openOn(tx, { ...drill, query: iban ? fmtIban(iban) : who, dir: tx.amount < 0 ? 'out' : 'in' });
      return;
    }
    const amount = `${tx.amount < 0 ? '-' : ''}${fmtAmountInput(Math.abs(tx.amount))}`;
    openOn(tx, { ...drill, query: [who, amount].filter(Boolean).join(' ') });
  }, [openOn, privacy, drill]);

  // ---- states before there is anything to analyse ------------------------
  // In the frame these are the ticked basis's, not the active account's.
  const baseAccount = frame ? framedBase : activeAccount;
  const baseTx = frame
    ? (framedBase ? txByAccount[framedBase.accountNumber] ?? (framedBase === activeAccount ? transactions : null) : null)
    : transactions;
  if (frame && !shown.length) {
    return <p className="py-10 text-[16px] leading-6 text-ink-2">{t.shell.frame.noneShown}</p>;
  }
  if (!baseAccount) {
    return (
      <section className="panel" aria-label={words.label}>
        <EmptyState illustration="chart" title={words.noAccount}>
          {words.noAccountHint}
        </EmptyState>
      </section>
    );
  }
  const loading = loadingAccount === baseAccount.accountNumber;
  if (!baseTx) {
    if (txError && !loading && baseAccount === activeAccount) {
      return (
        <section className="panel" aria-label={words.label}>
          <ErrorState title={words.loadFailed} onRetry={() => refreshAccount(baseAccount)} busy={busy}>
            {txError}
          </ErrorState>
        </section>
      );
    }
    if (!baseAccount.canStatements) {
      return (
        <section className="panel" aria-label={words.label}>
          <EmptyState illustration="chart" title={t.insights.bookings.noneForAccount}>
            {words.unsupported(accountLabel(baseAccount))}
          </EmptyState>
        </section>
      );
    }
    if (!loading) {
      // Not loaded and not on its way — loading is the user's call, since it
      // may need a TAN.
      return (
        <section className="panel" aria-label={words.label}>
          <EmptyState
            illustration="chart"
            title={words.notLoaded}
            action={<Button variant="primary" size="sm" disabled={busy} onClick={() => refreshAccount(baseAccount)}>{t.insights.bookings.load}</Button>}
          >
            {words.notLoadedHint(accountLabel(baseAccount))}
          </EmptyState>
        </section>
      );
    }
    return (
      <div role="status" aria-label={t.insights.bookings.loading}>
        <AnalysisSkeleton />
      </div>
    );
  }
  if (!data || !figures) return null;

  const { totals } = figures;
  const rangeText = fmtRange(data.from, data.to);
  const pLabel = periodLabel(period, months, rangeText);
  const selectedMonth = period === WHOLE_RANGE ? null : months.find((m) => m.month === period) ?? null;
  const loadedSpan = spanDays(data.from, data.to);
  const showHistoryButton = !ownInfo || spanDays(ownInfo.from, ownInfo.to) < YEAR_SPAN;
  // It fetches the active account's year: with every account counted, it says whose.
  const yearLabel = data.scope === 'all' ? t.insights.loadYear.labelFor(accountLabel(baseAccount)) : undefined;
  const empty = data.txs.length === 0;
  const first = firstBookingDay(data);
  const lateStart = months.some((m) => m.noData) && !!first;

  // How this month compares with the other complete months — never with an
  // average it is part of, and only when both sides are whole months, so a
  // half October is never "40 % below".
  let versusAverage: string | null = null;
  const others = selectedMonth?.complete ? averageExpense(months, { except: selectedMonth.month, min: 1 }) : null;
  if (selectedMonth && others && others.value > 0) {
    const diff = (selectedMonth.expense - others.value) / others.value;
    const pct = Math.round(Math.abs(diff) * 100);
    const basis = others.months.length === 1
      ? words.versus.month(fmtMonth(others.months[0].month).split(' ')[0])
      : words.versus.average(others.months.length);
    versusAverage = pct === 0
      ? words.versus.same(basis)
      : diff > 0 ? words.versus.more(pct, basis) : words.versus.less(pct, basis);
  }

  const scopeNames = data.accounts.map((acc) => accountLabel(acc));
  const peerNames = peers.map((acc) => accountLabel(acc));
  // The month the budgets offer while the whole range is on view: the newest with bookings.
  const newestMonth = [...months].reverse().find((m) => !m.noData) ?? null;
  const view: AnalysisView = { month: selectedMonth?.month ?? null, newest: newestMonth?.month ?? null, scope: '' };
  if (modular) {
    const sessionOnly = vaultStatus !== 'ready';
    linkNow.current = {
      view,
      budgets: () => hostBudgets({
        budgets, month: selectedMonth, spending: totals.byCategory, currency: data.currency, today: dayKey(new Date()), sessionOnly, icon: categoryGlyph,
      }),
      // What a category cost in an average complete month, worked out when the form asks.
      form: () => {
        const opts = { categoryOf, currency: data.currency };
        const complete = months.filter((m) => m.complete);
        const usual = averageByCategory(complete.map((m) => periodTotals(data.txs, { ...opts, from: m.from, to: m.to }).byCategory));
        return hostBudgetForm({ budgets, averages: usual, currency: data.currency, sessionOnly, icon: categoryGlyph });
      },
      show: showCategory,
      showMonth: (month) => {
        if (!months.some((m) => m.month === month && !m.noData)) return false;
        choosePeriod(month);
        return true;
      },
    };
  }

  return (
    <div className="min-w-0 space-y-4 sm:space-y-6">
      {/* Girovo Next: last month's recap, the way into a conversation about it (or, on a phone that can't ask, why). */}
      <AnalysisAskHead data={data} />

      {/* ---- Toolbar, basis and the headline figures --------------------- */}
      <section className="panel overflow-hidden" aria-labelledby={headingId}>
        <h2 id={headingId} className="sr-only">{words.overview}</h2>
        <p className="sr-only" aria-live="polite">{announced}</p>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-4 pt-4 sm:px-5 sm:pt-5">
          <div className="flex w-full min-w-0 flex-wrap items-center gap-2 sm:w-auto">
            {peers.length > 0 && !frame && (
              <Segmented
                aria-label={words.scope.label}
                size="sm"
                value={data.scope}
                onChange={setAnalysisScope}
                options={[
                  { value: 'account', label: words.scope.account },
                  { value: 'all', label: words.scope.all },
                ]}
              />
            )}
            <PeriodPicker
              period={period}
              months={months}
              rangeText={rangeText}
              onChange={choosePeriod}
              disabled={empty}
            />
          </div>
          {loading && (
            <span role="status" className="inline-flex items-center gap-2 text-[13px] text-ink-2">
              <Spinner size={14} /> {t.insights.bookings.loadingDots}
            </span>
          )}
        </div>

        {/* Android: the sums move while Gemini Nano fills in categories. */}
        <CategoryProgress className="px-4 pt-3 sm:px-5" />

        {/* Nothing booked means nothing to sum — a row of 0,00 € would read
            as a finding. The empty tile below says what is going on instead. */}
        {empty ? (
          <div className="h-4 sm:h-5" />
        ) : (
          <>
            {/* The month's spending leads, the figure people open the Analyse for, with how it
                compares; the other three stay quiet: beside it on a wide window, as the
                Übersicht's month, under it on a phone, a label and a value each. */}
            <div
              className="px-4 pt-4 pb-2 transition-opacity duration-200 sm:flex sm:flex-wrap sm:items-end sm:justify-between sm:gap-x-10 sm:gap-y-4 sm:px-5 sm:pt-5"
              style={{ opacity: loading ? 0.55 : 1 }}
            >
              <div className="min-w-0">
                <p className="text-[14px] leading-5 font-medium text-ink-2">{t.common.booking.spending}</p>
                <p data-figure className="leading-none">
                  <Money value={totals.expense} currency={data.currency} tone="plain" split className="text-[36px] leading-[44px] font-medium" centsClassName="text-[0.58em]" />
                </p>
                {versusAverage && <p className="mt-1 text-[14px] leading-5 text-ink-2">{versusAverage}</p>}
              </div>
              <dl className="mt-3 sm:mt-0 sm:flex sm:flex-wrap sm:gap-x-10 sm:gap-y-3">
                <SummaryFigure label={t.insights.income}>
                  <Money value={totals.income} currency={data.currency} tone="plain" />
                </SummaryFigure>
                {/* The sign says it. */}
                <SummaryFigure label={t.common.booking.difference}>
                  <Money value={totals.net} currency={data.currency} signed tone="credit" />
                </SummaryFigure>
                <SummaryFigure
                  label={<>{words.average.label}<span className="sr-only"> ({words.average.spoken})</span></>}
                  sub={average ? words.average.fromMonths(average.months.length) : words.average.needsTwo}
                >
                  {average ? <Money value={average.value} currency={data.currency} tone="plain" /> : <span className="text-ink-2">{words.average.tooShort}</span>}
                </SummaryFigure>
              </dl>
            </div>
          </>
        )}
      </section>

      {empty ? (
        <section className="panel" aria-label={t.insights.bookings.none}>
          <EmptyState
            illustration="chart"
            title={t.insights.bookings.noneInRange}
            action={showHistoryButton ? <LoadHistoryButton layout="centered" note label={yearLabel} /> : undefined}
          >
            {words.emptyRange(rangeText, loadedSpan)}
            {showHistoryButton && ` ${words.emptyRangeLonger}`}
          </EmptyState>
        </section>
      ) : (
        // Two independent columns on wide screens, so a long category list
        // doesn't leave a hole under the month chart. Narrower, the columns
        // stack one after the other — the order of the markup, which is also
        // the order Tab and a screen reader take at every width.
        <div
          className="flex flex-col gap-4 transition-opacity duration-200 sm:gap-6 desk:grid desk:grid-cols-[minmax(0,1.08fr)_minmax(0,1fr)] desk:items-start"
          style={{ opacity: loading ? 0.55 : 1 }}
          aria-busy={loading || undefined}
        >
          <div className="flex min-w-0 flex-col gap-4 sm:gap-6">
            <CategoryBreakdown
              rows={totals.byCategory}
              total={totals.expense}
              currency={data.currency}
              onShow={showCategory}
              // The way to budgets while there are none; once set, their tile carries it.
              actions={!hasBudgets && !modular && (
                <Button variant="tertiary" size="xs" className="max-sm:-ml-3" onClick={() => setBudgetsOpen(true)}>{t.budgets.budget.set}</Button>
              )}
              footer={check.total > 0 && <CategoryCheckSummary check={check} onOpen={() => setCheckOpen(true)} />}
            />
            {/* The Monatsbudgets: in the desktop app a module's tile, and so is every other module that fills this place. */}
            {modular && <ModuleSurfaces slot={TILE_ANALYSIS} major={1} view={view} />}
            {hasBudgets && !modular && (
              <BudgetTile
                budgets={budgets}
                month={selectedMonth}
                spending={totals.byCategory}
                currency={data.currency}
                newest={newestMonth}
                onShowMonth={choosePeriod}
                onShow={showCategory}
                onEdit={() => setBudgetsOpen(true)}
              />
            )}
            <LargestExpenses
              items={figures.biggest}
              categoryName={categoryName}
              onShow={showBooking}
            />
          </div>
          <div className="flex min-w-0 flex-col gap-4 sm:gap-6">
            <MonthlyComparison months={months} currency={data.currency} selected={period} onSelect={choosePeriod} />
            <TopPayees
              payees={figures.payees}
              expense={totals.expense}
              currency={data.currency}
              categoryName={categoryName}
              onShow={showPayee}
            />
          </div>
        </div>
      )}

      {/* What the figures count, and the one control here that asks the bank for more: under what they qualify. */}
      <div className="panel">
        {/* The range never splits at its dash, and no dot is left hanging at
            a line's end where the facts wrap. */}
        <p className="px-4 text-[14px] leading-5 text-ink-2 sm:px-5">
          {/* The period is the picker's, the account the only one unless there
              are several, and where it was worked out goes without saying. */}
          <DotList
            items={[
              accounts.length > 1 && t.insights.basis(namesList(scopeNames)),
              t.insights.count.bookings(totals.count),
              // The other accounts are one switch away — and a card's purchases
              // are there, not here, when this account pays the card's bill
              // as an Umbuchung.
              data.scope === 'account' && peers.length > 0 && t.insights.without(namesList(peerNames)),
              totals.excluded > 0 && words.transfersLeftOut(totals.excluded),
              lateStart && <span className="whitespace-nowrap">{words.firstBooking(fmtDayKey(first))}</span>,
              data.clipped && words.commonPeriod,
              data.otherCurrencyAccounts > 0 && words.otherCurrencyAccounts(data.otherCurrencyAccounts),
              totals.otherCurrency > 0 && words.foreignBookings(totals.otherCurrency),
            ]}
          />
        </p>
        {!empty && showHistoryButton && (
          <div className="px-4 pt-2 sm:px-5">
            <LoadHistoryButton variant="tertiary" flush note label={yearLabel} />
          </div>
        )}
      </div>

      {/* The year's bookings for the tax return, whatever the period on view. In the desktop
          app it is a module with a page of its own, and so is every other module that fills
          this place; where no module runs (the phone), it is built in. */}
      {modular ? <AnalysisModuleTiles /> : <TaxYearTile />}

      {/* Overlays render in place (never portalled); this column is no stacking context. */}
      <BudgetDialog
        open={budgetsOpen && !modular}
        onClose={() => setBudgetsOpen(false)}
        budgets={budgets ?? {}}
        averages={averages}
        currency={data.currency}
        sessionOnly={vaultStatus !== 'ready'}
        onSave={setBudgets}
      />
      <CategoryCheckDrawer
        open={checkOpen}
        onClose={() => setCheckOpen(false)}
        check={check}
        basis={[
          t.insights.basis(namesList(scopeNames)),
          <span className="whitespace-nowrap">{pLabel}</span>,
        ]}
      />

      {/* Sparziele: every goal with its account (components/overview/SavingsGoal.tsx). */}
      <GoalsSection />
    </div>
  );
}
