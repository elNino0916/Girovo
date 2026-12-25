'use client';

// The Postfach at the bank (HKPOF, HKKAA — lib/fints-mailbox.ts), a part of
// the Mitteilungen for every login whose bank opens it. The list is read on
// request, a message when it is opened: the bank then counts it as collected,
// which is said beforehand. What the bank wrote is untrusted: plain text only,
// files are saved, never shown as markup.

import { useId, useState } from 'react';
import { bankAnswerLines } from '@/lib/bank-answer';
import { base64ToBytes } from '@/lib/docs';
import { saveFile } from '@/lib/download';
import type { MailDocument, SerializedAccount, SerializedMail } from '@/lib/fints-types';
import { fmtDate, toLocalDate } from '@/lib/format';
import { useT } from '@/lib/i18n/react';
import { useFints } from './FintsProvider';
import { DownloadIcon, FileIcon } from './icons';
import { Alert, Button, CountBadge, Dot } from './ui';

const day = (key: string) => fmtDate(toLocalDate(key));

/** Every login's Postfach, under one account of it: the Postfach is the login's, not the account's. */
export function Mailboxes() {
  const { accounts, banks, bankOf } = useFints();
  const seen = new Set<string>();
  return accounts.map((account) => {
    const bank = bankOf(account);
    if (!account.canMailbox || !bank || seen.has(bank.key)) return null;
    seen.add(bank.key);
    return <Mailbox key={account.accountNumber} account={account} bank={banks.length > 1 ? bank.bank.name : null} />;
  });
}

function Mailbox({ account, bank }: { account: SerializedAccount; bank: string | null }) {
  const { accounts, bankOf, mailboxes, mailboxErrors, extraLoading, loadMailbox, busy } = useFints();
  const t = useT();
  const words = t.mailbox;
  const id = useId();
  const acct = account.accountNumber;
  const info = mailboxes[acct];
  const error = mailboxErrors[acct]?.message;
  const loading = extraLoading?.kind === 'mailbox' && extraLoading.key === acct;
  const unread = info?.mails.filter((m) => !m.read).length ?? 0;
  // Kontoauszüge lie in the bank's own Postfach, but come to Girovo another way (components/BankStatements.tsx).
  const hasStatements = accounts.some((a) => a.canBankStatements && bankOf(a)?.key === bankOf(account)?.key);
  return (
    <section aria-labelledby={id}>
      <div className="mb-3">
        <div className="flex items-center gap-2">
          <h3 id={id} className="section-head">{words.title}</h3>
          {unread > 0 && <CountBadge count={unread} />}
        </div>
        <p className="mt-0.5 text-[13px] leading-snug text-ink-3">{bank ?? words.hint}</p>
      </div>
      {info && (
        <>
          {info.mails.length > 0 ? (
            <ul className="-mx-4 border-y border-line sm:-mx-6">
              {info.mails.map((m) => <MailItem key={m.ref} mail={m} account={account} />)}
            </ul>
          ) : (
            <div className="space-y-1.5 rounded-[8px] bg-inset px-4 py-3.5 text-[14px] leading-snug text-ink-2">
              <p className="text-ink">{words.none}</p>
              {info.bankSays.map((text) => <p key={text} className="[overflow-wrap:anywhere]">{words.bankSays(text)}</p>)}
              <p>{words.noneHint}{hasStatements && ` ${words.statementsHint}`}</p>
            </div>
          )}
          {(!info.complete || info.unreadable > 0) && (
            <Alert tone="warn">
              {!info.complete && <span className="block">{words.incomplete}</span>}
              {info.unreadable > 0 && <span className="block">{words.unreadable(info.unreadable)}</span>}
            </Alert>
          )}
          {unread > 0 && <p className="mt-3 text-[13px] leading-snug text-ink-3">{words.openNote}</p>}
        </>
      )}
      {error && !loading && (
        <Alert className={info ? 'mt-3' : 'mt-0'} title={t.common.fetchFailed}>{bankAnswerLines(error).join(' ') || error}</Alert>
      )}
      <div className={info || error ? 'mt-3' : undefined}>
        <Button variant="secondary" size="sm" busy={loading} disabled={busy && !loading} onClick={() => loadMailbox(account)}>
          {loading ? words.loading : info ? words.reload : error ? t.common.retry : words.load}
        </Button>
        {!info && !loading && <span className="ml-3 text-[13px] leading-snug text-ink-3">{t.orders.list.mayNeedApproval}</span>}
      </div>
    </section>
  );
}

