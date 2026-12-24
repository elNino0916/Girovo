'use client';

// Pausing one of the bank's Daueraufträge (HKCDU, lib/fints-orders.ts): from
// when, and until when or for how many payments, as the bank names it. The
// dialog lists what falls away before anything is sent. The bank keeps one
// pause per order, and this app cannot end one early: both said, or shown,
// where they matter.

import { useRef, useState } from 'react';
import type { SerializedAccount, SerializedBankOrder } from '@/lib/fints-types';
import { addDaysKey, fmtDate, fmtDayMonth, fmtIban, isoDate, toLocalDate } from '@/lib/format';
import { rich, useT } from '@/lib/i18n/react';
import {
  isDayKey, nextExecution, pauseAsSent, pauseEarliest, pauseOver, pauseProblems, rhythmLine, skippedBy, type OrderPause, type PauseWish,
} from '@/lib/order-schedule';
import { useFints } from '../FintsProvider';
import { Money } from '../Money';
import { Button, Dialog, Field, Input, Select } from '../ui';

const day = (key: string) => fmtDate(toLocalDate(key));
/** Dates named in the preview; the rest are counted. */
const SHOWN = 4;
const COUNTS = Array.from({ length: 12 }, (_, i) => i + 1);

/** A Dauerauftrag's pause as its row says it; nothing once it is over. */
export function PauseLine({ order: o }: { order: SerializedBankOrder }) {
  const words = useT().orders.pause;
  const today = isoDate(new Date());
  const p: OrderPause | null | undefined = o.paused;
  if (!p || pauseOver(p, o.schedule, today)) return null;
  const ahead = !!p.from && p.from > today;
  const text = p.annual && p.from && p.to ? words.yearly(fmtDayMonth(p.from), fmtDayMonth(p.to))
    : p.to && p.to === p.from ? words.aheadCount(day(p.from), 1)
    : p.to ? (ahead ? words.ahead(day(p.from!), day(p.to)) : words.now(day(p.to)))
    : p.count && p.from ? words.aheadCount(day(p.from), p.count)
      : ahead ? words.aheadOpen(day(p.from!)) : words.nowOpen;
  return (
    <p className="tnum mt-0.5 text-[13px] leading-snug font-semibold text-ink-2">
      {text}
      {p.amount != null && (
        <span className="font-normal">. {rich(words.amount(<Money value={p.amount} currency={o.currency} tone="plain" />))}</span>
      )}
    </p>
  );
}

export function PauseOrderDialog({
  account, order: o, onClose,
}: { account: SerializedAccount; order: SerializedBankOrder; onClose: () => void }) {
  const { pauseBankOrder } = useFints();
  const t = useT();
  const words = t.orders.pause;
  const rules = account.standing?.pause;
  const schedule = o.schedule?.kind === 'standing' ? o.schedule : null;
  const today = isoDate(new Date());
  const earliest = rules ? pauseEarliest(rules, today) : today;
  const byCount = rules?.by === 'count';
  const [from, setFrom] = useState(earliest);
  // Opens on the next payment alone: the least a pause can be.
  const [to, setTo] = useState(() => (schedule ? nextExecution(schedule, earliest) ?? '' : ''));
  const [count, setCount] = useState(1);
  const [tried, setTried] = useState(false);
  const fromRef = useRef<HTMLInputElement | null>(null);
  if (!rules || !schedule) return null;

  const wish: PauseWish = byCount ? { from, count } : { from, to };
  const problems = pauseProblems(schedule, wish, rules, today);
  const ok = !problems.from && !problems.end;
  const skipped = ok ? skippedBy(schedule, wish) : [];
  // A date typed wrong says so at once; one still empty only after the press.
  const said = (p: typeof problems.from, value: string) => (p && (tried || value) ? words.problem[p] : undefined);

  const send = () => {
    setTried(true);
    if (!ok) {
      if (problems.from) fromRef.current?.focus();
      return;
    }
    onClose();
    void pauseBankOrder(account, o, pauseAsSent(schedule, wish));
  };

  return (
    <Dialog
      open
      onClose={onClose}
      onBackdrop={() => {}}
      title={words.title}
      description={words.intro}
      size="md"
      initialFocus={fromRef}
      actions={(
        <>
          <Button variant="secondary" onClick={onClose}>{t.common.cancel}</Button>
          <Button variant="primary" onClick={send}>{words.send}</Button>
        </>
      )}
    >
      <div className="mb-4 rounded-[8px] bg-inset px-4 py-3">
        <p className="text-[15px] leading-snug font-semibold break-words text-ink">{o.name || fmtIban(o.iban)}</p>
        <p className="tnum mt-0.5 text-[14px] leading-snug text-ink-2">
          <Money value={o.amount} currency={o.currency} masked={false} tone="plain" className="font-semibold text-ink" />
          {' · '}{rhythmLine(schedule)}
        </p>
      </div>

      <div className="grid gap-x-4 sm:grid-cols-2">
        <Field label={words.from} error={said(problems.from, from)}>
          <Input
            ref={fromRef}
            type="date"
            min={earliest}
            max={addDaysKey(today, rules.maxDays)}
            value={from}
            onChange={(e) => setFrom(e.target.value)}
            className="tnum"
          />
        </Field>
        {byCount ? (
          <Field label={words.count} error={said(problems.end, String(count))}>
            <Select value={String(count)} onChange={(e) => setCount(Number(e.target.value))}>
              {COUNTS.map((n) => <option key={n} value={n}>{n}</option>)}
            </Select>
          </Field>
        ) : (
          <Field label={words.to} error={said(problems.end, to)}>
            <Input
              type="date"
              min={isDayKey(from) ? from : earliest}
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className="tnum"
            />
          </Field>
        )}
      </div>

      {skipped.length > 0 && (
        <div className="mb-4 rounded-[var(--radius-chip)] bg-inset px-4 py-3 text-[14px] leading-snug text-ink">
          <p>{words.skips(skipped.length)}</p>
          <p className="tnum mt-0.5 font-semibold">
            {[...skipped.slice(0, SHOWN).map(day), ...(skipped.length > SHOWN ? [words.andMore(skipped.length - SHOWN)] : [])].join(', ')}
          </p>
        </div>
      )}
      <p className="text-[13px] leading-snug text-ink-3">{words.final} {words.approval}</p>
    </Dialog>
  );
}
