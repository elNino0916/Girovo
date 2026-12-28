'use client';

// Lastschriften the bank would still take back (HKDSB) and returning one
// (HKDSW, lib/fints-returns.ts): a list on the Aufträge page, and the same
// dialog from a booking's details. As for the orders beside it, the list is
// read only on request, and a return whose answer never came stays unclear on
// its row and is never sent again by itself.

import { useCallback, useId, useMemo, useState } from 'react';
import { bankAnswerLines } from '@/lib/bank-answer';
import { scrollInRoot } from '@/lib/scroll-in-root';
import { matchDirectDebit, mayBeListed, mayReturn } from '@/lib/direct-debits';
import type { ReturnReason, SerializedAccount, SerializedDirectDebit, SerializedTransaction } from '@/lib/fints-types';
import { fmtDate, fmtIban, isoDate, toLocalDate } from '@/lib/format';
import { rich, useT } from '@/lib/i18n/react';
import { RefusedNote } from './BankAnswer';
import { BankText } from './BankText';
import { useFints } from './FintsProvider';
import { UndoIcon } from './icons';
import { Money } from './Money';
import type { ActionOutcome } from './provider/bank-extras';
import { fmtTime } from './transfer/model';
import { Alert, Button, Dialog, DotList, Field, Select, Skeleton, Tag, TileHeader } from './ui';

export const DIRECT_DEBITS_ID = 'direct-debits';
/** Rows before "weitere anzeigen": some banks list every debit they ever booked. */
const FIRST = 20;
const REASONS: readonly ReturnReason[] = ['MD06', 'MD01'];

/** Accounts whose direct debits the bank lists. */
export const listsDebits = (a: SerializedAccount) => !!a.returns;

const day = (key: string) => fmtDate(toLocalDate(key));

export function DirectDebits() {
  const {
    accounts, activeAccount, accountLabel, directDebits, directDebitErrors, debitReturns, extraLoading, loadDirectDebits, busy,
  } = useFints();
  const t = useT();
  const words = t.returns;
  const headingId = useId();
  const eligible = useMemo(() => accounts.filter(listsDebits), [accounts]);
  const [chosen, setChosen] = useState<string | null>(null);
  const [returning, setReturning] = useState<SerializedDirectDebit | null>(null);
  const [all, setAll] = useState(false);
  const account = eligible.find((a) => a.accountNumber === chosen)
    ?? eligible.find((a) => a.accountNumber === activeAccount?.accountNumber)
    ?? eligible[0];
  if (!account) return null;

  const acct = account.accountNumber;
  const info = directDebits[acct];
  const error = directDebitErrors[acct]?.message;
  const loading = extraLoading?.kind === 'directDebits' && extraLoading.key === acct;
  const load = () => loadDirectDebits(account);
  const today = isoDate(new Date());
  const shown = info ? (all ? info.debits : info.debits.slice(0, FIRST)) : [];

  return (
    <section id={DIRECT_DEBITS_ID} className="panel scroll-mt-4 overflow-hidden" aria-labelledby={headingId} aria-busy={loading || undefined}>
      <TileHeader
        title={<span tabIndex={-1} data-focus-target className="outline-none">{words.title}</span>}
        titleId={headingId}
        subtitle={<DotList items={[words.hint, eligible.length === 1 && accountLabel(account)]} />}
        actions={info || error ? (
          <Button variant="tertiary" size="xs" className="-mr-2.5" busy={loading} disabled={busy && !loading} onClick={load}>
            {words.reload}
          </Button>
        ) : undefined}
      />

      {eligible.length > 1 && (
        <div className="px-4 pb-3 sm:px-5">
          <label htmlFor={`${headingId}-acct`} className="mb-1.5 block text-[13px] font-semibold text-ink-2">{t.orders.list.account}</label>
          <Select
            id={`${headingId}-acct`}
            value={acct}
            containerClassName="w-full sm:w-80"
            onChange={(e) => { setChosen(e.target.value); setAll(false); }}
          >
            {eligible.map((a) => <option key={a.accountNumber} value={a.accountNumber}>{accountLabel(a)}</option>)}
          </Select>
        </div>
      )}

      {loading && !info ? (
        <ul aria-hidden className="border-t border-line pb-2">
          {[60, 45].map((w) => (
            <li key={w} className="flex items-center gap-3 px-4 py-2.5 sm:px-5">
              <div className="flex-1">
                <Skeleton className="h-3" style={{ width: `${w}%` }} />
                <Skeleton className="mt-2 h-3" style={{ width: `${w - 15}%` }} />
              </div>
              <Skeleton className="h-3.5 w-16" />
            </li>
          ))}
        </ul>
      ) : !info && !error ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 pb-4 sm:px-5 sm:pb-5">
          <Button variant="secondary" size="sm" disabled={busy} onClick={load}>{words.load}</Button>
          <span className="text-[13px] leading-snug text-ink-3">{t.orders.list.mayNeedApproval}</span>
        </div>
      ) : (
        <>
          {error && (
            <div className="px-4 pb-3 sm:px-5">
              <Alert className="mt-1" title={t.common.fetchFailed} action={<Button size="xs" disabled={busy} onClick={load}>{t.common.retry}</Button>}>
                {bankAnswerLines(error).join(' ') || error}
              </Alert>
            </div>
          )}
          {info && (
            <>
              {info.debits.length === 0 ? (
                <p className="px-4 pb-3 text-[14px] text-ink-2 sm:px-5">{words.none}</p>
              ) : (
                <ul className="border-t border-line">
                  {shown.map((d) => (
                    <DebitRow
                      key={d.ref}
                      debit={d}
                      today={today}
                      outcome={debitReturns[d.ref]}
                      onReturn={d.returnable && account.returns?.return ? () => setReturning(d) : null}
                    />
                  ))}
                </ul>
              )}
              {info.debits.length > shown.length && (
                <div className="px-1.5 pb-1 sm:px-2.5">
                  <Button variant="tertiary" size="sm" onClick={() => setAll(true)}>{words.more(info.debits.length - shown.length)}</Button>
                </div>
              )}
              {(!info.complete || info.unreadable > 0) && (
                <div className="px-4 pb-3 sm:px-5">
                  <Alert tone="warn" className="mt-1">
                    {!info.complete && <span className="block">{words.incomplete}</span>}
                    {info.unreadable > 0 && <span className="block">{words.unreadable(info.unreadable)}</span>}
                  </Alert>
                </div>
              )}
              <div className="px-4 py-2.5 text-[13px] leading-snug text-ink-3 sm:px-5">
                <DotList
                  items={[
                    <span key="at" className="tnum">{t.orders.list.asOf(fmtTime(t, new Date(info.loadedAt)))}</span>,
                    !account.returns?.return && info.debits.length > 0 && words.listOnly,
                  ]}
                />
              </div>
            </>
          )}
        </>
      )}
      <p className="sr-only" role="status">{loading ? words.loading : ''}</p>

      {returning && <ReturnDialog account={account} debit={returning} onClose={() => setReturning(null)} />}
    </section>
  );
}

