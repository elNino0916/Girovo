'use client';

// "Daueraufträge und Terminüberweisungen" — what the bank itself holds for an
// account and will carry out later, as its Bestand lists it (HKCDB / HKCSB,
// lib/fints-orders.ts). A page of its own since 6.0, a level below Zahlungen
// ("Aufträge", OrdersPage), reached from its row there (OrdersEntry): Verträge
// & Abos is what the app recognises in the bookings, this is what the bank
// says it will do.
//
// Read only on request, because a read can cost a Freigabe; one press reads
// every kind the account can list, one after the other. Each order can be
// deleted where the bank allows it: a dialog names exactly what goes, then the
// bank asks for its Freigabe. What became of a deletion stays on its row —
// gelöscht, abgelehnt (in the bank's words), or unclear, which is never sent
// again by itself: reading the list again says how it stands.
//
// Amounts go through <Money> and the Verwendungszweck through <BankText>, so
// "Beträge ausblenden" reaches them; the delete dialog shows the figure
// regardless, like the transfer review — it is what is being confirmed.

import { useCallback, useId, useMemo, useState } from 'react';
import { bankAnswerLines } from '@/lib/bank-answer';
import type { BankOrderKind, SerializedAccount, SerializedBankOrder } from '@/lib/fints-types';
import { fmtDate, fmtIban, isoDate, toLocalDate } from '@/lib/format';
import { useT } from '@/lib/i18n/react';
import { nextUnpaused, rhythmLine, scheduleSentence } from '@/lib/order-schedule';
import { RefusedNote } from './BankAnswer';
import { BankText } from './BankText';
import { DirectDebits, listsDebits } from './DirectDebits';
import type { ActionOutcome } from './provider/bank-extras';
import { ChangeOrderDialog } from './transfer/ChangeOrder';
import { PauseLine, PauseOrderDialog } from './transfer/PauseOrder';
import { useFints, type BankOrdersInfo, type OrderDeletion } from './FintsProvider';
import { CalendarIcon, ChevronIcon, RepeatIcon } from './icons';
import { Money } from './Money';
import { Alert, Button, Dialog, DotList, Select, Skeleton, Tag, TileHeader, cx } from './ui';

/** The tile's id: "Aufträge ansehen" and the palette scroll it into view. */
export const BANK_ORDERS_ID = 'bank-orders';

const KINDS: readonly BankOrderKind[] = ['standing', 'dated'];

/** Accounts with a list of either kind to read. */
export const listsOrders = (a: SerializedAccount) => !!(a.standing?.list || a.dated?.list);

/**
 * Opens the bank's list on its page — the transfer sheet's "Aufträge
 * ansehen", the palette, a Mitteilung. Once the page has rendered, the
 * list's heading takes focus, so a screen reader lands there too.
 */
export function useShowBankOrders() {
  const { openOrders } = useFints();
  return useCallback(() => {
    openOrders();
    // Two frames: the page mounts in the first.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      document.getElementById(BANK_ORDERS_ID)?.querySelector<HTMLElement>('[data-focus-target]')?.focus({ preventScroll: true });
    }));
  }, [openOrders]);
}

/** "Aufträge": the bank's orders and the direct debits that can go back, a level below Zahlungen (its top bar names it and leads back). */
export function OrdersPage() {
  return (
    <div className="min-w-0 space-y-4 sm:space-y-6">
      <BankOrders />
      <DirectDebits />
    </div>
  );
}

/**
 * Zahlungen's row to the bank's orders, where an account can list them:
 * what is known of them after a read — "2 Daueraufträge · 1
 * Terminüberweisung" — or that they wait at the bank.
 */
