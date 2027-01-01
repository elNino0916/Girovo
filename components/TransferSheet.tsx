'use client';

// The transfer sheet: Erfassen · Prüfen · Freigabe · Fertig.
//
// Everything that makes filling in a transfer quicker — a recent payee, a
// saved template, a GiroCode off an invoice, a "Erneut überweisen" from a
// booking — only ever PREFILLS the form. The order itself always goes the
// one way it always went: the review step shows exactly what will be sent,
// the bank's Namensabgleich gets its own decision screen, and the approval
// happens in the banking app. Nothing here can skip a step.
//
// It ends in one of three outcome words, each with its own screen: ausgeführt
// (the bank confirmed), abgelehnt (the bank refused — nothing moved, the order
// may be corrected), or unklar (nobody can say yet — never offered for
// sending again, only for checking).
//
// Launch state comes from the provider (`transferPrefill`, `closeTransfer`);
// the shell mounts this while `transferOpen` is true.

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ClipboardEvent, FormEvent, ReactNode } from 'react';
import type { TransferPrefill, TransferTemplate } from '@/lib/app-types';
import { isCardAccount } from '@/lib/balances';
import { bankAnswerLines, formatBankAnswer, refusalReference } from '@/lib/bank-answer';
import type { SerializedAccount, SerializedVop } from '@/lib/fints-types';
import type { EpcPayment } from '@/lib/girocode';
import { dayKey, fmtAmountInput, fmtDate, fmtIban, fmtShortIban, isoDate, parseAmount } from '@/lib/format';
import { msgs, type Messages } from '@/lib/i18n';
import { rich, useT } from '@/lib/i18n/react';
import { haptic } from './android/haptics';
import { reviewMoment } from './android/review';
import { IS_ANDROID, IS_IOS } from '@/lib/platform';
import { sepaLength, sepaSanitize } from '@/lib/sepa-text';
import { scheduleSentence } from '@/lib/order-schedule';
import type { SentOrder } from '@/lib/sent-orders';
import {
  findDuplicate, findPlacedOrder, findSentTransfer, fundsWarning, spendable, type FundsWarning,
} from '@/lib/transfer-checks';
import { useFints, type TransferHandlers } from './FintsProvider';
import { useShowBankOrders } from './BankOrders';
import { endTransfer, type TransferEnd } from './api/transfer-requests';
import {
  AccountTypeIcon, AlertTriangleIcon, ApiMarkIcon, ArrowRightIcon, BoltIcon, ClockIcon, DocScanIcon, InfoIcon, PaperclipIcon, QrIcon, RepeatIcon,
  StarIcon, UndoIcon,
} from './icons';
import { Money, formatMoney, useMoneyText } from './Money';
import { VopReport, vopDeviates, vopUnchecked } from './VopResult';
import { Button, Checkbox, Chip, Dialog, Field, Input, Overlay, Segmented, Select, Spinner, coarsePointer, cx } from './ui';
import { GiroCodeDrop, imageFromTransfer, useFileDrop, useGiroCodeReader, type InvoiceField, type InvoicePage } from './transfer/GiroCodeDrop';
import { InvoicePane, InvoicePreview } from './transfer/InvoicePreview';
import type { InvoiceRead } from '@/lib/invoice-text';
import { IbanHint, IbanInput, useBankLookup } from './transfer/IbanInput';
import { expectedLength, groupIban, ibanProblem, rawIban } from './transfer/iban';
import {
  MAX_NAME, MAX_PURPOSE, accountOption, checkAmount, fmtTime, recentPayees, wireAmount, type TransferDraft,
} from './transfer/model';
import { Panel } from './transfer/Panel';
import { BankAnswer, CheckResult, PlacedCheckResult } from './transfer/Outcome';
import { FooterRow, PartBar, RefusedMark, StackRow, SuccessMark, SummaryList, SummaryRow, UnsureMark } from './transfer/parts';
import {
  BusyNote, CreditDate, FundsWarningText, REVIEW_WARNINGS_ID, ReviewStep, StepError,
} from './transfer/Review';
import { InstantStatus } from './transfer/InstantStatus';
import { ScheduleFields, useScheduleForm } from './transfer/Schedule';
import { ManageTemplates, SaveAsTemplate, TemplatesMenu } from './transfer/Templates';
import { useMediaQuery } from './shell/useMediaQuery';
import { usePhone } from './shell/usePhone';

/**
 * `awaiting` = the TAN overlay owns the screen; this sheet steps aside.
 * `vop` = the bank checked the payee name and voided its own challenge, so
 * nothing moves until the user decides whether to send it anyway.
 * `refused` = the bank refused the order, before or after the approval.
 */
type Step = 'form' | 'review' | 'vop' | 'awaiting' | 'done' | 'unknown' | 'refused';

type Draft = TransferDraft;

type FieldKey = 'account' | 'name' | 'iban' | 'amount' | 'schedule' | 'purpose';
const FIELD_ORDER: FieldKey[] = ['account', 'name', 'iban', 'amount', 'schedule', 'purpose'];
/** The form's first part: what leaves which account, and when. */
const AMOUNT_PART: readonly FieldKey[] = ['account', 'amount', 'schedule'];

type Source = { kind: NonNullable<TransferPrefill['source']>; label?: string };

// Erfassen · Prüfen · Freigabe · Fertig — where in the transfer you are, as a
// screen reader hears it on a step change: you write the order, you check
// it, the bank (Namensabgleich, then your approval in the app) clears it, and
// it is done. On screen the title names the step.
const TRANSFER_STEPS = ['enter', 'review', 'approve', 'done'] as const;

// A refusal stops at "Freigabe": the bank cleared nothing, and "Fertig" was
// never reached.
const STEP_INDEX: Record<Step, number> = { form: 0, review: 1, vop: 2, awaiting: 2, refused: 2, done: 3, unknown: 3 };

/** How wide a typed amount is, in digits: a comma or a point takes 0.42 of one in iOS's face; the rest is the caret's. */
const figureWidth = (text: string) => (text ? text.replace(/[^\d]/g, '').length + 0.42 * text.replace(/\d/g, '').length : 1) + 0.08;

/**
 * The sheet's heading on a step. `kind`: a terminierte Überweisung or a
 * Dauerauftrag — chosen on the form, or the draft's.
 */
function stepTitle(tr: Messages, step: Step, kind?: OrderKind | null): string {
  if (step === 'awaiting') return tr.common.approval;
  if (step === 'unknown') return tr.common.statusUnclear;
  if (kind && step === 'form') return tr.orders.kind[kind];
  if (kind && (step === 'review' || step === 'done' || step === 'refused')) return tr.orders.sheet.titles[kind][step];
  return tr.transfer.titles[step];
}

type OrderKind = 'dated' | 'standing';

const SOURCE_ICON: Record<Source['kind'], ReactNode> = {
  girocode: <QrIcon size={14} />,
  invoice: <DocScanIcon size={14} />,
  template: <StarIcon size={14} />,
  repeat: <RepeatIcon size={14} />,
  refund: <UndoIcon size={14} />,
  recent: <ClockIcon size={14} />,
};

function sourceLabel(tr: Messages, s: Source): string {
  const words = tr.transfer.source;
  switch (s.kind) {
    case 'girocode': return words.girocode;
    case 'invoice': return words.invoice;
    case 'template': return s.label ? words.template(s.label) : words.templateUnnamed;
    case 'repeat': return words.repeat;
    case 'refund': return words.refund;
    case 'recent': return words.recent;
  }
}

/**
 * An announcement for the live region. State keeps how to say it, not the
 * words: they are worked out in the language on screen when it is shown.
 */
type Say = { say: (m: Messages) => string };

const clip = (s: string | null | undefined, n: number) => [...String(s ?? '')].slice(0, n).join('');
const squash = (s: string) => s.replace(/\s+/g, ' ').trim();
/** "13:12 Uhr" today, "03.10.2026, 18:40 Uhr" any other day. */
const fmtWhen = (tr: Messages, t: number) => {
  const d = new Date(t);
  return isoDate(d) === isoDate(new Date()) ? fmtTime(tr, d) : `${fmtDate(d)}, ${fmtTime(tr, d)}`;
};

// The bank receives name and purpose rewritten to the SEPA character set
// (ä → ae, € → EUR …), and its 70/140 limits count the rewritten text. The
// fields' own maxLength only caps what can be typed; the form's checks
// (formProblems, the purpose field's own error) say whether it fits once
// rewritten — the server refuses what does not, rather than cut it.

/**
 * What "Weiter zur Prüfung" refuses, field by field, in words. The sheet
 * keeps only which fields were flagged; the words are worked out where they
 * are shown, from the values as they stand — which have not changed since,
 * or the flag would be gone.
 */
function formProblems(tr: Messages, f: {
  account: SerializedAccount | undefined;
  name: string;
  raw: string;
  amount: string;
  purposeLen: number;
  /** The schedule's first problem in words (components/transfer/Schedule.tsx shows them per field). */
  schedule: string | null;
}): Partial<Record<FieldKey, string>> {
  const words = tr.transfer;
  const out: Partial<Record<FieldKey, string>> = {};
  if (!f.account) out.account = words.form.chooseAccount;
  const sentName = sepaSanitize(f.name);
  if (!f.name.trim()) out.name = words.nameMissing;
  else if (!sentName) out.name = words.form.nameUnsendable;
  else if (sentName.length > MAX_NAME) out.name = words.form.nameTooLong(sentName.length, MAX_NAME);
  const ip = ibanProblem(f.raw, f.account?.iban);
  if (ip) out.iban = ip;
  const a = checkAmount(f.amount);
  if (a.cents == null) out.amount = a.error ?? words.form.amountMissing;
  if (f.schedule) out.schedule = f.schedule;
  if (f.purposeLen > MAX_PURPOSE) out.purpose = words.form.purposeTooLong(f.purposeLen - MAX_PURPOSE);
  return out;
}

