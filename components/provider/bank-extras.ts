'use client';

// What the bank can be asked beyond accounts, bookings and orders: the direct
// debits that can still go back and returning one, a Dauerauftrag's pause, an
// Echtzeitüberweisung's status, a Depot's bookings and the Postfach. State and
// calls of all of them, for FintsProvider.
//
// Every read runs as loadPortfolio does: behind `busy`, through the login that
// holds the account, perhaps with an approval, and only when asked for. The
// two orders among them (pausing, returning) run as deleteBankOrder does: an
// answer that did not come leaves them unclear, and nothing is sent again by
// itself.

import { useCallback, useState, type MutableRefObject } from 'react';
import { repairBankText } from '@/lib/format';
import { ApiError, post } from '@/lib/client-api';
import { ORDER_UNANSWERED_STATUS } from '@/lib/fints-order';
import type {
  DepotMovesAnswer, DepotMovesResponse, DirectDebitsAnswer, DirectDebitsResponse, InstantOutcome, InstantStatusResponse, MailboxAnswer,
  MailboxResponse, MailDocument, MailResponse, OrderActionResponse, ReturnReason, SerializedAccount, SerializedBankOrder, SerializedDirectDebit,
  SerializedTanMethod, TanPollResponse, TanRequired,
} from '@/lib/fints-types';
import { msgs } from '@/lib/i18n';
import type { OrderPause, PauseWish } from '@/lib/order-schedule';
import {
  written, without, type LoadError, type LoadSettled, type OwnText, type TanGate, type ToastTone, type WaitCallbacks, type WaitKind, type WaitOrder,
} from './model';

/** What FintsProvider lends: its one gate, its sessions and its approval wait. */
export type ExtrasDeps = {
  busyRef: MutableRefObject<boolean>;
  sessionRef: MutableRefObject<string | null>;
  setBusy: (b: boolean) => void;
  isCurrent: (sid: string | null) => boolean;
  sessionFor: (accountNumber: string) => string | null;
  loggedOutText: (accountNumber: string) => OwnText;
  startApproval: (
    method: SerializedTanMethod | null, data: TanGate, cbs: WaitCallbacks,
    opts?: { kind?: WaitKind; subject?: OwnText; order?: WaitOrder | null; sessionId?: string | null },
  ) => void;
  closeWait: () => void;
  methodFor: (accountNumber: string | null | undefined) => SerializedTanMethod | null;
  toast: (message: string, tone?: ToastTone) => number;
  /** The bank took the pause: the list on screen shows it, and what is due without the paused payments. */
  markPaused: (accountNumber: string, ref: string, pause: OrderPause) => void;
  /** The way to the server; the design preview puts its simulated bank here. */
  send?: <T>(path: string, payload: Record<string, unknown>) => Promise<T>;
};

type Stamped<T> = T & { loadedAt: number };
export type DirectDebitsInfo = Stamped<DirectDebitsAnswer>;
export type MailboxInfo = Stamped<MailboxAnswer>;

/** What became of an order that answers with return codes only, by the handle it was sent with. */
export type ActionOutcome = { status: 'done' | 'refused' | 'unclear'; answers?: string; at: number };

/** What the bank last said about an Echtzeitüberweisung, or why it did not. */
export type InstantAnswer = { at: number; outcome: InstantOutcome | null; error: string | null };

export type MailContent = { documents: MailDocument[] | null; error: string | null };

/** The read under way: what it is, and of which account, order or message. */
export type ExtraLoading = { kind: 'directDebits' | 'depotMoves' | 'mailbox' | 'mail' | 'instantStatus'; key: string } | null;

type Done<K extends string> = Extract<TanPollResponse, { status: 'done'; kind: K }>;

