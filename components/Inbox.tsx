'use client';

// Mitteilungen: what the bank said at login, and what this session did —
// and, in the desktop app, a newer version of the app itself. In that order:
// the bank's words are the content, the app's own news is housekeeping and
// comes last, so it is always clear who is speaking.
//
// Bank messages arrive with the login synchronisation (HIRMG/HIRMS texts);
// nothing is fetched for them. A bank's Postfach is a part of its own, read on
// request (components/Mailbox.tsx). Their text is the bank's and therefore
// untrusted: plain text only, line breaks kept.
//
// Opening the drawer marks everything read (the masthead's dot goes out), but
// the drawer remembers what was new when it opened, so the messages that
// brought you here stay marked while you read them.

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { ActivityEntry, InboxMessage } from '@/lib/app-types';
import { copyText } from '@/lib/clipboard';
import type { ContractNotice } from '@/lib/contract-watch';
import { fmtDate, fmtMonth, fmtShortIban, toLocalDate } from '@/lib/format';
import { rich, useT } from '@/lib/i18n/react';
import { answerBeyondOutcome } from '@/lib/session-log';
import { useShowBankOrders } from './BankOrders';
import { useFints } from './FintsProvider';
import { Mailboxes } from './Mailbox';
import { Money } from './Money';
import { InstantStatus } from './transfer/InstantStatus';
import { AlertTriangleIcon, BellIcon, CheckIcon, ChevronIcon, CopyIcon, FileIcon, HelpIcon, TransferIcon, TrendUpIcon } from './icons';
import { Alert, Button, CountBadge, Dot, Drawer, EmptyState, Tag, cx } from './ui';
import { useContractNotices } from './insights/contract-notices';
import { fmtDayKey } from './insights/shared';
import { wantContracts } from './shell/frame';
import { fmtSince } from './shell/session';
import { useShowOnAccount } from './shell/actions';
import { updates } from './updates/store';
import { UpdateInboxCard, useUpdateNotice } from './updates/UpdateNotices';
import { ModuleInboxCards } from './settings/ModuleNotices';
import { markModulesSeen, movedNotes, openOffers, useModules } from './settings/modules-store';

// The drawer is also opened from places that do not outlive it — the
// overview's teaser goes once everything is read, a toast times out — so
// focus then returns to the masthead's bell, which is always there.
const inboxTrigger = () => document.querySelector<HTMLElement>('[data-inbox-trigger]');

export function Inbox() {
  const { inboxOpen, setInboxOpen } = useFints();
  const t = useT();
  return (
    <Drawer open={inboxOpen} onClose={() => setInboxOpen(false)} title={t.common.nav.messages} fallbackFocus={inboxTrigger}>
      <InboxBody />
    </Drawer>
  );
}