export function OrdersEntry() {
  const { accounts, bankOrders, openOrders } = useFints();
  const t = useT();
  const words = t.orders.page;
  const eligible = accounts.filter(listsOrders);
  const debits = accounts.some(listsDebits);
  if (!eligible.length && !debits) return null;
  const title = !debits ? t.orders.list.title : eligible.length ? words.withDebits : t.returns.title;
  const known = KINDS
    .filter((k) => eligible.some((a) => bankOrders[a.accountNumber]?.[k]))
    .map((k) => words.count(k, eligible.reduce((n, a) => n + (bankOrders[a.accountNumber]?.[k]?.orders.length ?? 0), 0)));
  return (
    <section className="panel" aria-label={title}>
      <button
        type="button"
        onClick={openOrders}
        className="row-focus flex min-h-16 w-full items-center gap-4 px-4 py-2.5 text-left transition-colors duration-150 hover:bg-[color-mix(in_srgb,var(--ink)_6%,transparent)] sm:px-5"
      >
        <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full bg-inset text-ink-2">
          <RepeatIcon size={20} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[16px] leading-[22px] font-medium text-ink">{title}</span>
          <span className="block truncate text-[14px] leading-5 text-ink-2">{known.length ? known.join(' · ') : eligible.length ? words.notRead : t.returns.hint}</span>
        </span>
        <ChevronIcon dir="right" size={24} className="shrink-0 text-ink-2" />
      </button>
    </section>
  );
}

/** "13:12 Uhr" ("13:12"). */
const clock = (t: ReturnType<typeof useT>, at: number) => {
  const d = new Date(at);
  return t.transfer.clock(`${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`);
};

export function BankOrders() {
  const {
    accounts, activeAccount, accountLabel, bankOrders, bankOrdersLoading, bankOrderErrors, orderDeletions, orderPauses,
    loadBankOrders, busy,
  } = useFints();
  const t = useT();
  const words = t.orders.list;
  const headingId = useId();
  const eligible = useMemo(() => accounts.filter(listsOrders), [accounts]);
  const [chosen, setChosen] = useState<string | null>(null);
  const [removing, setRemoving] = useState<SerializedBankOrder | null>(null);
  const [changing, setChanging] = useState<SerializedBankOrder | null>(null);
  const [pausing, setPausing] = useState<SerializedBankOrder | null>(null);

  // The account on screen where it has a list, else the first that has one.
  const account = eligible.find((a) => a.accountNumber === chosen)
    ?? eligible.find((a) => a.accountNumber === activeAccount?.accountNumber)
    ?? eligible[0];
  if (!account) return null;

  const acct = account.accountNumber;
  const kinds = KINDS.filter((k) => account[k]?.list);
  const reads = bankOrders[acct] ?? {};
  const loadingKind = bankOrdersLoading?.accountNumber === acct ? bankOrdersLoading.kind : null;
  const anyRead = kinds.some((k) => reads[k] || bankOrderErrors[acct]?.[k]);
  const lastRead = Math.max(0, ...kinds.map((k) => reads[k]?.loadedAt ?? 0));

  return (
    <section id={BANK_ORDERS_ID} className="panel scroll-mt-4 overflow-hidden" aria-labelledby={headingId}>
      <TileHeader
        title={<span tabIndex={-1} data-focus-target className="outline-none">{words.title}</span>}
        titleId={headingId}
        subtitle={<DotList items={[words.atBank, eligible.length === 1 && accountLabel(account)]} />}
        actions={anyRead ? (
          <Button
            variant="tertiary"
            size="xs"
            className="-mr-2.5"
            busy={!!loadingKind}
            disabled={busy && !loadingKind}
            onClick={() => loadBankOrders(account)}
          >
            {words.reload}
          </Button>
        ) : undefined}
      />

      {eligible.length > 1 && (
        <div className="px-4 pb-3 sm:px-5">
          <label htmlFor={`${headingId}-acct`} className="mb-1.5 block text-[13px] font-semibold text-ink-2">{words.account}</label>
          <Select
            id={`${headingId}-acct`}
            value={acct}
            containerClassName="w-full sm:w-80"
            onChange={(e) => setChosen(e.target.value)}
          >
            {eligible.map((a) => <option key={a.accountNumber} value={a.accountNumber}>{accountLabel(a)}</option>)}
          </Select>
        </div>
      )}

      {!anyRead && !loadingKind ? (
        <div className="px-4 pb-4 sm:px-5 sm:pb-5">
          {/* The tile's title and its button say it; the note says what the
              press may cost, once, beside the one control that asks the bank. */}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <Button variant="secondary" size="sm" disabled={busy} onClick={() => loadBankOrders(account)}>{words.load}</Button>
            <span className="text-[13px] leading-snug text-ink-3">{words.mayNeedApproval}</span>
          </div>
        </div>
      ) : (
        <>
          {kinds.map((kind) => (
            <KindGroup
              key={kind}
              kind={kind}
              account={account}
              info={reads[kind]}
              error={bankOrderErrors[acct]?.[kind]?.message ?? null}
              loading={loadingKind === kind}
              deletions={orderDeletions}
              pauses={orderPauses}
              onRemove={setRemoving}
              onChange={setChanging}
              onPause={account.standing?.pause ? setPausing : null}
            />
          ))}
          <p className="px-4 py-2.5 text-[13px] leading-snug text-ink-3 sm:px-5">
            {/* "Ändern geht hier nicht" only where nothing listed can be changed here. */}
            <DotList
              items={[
                lastRead > 0 && <span className="tnum">{words.asOf(clock(t, lastRead))}</span>,
                !kinds.some((k) => reads[k]?.orders.some((o) => o.changeable)) && words.change,
              ]}
            />
          </p>
        </>
      )}

      {removing && (
        <RemoveDialog
          account={account}
          order={removing}
          onClose={() => setRemoving(null)}
        />
      )}
      {changing && <ChangeOrderDialog account={account} order={changing} onClose={() => setChanging(null)} />}
      {pausing && <PauseOrderDialog account={account} order={pausing} onClose={() => setPausing(null)} />}
    </section>
  );
}