function DebitRow({
  debit: d, today, outcome, onReturn,
}: { debit: SerializedDirectDebit; today: string; outcome: ActionOutcome | undefined; onReturn: (() => void) | null }) {
  const { busy } = useFints();
  const words = useT().returns;
  const name = d.name || words.unnamed;
  return (
    <li className="flex items-start gap-3 border-b border-line px-4 py-3 last:border-b-0 sm:px-5">
      <div className="min-w-0 flex-1">
        <p className="truncate text-[15px] leading-snug font-semibold text-ink">{name}</p>
        <p className="tnum mt-0.5 text-[13px] leading-snug text-ink-3">
          {d.bookedOn > today ? words.ahead(day(d.bookedOn)) : words.on(day(d.bookedOn))}
        </p>
        {d.purpose && <p className="mt-0.5 truncate text-[13px] leading-snug text-ink-3"><BankText text={d.purpose} /></p>}
        <ReturnOutcome debit={d} outcome={outcome} />
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1">
        <Money value={-d.amount} currency={d.currency} signed tone="credit" className="text-[15px] font-semibold" />
        {onReturn && !outcome && (
          <Button
            variant="tertiary"
            size="xs"
            className="-mr-3"
            disabled={busy}
            aria-haspopup="dialog"
            aria-label={words.giveBackLabel(name)}
            onClick={onReturn}
          >
            {words.giveBack}
          </Button>
        )}
      </div>
    </li>
  );
}

/** What became of a return: this session's own, else what the bank's list says. */
function ReturnOutcome({ debit: d, outcome }: { debit: SerializedDirectDebit; outcome: ActionOutcome | undefined }) {
  const t = useT();
  const words = t.returns;
  if (outcome?.status === 'refused') return <RefusedNote answers={outcome.answers} title={words.refused} plain={words.refusedPlain} />;
  if (outcome?.status === 'unclear') {
    return (
      <>
        <Tag tone="emphasis" size="sm" className="mt-2">{t.common.statusUnclear}</Tag>
        <Alert tone="warn" className="mt-2">{words.unclear}</Alert>
      </>
    );
  }
  if (outcome?.status === 'done' || d.returned) {
    return <Tag tone="positive" size="sm" className="mt-2">{d.returnedOn ? words.returnedOn(day(d.returnedOn)) : words.returned}</Tag>;
  }
  return null;
}

/**
 * "Lastschrift zurückgeben?" — whose, how much and when, the reason the bank
 * asks for, and what a return costs or leaves open. The safe answer is
 * focused; the amount shows whatever "Beträge ausblenden" says.
 */
