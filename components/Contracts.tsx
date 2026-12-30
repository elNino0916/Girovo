'use client';

// "Verträge & Abos" — the payments that come back on a rhythm, recognised in
// the bookings already loaded for every account of this session (salary,
// rent, energy, insurance, subscriptions). And "Demnächst fällig", the short
// list of what the next 30 days are expected to bring, for the overview.
//
// All of it is a guess drawn from history (lib/recurring.ts) and says so:
// amounts are "ca." and in whole euros, dates "voraussichtlich", a yearly
// total the history may be short of "mind.". The basis — which accounts,
// each with its period, which are missing — is always on screen; a history
// too short for the slower rhythms says what it cannot show; and the user can
// overrule the guess ("Ausblenden"), which is remembered in the vault.

import { Fragment, useEffect, useId, useRef, useState } from 'react';
import { OrdersEntry } from './BankOrders';
import { useFints } from './FintsProvider';
import { Alert, Button, Disclosure, DotList, EmptyState, ErrorState, IconButton, Skeleton, Spinner, cx } from './ui';
import { BackIcon, ChevronIcon, Icon, PlusIcon } from './icons';
import { AddContractDialog } from './insights/AddContract';
import { namesList } from '@/lib/balances';
import { scrollInRoot } from '@/lib/scroll-in-root';
import { fmtRange, presetRange } from '@/lib/format';
import { rich, useT } from '@/lib/i18n/react';
import type { RecurringSeries } from '@/lib/recurring';
import { ContractGroup, ContractRow, DismissedRow } from './insights/ContractRow';
import { unseenPhrase, useDismiss } from './insights/contract-actions';
import { PAGE_PAYMENTS, TILE_PAYMENTS } from '@/lib/contracts/host';
import { pagesFor } from '@/lib/kernel/modules';
import { ModuleEntry, ModuleSurface, ModuleSurfaces, useModuleName } from './modules/ModuleSurface';
import { hasModulesBridge, useModules } from './settings/modules-store';
import { ForecastTile } from './insights/Forecast';
import { PayActions, PaymentsHead } from './transfer/PaymentsHead';
import { useRecurringModel, type AccountBasis, type RecurringModel } from './insights/recurring-model';
import { LoadHistoryButton, RoundMoney, YEAR_SPAN, spanDays } from './insights/shared';
import { PLACE_ROOT_EVENT, SHOW_CONTRACTS_EVENT, takeContractsWanted, useDesktopFrame } from './shell/frame';

// ---------------------------------------------------------------------------
// The tab
// ---------------------------------------------------------------------------

/**
 * What the bookings show, then — where an account has it — what the bank
 * itself holds and will carry out (components/BankOrders.tsx): the recognised
 * contracts are the page's subject and an estimate; the bank's own list of
 * Daueraufträge and Terminüberweisungen closes it, read only on request.
 */
/**
 * Zahlungen: paying (Überweisen, Geld anfordern, the people paid lately),
 * then what is paid regularly — the month-end forecast, the way to the
 * bank's own orders (a page of their own since 6.0), and the Verträge & Abos
 * found in the bookings.
 */