export function useBankExtras(deps: ExtrasDeps) {
  const { busyRef, sessionRef, setBusy, isCurrent, sessionFor, loggedOutText, startApproval, closeWait, methodFor, toast, markPaused, send = post } = deps;
  const [loading, setLoading] = useState<ExtraLoading>(null);
  const [directDebits, setDirectDebits] = useState<Record<string, DirectDebitsInfo>>({});
  const [directDebitErrors, setDirectDebitErrors] = useState<Record<string, LoadError>>({});
  const [debitReturns, setDebitReturns] = useState<Record<string, ActionOutcome>>({});
  const [orderPauses, setOrderPauses] = useState<Record<string, ActionOutcome>>({});
  const [instantAnswers, setInstantAnswers] = useState<Record<string, InstantAnswer>>({});
  const [depotMoves, setDepotMoves] = useState<Record<string, DepotMovesAnswer>>({});
  const [depotMovesErrors, setDepotMovesErrors] = useState<Record<string, LoadError>>({});
  const [mailboxes, setMailboxes] = useState<Record<string, MailboxInfo>>({});
  const [mailboxErrors, setMailboxErrors] = useState<Record<string, LoadError>>({});
  const [mailContents, setMailContents] = useState<Record<string, MailContent>>({});

  /** Another call is running, or the account's bank is logged out: said, and null. */
  const routeOf = useCallback((acct: string, onSettled?: LoadSettled): string | null => {
    if (busyRef.current) {
      toast(msgs().provider.busy, 'info');
      onSettled?.('busy');
      return null;
    }
    const route = sessionFor(acct);
    if (!route) {
      const message = written(loggedOutText(acct), msgs());
      toast(message, 'info');
      onSettled?.('failed', message);
    }
    return route;
  }, [busyRef, sessionFor, loggedOutText, toast]);

  const read = useCallback(async <T extends { needsTan: false }, K extends TanPollResponse extends infer R ? (R extends { status: 'done'; kind: infer X } ? X : never) : never>(q: {
    account: SerializedAccount;
    path: string;
    body?: Record<string, unknown>;
    /** What the approval's answer is called (TanPollResponse), and what the wait is named after. */
    done: K & string;
    wait: WaitKind;
    loading: NonNullable<ExtraLoading>;
    apply: (data: T | Done<K & string>) => void;
    fail: (message: string) => void;
    /** What to say when the approval's answer is another one's. */
    unreadable: () => string;
    onSettled?: LoadSettled;
  }) => {
    const acct = q.account.accountNumber;
    const sid = sessionRef.current;
    const route = routeOf(acct, q.onSettled);
    if (!route) return;
    setBusy(true);
    setLoading(q.loading);
    const finish = () => { setBusy(false); setLoading(null); };
    const apply = (data: T | Done<K & string>) => { finish(); q.apply(data); q.onSettled?.('applied'); };
    const fail = (message: string) => { finish(); q.fail(message); q.onSettled?.('failed', message); };
    try {
      const data = await send<TanRequired | T>(q.path, { sessionId: route, accountNumber: acct, ...q.body });
      if (!isCurrent(sid)) return;
      if (data.needsTan) {
        startApproval(methodFor(acct), data as TanGate, {
          onDone: (r) => (r.kind === q.done ? apply(r as Done<K & string>) : fail(q.unreadable())),
          retry: () => { finish(); void read(q); },
          onCancelled: () => { finish(); q.onSettled?.('cancelled'); },
        }, { kind: q.wait, sessionId: route });
      } else {
        apply(data as T);
      }
    } catch (err) {
      if (isCurrent(sid)) fail((err as Error).message);
    }
  }, [sessionRef, routeOf, setBusy, isCurrent, startApproval, methodFor, send]);

  /** One order sent once: how it ended, or null when it never went out (said already). */
  const act = useCallback(async (q: {
    account: SerializedAccount;
    path: string;
    body: Record<string, unknown>;
    wait: WaitKind;
    order: WaitOrder;
    settle: (outcome: ActionOutcome) => void;
  }) => {
    const acct = q.account.accountNumber;
    const sid = sessionRef.current;
    const route = routeOf(acct);
    if (!route) return;
    setBusy(true);
    const settle = (status: ActionOutcome['status'], answers?: string) => {
      setBusy(false);
      const text = answers ? repairBankText(answers) : undefined;
      q.settle({ status, ...(text ? { answers: text } : {}), at: Date.now() });
    };
    try {
      const data = await send<OrderActionResponse>(q.path, { sessionId: route, accountNumber: acct, ...q.body });
      if (!isCurrent(sid)) return;
      if ('outcome' in data) { settle(data.outcome, data.bankAnswers); return; }
      if (data.needsTan) {
        startApproval(methodFor(acct), data, {
          onDone: (r) => settle('done', 'bankAnswers' in r ? r.bankAnswers : undefined),
          retry: null,
          onDialogEnded: () => { closeWait(); settle('unclear'); },
          onAnswer: (status, answers) => { closeWait(); settle(status, answers); },
          // Approved in the bank's app after the wait was left, it counts all the same.
          onCancelled: () => settle('unclear'),
        }, { kind: q.wait, order: q.order, sessionId: route });
        return;
      }
      settle('done', data.bankAnswers);
    } catch (err) {
      if (!isCurrent(sid)) return;
      // No answer at all may still have reached the bank.
      if (err instanceof ApiError && (err.status === 0 || err.status === ORDER_UNANSWERED_STATUS)) { settle('unclear'); return; }
      setBusy(false);
      toast((err as Error).message, 'error');
    }
  }, [sessionRef, routeOf, setBusy, isCurrent, startApproval, closeWait, methodFor, toast, send]);

  // ---- direct debits ---------------------------------------------------------
  const loadDirectDebits = useCallback((account: SerializedAccount, onSettled?: LoadSettled) => {
    const acct = account.accountNumber;
    if (!account.returns) { onSettled?.('skipped'); return; }
    setDirectDebitErrors((e) => without(e, acct));
    void read<Extract<DirectDebitsResponse, { needsTan: false }>, 'directDebits'>({
      account, path: '/api/direct-debits', done: 'directDebits', wait: 'directDebits', loading: { kind: 'directDebits', key: acct },
      apply: ({ debits, complete, unreadable }) => setDirectDebits((d) => ({ ...d, [acct]: { debits, complete, unreadable, loadedAt: Date.now() } })),
      fail: (message) => {
        setDirectDebitErrors((e) => ({ ...e, [acct]: { message, at: Date.now() } }));
        toast(msgs().returns.failed(message), 'error');
      },
      unreadable: () => msgs().returns.route.listFailed,
      onSettled,
    });
  }, [read, toast]);

  const returnDirectDebit = useCallback((account: SerializedAccount, debit: SerializedDirectDebit, reason: ReturnReason) => act({
    account, path: '/api/direct-debits/return', body: { ref: debit.ref, reason }, wait: 'debitReturn',
    order: { amount: debit.amount, name: debit.name, iban: debit.iban, instant: false },
    settle: (outcome) => {
      setDebitReturns((r) => ({ ...r, [debit.ref]: outcome }));
      const words = msgs().returns;
      if (outcome.status === 'done') toast(words.doneToast(debit.name || words.unnamed), 'success');
    },
  }), [act, toast]);

  // ---- a Dauerauftrag's pause ------------------------------------------------
  const pauseBankOrder = useCallback((account: SerializedAccount, order: SerializedBankOrder, wish: PauseWish) => act({
    account, path: '/api/bank-orders/pause', body: { ref: order.ref, ...wish }, wait: 'orderPause',
    order: { amount: order.amount, name: order.name, iban: order.iban, instant: false, schedule: order.schedule },
    settle: (outcome) => {
      setOrderPauses((p) => ({ ...p, [order.ref]: outcome }));
      if (outcome.status !== 'done') return;
      markPaused(account.accountNumber, order.ref, { from: wish.from, to: wish.to ?? null, count: wish.count ?? null, amount: null });
      toast(msgs().orders.pause.doneToast(order.name || order.iban), 'success');
    },
  }), [act, toast, markPaused]);

  // ---- an Echtzeitüberweisung's status ---------------------------------------
  const askInstantStatus = useCallback((account: SerializedAccount, orderId: string, onAnswer?: (outcome: InstantOutcome) => void) => {
    if (!account.canInstantStatus || !orderId) return;
    void read<Extract<InstantStatusResponse, { needsTan: false }>, 'instantStatus'>({
      account, path: '/api/instant-status', body: { orderId }, done: 'instantStatus', wait: 'instantStatus',
      loading: { kind: 'instantStatus', key: orderId },
      apply: ({ outcome }) => {
        setInstantAnswers((a) => ({ ...a, [orderId]: { at: Date.now(), outcome, error: null } }));
        onAnswer?.(outcome);
      },
      fail: (message) => setInstantAnswers((a) => ({ ...a, [orderId]: { at: Date.now(), outcome: null, error: message } })),
      unreadable: () => msgs().transfer.instantStatus.failed,
    });
  }, [read]);

  // ---- a Depot's bookings ------------------------------------------------------
  const loadDepotMoves = useCallback((account: SerializedAccount) => {
    const acct = account.accountNumber;
    if (!account.canDepotMoves) return;
    setDepotMovesErrors((e) => without(e, acct));
    void read<Extract<DepotMovesResponse, { needsTan: false }>, 'depotMoves'>({
      account, path: '/api/depot-moves', done: 'depotMoves', wait: 'depotMoves', loading: { kind: 'depotMoves', key: acct },
      apply: ({ moves, from, complete, unreadable, readAt }) =>
        setDepotMoves((d) => ({ ...d, [acct]: { moves, from, complete, unreadable, readAt } })),
      fail: (message) => setDepotMovesErrors((e) => ({ ...e, [acct]: { message, at: Date.now() } })),
      unreadable: () => msgs().depot.moves.failed,
    });
  }, [read]);

  // ---- the Postfach -------------------------------------------------------------
  /** `account`: any account of the login whose Postfach it is; the state is kept under it. */
  const loadMailbox = useCallback((account: SerializedAccount) => {
    const acct = account.accountNumber;
    if (!account.canMailbox) return;
    setMailboxErrors((e) => without(e, acct));
    void read<Extract<MailboxResponse, { needsTan: false }>, 'mailbox'>({
      account, path: '/api/mailbox', done: 'mailbox', wait: 'mailbox', loading: { kind: 'mailbox', key: acct },
      // Every read hands out new handles: what was opened under the old ones goes.
      apply: ({ mails, complete, unreadable, bankSays }) => setMailboxes((m) => ({ ...m, [acct]: { mails, complete, unreadable, bankSays, loadedAt: Date.now() } })),
      fail: (message) => setMailboxErrors((e) => ({ ...e, [acct]: { message, at: Date.now() } })),
      unreadable: () => msgs().mailbox.route.listFailed,
    });
  }, [read]);

  const openMail = useCallback((account: SerializedAccount, ref: string) => {
    const acct = account.accountNumber;
    void read<Extract<MailResponse, { needsTan: false }>, 'mail'>({
      account, path: '/api/mailbox/read', body: { ref }, done: 'mail', wait: 'mailbox', loading: { kind: 'mail', key: ref },
      apply: ({ documents }) => {
        setMailContents((c) => ({ ...c, [ref]: { documents, error: null } }));
        setMailboxes((m) => (m[acct]
          ? { ...m, [acct]: { ...m[acct], mails: m[acct].mails.map((x) => (x.ref === ref ? { ...x, read: true } : x)) } }
          : m));
      },
      fail: (message) => setMailContents((c) => ({ ...c, [ref]: { documents: null, error: message } })),
      unreadable: () => msgs().mailbox.route.readFailed,
    });
  }, [read]);

  /** Forgets what was read for these accounts: their bank has left the view. */
  const forgetExtras = useCallback((numbers: readonly string[]) => {
    const drop = <V,>(rec: Record<string, V>): Record<string, V> => numbers.reduce((r, n) => without(r, n), rec);
    setDirectDebits(drop);
    setDirectDebitErrors(drop);
    setDepotMoves(drop);
    setDepotMovesErrors(drop);
    setMailboxes(drop);
    setMailboxErrors(drop);
  }, []);

  /** Forgets all of it (logout). */
  const resetExtras = useCallback(() => {
    setLoading(null);
    setDirectDebits({});
    setDirectDebitErrors({});
    setDebitReturns({});
    setOrderPauses({});
    setInstantAnswers({});
    setDepotMoves({});
    setDepotMovesErrors({});
    setMailboxes({});
    setMailboxErrors({});
    setMailContents({});
  }, []);

  return {
    extraLoading: loading,
    directDebits, directDebitErrors, debitReturns, loadDirectDebits, returnDirectDebit,
    orderPauses, pauseBankOrder,
    instantAnswers, askInstantStatus,
    depotMoves, depotMovesErrors, loadDepotMoves,
    mailboxes, mailboxErrors, mailContents, loadMailbox, openMail,
    forgetExtras, resetExtras,
  };
}

export type BankExtras = Omit<ReturnType<typeof useBankExtras>, 'forgetExtras' | 'resetExtras'>;
