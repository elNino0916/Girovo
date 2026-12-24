'use client';

// What became of an Echtzeitüberweisung, asked of the bank itself (HKIPS,
// lib/fints-instant-status.ts): on the transfer sheet's last step and on its
// entry in the Mitteilungen. Only where the bank named the order when it took
// it. Whatever it answers, nothing is sent from here.

import { bankAnswerLines } from '@/lib/bank-answer';
import type { SerializedAccount } from '@/lib/fints-types';
import { useT } from '@/lib/i18n/react';
import { useFints } from '../FintsProvider';
import { Alert, Button, cx } from '../ui';
import { fmtTime } from './model';

const TONE = { arrived: 'success', running: 'info', returned: 'warn', failed: 'warn', unknown: 'warn' } as const;

export function InstantStatus({
  account, orderId, untitled, className, buttonClassName,
}: {
  account: SerializedAccount | null | undefined;
  orderId: string | undefined;
  /** The heading above says the outcome already. */
  untitled?: boolean;
  className?: string;
  buttonClassName?: string;
}) {
  const { instantAnswers, extraLoading, checkInstantStatus, busy } = useFints();
  const t = useT();
  const words = t.transfer.instantStatus;
  if (!account?.canInstantStatus || !orderId) return null;
  const answer = instantAnswers[orderId];
  const loading = extraLoading?.kind === 'instantStatus' && extraLoading.key === orderId;
  const said = answer?.outcome ? words.outcome[answer.outcome] : null;
  // Arrived, or never carried out: there is nothing more to ask.
  const final = answer?.outcome === 'arrived' || answer?.outcome === 'failed';
  return (
    <div className={cx('text-left', className)}>
      <div aria-live="polite">
        {answer && !loading && (said ? (
          <Alert tone={TONE[answer.outcome!]} className="mb-1" title={untitled ? undefined : said.title}>
            {said.text} <span className="tnum text-ink-3">{words.asOf(fmtTime(t, new Date(answer.at)))}</span>
          </Alert>
        ) : (
          <Alert className="mb-1" title={words.failed}>
            {answer.error && answer.error !== words.failed ? bankAnswerLines(answer.error).join(' ') || answer.error : null}
          </Alert>
        ))}
      </div>
      {!final && (
        <Button
          variant="tertiary"
          size="xs"
          className={buttonClassName}
          busy={loading}
          disabled={busy && !loading}
          onClick={() => checkInstantStatus(account, orderId)}
        >
          {loading ? words.loading : answer ? words.again : words.ask}
        </Button>
      )}
    </div>
  );
}