/** A typed amount shown back the way the field formats it on blur. */
function tidyAmount(text: string | null | undefined): string {
  const s = String(text ?? '').trim();
  if (!s) return '';
  const n = parseAmount(s);
  return n != null && n > 0 ? fmtAmountInput(n) : s;
}

/**
 * "Jetzt nachsehen" on an unclear order: the account's Umsätze are read
 * again, then its Vorgemerkte where the account has them — each through the
 * provider's own loads, each perhaps with an approval of its own. A stage is
 * over when its list has landed (newer than the stage) or when the line falls
 * quiet without it (refused, failed, cancelled).
 */
type Check =
  | { stage: 'statements'; startedAt: number }
  // statements: null — the account has no Umsätze over FinTS to read (a
  // statement load for it settles at once, without going busy).
  | { stage: 'pending'; startedAt: number; statements: boolean | null }
  // A terminierte Überweisung or a Dauerauftrag is looked for where it would
  // be: the bank's list of them — read-only, like the rest.
  | { stage: 'orders'; startedAt: number }
  | { stage: 'done'; at: number; statements: boolean | null; pending: boolean | null; orders?: boolean | null };

/** The account's bookings and Vormerkposten when the order went out; null: not on hand. */
type HeldLists = NonNullable<Parameters<typeof findSentTransfer>[0]['before']>;

/** Which of the invoice's boxes a field of the form lights (InvoicePane). */
const FIELD_OF: Record<string, InvoiceField> = { 'tf-name': 'name', 'tf-iban': 'iban', 'tf-purpose': 'purpose', 'tf-amount': 'amount' };

/** Whether the window has room for the invoice beside the form. */
const useWide = () => useMediaQuery('(min-width: 1024px)');

