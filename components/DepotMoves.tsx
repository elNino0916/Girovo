'use client';

// A Depot's own Umsätze (HKWDU, MT536 — lib/fints-depot-moves.ts): bought,
// sold, moved, below what it holds. Read on request, for the span the bank
// keeps. "Beträge ausblenden" masks quantities with the sums, as in the
// holdings above: either gives the other away.

import { useId, useState } from 'react';
import { bankAnswerLines } from '@/lib/bank-answer';
import type { DepotMove } from '@/lib/fints-types';
import { fmtDate, toLocalDate } from '@/lib/format';
import { intlLocale } from '@/lib/i18n';
import { useT } from '@/lib/i18n/react';
import { AMOUNT_MASK } from '@/lib/mask';
import { useFints } from './FintsProvider';
import { RefreshIcon } from './icons';
import { Money, usePrivacy } from './Money';
import { Alert, Button, IconButton, Spinner, Tag } from './ui';

/** Rows before "weitere anzeigen". */
const FIRST = 20;
const day = (key: string) => fmtDate(toLocalDate(key));

/** What a booking was, in the words of depot.moves.kinds. */
function kindOf(m: DepotMove) {
  if (m.kind && m.kind !== 'settlement') return m.kind;
  if (!m.direction) return 'other';
  if (m.paid) return m.direction === 'in' ? 'buy' : 'sell';
  return m.direction;
}

export function DepotMoves() {
  const { activeAccount: a, depotMoves, depotMovesErrors, extraLoading, loadDepotMoves, busy } = useFints();
  const t = useT();
  const words = t.depot.moves;
  const titleId = useId();
  /** The Depot whose whole list is shown. */
  const [all, setAll] = useState<string | null>(null);
  if (!a?.canDepotMoves) return null;
  const info = depotMoves[a.accountNumber];
  const error = depotMovesErrors[a.accountNumber]?.message;
  const loading = extraLoading?.kind === 'depotMoves' && extraLoading.key === a.accountNumber;
  const read = () => loadDepotMoves(a);
  const shown = info ? (all === a.accountNumber ? info.moves : info.moves.slice(0, FIRST)) : [];

  return (
    <section aria-labelledby={titleId} aria-busy={loading || undefined} className="panel overflow-clip">
      <div className="flex items-start gap-3 px-4 pt-4 pb-3 sm:px-5 sm:pt-5">
        <div className="min-w-0 flex-1">
          <h2 id={titleId} className="section-head">{words.title}</h2>
          {info && info.moves.length > 0 && <p className="tnum mt-0.5 text-[13.5px] text-ink-3">{words.since(day(info.from))}</p>}
        </div>
        {info && (
          <IconButton
            size="md"
            className="-mt-0.5 -mr-1.5"
            aria-label={`${words.reload}. ${t.common.mayNeedApproval}`}
            disabled={busy}
            onClick={read}
          >
            {loading ? <Spinner size={16} /> : <RefreshIcon size={18} />}
          </IconButton>
        )}
      </div>
      {error && !loading && (
        <div className="px-4 pb-4 sm:px-5">
          <Alert className="mt-0" title={t.common.fetchFailed} action={<Button size="xs" disabled={busy} onClick={read}>{t.common.retry}</Button>}>
            {bankAnswerLines(error).join(' ') || error}
          </Alert>
        </div>
      )}
      {!info && (!error || loading) && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 pb-4 sm:px-5 sm:pb-5">
          <Button variant="secondary" size="sm" busy={loading} disabled={busy && !loading} onClick={read}>
            {loading ? words.loading : words.load}
          </Button>
          {!loading && <span className="text-[13px] leading-snug text-ink-3">{t.orders.list.mayNeedApproval}</span>}
        </div>
      )}
      {info && (
        <>
          {info.moves.length === 0 ? (
            <p className="px-4 pb-4 text-[14px] text-ink-2 sm:px-5">{words.none(day(info.from))}</p>
          ) : (
            <ul className="divide-y divide-line border-t border-line">
              {shown.map((m, i) => <MoveRow key={`${m.day}-${m.isin ?? m.wkn ?? m.name}-${i}`} m={m} />)}
            </ul>
          )}
          {info.moves.length > shown.length && (
            <div className="border-t border-line px-1.5 py-1 sm:px-2.5">
              <Button variant="tertiary" size="sm" onClick={() => setAll(a.accountNumber)}>{words.more(info.moves.length - shown.length)}</Button>
            </div>
          )}
          {(!info.complete || info.unreadable > 0) && (
            <div className="px-4 pt-1 pb-4 sm:px-5">
              <Alert tone="warn" className="mt-2">
                {!info.complete && <span className="block">{words.incomplete}</span>}
                {info.unreadable > 0 && <span className="block">{words.unreadable(info.unreadable)}</span>}
              </Alert>
            </div>
          )}
        </>
      )}
    </section>
  );
}

function MoveRow({ m }: { m: DepotMove }) {
  const t = useT();
  const words = t.depot.moves;
  const privacy = usePrivacy();
  const kind = kindOf(m);
  const quantity = m.quantity == null ? null
    : privacy ? AMOUNT_MASK : new Intl.NumberFormat(intlLocale(), { maximumFractionDigits: 4 }).format(m.quantity);
  // Signed only where the way of the money is plain: a reversal may be booked either way round.
  const sign = m.reversal ? 0 : kind === 'buy' ? -1 : kind === 'sell' ? 1 : 0;
  return (
    <li className="flex items-start gap-3 px-4 py-3 sm:px-5">
      <div className="min-w-0 flex-1">
        <p className="line-clamp-2 text-[15px] leading-snug font-semibold text-ink">{m.name || m.isin || m.wkn || words.unnamed}</p>
        <p className="tnum mt-0.5 text-[13px] leading-snug text-ink-3">
          {[
            words.kinds[kind],
            m.day ? day(m.day) : words.noDay,
            quantity && (m.nominal ? words.nominal(quantity) : t.depot.units(quantity)),
          ].filter(Boolean).join(' · ')}
        </p>
        {m.reversal && <Tag size="sm" className="mt-1.5">{words.reversal}</Tag>}
      </div>
      {m.amount != null && (
        <Money
          value={sign ? sign * m.amount : m.amount}
          currency={m.currency ?? 'EUR'}
          signed={!!sign}
          tone={sign ? 'credit' : 'plain'}
          className="shrink-0 text-[15px] font-semibold"
        />
      )}
    </li>
  );
}