function InboxBody() {
  const { messages, messagesAsked, activity, markAllRead, setInboxOpen, banks, markContractsNoticed } = useFints();
  const t = useT();
  const update = useUpdateNotice();
  // Newer versions of modules (desktop only), under the app's own news.
  const modulesNow = useModules();
  const moduleOffers = useMemo(() => [...openOffers(modulesNow), ...movedNotes(modulesNow)], [modulesNow]);
  const contracts = useContractNotices();
  // What was unread at the moment the drawer opened.
  const [fresh] = useState(() => new Set(messages.filter((m) => !m.read).map((m) => m.id)));
  const [freshContracts] = useState(() => new Set(contracts.unseen.map((n) => n.key)));
  useEffect(() => {
    markAllRead();
    updates.markSeen();
  }, [markAllRead]);
  // Seen once the drawer has shown them, also those a look at the list brings while it is open.
  useEffect(() => {
    if (moduleOffers.length) markModulesSeen();
  }, [moduleOffers]);
  // Seen once the drawer has shown them — also those that turn up while it is open.
  useEffect(() => {
    markContractsNoticed(contracts.unseen);
  }, [contracts.unseen, markContractsNoticed]);

  return (
    <div className="flex flex-col gap-8">
      <section aria-labelledby="inbox-bank">
        <SectionHead id="inbox-bank" title={t.shell.inbox.bankMessages} count={messages.length} />
        {messages.length ? (
          <>
            <ul className="-mx-4 border-y border-line sm:-mx-6">
              {messages.map((m) => (
                <MessageItem
                  key={m.id}
                  message={m}
                  isNew={fresh.has(m.id)}
                  defaultOpen={messages.length === 1}
                  // Which bank said it, once there is more than one to tell apart.
                  showBank={banks.length > 1}
                />
              ))}
            </ul>
            <p className="mt-3 text-[13px] leading-snug text-ink-3">
              {t.shell.inbox.received(fmtSince(Date.parse(messages[0].receivedAt)))}
            </p>
          </>
        ) : (
          <EmptyState illustration="inbox" compact title={t.shell.inbox.none}>
            {messagesAsked ? t.shell.inbox.noneHint : t.shell.inbox.noneNotAsked}
          </EmptyState>
        )}
      </section>

      <Mailboxes />

      <section aria-labelledby="inbox-activity">
        <SectionHead id="inbox-activity" title={t.shell.inbox.activity} count={activity.length} />
        {activity.length ? (
          <ul className="-mx-4 border-y border-line sm:-mx-6">
            {activity.map((entry) => <ActivityItem key={entry.id} entry={entry} />)}
          </ul>
        ) : (
          <p className="rounded-[8px] bg-inset px-4 py-3.5 text-[14px] leading-snug text-ink-2">
            {t.shell.inbox.noActivity}
          </p>
        )}
      </section>

      {contracts.notices.length > 0 && (
        <section aria-labelledby="inbox-contracts">
          <SectionHead id="inbox-contracts" title={t.shell.inbox.contracts} count={contracts.notices.length} />
          <ul className="-mx-4 border-y border-line sm:-mx-6">
            {contracts.notices.map((n) => (
              <ContractNoticeItem
                key={n.key}
                notice={n}
                isNew={freshContracts.has(n.key)}
                onOpen={() => {
                  setInboxOpen(false);
                  wantContracts();
                }}
              />
            ))}
          </ul>
        </section>
      )}

      {(update || moduleOffers.length > 0) && (
        <section aria-labelledby="inbox-update" className="flex flex-col gap-4">
          <SectionHead id="inbox-update" title={t.shell.inbox.thisApp} count={0} />
          {update && (
            <UpdateInboxCard
              notice={update}
              onOpen={() => {
                setInboxOpen(false);
                updates.openDialog();
              }}
            />
          )}
          <ModuleInboxCards />
        </section>
      )}
    </div>
  );
}

/** A contract's price rise, or its notice period coming up (lib/contract-watch.ts). */
function ContractNoticeItem({ notice: n, isNew, onOpen }: { notice: ContractNotice; isNew: boolean; onOpen: () => void }) {
  const { setTab, closeOrders } = useFints();
  const t = useT();
  const words = t.shell.inbox;
  const price = n.kind === 'price';
  const urgent = n.kind === 'cancel' && n.daysLeft <= 7;
  return (
    <li className="flex items-start gap-3 border-b border-line px-4 py-4 last:border-b-0 sm:px-6">
      <span
        aria-hidden
        className={cx(
          'mt-0.5 grid size-9 shrink-0 place-items-center rounded-full',
          urgent ? 'bg-amber-soft text-amber' : 'bg-inset text-ink-2',
        )}
      >
        {price ? <TrendUpIcon size={17} /> : <BellIcon size={17} />}
      </span>
      <div className="min-w-0 flex-1">
        <p className="flex items-start gap-2 text-[15px] leading-snug font-semibold text-ink">
          <span className="min-w-0 [overflow-wrap:anywhere]">
            {price ? words.priceRose(n.name, fmtMonth(n.since)) : words.cancelTitle(n.name, fmtDayKey(n.by))}
          </span>
          {isNew && <><Dot className="mt-2" /><span className="sr-only">{` ${words.new}`}</span></>}
        </p>
        <p className="mt-0.5 text-[13px] leading-snug text-ink-3">
          {price
            ? rich(words.priceDetail(
              <Money value={n.delta} currency={n.currency} signed tone="plain" />,
              <Money value={n.perYear} currency={n.currency} tone="plain" />,
            ))
            : words.cancelLeft(n.daysLeft)}
        </p>
        <Button
          variant="tertiary"
          size="xs"
          className="mt-1.5 -ml-3"
          onClick={() => {
            closeOrders();
            setTab('contracts');
            onOpen();
          }}
        >
          {words.openContracts}
        </Button>
      </div>
    </li>
  );
}

function SectionHead({ id, title, count }: { id: string; title: string; count: number }) {
  return (
    <div className="mb-3 flex items-center gap-2">
      <h3 id={id} className="section-head">{title}</h3>
      {count > 0 && <CountBadge count={count} />}
    </div>
  );
}