export function Contracts() {
  const t = useT();
  const frame = useDesktopFrame();
  // The desktop's frame (its mock, .impeccable/mocks/desktop-shell/3-zahlungen.png):
  // the page's name with Geld anfordern and the invoice at the sheet's edge;
  // paying and the bank's orders on the left, the month-end forecast and what
  // is due beside them; Verträge & Abos a row that opens them as a view.
  const [contractsOpen, setContractsOpen] = useState(false);
  const contractsHead = useRef<HTMLHeadingElement>(null);
  // In the desktop app the Prognose and Verträge & Abos are modules' places (lib/contracts/host.ts "tile.payments",
  // "page.payments"), and so is every other module that fills them; where no module runs (the phone), they are built in.
  const modular = hasModulesBridge();
  const { status } = useModules();
  const nameOf = useModuleName();
  const views = modular ? pagesFor(status, PAGE_PAYMENTS, 1) : [];
  const [viewOpen, setViewOpen] = useState<string | null>(null);
  const view = views.find((m) => m.id === viewOpen);
  const firstView = views[0]?.id ?? null;
  // Zahlungen pressed again in the sidebar: back from Verträge & Abos.
  useEffect(() => {
    const back = (e: Event) => {
      if ((e as CustomEvent).detail !== 'contracts') return;
      setContractsOpen(false);
      setViewOpen(null);
    };
    window.addEventListener(PLACE_ROOT_EVENT, back);
    return () => window.removeEventListener(PLACE_ROOT_EVENT, back);
  }, []);
  // A contract notice's "Ansehen" (Mitteilungen): asked for before this page
  // was there, or while it is.
  useEffect(() => {
    const show = () => {
      if (!takeContractsWanted()) return;
      if (frame && modular) setViewOpen(firstView);
      else if (frame) setContractsOpen(true);
      else requestAnimationFrame(() => { if (contractsHead.current) scrollInRoot(contractsHead.current, 'start', 'smooth'); });
    };
    show();
    window.addEventListener(SHOW_CONTRACTS_EVENT, show);
    return () => window.removeEventListener(SHOW_CONTRACTS_EVENT, show);
  }, [frame, modular, firstView]);
  if (frame) {
    if (view) {
      return (
        <div className="min-w-0 space-y-4">
          <div className="-ml-3 flex items-center gap-1">
            <IconButton size="md" aria-label={t.common.nav.contracts} onClick={() => setViewOpen(null)}>
              <BackIcon size={22} />
            </IconButton>
            <h2 className="text-[22px] leading-7 font-medium text-ink">{nameOf(view)}</h2>
          </div>
          <ModuleSurface key={`${view.id}@${view.version}`} module={view} slot={PAGE_PAYMENTS} major={1} title={nameOf(view)} />
        </div>
      );
    }
    if (contractsOpen && !modular) {
      return (
        <div className="min-w-0 space-y-4">
          <div className="-ml-3 flex items-center gap-1">
            <IconButton size="md" aria-label={t.common.nav.contracts} onClick={() => setContractsOpen(false)}>
              <BackIcon size={22} />
            </IconButton>
            <h2 className="text-[22px] leading-7 font-medium text-ink">{t.insights.contracts.title}</h2>
          </div>
          <ContractsFromBookings />
        </div>
      );
    }
    return (
      <div className="min-w-0 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <p aria-hidden className="text-[22px] leading-7 font-medium text-ink">{t.common.nav.contracts}</p>
          <PayActions />
        </div>
        <div className="grid gap-x-12 gap-y-6 min-[1180px]:grid-cols-2">
          <div className="min-w-0 space-y-2">
            <PaymentsHead />
            <OrdersEntry />
            {modular
              ? views.map((m) => <ModuleEntry key={`${m.id}@${m.version}`} module={m} slot={PAGE_PAYMENTS} major={1} title={nameOf(m)} onOpen={() => setViewOpen(m.id)} />)
              : <ContractsEntry onOpen={() => setContractsOpen(true)} />}
          </div>
          <div className="min-w-0">
            {modular ? <ModuleSurfaces slot={TILE_PAYMENTS} major={1} /> : <ForecastTile />}
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="min-w-0 space-y-4 sm:space-y-6">
      <PaymentsHead />
      {/* Where a narrow Übersicht has no side pane for it — and on the phone. */}
      {modular ? <ModuleSurfaces slot={TILE_PAYMENTS} major={1} /> : <ForecastTile />}
      <OrdersEntry />
      {/* More room above the heading than below: it belongs to what follows. */}
      {modular ? views.map((m, i) => (
        <Fragment key={`${m.id}@${m.version}`}>
          <h2 ref={i === 0 ? contractsHead : undefined} className="section-head scroll-mt-4 pt-4">{nameOf(m)}</h2>
          <ModuleSurface module={m} slot={PAGE_PAYMENTS} major={1} title={nameOf(m)} />
        </Fragment>
      )) : (
        <>
          <h2 ref={contractsHead} className="section-head scroll-mt-4 pt-4">{t.insights.contracts.title}</h2>
          <ContractsFromBookings />
        </>
      )}
    </div>
  );
}

/** The desktop's row to Verträge & Abos: what was found, and what it costs a year. */
function ContractsEntry({ onOpen }: { onOpen: () => void }) {
  const model = useRecurringModel();
  const t = useT();
  const words = t.insights.contracts;
  const count = model.income.length + model.expense.length;
  const summary = model.loading || !model.basis
    ? null
    : count > 0
      ? rich(words.entrySummary(count, <RoundMoney value={model.totals.yearlyExpense} currency={model.totals.currency} />))
      : words.entryNone;
  return (
    <section className="panel" aria-label={words.title}>
      <button
        type="button"
        onClick={onOpen}
        className="row-focus flex min-h-16 w-full items-center gap-4 px-4 py-2.5 text-left transition-colors duration-150 hover:bg-[color-mix(in_srgb,var(--ink)_6%,transparent)] sm:px-5"
      >
        <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full bg-inset text-ink-2">
          <Icon ms="receipt_long" size={20}>{null}</Icon>
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[16px] leading-[22px] font-medium text-ink">{words.title}</span>
          {summary && <span className="block truncate text-[14px] leading-5 text-ink-2">{summary}</span>}
        </span>
        <ChevronIcon dir="right" size={24} className="shrink-0 text-ink-2" />
      </button>
    </section>
  );
}

function ContractsFromBookings() {
  const model = useRecurringModel();
  const { vaultStatus, accountLabel } = useFints();
  const { dismiss, restore } = useDismiss();
  const t = useT();
  const words = t.insights.contracts;

  if (model.loading) return <ContractsSkeleton />;

  const { basis, income, groups, ended, dismissed, totals, accountOf } = model;
  const live = income.length + model.expense.length;
  const several = model.accounts.filter((b) => b.status === 'included').length > 1;
  // The account a contract is paid from, named on its row when there are several.
  const accountName = (s: RecurringSeries) => {
    if (!several) return null;
    const acct = accountOf(s);
    const b = model.accounts.find((x) => x.account.accountNumber === acct);
    return b ? accountLabel(b.account) : null;
  };

  if (!basis) return <NoBasis model={model} />;
  const shortHistory = basis.shortestSpan < YEAR_SPAN;
  // Where the coverage list names the accounts, each short one offers its
  // own year; the history notice speaks only where the list does not.
  const notice = shortHistory && coverageRows(model.accounts).length === 0;

  return (
    <div className="min-w-0 space-y-4 sm:space-y-6">
      <SummaryTile model={model} notice={notice} />

      {live === 0 && !model.incomplete && (
        <section className="panel" aria-label={words.noneFound}>
          {/* No bookings at all is a different finding from bookings without
              a rhythm — "wiederholt sich keine Zahlung" would be a stretch. */}
          {basis.bookings === 0 ? (
            <EmptyState illustration="contracts" title={t.insights.bookings.noneInRange}>
              {words.noneInRange(fmtRange(basis.from, basis.to))}
            </EmptyState>
          ) : (
            <EmptyState illustration="contracts" title={words.noRegular}>
              {words.noRegularHint(fmtRange(basis.from, basis.to))}
              {shortHistory && ` ${words.longerHelps}`}
            </EmptyState>
          )}
        </section>
      )}

      {income.length > 0 && (
        <ContractGroup
          title={words.regularIncome}
          subtitle={model.incomplete
            ? t.insights.count.regularIncoming(income.length)
            : rich(words.perMonth(<RoundMoney value={totals.monthlyIncome} currency={totals.currency} />))}
          headerNext={words.columns.nextIncoming}
        >
          {income.map((s) => <ContractRow key={s.id} s={s} account={accountName(s)} onDismiss={dismiss} />)}
        </ContractGroup>
      )}

      {/* The regular payments out, grouped as a household reads them — the
          rent apart from the subscriptions — each group with its own sums. */}
      {groups.map((g) => (
        <ContractGroup
          key={g.id}
          title={g.label}
          subtitle={
            // While an account failed, no sum: it would look complete and is not.
            <DotList
              items={[
                !model.incomplete && rich(words.perMonth(<RoundMoney value={g.monthly} currency={g.currency} />)),
                !model.incomplete && rich(words.perYear(<RoundMoney value={g.yearly} currency={g.currency} />)),
                t.insights.count.contracts(g.series.length),
              ]}
            />
          }
        >
          {g.series.map((s) => <ContractRow key={s.id} s={s} account={accountName(s)} onDismiss={dismiss} />)}
        </ContractGroup>
      ))}

      {/* On phones the "load a year" notice follows the list instead of
          pushing it below the first screen (see SummaryTile). */}
      {notice && (
        <section className="panel overflow-hidden sm:hidden" aria-label={words.longerHistory}>
          <HistoryNotice model={model} />
        </section>
      )}

      {/* What the detection missed — a yearly insurance, a new subscription — from one of its bookings. */}
      <AddContractRow />

      {(ended.length > 0 || dismissed.length > 0) && (
        <section className="panel overflow-hidden" aria-label={words.moreFound}>
          {ended.length > 0 && (
            <Disclosure
              title={<span className="text-[15px] font-semibold text-ink">{words.endedTitle(ended.length)}</span>}
              trailing={<span className="hidden text-[13px] text-ink-3 sm:inline">{words.notInTotals}</span>}
              headerClassName="min-h-14 sm:px-5"
            >
              <p className="border-t border-line px-4 pt-3 pb-1 text-[13px] text-ink-3 sm:px-5">
                {words.endedHint}
              </p>
              <ul>{ended.map((s) => <ContractRow key={s.id} s={s} account={accountName(s)} onDismiss={dismiss} />)}</ul>
            </Disclosure>
          )}
          {dismissed.length > 0 && (
            <Disclosure
              title={<span className="text-[15px] font-semibold text-ink">{words.hiddenTitle(dismissed.length)}</span>}
              trailing={<span className="hidden text-[13px] text-ink-3 sm:inline">{words.notInTotals}</span>}
              headerClassName="min-h-14 sm:px-5"
              className={ended.length > 0 ? 'border-t border-line' : undefined}
            >
              {vaultStatus === 'error' || vaultStatus === 'unavailable' ? (
                <p className="border-t border-line px-4 pt-3 pb-1 text-[13px] text-ink-3 sm:px-5">
                  {t.transactions.categorize.sessionOnly}
                </p>
              ) : null}
              <ul className="border-t border-line">{dismissed.map((s) => <DismissedRow key={s.id} s={s} onRestore={restore} />)}</ul>
            </Disclosure>
          )}
        </section>
      )}
    </div>
  );
}

/** "Vertrag hinzufügen": a contract Girovo did not recognise, from one of its bookings (components/insights/AddContract.tsx). */
function AddContractRow() {
  const t = useT();
  const words = t.insights.contracts.manual;
  const [open, setOpen] = useState(false);
  return (
    <section className="panel" aria-label={words.add}>
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className="row-focus flex min-h-16 w-full items-center gap-4 px-4 py-2.5 text-left transition-colors duration-150 hover:bg-[color-mix(in_srgb,var(--ink)_6%,transparent)] sm:px-5"
      >
        <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full bg-inset text-ink-2">
          <PlusIcon size={20} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[16px] leading-6 font-medium text-ink">{words.add}</span>
          <span className="block text-[14px] leading-5 text-ink-2">{words.addHint}</span>
        </span>
      </button>
      {open && <AddContractDialog onClose={() => setOpen(false)} />}
    </section>
  );
}

/** Nothing loaded at all: why, and the way to change it. */
function NoBasis({ model }: { model: RecurringModel }) {
  const { activeAccount, busy, refreshAccount, accountLabel } = useFints();
  const t = useT();
  const words = t.insights.contracts;
  const own = model.accounts.find((b) => b.account.accountNumber === activeAccount?.accountNumber);
  if (own?.status === 'failed' && activeAccount) {
    return (
      <section className="panel" aria-label={words.label}>
        <ErrorState title={t.common.fetchFailed} onRetry={() => refreshAccount(activeAccount)} busy={busy}>
          {own.error} {words.cannotRecognise}
        </ErrorState>
      </section>
    );
  }
  const canLoad = !!activeAccount?.canStatements;
  return (
    <section className="panel" aria-label={words.label}>
      <EmptyState
        illustration="contracts"
        title={t.insights.analysis.notLoaded}
        action={canLoad && activeAccount ? (
          <Button variant="primary" size="sm" disabled={busy} onClick={() => refreshAccount(activeAccount)}>
            {t.insights.bookings.load}
          </Button>
        ) : undefined}
      >
        {words.howItWorks}
        {canLoad && activeAccount && <> {words.loadHint(accountLabel(activeAccount))}</>}
      </EmptyState>
    </section>
  );
}

function SummaryTile({ model, notice }: { model: RecurringModel; notice: boolean }) {
  const { basis, totals, income, expense, groups, otherCurrency, unseen } = model;
  const headingId = useId();
  const t = useT();
  const words = t.insights.contracts;
  if (!basis) return null;
  const live = income.length + expense.length;
  const housing = groups.find((g) => g.id === 'housing');
  const rest = groups.filter((g) => g.id !== 'housing');
  const restMonthly = Math.round(rest.reduce((sum, g) => sum + g.monthly * 100, 0)) / 100;
  const restCount = rest.reduce((n, g) => n + g.series.length, 0);
  const failed = model.accounts.filter((b) => b.status === 'failed');
  // Rent and energy apart from everything else, when there is both.
  const split = !!housing && rest.length > 0;

  return (
    <section className="panel overflow-hidden" aria-labelledby={headingId}>
      {/* Where focus lands when the row that held it goes away (focusAfterRemoval). */}
      <h2 id={headingId} className="sr-only" data-focus-fallback>{words.summary}</h2>
      {failed.length > 0 ? (
        // A sum without a failed account would look complete and is not.
        <FailedNotice failed={failed} />
      ) : live > 0 && (
        // With nothing recognised there is nothing to add up — "ca. 0 €"
        // would read as a finding. The basis and the notice still show.
        <dl className={cx('grid grid-cols-2 gap-px border-b border-line bg-line', split ? 'desk:grid-cols-4' : 'desk:grid-cols-3')}>
          {split && housing ? (
            <>
              <SummaryFigure label={housing.label} sub={words.perMonthWith(t.insights.count.contracts(housing.series.length))}>
                <RoundMoney value={housing.monthly} currency={totals.currency} />
              </SummaryFigure>
              <SummaryFigure label={words.subscriptions} sub={words.perMonthWith(t.insights.count.contracts(restCount))}>
                <RoundMoney value={restMonthly} currency={totals.currency} />
              </SummaryFigure>
            </>
          ) : (
            <SummaryFigure label={words.fixedCosts} sub={words.perMonthWith(t.insights.count.contracts(expense.length))}>
              <RoundMoney value={totals.monthlyExpense} currency={totals.currency} />
            </SummaryFigure>
          )}
          <SummaryFigure
            label={t.common.booking.incoming}
            sub={income.length ? words.perMonthWith(t.insights.count.regularIncoming(income.length)) : words.inLoadedHistory}
          >
            {income.length
              ? <RoundMoney value={totals.monthlyIncome} currency={totals.currency} />
              : null}
          </SummaryFigure>
          <SummaryFigure
            label={words.fixedPerYear}
            prefix={unseen.length ? words.atLeast : t.insights.approx}
            sub={unseen.length ? words.unseenPayments(unseenPhrase(unseen, t)) : words.projected}
            wide={!split}
          >
            <RoundMoney value={totals.yearlyExpense} currency={totals.currency} />
          </SummaryFigure>
        </dl>
      )}
      {/* What the figures leave out, then which accounts they are drawn from. */}
      <div className="px-4 py-3 sm:px-5">
        <p className="tnum text-[13px] leading-relaxed text-ink-3">
          <DotList
            items={[
              basis.bookings > 0 && words.excluded,
              otherCurrency > 0 && words.otherCurrency(otherCurrency),
            ]}
          />
        </p>
        <AccountList rows={coverageRows(model.accounts)} />
      </div>
      {notice && <HistoryNotice model={model} className="hidden border-t border-line sm:block" />}
    </section>
  );
}

/** One account in scope failed: the totals are held back, and it says which and why. */
function FailedNotice({ failed }: { failed: AccountBasis[] }) {
  const { busy, refreshAccount, accountLabel } = useFints();
  const t = useT();
  const names = failed.map((b) => accountLabel(b.account));
  return (
    <div className="border-b border-line px-4 py-4 sm:px-5">
      <Alert
        tone="error"
        className="mt-0"
        title={`${t.common.fetchFailed}: ${namesList(names)}`}
        action={failed.map((b) => (
          <Button key={b.account.accountNumber} size="xs" variant="secondary" disabled={busy} onClick={() => refreshAccount(b.account)}>
            {failed.length === 1 ? t.common.retry : t.insights.contracts.reloadAccount(accountLabel(b.account))}
          </Button>
        ))}
      >
        {failed[0].error} {t.insights.contracts.failedHint(failed.length)}
      </Alert>
    </div>
  );
}

/**
 * The accounts the coverage list names: all but a failed one, which the
 * notice above names with its reason — and nothing for one account read in
 * full, whose period is the history notice's: the list shows only when it
 * offers something.
 */
function coverageRows(accounts: AccountBasis[]): AccountBasis[] {
  const listed = accounts.filter((b) => b.status !== 'failed' && (b.status !== 'unsupported' || accounts.length > 1));
  return listed.length === 1 && listed[0].status === 'included' ? [] : listed;
}

/**
 * Which accounts the detection read, each with its own period — and which it
 * did not, with the way to add them, or a year of them. Fetching another
 * account here does not switch to it: it only adds its bookings. The active
 * account's year comes the way the 12-month button brings it, as its period.
 */
function AccountList({ rows }: { rows: AccountBasis[] }) {
  const { busy, loadTransactions, applyRange, accountLabel, activeAccount } = useFints();
  const t = useT();
  const words = t.insights.contracts;
  if (!rows.length) return null;
  const short = (b: AccountBasis) => b.status === 'included' && (b.span ?? 0) < YEAR_SPAN;
  // Said once, under the buttons that may ask the bank for an approval.
  const needsHint = rows.some((b) => b.status === 'missing' || short(b));
  return (
    <div className="mt-2">
      <h3 className="text-[13px] font-semibold text-ink-2">{t.common.account.accounts}</h3>
      <ul className="mt-1">
        {rows.map((b) => {
          const name = accountLabel(b.account);
          const active = b.account.accountNumber === activeAccount?.accountNumber;
          // Fewer days of history than the period asked for: the bank sent
          // less, or the account is newer. Otherwise the period says it.
          const thin = b.status === 'included' && !!b.from && !!b.to && (b.span ?? 0) < spanDays(b.from, b.to);
          return (
            <li key={b.account.accountNumber} className="flex min-h-9 flex-wrap items-center gap-x-3 py-1 text-[13.5px]">
              <span className="min-w-0 font-semibold text-ink">{name}</span>
              {/* Beside the name from sm up; under it on a phone, where both would wrap into each other. */}
              <span className="tnum order-last w-full min-w-0 text-ink-3 sm:order-none sm:w-auto sm:flex-1">
                {b.status === 'included' && (
                  <>
                    {fmtRange(b.from, b.to)}
                    {thin && ` · ${words.historyDays(b.span ?? 0)}`}
                  </>
                )}
                {b.status === 'loading' && <span className="inline-flex items-center gap-1.5"><Spinner size={12} /> {words.loading}</span>}
                {b.status === 'missing' && words.notIncluded}
                {b.status === 'unsupported' && words.noFints}
              </span>
              {b.status === 'missing' && (
                <Button size="xs" variant="tertiary" className="-mr-3 ml-auto" disabled={busy} onClick={() => void loadTransactions(b.account)}>
                  {t.insights.bookings.load}<span className="sr-only"> {words.forAccount(name)}</span>
                </Button>
              )}
              {short(b) && (
                <Button
                  size="xs"
                  variant="tertiary"
                  className="-mr-3 ml-auto"
                  disabled={busy}
                  onClick={() => {
                    const r = presetRange('365d');
                    if (active) applyRange(r);
                    else void loadTransactions(b.account, r.from, r.to, { force: true });
                  }}
                >
                  {words.loadYear}<span className="sr-only"> {words.forAccount(name)}</span>
                </Button>
              )}
            </li>
          );
        })}
      </ul>
      {needsHint && <p className="text-[12.5px] text-ink-3">{t.common.mayNeedApproval}</p>}
    </div>
  );
}

/**
 * Too little history for the slower rhythms — which account, and the one
 * button that fetches more. Only where the coverage list names no accounts:
 * there each short one offers its own year.
 */
function HistoryNotice({ model, className }: { model: RecurringModel; className?: string }) {
  const { activeAccount, accountLabel } = useFints();
  const t = useT();
  const words = t.insights.contracts;
  const short = model.accounts.filter((b) => b.status === 'included' && (b.span ?? 0) < YEAR_SPAN);
  const activeShort = short.some((b) => b.account.accountNumber === activeAccount?.accountNumber);
  if (!short.length) return null;
  // "GiroKomfort und Visa Classic reichen 91 Tage zurück" when they agree.
  const same = short.every((b) => b.span === short[0].span);
  const reach = same
    ? words.reach(namesList(short.map((b) => accountLabel(b.account))), short.length !== 1, short[0].span ?? 0)
    : short.map((b) => words.reach(accountLabel(b.account), false, b.span ?? 0)).join(', ');
  return (
    <div className={cx('px-4 py-3 sm:px-5', className)}>
      {/* The summary's "mind." line has said what a short history misses. */}
      <p className="text-[14px] leading-snug text-ink-2">{reach}.</p>
      {activeShort && <LoadHistoryButton className="mt-2.5" note />}
    </div>
  );
}

function SummaryFigure({
  label, sub, prefix, wide, children,
}: {
  label: string;
  sub: string;
  /** "ca." for an estimate (the default), "mind." for a sum the history may be short of. */
  prefix?: string;
  /** Spans both columns on a phone (a lone third figure). */
  wide?: boolean;
  /** The figure; null for "none recognised". */
  children: React.ReactNode;
}) {
  const t = useT();
  return (
    <div className={cx('min-w-0 bg-surface px-4 py-3.5 sm:px-5 sm:py-5', wide && 'col-span-2 desk:col-span-1')}>
      <dt className="text-[13px] leading-snug font-semibold text-ink-2">{label}</dt>
      <dd className="mt-1 flex flex-wrap items-baseline gap-x-1.5 text-[20px] leading-tight font-bold text-ink sm:text-[24px]">
        {children ? (
          <>
            <span className="text-[13px] font-normal text-ink-3 sm:text-[14px]">{prefix ?? t.insights.approx}</span>
            {children}
          </>
        ) : (
          <span className="text-[15px] font-semibold text-ink-3">{t.insights.contracts.noneRecognised}</span>
        )}
      </dd>
      <dd className="mt-1 text-[13px] leading-snug text-ink-3">{sub}</dd>
    </div>
  );
}

function ContractsSkeleton() {
  const t = useT();
  return (
    <div aria-hidden className="space-y-4 sm:space-y-6">
      <div className="panel grid grid-cols-2 gap-px overflow-hidden bg-line desk:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="bg-surface px-4 py-3.5 sm:px-5 sm:py-5">
            <Skeleton className="h-3 w-28 max-w-full" />
            <Skeleton className="mt-3 h-6 w-32 max-w-full" />
            <Skeleton className="mt-2 h-3 w-24 max-w-full" />
          </div>
        ))}
      </div>
      <div className="panel py-4">
        <Skeleton className="mx-4 h-4 w-40 sm:mx-6" />
        {[60, 48, 54, 40].map((w) => (
          <div key={w} className="flex items-center gap-3 px-4 py-3 sm:px-5">
            <Skeleton circle className="size-10 shrink-0" />
            <div className="flex-1">
              <Skeleton className="h-3" style={{ width: `${w}%` }} />
              <Skeleton className="mt-2 h-3" style={{ width: `${w - 20}%` }} />
            </div>
            <Skeleton className="h-3.5 w-16" />
          </div>
        ))}
      </div>
      <span role="status" className="sr-only">{t.insights.contracts.recognising}</span>
    </div>
  );
}