function MailItem({ mail: m, account }: { mail: SerializedMail; account: SerializedAccount }) {
  const { mailContents, extraLoading, openMail, busy } = useFints();
  const t = useT();
  const words = t.mailbox;
  const id = useId();
  const content = mailContents[m.ref];
  const loading = extraLoading?.kind === 'mail' && extraLoading.key === m.ref;
  const subject = m.subject.trim() || m.kind || words.noSubject;
  return (
    <li className="border-b border-line px-4 py-3.5 last:border-b-0 sm:px-6">
      <div className="flex items-start gap-3">
        <span className="flex w-3 shrink-0 justify-center pt-[7px]">{!m.read && <Dot />}</span>
        <div className="min-w-0 flex-1">
          <p id={id} className="text-[15px] leading-snug font-semibold text-ink [overflow-wrap:anywhere]">
            {subject}
            {!m.read && <span className="sr-only">{` ${words.unread}`}</span>}
          </p>
          <p className="tnum mt-0.5 text-[13px] leading-snug text-ink-3">
            {[m.date && day(m.date), m.kind !== subject && m.kind, m.keptUntil && words.keptUntil(day(m.keptUntil))].filter(Boolean).join(' · ')}
          </p>
        </div>
        {!content?.documents && (
          <Button
            variant="tertiary"
            size="xs"
            className="-mt-1 -mr-3 shrink-0"
            busy={loading}
            disabled={busy && !loading}
            aria-describedby={id}
            onClick={() => openMail(account, m.ref)}
          >
            {words.open}
          </Button>
        )}
      </div>
      <div className="pl-6">
        {m.receiptOpen && (
          <Alert tone="warn" className="mt-2">{m.receiptUntil ? words.receiptUntil(day(m.receiptUntil)) : words.receipt}</Alert>
        )}
        <div aria-live="polite">
          {loading && <span className="sr-only">{words.opening}</span>}
          {content?.error && !loading && (
            <Alert className="mt-2">{bankAnswerLines(content.error).join(' ') || content.error}</Alert>
          )}
          {content?.documents?.length === 0 && <p className="mt-2 text-[14px] text-ink-2">{words.empty}</p>}
          {content?.documents?.map((d, i) => <MailFile key={i} doc={d} subject={subject} />)}
        </div>
      </div>
    </li>
  );
}

/** One document of a message: its words where it has any, and the file to keep. */
function MailFile({ doc: d, subject }: { doc: MailDocument; subject: string }) {
  const { toast } = useFints();
  const words = useT().mailbox;
  const [saved, setSaved] = useState(false);
  const label = d.fileName || words.file(d.ext.toUpperCase());
  const save = async () => {
    try {
      const outcome = await saveFile(
        d.fileName || `${subject || words.fileName}.${d.ext}`,
        new Blob([base64ToBytes(d.data) as BlobPart], { type: d.mime }),
      );
      if (outcome === 'saved') setSaved(true);
    } catch (e) {
      toast((e as Error).message || words.saveFailed, 'error');
    }
  };
  return (
    <div className="mt-3">
      {d.text?.trim() && (
        <p className="text-[14.5px] leading-relaxed whitespace-pre-line text-ink [overflow-wrap:anywhere]">{d.text.trim()}</p>
      )}
      <div className="mt-1.5 flex items-center gap-2">
        <FileIcon size={16} className="shrink-0 text-ink-3" />
        <span className="min-w-0 truncate text-[14px] text-ink-2">{label}</span>
        <Button
          variant="tertiary"
          size="xs"
          className="shrink-0"
          iconLeft={<DownloadIcon size={15} />}
          aria-label={words.saveLabel(label)}
          onClick={() => void save()}
        >
          {saved ? words.saved : words.save}
        </Button>
      </div>
    </div>
  );
}
