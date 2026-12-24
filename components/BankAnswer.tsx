'use client';

// A bank's answer in an error alert: its sentences word for word, the return
// codes small underneath for whoever calls the bank about it — never the
// "9931: … | 9800: …" the wire carries (lib/bank-answer.ts). The bank's words
// stay as it wrote them; only the frame around them follows the language.

import type { ReactNode } from 'react';
import { formatBankAnswer, refusalReference } from '@/lib/bank-answer';
import { rich, useT } from '@/lib/i18n/react';
import { Alert } from './ui';

export function BankAnswerAlert({
  message, children, className,
}: {
  message: string;
  /** The screen's own next step, after the bank's words. */
  children?: ReactNode;
  className?: string;
}) {
  const t = useT();
  const answer = formatBankAnswer(message);
  return (
    <Alert tone="error" className={className}>
      {answer.lines.map((line) => <p key={line}>{line}</p>)}
      {children}
      {answer.codes.length > 0 && (
        <p className="tnum mt-1.5 text-[12.5px] text-ink-3">{t.transactions.bankAnswer.codes(answer.codes.join(', '))}</p>
      )}
    </Alert>
  );
}

/**
 * An order the bank refused, on the row it was sent from: its reason,
 * verbatim, and its code once, small. `title` with a reason below, `plain`
 * without one.
 */
export function RefusedNote({ answers, title, plain }: { answers?: string; title: string; plain: string }) {
  const t = useT();
  const lines = formatBankAnswer(answers).lines;
  const reference = refusalReference(answers);
  return (
    <Alert className="mt-2" title={lines.length ? title : plain}>
      {lines.length > 0 && <span className="block">{lines.join(' ')}</span>}
      {reference && (
        <span className="mt-1 block text-[12.5px] text-ink-3">
          {rich(t.transfer.bankAnswer.reference(<span className="tnum">{reference}</span>))}
        </span>
      )}
    </Alert>
  );
}