function MessageItem({
  message: m, isNew, defaultOpen, showBank,
}: { message: InboxMessage; isNew: boolean; defaultOpen: boolean; showBank: boolean }) {
  const { printMessage } = useFints();
  const t = useT();
  const id = useId();
  const subjectId = `${id}-subject`;
  const bankId = `${id}-bank`;
  const fromBank = showBank && m.bank ? m.bank : null;
  const body = m.text.trim();
  // A message whose text only repeats its subject has nothing to unfold.
  const expandable = !!body && body !== m.subject.trim();
  const [open, setOpen] = useState(defaultOpen && expandable);

  const head = (
    <>
      <span className="flex w-3 shrink-0 justify-center pt-[7px]">{isNew && <Dot />}</span>
      <span className="min-w-0 flex-1">
        {fromBank && (
          <span id={bankId} className="mb-0.5 block truncate text-[12.5px] leading-snug text-ink-3">{t.banks.from(fromBank)}</span>
        )}
        {/* Semibold whether new or not: the orange dot says "new". */}
        <span id={subjectId} className="block text-[15px] leading-snug font-semibold text-ink">
          {m.subject}
          {isNew && <span className="sr-only">{` ${t.shell.inbox.new}`}</span>}
        </span>
        {/* A preview for the eye; the button is named by its subject alone,
            not by the whole of a bank's Sonderbedingungen. */}
        {expandable && !open && (
          <span aria-hidden className="mt-0.5 line-clamp-2 text-[14px] leading-snug text-ink-2">{body}</span>
        )}
      </span>
    </>
  );

  return (
    <li className="border-b border-line last:border-b-0">
      {expandable ? (
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          aria-labelledby={fromBank ? `${bankId} ${subjectId}` : subjectId}
          onClick={() => setOpen((o) => !o)}
          className="row-focus flex w-full items-start gap-3 px-4 py-3.5 text-left hover:bg-inset sm:px-6"
        >
          {head}
          <ChevronIcon size={16} className="chev mt-1 shrink-0 text-ink-3" data-open={open} />
        </button>
      ) : (
        <div className="flex items-start gap-3 px-4 py-3.5 sm:px-6">{head}</div>
      )}
      {expandable && (
        <div id={id} hidden={!open} className="px-4 pb-3 pl-[46px] sm:px-6 sm:pl-[54px]">
          {/* The bank's own words, as text: never markup. */}
          <p className="text-[14.5px] leading-relaxed whitespace-pre-line text-ink [overflow-wrap:anywhere]">{body}</p>
          <div className="mt-1.5 -ml-3.5 flex flex-wrap gap-1">
            <CopyMessage text={`${m.subject}\n\n${body}`} />
            <Button
              variant="tertiary"
              size="xs"
              iconLeft={<FileIcon size={15} />}
              onClick={() => printMessage(m)}
            >
              {t.shell.inbox.savePdf}
            </Button>
          </div>
        </div>
      )}
    </li>
  );
}

/**
 * Messages are not kept after the logout, so a notice like "Neue
 * Sonderbedingungen" can be taken along: subject and text, as the bank sent
 * them, onto the clipboard — or, beside it, onto paper or into a PDF
 * (printMessage, the sheet in components/Statement.tsx).
 */
function CopyMessage({ text }: { text: string }) {
  const t = useT();
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = async () => {
    const ok = await copyText(text);
    setState(ok ? 'done' : 'failed');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setState('idle'), 1600);
  };
  return (
    <>
      <Button
        variant="tertiary"
        size="xs"
        iconLeft={state === 'done' ? <CheckIcon size={15} strokeWidth={2.2} /> : <CopyIcon size={15} />}
        onClick={() => void copy()}
      >
        {state === 'done' ? t.common.copied : t.shell.inbox.copyText}
      </Button>
      <span className="sr-only" aria-live="polite">
        {state === 'done' ? t.shell.inbox.messageCopied : state === 'failed' ? t.shell.ui.copyFailed : ''}
      </span>
    </>
  );
}

// The outcome's look; its word is read where it is shown (ActivityItem).
const OUTCOME = {
  executed: { tone: 'positive', icon: CheckIcon, disc: 'bg-green-soft text-green' },
  failed: { tone: 'negative', icon: AlertTriangleIcon, disc: 'bg-red-soft text-red' },
  unknown: { tone: 'emphasis', icon: HelpIcon, disc: 'bg-inset text-ink-2' },
} as const;

