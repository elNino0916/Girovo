'use client';

import { useEffect, useId, useMemo, useRef } from 'react';
import type { SerializedAccount } from '@/lib/fints-types';
import { useT } from '@/lib/i18n/react';
import { useFints } from '../FintsProvider';
import { ClockIcon, RefreshIcon } from '../icons';
import { Money } from '../Money';
import { Button, IconButton, Spinner } from '../ui';
import { fmtSince } from '../shell/session';
import { TxRowSkeleton } from './TxRow';

/**
 * Asking a bank for the Vorgemerkten: bookings it knows about but has not
 * booked yet, an announced Lastschrift, a card payment still being cleared.
 *
 * They come one of two ways. A bank with HKVMK (`canPending`) lists them on
 * request only, never on its own: for many banks that is a second approval
 * on top of the statement, and an approval nobody asked for is a prompt on
 * the phone that makes no sense. This panel is where the user asks, and
 * where a failure and the list's age are said. Others — Sparkassen — send
 * them beside the Umsätze, so there is nothing to ask for and no panel.
 *
 * The rows themselves stand in the Umsätze list, with what else is not
 * booked yet (model.ts withPending).
 *
 * `named` adds the account's name (the frame's ledger has a panel for each
 * account it can ask). `onListed` runs once a request brought rows: the
 * sheet around the panel closes on the list that now has them.
 */
export function PendingPanel({ account: a, named = false, onListed }: {
  account: SerializedAccount;
  named?: boolean;
  onListed?: () => void;
}) {
  const { pendingCache, pendingInfo, pendingLoading, loadPending, busy, pendingErrors, accountLabel } = useFints();
  const tr = useT();
  const words = tr.transactions.pending;
  const titleId = useId();

  const txs = pendingCache[a.accountNumber];
  const fetched = pendingInfo[a.accountNumber];
  const currency = a.currency || 'EUR';
  // One currency only — a Vormerkposten in another is counted, not summed.
  const sum = useMemo(() => {
    let c = 0;
    for (const t of txs ?? []) if ((t.currency || 'EUR') === currency) c += Math.round(t.amount * 100);
    return c / 100;
  }, [txs, currency]);

  // The read the panel opened with: a later one is the user's own request.
  const openedWith = useRef(fetched?.loadedAt);
  useEffect(() => {
    if (fetched?.loadedAt === openedWith.current) return;
    openedWith.current = fetched?.loadedAt;
    if (txs?.length) onListed?.();
  }, [fetched?.loadedAt, txs, onListed]);

  const loading = pendingLoading === a.accountNumber;
  // A failed fetch is said here, where the list would be — not only in a toast.
  const failure = loading ? undefined : pendingErrors[a.accountNumber];
  const load = () => void loadPending(a);

  return (
    <section aria-labelledby={titleId} aria-busy={loading || undefined} className="panel scroll-mt-4 overflow-clip">
      <div className="flex items-start gap-3 px-4 pt-4 pb-4 sm:px-5">
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-amber-soft text-amber">
          <ClockIcon size={18} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 id={titleId} className="section-head">
            {tr.common.booking.pending}
            {named && ` · ${accountLabel(a)}`}
          </h2>
          {txs && !loading ? (
            <>
              <p className="mt-0.5 flex flex-wrap items-baseline gap-x-1.5 text-[13.5px] text-ink-2">
                <span className="tnum">
                  {txs.length === 0
                    ? (fetched?.booked ? words.allBooked : words.none)
                    : tr.transactions.count(txs.length)}
                </span>
                {txs.length > 0 && (
                  <>
                    <span aria-hidden className="text-ink-3">·</span>
                    <span>
                      <span className="sr-only">{tr.transactions.sum} </span>
                      <Money value={sum} currency={currency} signed tone="plain" className="font-semibold text-ink" />
                    </span>
                  </>
                )}
              </p>
              {/* Only as fresh as its last read — on request (it can take
                  a TAN) or with the Umsätze — so it says how fresh it is,
                  and, when the bookings beside it are newer, that too.
                  What those show as booked has already left this list. */}
              {fetched && (
                <p className="mt-0.5 text-[12.5px] leading-snug text-ink-3">
                  <span className="tnum">{words.asOf(fmtSince(fetched.loadedAt))}</span>
                  {fetched.behindStatement && words.behindStatement}
                  {fetched.behindStatement && fetched.booked > 0 && txs.length > 0 && ` · ${words.bookedSince(fetched.booked)}`}
                </p>
              )}
              {failure && (
                <p className="mt-1 text-[12.5px] leading-snug text-ink-2">
                  <span className="font-semibold text-red">{tr.common.fetchFailed}:</span> {failure.message}
                </p>
              )}
            </>
          ) : failure ? (
            <p className="mt-0.5 text-[13.5px] font-semibold text-red">{tr.common.fetchFailed}</p>
          ) : (
            <p className="mt-0.5 text-[13.5px] text-ink-3">{loading ? words.loadingShort : tr.transactions.notFetched}</p>
          )}
        </div>
        {txs && (
          <IconButton
            aria-label={`${words.refresh} ${tr.common.mayNeedApproval}`}
            title={`${tr.transactions.refresh}. ${tr.common.mayNeedApproval}`}
            disabled={busy}
            onClick={load}
            className="-mt-0.5 -mr-1.5"
          >
            {loading ? <Spinner size={15} /> : <RefreshIcon size={17} />}
          </IconButton>
        )}
      </div>

      {loading ? (
        <div className="border-t border-line">
          <TxRowSkeleton compact width={56} />
          <TxRowSkeleton compact width={42} />
          <span className="sr-only" role="status">{words.loading}</span>
        </div>
      ) : !txs && (
        <div className="px-4 pb-4 sm:px-5">
          <p className="text-[14px] leading-relaxed text-ink-2">
            {failure ? failure.message : words.intro} {tr.common.mayNeedApproval}
          </p>
          <Button size="sm" variant="secondary" className="mt-3" disabled={busy} onClick={load}>
            {failure ? tr.common.retry : words.fetch}
          </Button>
        </div>
      )}
    </section>
  );
}