function ReturnDialog({ account, debit: d, onClose }: { account: SerializedAccount; debit: SerializedDirectDebit; onClose: () => void }) {
  const { returnDirectDebit } = useFints();
  const words = useT().returns;
  const [reason, setReason] = useState<ReturnReason>('MD06');
  const fee = account.returns?.fee;
  return (
    <Dialog
      open
      onClose={onClose}
      title={words.dialog.title}
      description={words.dialog.body}
      actions={(
        <>
          <Button data-autofocus onClick={onClose}>{words.dialog.keep}</Button>
          <Button variant="danger" onClick={() => { onClose(); void returnDirectDebit(account, d, reason); }}>{words.dialog.confirm}</Button>
        </>
      )}
    >
      <div className="mb-4 rounded-[12px] bg-inset px-4 py-4">
        <Money value={d.amount} currency={d.currency} masked={false} className="text-[24px] leading-tight font-bold text-headline" />
        <p className="mt-1 text-[15px] leading-snug font-semibold break-words text-ink">{words.dialog.from(d.name || words.unnamed)}</p>
        {d.iban && <p className="iban mt-0.5 overflow-x-auto text-[14px] text-ink-2 [scrollbar-width:none]">{fmtIban(d.iban)}</p>}
        <p className="tnum mt-2 text-[14px] leading-snug text-ink-2">{words.on(day(d.bookedOn))}</p>
        {d.mandateReference && <p className="mt-0.5 text-[14px] leading-snug break-all text-ink-2">{words.dialog.mandate(d.mandateReference)}</p>}
        {d.purpose && <p className="mt-0.5 text-[14px] leading-snug break-words text-ink-2">{d.purpose}</p>}
      </div>
      <Field label={words.dialog.reason} hint={words.dialog.reasons[reason].hint}>
        <Select value={reason} onChange={(e) => setReason(e.target.value as ReturnReason)}>
          {REASONS.map((r) => <option key={r} value={r}>{words.dialog.reasons[r].label}</option>)}
        </Select>
      </Field>
      <div className="space-y-1 text-[14px] leading-snug text-ink-2">
        {fee && (
          <p className="font-semibold text-ink">
            {rich(words.dialog.fee(<Money value={fee.amount} currency={fee.currency} masked={false} tone="plain" />))}
          </p>
        )}
        <p>{words.dialog.warning}</p>
        <p>{words.dialog.approval}</p>
      </div>
    </Dialog>
  );
}

/** Opens the list on the Aufträge page and gives its heading the focus. */
function useShowDirectDebits() {
  const { openOrders } = useFints();
  return useCallback(() => {
    openOrders();
    // Two frames: the page mounts in the first.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const tile = document.getElementById(DIRECT_DEBITS_ID);
      if (tile) scrollInRoot(tile, 'start');
      tile?.querySelector<HTMLElement>('[data-focus-target]')?.focus({ preventScroll: true });
    }));
  }, [openOrders]);
}

/**
 * The way back from a booking: its button, and what came of it. The bank's
 * list is read first, since only an entry of it can go back; the dialog opens
 * once the booking is found there. Found twice or not at all, the app does
 * not guess: the note says so and leads to the list.
 */
export function useReturnBooking(tx: SerializedTransaction, account: SerializedAccount | null | undefined, onLeave: () => void) {
  const { directDebits, debitReturns, extraLoading, loadDirectDebits, busy } = useFints();
  const show = useShowDirectDebits();
  const words = useT().returns;
  /** The list was read for this booking: the dialog when it is there, the note when not. */
  const [asked, setAsked] = useState(false);
  const offered = !!account?.returns?.return && mayReturn(tx, isoDate(new Date()));
  const info = account ? directDebits[account.accountNumber] : undefined;
  const debit = useMemo(() => (offered && info ? matchDirectDebit(tx, info.debits) : null), [offered, info, tx]);
  if (!offered || !account) return { button: null, note: null };

  const outcome = debit ? debitReturns[debit.ref] : undefined;
  const settled = !!outcome || !!debit?.returned;
  const loading = extraLoading?.kind === 'directDebits' && extraLoading.key === account.accountNumber;
  const start = () => {
    if (debit?.returnable) { setAsked(true); return; }
    setAsked(false);
    loadDirectDebits(account, (o) => { if (o === 'applied') setAsked(true); });
  };
  return {
    button: settled ? null : (
      <Button
        size="sm"
        variant="tertiary"
        iconLeft={<UndoIcon size={16} />}
        busy={loading}
        disabled={busy && !loading}
        aria-haspopup="dialog"
        onClick={start}
      >
        {words.booking.action}
      </Button>
    ),
    note: (
      <>
        {debit && settled && <div className="mt-1"><ReturnOutcome debit={debit} outcome={outcome} /></div>}
        {asked && !loading && !settled && (debit?.returnable ? (
          <ReturnDialog account={account} debit={debit} onClose={() => setAsked(false)} />
        ) : (
          <Alert
            tone="info"
            role="status"
            action={<Button size="xs" onClick={() => { onLeave(); setTimeout(show, 0); }}>{words.booking.showList}</Button>}
          >
            {debit || (info?.complete && !info.unreadable && !mayBeListed(tx, info.debits)) ? words.booking.notListed : words.booking.unclearMatch}
          </Alert>
        ))}
      </>
    ),
  };
}