function ActivityItem({ entry: e }: { entry: ActivityEntry }) {
  const { accounts, accountLabel, setInboxOpen, instantAnswers } = useFints();
  const t = useT();
  const showOnAccount = useShowOnAccount();
  const showBankOrders = useShowBankOrders();
  const o = OUTCOME[e.outcome];
  const outcome = e.outcome === 'unknown' ? t.common.statusUnclear : t.shell.inbox.outcome[e.outcome];
  const account = accounts.find((a) => a.accountNumber === e.accountNumber);
  const short = fmtShortIban(e.iban);
  // What the bank said beyond the tag beside it ("Auftrag ausgeführt." under "Ausgeführt").
  const answer = answerBeyondOutcome(e);
  const at = new Date(e.at);
  const time = t.shell.clock(`${at.getHours()}:${String(at.getMinutes()).padStart(2, '0')}`);

  return (
    <li className="flex items-start gap-3 border-b border-line px-4 py-4 last:border-b-0 sm:px-6">
      <span aria-hidden className={cx('relative mt-0.5 grid size-9 shrink-0 place-items-center rounded-full', o.disc)}>
        <TransferIcon size={17} />
        <span className="absolute -right-1 -bottom-1 grid size-[18px] place-items-center rounded-full bg-raised">
          <o.icon size={12} strokeWidth={2.4} />
        </span>
      </span>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline justify-between gap-3">
          <p className="min-w-0 truncate text-[15px] leading-snug font-semibold text-ink">
            <span className="sr-only">{`${t.shell.inbox.transferTo} `}</span>
            {e.name || t.shell.inbox.unknownPayee}
          </p>
          <Money value={-e.amount} signed tone="credit" className="shrink-0 text-[15px] font-semibold" />
        </div>
        <p className="mt-0.5 text-[13px] leading-snug text-ink-3">
          <span className="tnum">{time}</span>
          {short.tail && <> · <span className="iban">{short.head} <span className="id-tail">{short.tail}</span></span></>}
          {account && <> · {t.shell.inbox.fromAccount(accountLabel(account))}</>}
        </p>
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          <Tag tone={o.tone} size="sm">{outcome}</Tag>
          {e.instant && <Tag size="sm">{t.common.booking.instant}</Tag>}
          {/* An order for later: placed now, carried out on its date or rhythm. */}
          {e.schedule && (
            <Tag size="sm">
              {e.schedule.kind === 'dated'
                ? t.orders.activity.dated(fmtDate(toLocalDate(e.schedule.date)))
                : t.orders.activity.standing}
            </Tag>
          )}
        </div>
        {answer && (
          <p className="mt-2 text-[13.5px] leading-snug whitespace-pre-line text-ink-2 [overflow-wrap:anywhere]">{answer}</p>
        )}
        {/* A caution, not information: the warning's inset with the orange edge. */}
        {e.outcome === 'unknown' && (
          <Alert tone="warn" className="mt-2.5">
            {e.schedule ? t.orders.activity.unclear(t.common.nav.contracts) : t.shell.inbox.unclear}
          </Alert>
        )}
        {/* The bank itself can say what became of an Echtzeitüberweisung. */}
        {(e.outcome === 'unknown' || (e.instantOrderId && instantAnswers[e.instantOrderId])) && (
          <InstantStatus account={account} orderId={e.instantOrderId} className="mt-2" buttonClassName="-ml-3" />
        )}
        {/* Not booked before its day: an order for later is looked for in the bank's list. */}
        {e.outcome === 'unknown' && e.schedule && (
          <Button
            variant="tertiary"
            size="xs"
            className="mt-1.5 -ml-3"
            onClick={() => { setInboxOpen(false); showBankOrders(); }}
          >
            {t.orders.sheet.showOrders}
          </Button>
        )}
        {e.outcome === 'unknown' && e.iban && !e.schedule && (
          <Button
            variant="tertiary"
            size="xs"
            className="mt-1.5 -ml-3"
            onClick={() => {
              setInboxOpen(false);
              // On the account it went from — or, when that would ask the
              // bank, a list that says it is another account's.
              showOnAccount(account, { query: e.iban }, Date.parse(e.at));
            }}
          >
            {t.shell.inbox.withPayee}
          </Button>
        )}
      </div>
    </li>
  );
}