function KindGroup({
  kind, account, info, error, loading, deletions, pauses, onRemove, onChange, onPause,
}: {
  kind: BankOrderKind;
  account: SerializedAccount;
  info: BankOrdersInfo | undefined;
  error: string | null;
  loading: boolean;
  deletions: Record<string, OrderDeletion>;
  pauses: Record<string, ActionOutcome>;
  onRemove: (o: SerializedBankOrder) => void;
  onChange: (o: SerializedBankOrder) => void;
  onPause: ((o: SerializedBankOrder) => void) | null;
}) {
  const { loadBankOrders, busy } = useFints();
  const t = useT();
  const words = t.orders.list;
  const Glyph = kind === 'standing' ? RepeatIcon : CalendarIcon;
  return (
    <div className="border-t border-line">
      <h3 className="flex items-center gap-2 px-4 pt-3 pb-1 text-[13px] font-semibold text-ink-2 sm:px-5">
        {t.orders.kinds[kind]}
        {info && !loading && <span className="tnum font-normal text-ink-3">{info.orders.length}</span>}
      </h3>
      {loading ? (
        <ul aria-hidden className="pb-2">
          {[60, 45].map((w) => (
            <li key={w} className="flex items-center gap-3 px-4 py-2.5 sm:px-5">
              <Skeleton circle className="size-10 shrink-0" />
              <div className="flex-1">
                <Skeleton className="h-3" style={{ width: `${w}%` }} />
                <Skeleton className="mt-2 h-3" style={{ width: `${w - 15}%` }} />
              </div>
              <Skeleton className="h-3.5 w-16" />
            </li>
          ))}
          <li className="sr-only" role="status">{words.loading}</li>
        </ul>
      ) : error ? (
        <div className="px-4 pb-3 sm:px-5">
          <Alert
            className="mt-1"
            title={t.common.fetchFailed}
            action={<Button size="xs" disabled={busy} onClick={() => loadBankOrders(account, [kind])}>{t.common.retry}</Button>}
          >
            {bankAnswerLines(error).join(' ') || error}
          </Alert>
        </div>
      ) : !info ? (
        <p className="px-4 pb-3 text-[13.5px] text-ink-3 sm:px-5">{words.notLoaded[kind]}</p>
      ) : (
        <>
          {info.orders.length === 0 && <p className="px-4 pb-3 text-[14px] text-ink-2 sm:px-5">{words.none[kind]}</p>}
          {info.orders.length > 0 && (
            <ul>
              {info.orders.map((o) => (
                <OrderRow
                  key={o.ref}
                  order={o}
                  glyph={<Glyph size={18} />}
                  deletion={deletions[o.ref]}
                  pause={pauses[o.ref]}
                  onRemove={onRemove}
                  onChange={onChange}
                  onPause={onPause}
                />
              ))}
            </ul>
          )}
          {(!info.complete || info.unreadable > 0) && (
            <div className="px-4 pb-3 sm:px-5">
              <Alert tone="warn" className="mt-1">
                {!info.complete && <span className="block">{words.incomplete}</span>}
                {info.unreadable > 0 && <span className="block">{words.unreadable(info.unreadable)}</span>}
              </Alert>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/** When it runs, short: "monatlich am 1. · nächste am 01.11.2026" — "am 15.10.2026". */
function whenLine(t: ReturnType<typeof useT>, o: SerializedBankOrder): string {
  const words = t.orders.list;
  const s = o.schedule;
  if (!s) return words.noSchedule;
  if (s.kind === 'dated') return words.on(fmtDate(toLocalDate(s.date)));
  const today = isoDate(new Date());
  const next = nextUnpaused(s, o.paused, today);
  // Paused without an end: not over, but the bank names no next date.
  const over = !next && !nextUnpaused(s, null, today);
  return [
    rhythmLine(s),
    next ? words.next(fmtDate(toLocalDate(next))) : over && words.ended,
    s.last ? words.until(fmtDate(toLocalDate(s.last))) : null,
  ].filter(Boolean).join(' · ');
}

function OrderRow({
  order: o, glyph, deletion, pause, onRemove, onChange, onPause,
}: {
  order: SerializedBankOrder;
  glyph: React.ReactNode;
  deletion: OrderDeletion | undefined;
  pause: ActionOutcome | undefined;
  onRemove: (o: SerializedBankOrder) => void;
  onChange: (o: SerializedBankOrder) => void;
  onPause: ((o: SerializedBankOrder) => void) | null;
}) {
  const { busy } = useFints();
  const t = useT();
  const words = t.orders.list;
  const deleted = deletion?.status === 'deleted';
  // A deleted order stays in the list it was read in, struck through and
  // receded — the list is from before; "Aktualisieren" shows the bank's state.
  const gone = deleted && 'opacity-60';
  // Sent once, however it ended, the order is not acted on again before the list is read anew.
  const open = !deletion && !pause;
  return (
    <li className="flex items-start gap-3 border-b border-line px-4 py-3 last:border-b-0 sm:px-5">
      <span aria-hidden className={cx('mt-0.5 grid size-10 shrink-0 place-items-center rounded-full bg-inset text-headline', gone)}>
        {glyph}
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-start justify-between gap-3">
          <p className={cx('min-w-0 truncate text-[15px] leading-snug font-semibold text-ink', deleted && 'line-through', gone)}>
            {o.name || fmtIban(o.iban)}
          </p>
          <Money value={-o.amount} currency={o.currency} signed tone="credit" className={cx('shrink-0 text-[15px] font-semibold', gone)} />
        </div>
        <p className={cx('tnum mt-0.5 text-[13px] leading-snug text-ink-3', gone)}>{whenLine(t, o)}</p>
        {o.purpose && (
          <p className={cx('mt-0.5 truncate text-[13px] leading-snug text-ink-3', gone)}><BankText text={o.purpose} /></p>
        )}
        {o.more > 0 && <p className="mt-0.5 text-[13px] text-ink-3">{words.more(o.more)}</p>}

        {!deleted && <PauseLine order={o} />}

        {deleted && <Tag tone="positive" size="sm" className="mt-2">{words.deleted}</Tag>}
        {deletion?.status === 'refused' && (
          <RefusedNote answers={deletion.answers} title={t.orders.remove.refused} plain={t.orders.remove.refusedPlain} />
        )}
        {deletion?.status === 'unclear' && (
          <>
            <Tag tone="emphasis" size="sm" className="mt-2">{t.common.statusUnclear}</Tag>
            <Alert tone="warn" className="mt-2">{words.deleteUnclear}</Alert>
          </>
        )}
        {pause?.status === 'done' && (
          <p className="mt-0.5 text-[13px] leading-snug text-ink-3">{t.orders.pause.doneText}</p>
        )}
        {pause?.status === 'refused' && (
          <RefusedNote answers={pause.answers} title={t.orders.pause.refused} plain={t.orders.pause.refusedPlain} />
        )}
        {pause?.status === 'unclear' && (
          <>
            <Tag tone="emphasis" size="sm" className="mt-2">{t.common.statusUnclear}</Tag>
            <Alert tone="warn" className="mt-2">{t.orders.pause.unclear}</Alert>
          </>
        )}
        {open && (o.changeable || o.deletable || (o.pausable && onPause)) && (
          <div className="mt-1 -ml-3 flex flex-wrap">
            {o.changeable && (
              <Button
                variant="tertiary"
                size="xs"
                disabled={busy}
                aria-haspopup="dialog"
                aria-label={t.orders.change.buttonLabel(o.kind, o.name || fmtIban(o.iban))}
                onClick={() => onChange(o)}
              >
                {t.orders.change.button}
              </Button>
            )}
            {o.pausable && onPause && (
              <Button
                variant="tertiary"
                size="xs"
                disabled={busy}
                aria-haspopup="dialog"
                aria-label={t.orders.pause.buttonLabel(o.name || fmtIban(o.iban))}
                onClick={() => onPause(o)}
              >
                {t.orders.pause.button}
              </Button>
            )}
            {o.deletable && (
              <Button
                variant="tertiary"
                size="xs"
                disabled={busy}
                aria-label={words.removeLabel(o.kind, o.name || fmtIban(o.iban))}
                onClick={() => onRemove(o)}
              >
                {words.remove}
              </Button>
            )}
          </div>
        )}
      </div>
    </li>
  );
}

/**
 * "Dauerauftrag löschen?" — exactly what goes: the amount (shown whatever
 * "Beträge ausblenden" says: it is what is confirmed), the payee, the IBAN,
 * when it runs and its Verwendungszweck. The safe answer is focused; the red
 * one deletes, and the bank's Freigabe follows.
 */
function RemoveDialog({ account, order: o, onClose }: { account: SerializedAccount; order: SerializedBankOrder; onClose: () => void }) {
  const { deleteBankOrder } = useFints();
  const t = useT();
  const words = t.orders.remove;
  return (
    <Dialog
      open
      onClose={onClose}
      title={words.title[o.kind]}
      description={`${words.body[o.kind]} ${words.approval}`}
      actions={(
        <>
          <Button data-autofocus onClick={onClose}>{words.keep}</Button>
          <Button variant="danger" onClick={() => { onClose(); void deleteBankOrder(account, o); }}>{words.confirm[o.kind]}</Button>
        </>
      )}
    >
      <div className="rounded-[12px] bg-inset px-4 py-4">
        <Money value={o.amount} currency={o.currency} masked={false} className="text-[24px] leading-tight font-bold text-headline" />
        <p className="mt-1 text-[15px] leading-snug font-semibold break-words text-ink">{t.auth.tanWait.to(o.name || fmtIban(o.iban))}</p>
        <p className="iban mt-0.5 overflow-x-auto text-[14px] text-ink-2 [scrollbar-width:none]">{fmtIban(o.iban)}</p>
        {o.schedule && <p className="tnum mt-2 text-[14px] leading-snug text-ink-2">{scheduleSentence(o.schedule)}</p>}
        {o.purpose && <p className="mt-1 text-[14px] leading-snug break-words text-ink-2">{o.purpose}</p>}
        {/* The bank deletes the whole order, its further payments with it: said before the red button. */}
        {o.more > 0 && <p className="mt-2 text-[14px] leading-snug font-semibold text-ink">{t.orders.list.more(o.more)}</p>}
      </div>
    </Dialog>
  );
}