export function TransferSheet() {
  const {
    accounts, balances, transferPrefill, closeTransfer, submitTransfer, confirmVop, abandonVop,
    refreshAfterTransfer, loadPending, range, txByAccount, pendingCache, pendingInfo, statementInfo, activity,
    accountLabel, vault, touchTemplate, wait, busy, toast, banks, bankOf, bankOrders, loadBankOrders, keepReceipt,
    instantAnswers,
  } = useFints();
  const showBankOrders = useShowBankOrders();
  const tr = useT();
  const money = useMoneyText();
  // Below 640px a native <option> is one unstyled line, and on a phone the full "Konto · IBAN ·
  // Verfügbar" no longer fits: there the figure moves to the hint under the amount, shown there anyway.
  const narrow = usePhone();
  // Not from a linked bank that is logged out: nothing could send it.
  const eligible = useMemo(
    () => accounts.filter((a) => a.canTransfer && bankOf(a)?.state !== 'loggedOut'),
    [accounts, bankOf],
  );
  // With more than one bank, the picker groups the accounts under their bank's name.
  const byBank = useMemo(() => {
    if (banks.length < 2) return null;
    const groups = new Map<string, { name: string; accounts: typeof eligible }>();
    for (const a of eligible) {
      const b = bankOf(a);
      const key = b?.key ?? '';
      if (!groups.has(key)) groups.set(key, { name: b?.bank.name ?? '', accounts: [] });
      groups.get(key)!.accounts.push(a);
    }
    return [...groups.entries()];
  }, [banks.length, eligible, bankOf]);

  // What opened the sheet, for focus to return to. The overlay would capture
  // it itself, but it unmounts while the TAN dialog owns the screen and comes
  // back from inside that dialog — whose controls are gone a moment later.
  const [opener] = useState<Element | null>(() => (typeof document === 'undefined' ? null : document.activeElement));

  // The prefill is read once: the sheet is mounted per launch, and a launcher
  // cannot replace a draft that is already open (openTransfer refuses).
  const [initial] = useState(() => {
    const p = transferPrefill ?? {};
    const acct = (p.accountNumber && eligible.some((a) => a.accountNumber === p.accountNumber) && p.accountNumber)
      || eligible[0]?.accountNumber
      || '';
    return {
      accountNumber: acct,
      name: clip(squash(p.name ?? ''), MAX_NAME),
      iban: groupIban(rawIban(p.iban).slice(0, 34)),
      amount: tidyAmount(p.amount),
      purpose: clip(p.purpose, MAX_PURPOSE),
      instant: !!p.instant,
      source: p.source ? ({ kind: p.source } as Source) : null,
      girocode: p.girocode ?? null,
      executeOn: p.executeOn,
      // Girovo API: an app asked for this transfer (lib/api/transfers.ts). The sheet says from whom and reports how it ended.
      request: p.request ?? null,
    };
  });

  const [accountNumber, setAccountNumber] = useState(initial.accountNumber);
  const [name, setName] = useState(initial.name);
  const [iban, setIban] = useState(initial.iban);
  const [amount, setAmount] = useState(initial.amount);
  const [purpose, setPurpose] = useState(initial.purpose);
  const [instant, setInstant] = useState(initial.instant);
  const [source, setSource] = useState<Source | null>(initial.source);

  // "No red while typing": the IBAN is judged once it reaches its country's
  // length or the field is left; the amount once it is left. Submitting
  // judges everything.
  const [ibanTouched, setIbanTouched] = useState(!!initial.iban);
  const [amountTouched, setAmountTouched] = useState(!!initial.amount);
  /** The fields "Weiter" found fault with, until each is edited (formProblems says what). */
  const [flagged, setFlagged] = useState<Partial<Record<FieldKey, boolean>>>({});

  const [step, setStep] = useState<Step>('form');
  const stepRef = useRef(step);
  stepRef.current = step;
  const [draft, setDraft] = useState<Draft | null>(null);
  const [submitting, setSubmitting] = useState(false);
  /** abandonVop is still telling the server to drop the parked order. */
  const [settling, setSettling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The bank's answer on the done, unknown and refused steps (codes included; shown without). */
  const [bankAnswers, setBankAnswers] = useState<string>();
  /** The bank's id of an Echtzeitüberweisung: its status can be asked for (transfer/InstantStatus.tsx). */
  const [instantId, setInstantId] = useState<string>();
  const [vop, setVop] = useState<SerializedVop | null>(null);
  /** When the order went to the bank (epoch ms) — the time "Status unklar" names and searches from. */
  const [sentAt, setSentAt] = useState<number | null>(null);
  /** The account's lists as they stood then: what was there before is no sign of this order (findSentTransfer). */
  const [held, setHeld] = useState<HeldLists | null>(null);
  /**
   * The invoice the GiroCode was read from, and whether it goes to the
   * booking once the bank books the transfer (lib/receipts.ts) — kept for
   * that booking the moment the order is through.
   */
  const [invoice, setInvoice] = useState<File | null>(null);
  const [keepInvoice, setKeepInvoice] = useState(true);
  const [invoiceKept, setInvoiceKept] = useState(false);
  const [check, setCheck] = useState<Check | null>(null);
  const [confirm, setConfirm] = useState<null | 'discard' | 'vop'>(null);
  const [managing, setManaging] = useState(false);
  const [live, setLive] = useState<Say | null>(null);
  const errorRef = useRef<HTMLDivElement>(null);

  const account = eligible.find((a) => a.accountNumber === accountNumber);
  const canInstant = !!account?.canInstant;
  // "Sofort", "An einem Datum" or "Regelmäßig" — what the account offers (transfer/Schedule.tsx).
  const sched = useScheduleForm(account, null, initial.executeOn);
  // Echtzeit is a transfer carried out now: a date or a rhythm leaves it out.
  const useInstant = instant && canInstant && sched.when === 'now';

  const titleRef = useRef<HTMLHeadingElement>(null);
  const accountRef = useRef<HTMLElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const ibanRef = useRef<HTMLInputElement>(null);
  const amountRef = useRef<HTMLInputElement>(null);
  const scheduleRef = useRef<HTMLInputElement>(null);
  const purposeRef = useRef<HTMLInputElement>(null);
  const fieldRefs = {
    account: accountRef, name: nameRef, iban: ibanRef, amount: amountRef, schedule: scheduleRef, purpose: purposeRef,
  };

  // ---- the amount first (owner, 2026-10-23; the desktop's since 2026-10-24)
  // One form in two parts — the amount (with the account and when), then
  // whom and what for — and Prüfen as the third. Every check stays the
  // form's own: "Weiter" checks the amount's part before the payee's opens,
  // and "Weiter zur Prüfung" checks all and goes back to whichever part
  // holds a problem. A GiroCode to read opens on the payee's part, where it
  // is read.
  const [part, setPart] = useState<'amount' | 'payee'>(initial.girocode ? 'payee' : 'amount');

  // ---- guard: nothing to send from --------------------------------------
  const empty = eligible.length === 0;
  useEffect(() => {
    if (!empty) return;
    toast(msgs().provider.launch.noTransferAccount, 'error');
    closeTransfer();
  }, [empty, toast, closeTransfer]);

  // ---- derived form state -------------------------------------------------
  const raw = rawIban(iban);
  const purposeLen = sepaLength(purpose);
  const scheduleProblem = Object.keys(sched.problems).length ? tr.orders.route.scheduleInvalid : null;
  const problems = formProblems(tr, { account, name, raw, amount, purposeLen, schedule: scheduleProblem });
  const errors: Partial<Record<FieldKey, string>> = {};
  for (const k of FIELD_ORDER) if (flagged[k]) errors[k] = problems[k];
  const ibanLiveProblem = raw && ibanTouched ? ibanProblem(raw, account?.iban) : null;
  const ibanError = errors.iban ?? ibanLiveProblem ?? undefined;
  const ibanOk = !!raw && !ibanProblem(raw, account?.iban);
  const bankLookup = useBankLookup(raw, ibanOk);

  const amountCheck = checkAmount(amount);
  const amountError = errors.amount ?? (amountTouched ? amountCheck.error ?? undefined : undefined);
  const funds = spendable(account ? balances[account.accountNumber] : null);
  // More than the account can spend, or into the Dispo — the same reading on
  // Erfassen (as the amount is typed) and on Prüfen.
  const formWarning = account && amountCheck.cents != null
    ? fundsWarning(balances[account.accountNumber], amountCheck.cents, {
      currency: account.currency, overdraft: !isCardAccount(account),
    })
    : null;

  const recents = useMemo(
    () => recentPayees(txByAccount, { exclude: account?.iban }),
    [txByAccount, account?.iban],
  );
  // Two recent payees of the same name get their IBAN's tail, or they would
  // be two identical chips.
  const sharedNames = useMemo(() => {
    const count = new Map<string, number>();
    for (const r of recents) count.set(r.name, (count.get(r.name) ?? 0) + 1);
    return new Set([...count].filter(([, n]) => n > 1).map(([k]) => k));
  }, [recents]);
  // An Umbuchung to one of your own accounts shows as that account, not as
  // your own name — "Notgroschen" says which one, "Nino Becker" does not.
  const ownByIban = useMemo(
    () => new Map(accounts.filter((a) => a.iban).map((a) => [rawIban(a.iban), a] as const)),
    [accounts],
  );

  const snapshot = `${accountNumber}|${name}|${raw}|${amount}|${purpose}|${useInstant}|${sched.snapshot}`;
  const [initialSnapshot] = useState(snapshot);
  const dirty = step === 'review' || (step === 'form' && snapshot !== initialSnapshot);

  // ---- the review step's second looks -------------------------------------
  const draftAccount = draft ? eligible.find((a) => a.accountNumber === draft.accountNumber) ?? account : account;
  /** A terminierte Überweisung or a Dauerauftrag, once it is the draft. */
  const kind: OrderKind | null = draft?.schedule?.kind ?? null;
  const sentOrders = vault?.sentOrders;
  // What the bank's own lists of orders for later hold, as far as read.
  const heldOrders = useMemo(
    () => Object.values(bankOrders).flatMap((byKind) => [...(byKind.standing?.orders ?? []), ...(byKind.dated?.orders ?? [])]),
    [bankOrders],
  );
  // The check, not its words: the sentence is worded when it is read
  // (lib/transfer-checks.ts), in the language on screen.
  const duplicateCheck = useMemo(() => (draft
    ? findDuplicate({
      iban: draft.iban,
      cents: draft.cents,
      name: draft.name,
      schedule: draft.schedule,
      activity,
      sent: sentOrders ?? [],
      bankOrders: heldOrders,
      pending: pendingCache,
      txByAccount,
      fmt: (v) => formatMoney(v),
    })
    : null), [draft, activity, sentOrders, heldOrders, pendingCache, txByAccount]);
  const duplicate = duplicateCheck?.sentence ?? null;
  // A balance says nothing about a day that has not come: no funds warning for an order for later.
  const reviewWarning: FundsWarning | null = draft && draftAccount && !draft.schedule
    ? fundsWarning(balances[draft.accountNumber], draft.cents, {
      currency: draftAccount.currency, overdraft: !isCardAccount(draftAccount),
    })
    : null;
  // The commit names the risk it takes: a hint, never a block.
  const sendLabel = kind
    ? (duplicate ? tr.orders.sheet.sendAnyway[kind] : tr.orders.sheet.send[kind])
    : (duplicate ? tr.transfer.actions.sendAnyway : tr.transfer.actions.sendNow);
  /** What the review step warns about, as the step's announcement says it — in the language `m` speaks. */
  const reviewNote = (m: Messages) => [
    duplicateCheck?.sentence,
    reviewWarning && (reviewWarning.kind === 'over'
      ? m.transfer.funds.over(reviewWarning.basis === 'available')
      : m.transfer.funds.overdraft(money(reviewWarning.balanceAfter, draftAccount?.currency ?? 'EUR')).join('')),
  ].filter(Boolean).join(' ');
  const reviewNoteRef = useRef(reviewNote);
  reviewNoteRef.current = reviewNote;
  /** The kind the heading names, for the announcement below (a step change reads it after the render). */
  const titleKindRef = useRef<OrderKind | null>(null);
  titleKindRef.current = step === 'form' ? (sched.when === 'now' ? null : sched.when) : kind;

  // ---- step changes: move focus to the new heading, say where we are ----
  // The body scrolls back to its top (Panel's scrollKey), so a step's
  // warnings, which sit first, are what is in view.
  const prevStep = useRef<Step>(step);
  useEffect(() => {
    if (prevStep.current === step) return;
    prevStep.current = step;
    if (step === 'awaiting') return;
    titleRef.current?.focus({ preventScroll: true });
    // The warnings are part of the announcement: focus moves past them to the
    // heading, and a screen reader tabbing on to the buttons would never
    // hear them otherwise. They are the ones on screen as the step opens.
    const note = step === 'review' ? reviewNoteRef.current : null;
    const titleKind = titleKindRef.current;
    setLive({
      say: (m) => {
        const said = note?.(m);
        // The flow counts its own three parts, as its bar shows them.
        const where = step === 'form' || step === 'review'
          ? `${m.transfer.form.part(step === 'review' ? 3 : 1, 3)}: ${stepTitle(m, step, titleKind)}.`
          : m.transfer.live.step(STEP_INDEX[step] + 1, TRANSFER_STEPS.length, stepTitle(m, step, titleKind));
        return `${where}${said ? ` ${said}` : ''}`;
      },
    });
  }, [step]);

  // The two form parts: moving between them is said, as the bar shows it.
  const shownPart = useRef(part);
  useEffect(() => {
    if (shownPart.current === part) return;
    shownPart.current = part;
    setLive({
      say: (m) => `${m.transfer.form.part(part === 'amount' ? 1 : 2, 3)}: ${part === 'amount' ? m.common.booking.amount : m.transfer.recipient}`,
    });
  }, [part]);

  // An error that arrives on a step already open (a retry refused, the line
  // busy) is brought into view. A smooth scroll asked for from script
  // overrides the CSS reduced-motion rule, so the preference is read here.
  useEffect(() => {
    if (!error) return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    errorRef.current?.scrollIntoView({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' });
  }, [error]);

  // ---- a TAN wait that ends without telling us how ------------------------
  // Every way out of the approval normally calls one of the handlers. Should
  // the overlay close without one (an error the user dismissed), the order's
  // fate is unknown — say so, rather than leave an invisible sheet that
  // would block every later transfer.
  const sawWait = useRef(false);
  useEffect(() => {
    if (step !== 'awaiting') { sawWait.current = false; return; }
    if (wait.open) { sawWait.current = true; return; }
    if (!sawWait.current) return;
    const t = setTimeout(() => {
      if (stepRef.current !== 'awaiting') return;
      setStep('unknown');
      // An app that asked for it hears "unclear" as with onUnknown: it may have gone out.
      endRequestRef.current({ state: 'unclear' });
    }, 400);
    return () => clearTimeout(t);
  }, [step, wait.open]);

  // ---- "Jetzt nachsehen" --------------------------------------------------
  /** The bank has said what became of the Echtzeitüberweisung: the step says that in place of what it guessed. */
  const instantOutcome = instantId ? instantAnswers[instantId]?.outcome : null;
  const settled = instantOutcome === 'failed' || (instantOutcome === 'arrived' && step === 'unknown') ? instantOutcome : null;
  const checkAccount = draft ? accounts.find((a) => a.accountNumber === draft.accountNumber) ?? null : null;
  /** The current stage's load has started (busy, or an approval up) — so falling quiet means it is over. */
  const checkStarted = useRef(false);
  useEffect(() => {
    if (!check || check.stage === 'done' || !checkAccount) return;
    if (busy || wait.open) { checkStarted.current = true; return; }
    const acct = checkAccount.accountNumber;
    if (check.stage === 'orders') {
      const read = kind ? bankOrders[acct]?.[kind] : undefined;
      const landed = (read?.loadedAt ?? 0) >= check.startedAt;
      if (!landed && !checkStarted.current) return;
      checkStarted.current = false;
      setCheck({ stage: 'done', at: Date.now(), statements: null, pending: null, orders: landed });
      return;
    }
    if (check.stage === 'statements') {
      const landed = (statementInfo[acct]?.loadedAt ?? 0) >= check.startedAt;
      if (!landed && !checkStarted.current) return;
      checkStarted.current = false;
      // A failed or cancelled first read ends the check: no second approval
      // is asked for after the user has just declined one. Nor is one when
      // the read brought the Vorgemerkte along (lib/fints-statements.ts).
      const pendingCame = landed && (pendingInfo[acct]?.readAt ?? 0) >= check.startedAt;
      if (landed && checkAccount.canPending && !pendingCame) {
        setCheck({ stage: 'pending', startedAt: Date.now(), statements: true });
        void loadPending(checkAccount);
      } else {
        setCheck({ stage: 'done', at: Date.now(), statements: landed, pending: pendingCame || null });
      }
      return;
    }
    const landed = (pendingInfo[acct]?.readAt ?? 0) >= check.startedAt;
    if (!landed && !checkStarted.current) return;
    checkStarted.current = false;
    setCheck({ stage: 'done', at: Date.now(), statements: check.statements, pending: landed });
  }, [check, checkAccount, busy, wait.open, statementInfo, pendingInfo, loadPending, kind, bankOrders]);

  const checking = !!check && check.stage !== 'done';
  // This login's orders, for the check: the vault's log, or without one the session's.
  const sentLog = useMemo<readonly SentOrder[]>(() => sentOrders ?? activity
    .filter((a) => a.outcome !== 'failed' && a.schedule?.kind !== 'standing')
    .map((a) => ({
      at: a.at,
      accountNumber: a.accountNumber,
      iban: a.iban,
      cents: Math.round(a.amount * 100),
      outcome: a.outcome === 'executed' ? 'executed' as const : 'unknown' as const,
      ...(a.schedule?.kind === 'dated' ? { kind: 'dated' as const, due: a.schedule.date } : {}),
    })), [sentOrders, activity]);
  const sighting = check?.stage === 'done' && draft && sentAt != null && !draft.schedule
    ? findSentTransfer({
      iban: draft.iban,
      cents: draft.cents,
      since: new Date(sentAt),
      booked: check.statements ? txByAccount[draft.accountNumber] : null,
      pending: check.pending ? pendingCache[draft.accountNumber] : null,
      before: held,
      sent: sentLog,
      accountNumber: draft.accountNumber,
    })
    : null;
  // An order for later, found in the bank's list just read.
  const placed = check?.stage === 'done' && check.orders && draft?.schedule && kind
    ? findPlacedOrder({
      iban: draft.iban, cents: draft.cents, schedule: draft.schedule, orders: bankOrders[draft.accountNumber]?.[kind]?.orders,
    })
    : null;
  // A payment like it that may be an older one is not found: the way to look again stays.
  const found = (!!sighting && !sighting.unsure) || !!placed;

  const lookAgain = () => {
    if (!checkAccount || busy) return;
    checkStarted.current = false;
    if (kind) {
      // Where an order for later would be: the bank's list of that kind.
      if (checkAccount[kind]?.list) {
        setCheck({ stage: 'orders', startedAt: Date.now() });
        loadBankOrders(checkAccount, [kind]);
      } else {
        setCheck({ stage: 'done', at: Date.now(), statements: null, pending: null, orders: null });
      }
      return;
    }
    if (checkAccount.canStatements) {
      setCheck({ stage: 'statements', startedAt: Date.now() });
      refreshAfterTransfer(checkAccount);
    } else if (checkAccount.canPending) {
      setCheck({ stage: 'pending', startedAt: Date.now(), statements: null });
      void loadPending(checkAccount);
    } else {
      setCheck({ stage: 'done', at: Date.now(), statements: null, pending: null });
    }
  };

  // ---- filling the form ---------------------------------------------------
  const fillPayee = useCallback((
    next: { name: string; iban: string; amount?: string; purpose?: string; instant?: boolean },
    from: Source | null,
    whole: boolean,
  ) => {
    const r = rawIban(next.iban).slice(0, 34);
    setName(clip(squash(next.name), MAX_NAME));
    setIban(groupIban(r));
    setIbanTouched(!!r);
    if (whole) {
      // A template or a code describes the whole payment: what it leaves
      // out is cleared, so no amount from an earlier attempt rides along.
      setAmount(tidyAmount(next.amount));
      setAmountTouched(!!next.amount);
      setPurpose(clip(next.purpose, MAX_PURPOSE));
      if (next.instant !== undefined) setInstant(next.instant);
    }
    setFlagged({});
    setSource(from);
  }, []);

  const fromGiroCode = useCallback((p: EpcPayment, file: File | null) => {
    setInvoice(file);
    setInvoicePage(null);
    setInvoiceDebit(false);
    fillPayee({
      name: p.name,
      iban: p.iban,
      amount: p.amount != null ? fmtAmountInput(p.amount) : '',
      // A structured creditor reference has no field of its own in this
      // form; banks accept it as the remittance text.
      purpose: p.purpose ?? p.reference ?? '',
    }, { kind: 'girocode' }, true);
    setLive({ say: (m) => m.transfer.live.girocode(p.name, p.amount != null ? formatMoney(p.amount) : null) });
    // Straight on to what the code could not say: the amount, else the
    // payee's part, where the code's payee now stands (dropped or pasted
    // while the amount's part was open).
    setPart(p.amount == null ? 'amount' : 'payee');
    requestAnimationFrame(() => (p.amount == null ? amountRef : nameRef).current?.focus());
  }, [fillPayee]);

  // "Rechnung ohne GiroCode" (Android): a page without a code, read for its
  // text (lib/invoice-text.ts). What it found fills the form like a GiroCode
  // — nothing more: every check, the review and the Namensabgleich follow —
  // and the page stays beside the payee, the lines it took marked
  // (InvoicePreview), until another payee takes its place.
  const [invoicePage, setInvoicePage] = useState<InvoicePage | null>(null);
  const [invoiceDebit, setInvoiceDebit] = useState(false);
  useEffect(() => () => { if (invoicePage) URL.revokeObjectURL(invoicePage.url); }, [invoicePage]);
  const ownIbans = useMemo(
    () => accounts.map((a) => String(a.iban ?? '').replace(/\s+/g, '').toUpperCase()).filter(Boolean),
    [accounts],
  );
  const fromInvoice = useCallback((read: InvoiceRead, page: InvoicePage | null, file: File | null) => {
    setInvoice(file);
    fillPayee({
      name: read.name ?? '',
      iban: read.iban ?? '',
      amount: read.amount != null ? fmtAmountInput(read.amount) : '',
      purpose: read.purpose ?? '',
    }, { kind: 'invoice' }, true);
    setInvoicePage(page);
    setInvoiceDebit(read.debit);
    setLive({ say: (m) => m.transfer.live.invoice });
    // What the page could not say first: the amount, else whom.
    setPart(read.amount == null ? 'amount' : 'payee');
    requestAnimationFrame(() => (read.amount == null ? amountRef : !read.name ? nameRef : !read.iban ? ibanRef : purposeRef).current?.focus());
  }, [fillPayee]);

  const reader = useGiroCodeReader(fromGiroCode, fromInvoice, ownIbans);

  // The desktop's invoice beside the form on a wide window (owner's pick
  // "Rechnung daneben"): the box of the field in use is lit on the page.
  const wide = useWide();
  const [hotField, setHotField] = useState<InvoiceField | null>(null);
  const invoiceAside = !IS_ANDROID && !!invoicePage && wide && (step === 'form' || step === 'review');
  const onFieldFocus = (e: React.FocusEvent) => setHotField(FIELD_OF[(e.target as HTMLElement).id] ?? null);
  const drop = useFileDrop(step === 'form', (f) => void reader.readFile(f));

  // Opened for a GiroCode (Android: a shared invoice, or the "GiroCode
  // scannen" shortcut): read it straight away, once.
  useEffect(() => {
    if (initial.girocode?.file) void reader.readFile(initial.girocode.file);
    else if (initial.girocode?.scan) void reader.scanCamera();
    else if (initial.girocode?.docScan) void reader.scanDocument();
    // The prefill is read once, like the rest of it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const applyTemplate = (t: TransferTemplate) => {
    fillPayee(
      { name: t.name, iban: t.iban, amount: t.amount, purpose: t.purpose, instant: !!t.instant },
      { kind: 'template', label: t.label },
      true,
    );
    touchTemplate(t.id);
    setInvoicePage(null);
    reader.reset();
    setInvoice(null);
    setLive({ say: (m) => m.transfer.live.template(t.label) });
  };

  // Strg+V anywhere in the form: an image (a screenshot of an invoice) or a
  // GiroCode's raw text. Ordinary text pastes into fields pass through.
  const onPaste = (e: ClipboardEvent) => {
    if (step !== 'form' || e.defaultPrevented) return;
    const text = e.clipboardData.getData('text/plain');
    // Copying from a web page can put an image AND text on the clipboard;
    // pasted into a field, the text is what was meant.
    const inField = e.target instanceof Element && !!e.target.closest('input, textarea, [contenteditable="true"]');
    const image = inField && text.trim() ? null : imageFromTransfer(e.clipboardData);
    if (image) {
      e.preventDefault();
      void reader.readFile(image);
      return;
    }
    if (text && reader.readText(text)) e.preventDefault();
  };

  // ---- Betrag → An wen? ------------------------------------------------------
  const toPayee = () => {
    const next: Partial<Record<FieldKey, boolean>> = {};
    for (const k of AMOUNT_PART) if (problems[k]) next[k] = true;
    setFlagged((f) => ({ ...f, ...next }));
    setAmountTouched(true);
    const first = AMOUNT_PART.find((k) => next[k]);
    if (first) {
      fieldRefs[first].current?.focus();
      setLive({ say: (m) => m.transfer.live.checkFields(Object.keys(next).length) });
      return;
    }
    const a = checkAmount(amount);
    if (a.cents != null) setAmount(fmtAmountInput(a.cents / 100));
    setPart('payee');
    // Name and IBAN known (a payee chosen in Zahlungen): on to what for.
    if (squash(name) && raw) requestAnimationFrame(() => purposeRef.current?.focus());
    // Else, with a keyboard at hand, on to whom; on a touch screen the
    // keyboard would rise over the recent payees and the GiroCode.
    else if (!coarsePointer()) requestAnimationFrame(() => nameRef.current?.focus());
  };

  // ---- Erfassen → Prüfen --------------------------------------------------
  const toReview = (e: FormEvent) => {
    e.preventDefault();
    // Enter in the amount: the amount's part is done, not the order.
    if (part === 'amount') {
      toPayee();
      return;
    }
    const next: Partial<Record<FieldKey, boolean>> = {};
    for (const k of FIELD_ORDER) if (problems[k]) next[k] = true;
    const a = checkAmount(amount);
    setFlagged(next);
    setIbanTouched(true);
    setAmountTouched(true);
    const first = FIELD_ORDER.find((k) => next[k]);
    if (first || !account || a.cents == null) {
      if (first && AMOUNT_PART.includes(first)) {
        setPart('amount');
        requestAnimationFrame(() => fieldRefs[first].current?.focus());
      } else if (first) fieldRefs[first].current?.focus();
      const n = Object.keys(next).length;
      setLive({ say: (m) => m.transfer.live.checkFields(n) });
      return;
    }
    setAmount(fmtAmountInput(a.cents / 100));
    setDraft({
      accountNumber: account.accountNumber,
      name: squash(name),
      iban: raw,
      cents: a.cents,
      purpose: squash(purpose),
      instant: useInstant,
      ...(sched.schedule ? { schedule: sched.schedule } : {}),
    });
    setError(null);
    setStep('review');
  };

  // ---- the order ------------------------------------------------------------
  /** The invoice waits for the booking of this order — not for a Termin or Dauerauftrag, booked who knows when. */
  const fileInvoice = () => {
    if (!invoice || !keepInvoice || !draft || draft.schedule) return;
    const awaiting = { iban: draft.iban, cents: draft.cents, sentAt: new Date().toISOString() };
    void keepReceipt(invoice, draft.accountNumber, { awaiting }).then(setInvoiceKept);
  };

  // ---- an app's request: how it ended -------------------------------------
  // Sent and unclear are final at once (neither can be sent again from here);
  // a refusal by the bank or an error can still be corrected and sent, so
  // they count only once the sheet closes. Closed without sending: refused.
  // The app hears the state and the bank's words, never the TAN.
  const requestId = initial.request?.id ?? null;
  const apiEnd = useRef<{ settled: boolean; last: TransferEnd | null; changed: boolean }>({ settled: false, last: null, changed: false });
  const endRequest = useCallback((end: TransferEnd) => {
    if (!requestId || apiEnd.current.settled) return;
    apiEnd.current.settled = true;
    endTransfer(requestId, { ...end, ...(apiEnd.current.changed ? { changed: true } : {}) });
  }, [requestId]);
  const endRequestRef = useRef(endRequest);
  endRequestRef.current = endRequest;
  // On the next tick, so React's development double mount (unmount, mount again) ends nothing.
  const ending = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (ending.current) clearTimeout(ending.current);
    ending.current = null;
    return () => {
      ending.current = setTimeout(() => endRequest(apiEnd.current.last ?? { state: 'refused' }), 0);
    };
  }, [endRequest]);

  const handlers: TransferHandlers = {
    onTanStarted: () => { setSubmitting(false); setStep('awaiting'); },
    onExecuted: (answers?: string, orderId?: string) => {
      endRequest({ state: 'sent', text: bankAnswerLines(answers).join(' ') });
      setSubmitting(false);
      setBankAnswers(answers);
      setInstantId(orderId);
      setStep('done');
      haptic('confirm');
      reviewMoment('transfer');
      fileInvoice();
    },
    onUnknown: (answers?: string, orderId?: string) => {
      endRequest({ state: 'unclear', text: bankAnswerLines(answers).join(' ') });
      setSubmitting(false);
      setBankAnswers(answers);
      setInstantId(orderId);
      setCheck(null);
      setStep('unknown');
      reviewMoment('trouble');
      // It may have gone through: should it be booked, the invoice is there.
      fileInvoice();
    },
    onRefused: (answers: string) => {
      apiEnd.current.last = { state: 'failed', text: formatBankAnswer(answers).lines.join(' ') };
      setSubmitting(false);
      setBankAnswers(answers);
      setVop(null);
      setStep('refused');
      haptic('reject');
      reviewMoment('trouble');
    },
    onError: (message: string) => {
      apiEnd.current.last = { state: 'failed', text: message };
      setSubmitting(false);
      setError(message);
      haptic('reject');
      reviewMoment('trouble');
    },
    onVop: (result: SerializedVop) => { setSubmitting(false); setVop(result); setStep('vop'); },
  };

  /**
   * The sending account's lists as they stand at `at`. The bookings only when
   * they reach that day (an older list says nothing about it); the
   * Vormerkposten once read — none at all for an account that has no such list.
   */
  const holdLists = (accountNumber: string, at: number): HeldLists => {
    const st = statementInfo[accountNumber];
    const pi = pendingInfo[accountNumber];
    const canPending = !!accounts.find((a) => a.accountNumber === accountNumber)?.canPending;
    const bookedHeld = !!st && dayKey(st.to) >= dayKey(new Date(at));
    const reads = [bookedHeld ? st.loadedAt : null, pi ? pi.readAt : null].filter((t): t is number => typeof t === 'number');
    return {
      booked: bookedHeld ? txByAccount[accountNumber] ?? [] : null,
      pending: pi ? pendingCache[accountNumber] ?? [] : canPending ? null : [],
      at: reads.length ? Math.min(...reads) : null,
    };
  };

  const send = () => {
    if (!draft || submitting || settling) return;
    if (requestId) {
      // Whether the user sent other values than the app asked for (the app hears only that, not which).
      const p = transferPrefill ?? {};
      const askedCents = checkAmount(p.amount ?? '').cents;
      apiEnd.current.changed = apiEnd.current.changed
        || draft.name !== squash(p.name ?? '') || draft.iban !== rawIban(p.iban) || draft.cents !== askedCents
        || draft.purpose !== squash(p.purpose ?? '') || (!!p.accountNumber && draft.accountNumber !== p.accountNumber)
        || (draft.schedule?.kind === 'dated' ? draft.schedule.date : undefined) !== p.executeOn
        || (!!draft.schedule && draft.schedule.kind !== 'dated');
    }
    setError(null);
    setSubmitting(true);
    const at = Date.now();
    setSentAt(at);
    setHeld(holdLists(draft.accountNumber, at));
    void submitTransfer(
      {
        accountNumber: draft.accountNumber,
        recipientName: draft.name,
        iban: draft.iban,
        amount: wireAmount(draft.cents),
        purpose: draft.purpose,
        instant: draft.instant,
        ...(draft.schedule ? { schedule: draft.schedule } : {}),
      },
      handlers,
    );
  };

  /** Send it anyway — the bank's payee-name check has been seen and accepted. */
  const sendDespiteVop = () => {
    if (submitting || settling) return;
    setError(null);
    setSubmitting(true);
    const at = Date.now();
    setSentAt(at);
    if (draft) setHeld(holdLists(draft.accountNumber, at));
    void confirmVop(handlers);
  };

  /** Tell the server to drop the parked order; nothing new is sent until it has. */
  const settleVop = () => {
    setSettling(true);
    void abandonVop().finally(() => setSettling(false));
    setVop(null);
  };

  /** Drop the parked order. The form keeps its values, so a flagged payee
   *  name — or IBAN — can simply be corrected and sent again. Focus goes to
   *  the form's heading, not to Name: on a No Match it may be the IBAN that
   *  is wrong. */
  const dropVop = () => {
    settleVop();
    setError(null);
    setStep('form');
  };

  /** Take the name the bank holds and check again — a new order, a new Namensabgleich. */
  const adoptSuggested = (suggested: string) => {
    const next = clip(squash(suggested), MAX_NAME);
    apiEnd.current.changed = true;
    settleVop();
    setName(next);
    setSource(null);
    setDraft((d) => (d ? { ...d, name: next } : d));
    setError(null);
    setStep('review');
  };

  const closeAfterVop = () => {
    void abandonVop();
    closeTransfer();
  };

  /** Back to the form after a refusal, every value kept. */
  const changeDetails = () => {
    setBankAnswers(undefined);
    setError(null);
    setStep('form');
  };

  /** Re-read the account the money left, up to today, so the new booking can
   *  show. Explicit: it is a bank call and may need its own approval. */
  const refreshStatements = () => {
    const acct = accounts.find((a) => a.accountNumber === draft?.accountNumber);
    closeTransfer();
    if (acct) refreshAfterTransfer(acct);
  };

  const requestClose = () => {
    if (submitting) return;
    if (step === 'vop') { setConfirm('vop'); return; }
    if (dirty) { setConfirm('discard'); return; }
    closeTransfer();
  };

  const templatePayee = useMemo(() => (draft
    ? {
      name: draft.name,
      iban: draft.iban,
      amount: fmtAmountInput(draft.cents / 100),
      purpose: draft.purpose || undefined,
      instant: draft.instant || undefined,
    }
    : null), [draft]);

  // While the bank waits for approval the TAN overlay owns the screen. The
  // sheet stays mounted (the draft must survive) but renders nothing, then
  // comes back with the result.
  if (empty || step === 'awaiting') return null;

  const answerLines = bankAnswerLines(bankAnswers);
  // A definite refusal reads as the bank's reason alone, the way a login error
  // does (no "Dialog abgebrochen" beside it); an unclear outcome keeps every line.
  const refusalLines = step === 'refused' ? formatBankAnswer(bankAnswers).lines : [];
  // A range that ended before today cannot hold this transfer's booking; the
  // refresh then reads up to today instead, and the result step says so.
  const pastRange = range.to < isoDate(new Date());
  const result = step === 'done' || step === 'unknown' || step === 'refused';

  // The Namensabgleich's decision. Where the bank found another name, the
  // safe way out is the filled button and sending anyway the outline: take
  // over the name it holds, or go back and check the details. A Close Match
  // that differs only in umlauts, or no result at all, keeps sending as the
  // primary — nothing points elsewhere, and the copy says what was checked.
  const vopSuggestion = step === 'vop' && vop && draft && vop.verdict === 'CLOSE_MATCH' && vop.suggestedName
    // Compared as sent: "Müller" was checked as "Mueller", so a suggestion
    // that differs only in its umlauts changes nothing.
    && sepaSanitize(vop.suggestedName) !== sepaSanitize(draft.name)
    ? vop.suggestedName
    : null;
  const vopCheckFirst = !!vop && (vop.verdict === 'NO_MATCH' || (vop.verdict === 'CLOSE_MATCH' && !vop.suggestedName));

  const words = tr.transfer;
  const act = words.actions;
  const later = tr.orders.sheet;
  // The kind the heading names (the form's choice, else the draft's): a
  // Dauerauftrag or a Terminüberweisung is an Auftrag, so the discard dialogs say so.
  const forLater = titleKindRef.current != null;
  // The order's own verbs at the Namensabgleich: an order for later is set up, not transferred.
  // The amount: typed into the figure itself, as large as the
  // balance, with the number keyboard (inputMode decimal). What the account
  // can spend and a warning stand under it, as under the form's field.
  const amountFigure = (
    <div className="flex flex-col items-center pt-8 pb-6 text-center">
      <label htmlFor="tf-amount" className="sr-only">{tr.common.booking.amount}</label>
      <div data-figure className="flex max-w-full items-baseline justify-center">
        <input
          id="tf-amount"
          ref={amountRef}
          data-autofocus=""
          inputMode="decimal"
          autoComplete="off"
          enterKeyHint="next"
          aria-invalid={!!amountError || undefined}
          aria-describedby="tf-amount-note"
          value={amount}
          onChange={(e) => {
            setAmount(e.target.value);
            setFlagged((x) => ({ ...x, amount: false }));
            setAmountTouched(false);
          }}
          onBlur={(e) => {
            const text = e.currentTarget.value;
            if (!text.trim()) return;
            setAmountTouched(true);
            const a = checkAmount(text);
            if (a.cents != null) setAmount(fmtAmountInput(a.cents / 100));
          }}
          // A hint of the figure's shape, in the hairline's tone — no value.
          placeholder="0"
          // Its width in ch, times the phone's text zoom, which grows the glyphs and not the ch.
          // On the iPhone it hugs the figure, whose separators are less than half as
          // wide as its digits: the sum stands in the middle there, not beside it.
          style={{ width: `calc(${IS_IOS ? figureWidth(amount) : Math.max(1, amount.length) + 0.4}ch * var(--text-zoom, 1))` }}
          className="amount min-w-[calc(1.4ch_*_var(--text-zoom,1))] bg-transparent text-right text-[64px] leading-[72px] font-medium text-ink caret-[var(--accent)] outline-none placeholder:text-[var(--line)]"
        />
        <span aria-hidden className="ml-1.5 text-[34px] font-medium text-ink-2">€</span>
      </div>
      <p id="tf-amount-note" className="mt-2 text-[14px] leading-5 text-ink-2">
        {amountError ? <span className="font-medium text-red">{amountError}</span> : funds && (
          <>
            {funds.kind === 'available' ? words.form.available : tr.common.account.balance}{' '}
            <Money value={funds.value} currency={account?.currency} className="font-medium text-ink" />
          </>
        )}
      </p>
      {formWarning && !amountError && (
        <p className="mt-1 flex items-start gap-1.5 text-left text-[14px] leading-5 text-ink-2">
          <AlertTriangleIcon size={16} className="mt-0.5 shrink-0 text-emphasis" />
          <span><FundsWarningText warning={formWarning} currency={account?.currency} /></span>
        </p>
      )}
    </div>
  );

  const vopActs = kind
    ? { sendAnyway: later.sendAnyway[kind], sendUnchecked: later.sendUnchecked[kind], sendNoResult: later.sendNoResult[kind], approve: later.approve[kind] }
    : { sendAnyway: act.sendAnyway, sendUnchecked: act.sendUnchecked, sendNoResult: act.sendNoResult, approve: act.approve };

  return (
    <Overlay
      open
      onClose={submitting ? undefined : requestClose}
      labelledBy="transfer-title"
      returnFocus={opener}
      // Coming back from the TAN dialog, the sheet opens on its result: the
      // heading says what happened, so that is where focus starts.
      initialFocus={result ? titleRef : undefined}
    >
      <Panel
        titleId="transfer-title"
        titleRef={titleRef}
        title={settled && (step === 'done' || step === 'unknown') ? words.instantStatus.outcome[settled].title : stepTitle(tr, step, titleKindRef.current)}
        onClose={requestClose}
        closeDisabled={submitting}
        // The title names the step; over the form and its review the bar
        // shows how far: Betrag · An wen? · Prüfen.
        headerExtra={step === 'form' || step === 'review'
          ? <PartBar at={step === 'review' ? 2 : part === 'amount' ? 0 : 1} label={words.form.part(step === 'review' ? 3 : part === 'amount' ? 1 : 2, 3)} />
          : undefined}
        compactExtra
        // An app asked for it: said at the head of the form and the review, in the shell's words for the app.
        intro={initial.request && (step === 'form' || step === 'review') ? (
          <div data-api-request className="mt-1 mb-4 flex items-start gap-3 rounded-[12px] bg-inset py-3 pr-3 pl-4">
            <ApiMarkIcon size={20} className="mt-px" />
            <div className="min-w-0 text-[14px] leading-5">
              <p className="font-medium break-words text-ink">{tr.api.request.from(initial.request.app, initial.request.publisher)}</p>
              <p className="text-ink-2">{tr.api.request.hint}</p>
            </div>
          </div>
        ) : undefined}
        scrollKey={step}
        onPaste={onPaste}
        {...drop.handlers}
        aside={invoiceAside && invoicePage ? <InvoicePane page={invoicePage} hot={hotField} /> : undefined}
        onFocusCapture={invoiceAside ? onFieldFocus : undefined}
        onBlurCapture={invoiceAside ? () => setHotField(null) : undefined}
        footer={
          step === 'form' ? (
            part === 'amount' ? (
              <FooterRow>
                <Button className="flex-1" onClick={requestClose}>{tr.common.cancel}</Button>
                <Button variant="primary" className="flex-[2]" iconRight={<ArrowRightIcon size={18} />} onClick={toPayee}>{act.toPayee}</Button>
              </FooterRow>
            ) : (
              <FooterRow>
                <Button className="flex-1" onClick={() => setPart('amount')}>{tr.common.back}</Button>
                <Button type="submit" form="transfer-form" variant="primary" className="flex-[2]">{act.toReview}</Button>
              </FooterRow>
            )
          ) : step === 'review' ? (
            duplicate ? (
              // The same order may already have gone out: the safe answer is
              // the filled one, as at a name mismatch — look before sending.
              <StackRow>
                <Button
                  className="sm:flex-1"
                  busy={submitting || settling}
                  disabled={busy && !submitting}
                  aria-describedby={REVIEW_WARNINGS_ID}
                  onClick={send}
                >
                  {sendLabel}
                </Button>
                <Button variant="primary" className="sm:flex-1" disabled={submitting} onClick={() => { setError(null); setStep('form'); }}>
                  {act.check}
                </Button>
              </StackRow>
            ) : (
              <FooterRow>
                <Button className="flex-1" disabled={submitting} onClick={() => { setError(null); setStep('form'); }}>{act.back}</Button>
                <Button
                  variant="primary"
                  className="flex-[2]"
                  busy={submitting || settling}
                  disabled={busy && !submitting}
                  aria-describedby={reviewWarning ? REVIEW_WARNINGS_ID : undefined}
                  onClick={send}
                >
                  {sendLabel}
                </Button>
              </FooterRow>
            )
          ) : step === 'vop' && vop ? (
            vopSuggestion ? (
              <StackRow>
                <Button variant="quiet" className="sm:-ml-3" disabled={submitting} onClick={dropVop}>{act.back}</Button>
                <Button className="sm:flex-1" busy={submitting} disabled={busy && !submitting} onClick={sendDespiteVop}>
                  {vopActs.sendAnyway}
                </Button>
                <Button variant="primary" className="sm:flex-1" disabled={submitting} onClick={() => adoptSuggested(vopSuggestion)}>
                  {act.adoptName}
                </Button>
              </StackRow>
            ) : vopCheckFirst ? (
              <StackRow>
                <Button className="sm:flex-1" busy={submitting} disabled={busy && !submitting} onClick={sendDespiteVop}>
                  {vopActs.sendAnyway}
                </Button>
                <Button variant="primary" className="sm:flex-1" disabled={submitting} onClick={dropVop}>{act.check}</Button>
              </StackRow>
            ) : (
              <FooterRow>
                <Button className="flex-1" disabled={submitting} onClick={dropVop}>{act.back}</Button>
                <Button
                  variant="primary"
                  className="flex-[2]"
                  busy={submitting}
                  disabled={busy && !submitting}
                  onClick={sendDespiteVop}
                >
                  {vopDeviates(vop) ? vopActs.sendAnyway
                    : vop.verdict === 'NOT_APPLICABLE' ? vopActs.sendUnchecked
                      : vopUnchecked(vop) ? vopActs.sendNoResult
                        : vopActs.approve}
                </Button>
              </FooterRow>
            )
          ) : step === 'done' ? (
            kind ? (
              // Nothing is booked yet: the way on is the bank's list, not the Umsätze.
              <FooterRow>
                <Button className="flex-1" onClick={() => { closeTransfer(); showBankOrders(); }}>{later.showOrders}</Button>
                <Button variant="primary" className="flex-1" onClick={closeTransfer}>{tr.common.done}</Button>
              </FooterRow>
            ) : (
              <FooterRow>
                <Button className="flex-1" onClick={refreshStatements} disabled={busy}>{act.refresh}</Button>
                <Button variant="primary" className="flex-1" onClick={closeTransfer}>{tr.common.done}</Button>
              </FooterRow>
            )
          ) : step === 'unknown' ? (
            found || settled ? (
              <FooterRow>
                <Button variant="primary" className="flex-1" onClick={closeTransfer}>{tr.common.done}</Button>
              </FooterRow>
            ) : (
              <FooterRow>
                <Button className="flex-1" onClick={closeTransfer}>{tr.common.close}</Button>
                <Button
                  variant="primary"
                  className="flex-[2]"
                  busy={checking}
                  disabled={!checkAccount || (busy && !checking)}
                  onClick={lookAgain}
                >
                  {check?.stage === 'done' ? act.lookAgain : act.lookNow}
                </Button>
              </FooterRow>
            )
          ) : step === 'refused' ? (
            <FooterRow>
              <Button className="flex-1" onClick={closeTransfer}>{tr.common.close}</Button>
              <Button variant="primary" className="flex-[2]" onClick={changeDetails}>{act.change}</Button>
            </FooterRow>
          ) : null
        }
      >
        <p className="sr-only" aria-live="polite" aria-atomic="true">{live?.say(tr)}</p>

        {step === 'form' && (
          <form id="transfer-form" onSubmit={toReview} noValidate className="pt-1">
            {part === 'amount' && <Field label={words.form.fromAccount} htmlFor="tf-account" error={errors.account}>
              <Select
                id="tf-account"
                ref={accountRef}
                value={accountNumber}
                onChange={(e) => { setAccountNumber(e.target.value); setFlagged((x) => ({ ...x, account: false })); }}
              >
                {byBank
                  ? byBank.map(([key, group]) => (
                    <optgroup key={key} label={group.name}>
                      {group.accounts.map((a) => (
                        <option key={a.accountNumber} value={a.accountNumber}>
                          {accountOption(tr, a, accountLabel(a), narrow ? null : spendable(balances[a.accountNumber]), money)}
                        </option>
                      ))}
                    </optgroup>
                  ))
                  : eligible.map((a) => (
                    <option key={a.accountNumber} value={a.accountNumber}>
                      {accountOption(tr, a, accountLabel(a), narrow ? null : spendable(balances[a.accountNumber]), money)}
                    </option>
                  ))}
              </Select>
            </Field>}

            {part === 'payee' && <section aria-labelledby="tf-payee" className="pt-1">
              <div className="mb-3 flex min-h-9 items-center justify-between gap-3">
                <h3 id="tf-payee" className="section-head">{words.recipient}</h3>
                <TemplatesMenu onPick={applyTemplate} onManage={() => setManaging(true)} />
              </div>

              {invoicePage && account && !invoiceAside && (
                <InvoicePreview
                  page={invoicePage}
                  amount={checkAmount(amount).cents != null ? checkAmount(amount).cents! / 100 : null}
                  currency={account.currency}
                  account={accountLabel(account)}
                  onChangeAmount={() => setPart('amount')}
                />
              )}
              {invoiceDebit && (
                <p className="mb-5 flex items-start gap-2 text-[14px] leading-5 text-ink-2">
                  <InfoIcon size={18} className="mt-px shrink-0 text-info" />
                  <span>{tr.transfer.invoice.debit}</span>
                </p>
              )}

              {source && !invoicePage && (
                // A source note is a static value, not a status: Strong Line
                // edge, Slate Ink label.
                <p className="mb-4">
                  <Chip icon={SOURCE_ICON[source.kind]}>{sourceLabel(tr, source)}</Chip>
                </p>
              )}

              {recents.length > 0 && !invoicePage && (
                <div className="mb-4">
                  <p id="tf-recent" className="mb-2 text-[13px] font-semibold text-ink-3">{words.form.recent}</p>
                  <div
                    role="group"
                    aria-labelledby="tf-recent"
                    // Full-bleed on a phone: out to the body's edges — whose
                    // right padding gives way to the scrollbar (see Panel).
                    className={cx(
                      '-ml-5 flex gap-2 overflow-x-auto pb-1 pl-5 [scrollbar-width:none]',
                      '-mr-[max(0px,calc(1.25rem_-_var(--sbw,0px)))] pr-[max(0px,calc(1.25rem_-_var(--sbw,0px)))]',
                      'sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 sm:pb-0',
                    )}
                  >
                    {recents.map((r) => {
                      const own = ownByIban.get(r.iban);
                      return (
                        <Chip
                          key={r.iban}
                          className="max-w-[260px]"
                          icon={own ? <AccountTypeIcon type={own.accountType} product={own.product} size={16} /> : undefined}
                          title={`${own ? `${words.form.ownAccount} · ` : ''}${r.name} · ${fmtIban(r.iban)}`}
                          selected={raw === r.iban && squash(name) === r.name}
                          onClick={() => {
                            fillPayee({ name: r.name, iban: r.iban }, null, false);
                            setInvoicePage(null);
                            reader.reset();
                            requestAnimationFrame(() => purposeRef.current?.focus());
                          }}
                        >
                          {own ? accountLabel(own) : r.name}
                          {!own && sharedNames.has(r.name) && (
                            <span className="iban ml-1.5 text-[12.5px] font-normal text-ink-3">{fmtShortIban(r.iban).tail}</span>
                          )}
                        </Chip>
                      );
                    })}
                  </div>
                </div>
              )}

              {!invoicePage && <GiroCodeDrop
                className="mb-5"
                scan={reader.scan}
                dragging={drop.dragging}
                onFile={(f) => void reader.readFile(f)}
                onScan={() => void reader.scanCamera()}
              />}

              <Field
                label={words.form.name}
                htmlFor="tf-name"
                error={errors.name}
                // The bank compares it with the account holder's name (the
                // Namensabgleich): saying so up front heads off a near miss.
                hint={errors.name ? undefined : words.form.nameHint}
              >
                <Input
                  id="tf-name"
                  ref={nameRef}
                  data-autofocus={!initial.name ? true : undefined}
                  maxLength={MAX_NAME}
                  value={name}
                  autoComplete="off"
                  onChange={(e) => { setName(e.target.value); setFlagged((x) => ({ ...x, name: false })); }}
                  placeholder={words.form.namePlaceholder}
                />
              </Field>

              <Field
                label="IBAN"
                htmlFor="tf-iban"
                error={ibanError}
                hint={ibanError ? undefined : <IbanHint raw={raw} ok={ibanOk} lookup={bankLookup} />}
                className="mb-0"
              >
                <IbanInput
                  id="tf-iban"
                  inputRef={ibanRef}
                  data-autofocus={initial.name && !initial.iban ? true : undefined}
                  value={iban}
                  onValueChange={(v) => {
                    setIban(v);
                    setFlagged((x) => ({ ...x, iban: false }));
                    const r = rawIban(v);
                    const len = expectedLength(r);
                    setIbanTouched(len != null && r.length >= len);
                  }}
                  onBlur={() => { if (raw) setIbanTouched(true); }}
                  placeholder="DE00 0000 0000 0000 0000 00"
                />
              </Field>
            </section>}

            <section aria-labelledby="tf-payment" className={part === 'payee' ? 'mt-6' : undefined}>
              <h3 id="tf-payment" className="sr-only">{words.form.payment}</h3>
              {part === 'amount' && <div>
                {amountFigure}

                <div className="mb-4 flex flex-col gap-1.5">
                  <span className="text-[13px] leading-snug font-semibold text-ink-2" aria-hidden>{words.form.execution}</span>
                  <Segmented
                    aria-label={words.form.execution}
                    block
                    className="h-12 items-center"
                    value={useInstant ? 'instant' : 'standard'}
                    onChange={(v) => setInstant(v === 'instant')}
                    options={[
                      { value: 'standard', label: words.form.standard },
                      {
                        value: 'instant', label: tr.common.booking.instant, icon: <BoltIcon size={16} />,
                        disabled: !canInstant || sched.when !== 'now',
                      },
                    ]}
                  />
                  <p className="text-[13px] leading-snug text-ink-3">
                    {!canInstant
                      ? words.form.noInstant
                      : sched.when !== 'now'
                        // Why Echtzeit went grey: a date or a rhythm is not "now".
                        ? tr.orders.form.noInstant
                        : useInstant
                          ? words.form.instantHint
                          : <CreditDate short />}
                  </p>
                </div>
              </div>}

              {/* Sofort, an einem Datum, regelmäßig — only what the account offers (transfer/Schedule.tsx). */}
              {part === 'amount' && <ScheduleFields form={sched} showErrors={!!flagged.schedule} dateRef={scheduleRef} />}

              {part === 'payee' && <Field
                label={tr.common.booking.purpose}
                htmlFor="tf-purpose"
                optional
                className="mb-1"
                // Counted the way the bank counts: after ä → ae and the like.
                // Too long is said at once, not only on "Weiter" — a
                // GiroCode can fill in a purpose that does not fit.
                error={errors.purpose ?? (purposeLen > MAX_PURPOSE ? words.form.purposeTooLong(purposeLen - MAX_PURPOSE) : undefined)}
                trailing={(
                  <span
                    aria-hidden
                    className={cx(
                      'tnum text-[12.5px]',
                      purposeLen > MAX_PURPOSE ? 'font-semibold text-red'
                        : purposeLen >= MAX_PURPOSE ? 'font-semibold text-ink-2' : 'text-ink-3',
                    )}
                  >
                    {purposeLen}/{MAX_PURPOSE}
                  </span>
                )}
                hint={purposeLen > MAX_PURPOSE || purposeLen < MAX_PURPOSE - 10 ? undefined : (
                  `${words.form.charsLeft(MAX_PURPOSE - purposeLen)}${sepaSanitize(purpose) !== squash(purpose) ? ` ${words.form.countsWrittenOut}` : ''}`
                )}
              >
                <Input
                  id="tf-purpose"
                  ref={purposeRef}
                  maxLength={MAX_PURPOSE}
                  value={purpose}
                  autoComplete="off"
                  onChange={(e) => { setPurpose(e.target.value); setFlagged((x) => ({ ...x, purpose: false })); }}
                  placeholder={words.form.purposePlaceholder}
                />
              </Field>}
            </section>
          </form>
        )}

        {step === 'review' && draft && draftAccount && (
          <ReviewStep
            draft={draft}
            account={draftAccount}
            accountName={accountLabel(draftAccount)}
            bank={bankLookup?.status === 'found' && raw === draft.iban ? bankLookup.bank : null}
            funds={spendable(balances[draft.accountNumber])}
            warning={reviewWarning}
            duplicate={duplicate}
            duplicateTitle={duplicateCheck?.title ?? null}
            busyElsewhere={busy && !submitting}
            error={error}
            errorRef={errorRef}
          />
        )}
        {step === 'review' && draft && invoice && !draft.schedule && (
          <Checkbox
            className="mt-4"
            checked={keepInvoice}
            onChange={(e) => setKeepInvoice(e.target.checked)}
            label={tr.docs.receipts.keepInvoice}
            description={tr.docs.receipts.keepInvoiceHint}
          />
        )}

        {step === 'vop' && vop && draft && (
          <div className="pt-1">
            {error && <StepError message={error} errorRef={errorRef} />}
            <p className="mb-4 text-[15px] leading-relaxed text-ink-2">
              {rich((vopUnchecked(vop) ? words.vopStep.introUnchecked : words.vopStep.intro)(
                <Money value={draft.cents / 100} masked={false} className="font-semibold text-ink" />,
              ))}
            </p>
            <VopReport vop={vop} iban={draft.iban} className="mb-4" />
            {vop.verdict === 'NO_MATCH' && (
              // In invoice fraud the name is right and the IBAN is not: the
              // way to tell is a channel the fraudster does not control.
              <p className="mb-3 flex items-start gap-2 text-[14.5px] leading-snug text-ink">
                <InfoIcon size={17} className="mt-px shrink-0 text-info" />
                <span>{words.vopStep.askPayee}</span>
              </p>
            )}
            {vopDeviates(vop) && (
              <p className="text-[13.5px] leading-snug text-ink-2">
                {words.vopStep.risk}
              </p>
            )}
            {busy && !submitting && <BusyNote />}
          </div>
        )}

        {step === 'done' && draft && (
          <div className="flex flex-col items-center pt-2 text-center">
            {settled === 'failed' ? <RefusedMark /> : <SuccessMark />}
            <p className="mt-5 text-[17px] leading-snug text-ink">
              <Money value={draft.cents / 100} className="text-[24px] font-bold text-headline" />
              <span className="mt-1 block break-words">{words.done.to(sepaSanitize(draft.name))}</span>
            </p>
            <p className="tnum mt-2 text-[14px] text-ink-2">
              {draft.schedule ? (
                scheduleSentence(draft.schedule)
              ) : settled ? null : draft.instant ? (
                <>
                  <BoltIcon size={15} className="mr-1 inline-block align-[-2px]" />
                  {words.done.instant}
                </>
              ) : (
                <CreditDate />
              )}
            </p>
            {answerLines.length > 0 && <BankAnswer lines={answerLines} className="mt-5" />}
            <InstantStatus account={checkAccount} orderId={instantId} untitled={!!settled} className="mt-3 flex w-full flex-col items-stretch" buttonClassName="self-center" />
            {invoiceKept && (
              <p className="mt-4 inline-flex max-w-[46ch] items-start gap-1.5 text-left text-[13.5px] leading-snug text-ink-2">
                <PaperclipIcon size={15} className="mt-0.5 shrink-0" />
                <span>{tr.docs.receipts.keepInvoiceHint}</span>
              </p>
            )}
            {/* On Android a booked transfer needs no note: the list is a pull away. */}
            {(kind || !IS_ANDROID) && (
              <p className="mt-5 max-w-[46ch] text-[13.5px] leading-relaxed text-ink-3">
                {kind ? (
                  // Nothing is booked yet: where the order is kept is the bank's list.
                  // When it runs is the line above.
                  later.done.where(tr.common.nav.contracts)
                ) : (
                  <>
                    {words.done.appears}{' '}
                    {pastRange ? words.done.pastRange(fmtDate(range.to), act.refresh) : words.done.refreshHint(act.refresh)}
                  </>
                )}
              </p>
            )}
            {templatePayee && (
              <div className="mt-6 w-full border-t border-line pt-5 text-left">
                <SaveAsTemplate payee={templatePayee} />
              </div>
            )}
          </div>
        )}

        {step === 'unknown' && (
          <div className="flex flex-col items-center pt-2 text-center">
            {settled === 'arrived' ? <SuccessMark /> : settled ? <RefusedMark /> : <UnsureMark />}
            {!settled && <p className="mt-5 max-w-[48ch] text-[15px] leading-relaxed text-ink">
              {kind ? later.unknown.noConfirmation[kind] : words.unknown.noConfirmation}
            </p>}
            {/* It names "Jetzt nachsehen": once the check is through, the result
                below takes over and the button reads "Noch einmal nachsehen". */}
            {!found && !settled && check?.stage !== 'done' && (
              <p className="mt-2 max-w-[48ch] text-[14px] leading-relaxed text-ink-2">
                {kind ? later.unknown.beforeResend[kind](act.lookNow) : words.unknown.beforeResend(act.lookNow)}
              </p>
            )}

            <div aria-live="polite" className="w-full text-left">
              {!settled && check?.stage === 'done' && draft && (kind && draft.schedule ? (
                <PlacedCheckResult
                  kind={kind}
                  placed={placed}
                  read={check.orders ?? null}
                  at={check.at}
                  name={sepaSanitize(draft.name)}
                />
              ) : (
                <CheckResult
                  sighting={sighting}
                  statements={check.statements}
                  pending={check.pending}
                  at={check.at}
                  name={sepaSanitize(draft.name)}
                />
              ))}
            </div>
            <InstantStatus account={checkAccount} orderId={instantId} untitled={!!settled} className="mt-3 flex w-full flex-col items-stretch" buttonClassName="self-center" />
            {checking && (
              <p className="mt-4 flex items-center gap-2 text-[13.5px] text-ink-2" role="status">
                <Spinner size={14} />
                {check?.stage === 'orders' && kind ? later.unknown.loading[kind]
                  : check?.stage === 'pending' ? words.unknown.loadingPending : words.unknown.loading}
              </p>
            )}
            {busy && !checking && <BusyNote />}

            {draft && (
              <SummaryList className="mt-5 w-full border-y border-line text-left">
                <SummaryRow label={tr.common.booking.amount}><Money value={draft.cents / 100} className="font-semibold" /></SummaryRow>
                <SummaryRow label={words.recipient}>{sepaSanitize(draft.name)}</SummaryRow>
                <SummaryRow label="IBAN"><span className="iban text-[14px]">{fmtIban(draft.iban)}</span></SummaryRow>
                <SummaryRow label={tr.common.booking.purpose}>
                  {sepaSanitize(draft.purpose) || <span className="text-ink-3">{words.review.none}</span>}
                </SummaryRow>
                {draft.schedule && (
                  <SummaryRow label={tr.orders.form.when}><span className="tnum">{scheduleSentence(draft.schedule)}</span></SummaryRow>
                )}
                {sentAt != null && <SummaryRow label={words.unknown.sent}><span className="tnum">{fmtWhen(tr, sentAt)}</span></SummaryRow>}
              </SummaryList>
            )}
            {answerLines.length > 0 && <BankAnswer lines={answerLines} className="mt-5" />}
          </div>
        )}

        {step === 'refused' && (
          <div className="flex flex-col items-center pt-2 text-center">
            <RefusedMark />
            <p className="mt-5 max-w-[48ch] text-[15px] leading-relaxed text-ink">
              {refusalLines.length > 0 ? words.refused.withReason : words.refused.plain}
            </p>
            {refusalLines.length > 0 && (
              <BankAnswer
                lines={refusalLines}
                label={null}
                reference={refusalReference(bankAnswers)}
                className="mt-3"
              />
            )}
            {draft && (
              <SummaryList className="mt-5 w-full border-y border-line text-left">
                <SummaryRow label={tr.common.booking.amount}><Money value={draft.cents / 100} className="font-semibold" /></SummaryRow>
                <SummaryRow label={words.recipient}>{sepaSanitize(draft.name)}</SummaryRow>
                <SummaryRow label="IBAN"><span className="iban text-[14px]">{fmtIban(draft.iban)}</span></SummaryRow>
                {draft.schedule && (
                  <SummaryRow label={tr.orders.form.when}><span className="tnum">{scheduleSentence(draft.schedule)}</span></SummaryRow>
                )}
              </SummaryList>
            )}
          </div>
        )}
      </Panel>

      {managing && <ManageTemplates onClose={() => setManaging(false)} />}
      {confirm === 'discard' && (
        <Dialog
          open
          onClose={() => setConfirm(null)}
          title={words.discard.title}
          description={words.discard.body(forLater)}
          actions={(
            <>
              <Button data-autofocus onClick={() => setConfirm(null)}>{words.discard.keep}</Button>
              <Button variant="danger" onClick={() => { setConfirm(null); closeTransfer(); }}>{words.discard.confirm}</Button>
            </>
          )}
        />
      )}
      {confirm === 'vop' && (
        <Dialog
          open
          onClose={() => setConfirm(null)}
          title={words.discardVop.title(forLater)}
          description={words.discardVop.body}
          actions={(
            <>
              <Button data-autofocus onClick={() => setConfirm(null)}>{words.discardVop.keep}</Button>
              <Button variant="danger" onClick={() => { setConfirm(null); closeAfterVop(); }}>{words.discardVop.confirm(forLater)}</Button>
            </>
          )}
        />
      )}
    </Overlay>
  );
}
