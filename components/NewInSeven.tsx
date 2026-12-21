'use client';

// "Neu in Girovo 7": the owner's pick C "Seiten" (2026-12-20,
// .impeccable/mocks/decision/seven-new). One thing per page with a small
// picture of it, swiped or stepped through; the last page asks for a
// donation on GitHub Sponsors. On a phone the whole screen, on the desktop a
// card over the scrim, like "Girovo AI ist bereit". Styles: app/seven.css.
//
// When it shows: once, on the first Übersicht after the update from an older
// Girovo (a device that knew a bank before, or that ran 6.x's "Neu in Girovo
// 6"), and again from Einstellungen → Über Girovo (openNewInSeven). A first
// start never gets it: everything is new there anyway. Never in the demo.
//
// Its state lives here, not in FintsProvider, so the row in Einstellungen
// and the moment after the update share one small store.

import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { store } from '@/lib/client-api';
import { fmtMoney } from '@/lib/format';
import { useT } from '@/lib/i18n/react';
import { SPONSOR_URL } from '@/lib/links';
import { askAllowed, splitAllowed } from '@/lib/plus';
import { IS_ANDROID, IS_DESKTOP_APP } from '@/lib/platform';
import { useDemo } from './demo/demo-mode';
import { useFints } from './FintsProvider';
import { AiMarkIcon, ApiMarkIcon, CheckIcon, FileIcon, HeartIcon, SplitIcon, UserIcon, WalletIcon } from './icons';
import { Button, Overlay, cx } from './ui';

/** The preference: '1' seen, 'skip' a first start (nothing to show), unset not decided yet. */
const SEEN_KEY = 'fints.newInSeven';
/** What 6.x wrote at its own first start ("Neu in Girovo 6"): a sign this device ran Girovo 6. */
const SIX_KEY = 'fints.newInSix';
/** How long the Übersicht stands before the pages come up over it, so they never land on a half-drawn page. */
const SETTLE_MS = 1500;
/** A swipe this far (px) turns the page. */
const SWIPE_PX = 48;

type State = 'due' | 'open' | null;
let state: State = null;
let decided = false;
/** Opened from Über Girovo while still due (an update, in the demo): due again once closed there. */
let resume = false;
const listeners = new Set<() => void>();
const set = (s: State) => {
  state = s;
  for (const l of listeners) l();
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => { listeners.delete(l); };
};

/** Einstellungen → Über Girovo: the pages again. */
export function openNewInSeven(): void {
  resume = state === 'due';
  set('open');
}

/** Whether this start owes the pages, decided once at the app's start (before a login writes fints.lastBank). */
function decide(): void {
  if (decided) return;
  decided = true;
  if (store.get(SEEN_KEY) != null) return;
  let last: { blz?: string } | null = null;
  try { last = JSON.parse(store.get('fints.lastBank') ?? 'null'); } catch { /* stale value */ }
  if (last?.blz || store.get(SIX_KEY) != null) set('due');
  else store.set(SEEN_KEY, 'skip');
}

type Page = { key: string; title: string; text: string; picture: ReactNode };

/**
 * Mounted once in the page's layers (app/page.tsx). `preview`
 * (app/design-preview): open from the start at page `at` (?page=), nothing stored.
 */
export function NewInSeven({ preview }: { preview?: { at?: number } } = {}) {
  const demo = useDemo();
  const shown = useSyncExternalStore(subscribe, () => state, () => null);
  const f = useFints();
  const { view, busy, vaultStatus, backgroundAsk, linkedUnlockAsk, syncOpen, transferOpen } = f;

  useEffect(() => {
    if (preview) set('open');
    else decide();
  }, [!!preview]); // eslint-disable-line react-hooks/exhaustive-deps

  // Due: up once the Übersicht has settled and nothing else is asking.
  const quiet = view === 'dashboard' && !busy && vaultStatus !== 'idle' && vaultStatus !== 'loading'
    && !backgroundAsk && !linkedUnlockAsk && !syncOpen && !transferOpen;
  useEffect(() => {
    if (shown !== 'due' || !quiet || demo) return;
    const timer = setTimeout(() => set('open'), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [shown, quiet, demo]);

  // Seen in the demo (from Über Girovo) is not seen: the real first Übersicht after the update still gets them.
  const close = useCallback(() => {
    set(demo && resume ? 'due' : null);
    resume = false;
    if (!preview && !demo) store.set(SEEN_KEY, '1');
  }, [!!preview, demo]); // eslint-disable-line react-hooks/exhaustive-deps

  // In the demo only from Über Girovo (the due showing waits above): drawn at
  // once, never left open to come up over the login when the demo ends.
  if (shown !== 'open') return null;
  return <Pages onDone={close} from={preview?.at ?? 0} />;
}

function Pages({ onDone, from }: { onDone: () => void; from: number }) {
  const t = useT();
  const w = t.shell.newInSeven;
  const { plus, windowsHello } = useFints();
  const titleId = useId();
  const textId = useId();
  const [at, setAt] = useState(from);
  const [dir, setDir] = useState<1 | -1>(1);
  const start = useRef<{ x: number; y: number } | null>(null);

  const plusOnly = (allowed: boolean, text: string) => (allowed ? text : `${text} ${w.withPlus}`);
  const pages: Page[] = [
    { key: 'ai', title: w.ai.title, text: plusOnly(askAllowed(plus.state), w.ai.text), picture: <AiPicture /> },
    {
      key: 'profile',
      title: w.profile.title,
      // The finger on a phone, Windows Hello where the PC has it, else the password alone.
      text: IS_ANDROID ? w.profile.phone : windowsHello !== null ? w.profile.hello : w.profile.password,
      picture: <ProfilePicture />,
    },
    { key: 'groups', title: w.groups.title, text: w.groups.text, picture: <GroupsPicture /> },
    { key: 'letter', title: w.letter.title, text: w.letter.text, picture: <LetterPicture /> },
    { key: 'split', title: w.split.title, text: plusOnly(splitAllowed(plus.state), w.split.text), picture: <SplitPicture /> },
    // Girovo API is the desktop app's: the phone has none (owner, 2026-12-13).
    ...(IS_DESKTOP_APP ? [{ key: 'api', title: w.api.title, text: w.api.text, picture: <ApiPicture /> }] : []),
    {
      key: 'sponsor',
      title: t.settings.support,
      // Play sells Plus: there it does not say "kostenlos" (as in Über Girovo).
      text: IS_ANDROID && plus.state !== 'free' ? t.settings.supportPlay : t.settings.supportFree,
      picture: <SponsorPicture />,
    },
  ];
  const last = pages.length - 1;
  const page = pages[Math.min(at, last)];

  const go = (to: number) => {
    const next = Math.max(0, Math.min(last, to));
    if (next === at) return;
    setDir(next > at ? 1 : -1);
    setAt(next);
  };

  /** A sideways swipe turns the page. */
  const swipe = (x: number, y: number) => {
    const s = start.current;
    start.current = null;
    if (!s) return;
    const dx = x - s.x;
    if (Math.abs(dx) <= SWIPE_PX || Math.abs(dx) <= Math.abs(y - s.y)) return;
    go(at + (dx < 0 ? 1 : -1));
  };

  return (
    <Overlay open onClose={onDone} labelledBy={titleId} describedBy={textId} className="n7-layer">
      <div
        className="n7"
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') { e.preventDefault(); go(at + 1); }
          if (e.key === 'ArrowLeft') { e.preventDefault(); go(at - 1); }
        }}
        // A finger through touch events: they still end when the browser took the gesture
        // for a scroll (a pointer gets cancelled then). A mouse or pen through pointer events.
        onTouchStart={(e) => { const p = e.touches[0]; start.current = e.touches.length === 1 ? { x: p.clientX, y: p.clientY } : null; }}
        onTouchEnd={(e) => { const p = e.changedTouches[0]; if (p) swipe(p.clientX, p.clientY); }}
        onTouchCancel={() => { start.current = null; }}
        onPointerDown={(e) => { if (e.pointerType !== 'touch') start.current = { x: e.clientX, y: e.clientY }; }}
        onPointerUp={(e) => { if (e.pointerType !== 'touch') swipe(e.clientX, e.clientY); }}
        onPointerCancel={(e) => { if (e.pointerType !== 'touch') start.current = null; }}
      >
        <div className="n7-head">
          <span className="n7-name">{w.title}</span>
          {at < last && <Button variant="tertiary" size="sm" onClick={onDone}>{w.skip}</Button>}
        </div>
        <div className="n7-body">
          <div key={page.key} className="n7-page" data-dir={dir}>
            <div className="n7-pic" aria-hidden="true">{page.picture}</div>
            <h2 id={titleId} className="n7-title">{page.title}</h2>
            <p id={textId} className="n7-text">{page.text}</p>
            {page.key === 'sponsor' && (
              <a href={SPONSOR_URL} target="_blank" rel="noopener noreferrer" className="n7-sponsor">
                <HeartIcon size={18} />
                {w.sponsor}
                <span className="sr-only"> {t.shell.opensExternally}</span>
              </a>
            )}
          </div>
        </div>
        <div className="n7-dots">
          {pages.map((p, i) => (
            <button
              key={p.key}
              type="button"
              className={cx('n7-dot', i === at && 'n7-dot-on')}
              aria-label={w.page(i + 1, pages.length)}
              aria-current={i === at ? 'step' : undefined}
              onClick={() => go(i)}
            />
          ))}
        </div>
        <div className="n7-foot">
          {at > 0 ? <Button variant="tertiary" onClick={() => go(at - 1)}>{w.back}</Button> : <span />}
          {at < last
            ? <Button variant="primary" data-autofocus onClick={() => go(at + 1)}>{w.next}</Button>
            : <Button variant="primary" data-autofocus onClick={onDone}>{w.done}</Button>}
        </div>
      </div>
    </Overlay>
  );
}

/* ---- the pictures: small drawings of each feature, in the app's own roles ---- */

function AiPicture() {
  const w = useT().shell.newInSeven.ai;
  return (
    <div className="n7-card n7-wash">
      <div className="n7-q">{w.question}</div>
      <div className="n7-a"><AiMarkIcon size={18} />{w.answer}</div>
    </div>
  );
}

function ProfilePicture() {
  return (
    <div className="n7-profile">
      <span className="n7-avatar"><UserIcon size={30} /></span>
      <div className="n7-banks">
        {['S', 'V', 'D'].map((b) => (
          <span key={b} className="n7-bank">{b}<span className="n7-tick"><CheckIcon size={12} /></span></span>
        ))}
      </div>
    </div>
  );
}

function GroupsPicture() {
  const w = useT().shell.newInSeven.groups;
  const groups: Array<[string, Array<[string, number]>]> = [
    [w.daily, [[w.current, 2130.12], [w.card, -211.9]]],
    [w.saving, [[w.overnight, 8140]]],
  ];
  return (
    <div className="n7-card n7-groups">
      {groups.map(([name, rows]) => (
        <div key={name}>
          <div className="n7-group">
            <span>{name}</span>
            <span className="n7-num">{fmtMoney(rows.reduce((s, [, v]) => s + v, 0))}</span>
          </div>
          {rows.map(([acct, v]) => (
            <div key={acct} className="n7-acct">
              <span className="n7-disc"><WalletIcon size={16} /></span>
              <span className="min-w-0 flex-1 truncate">{acct}</span>
              <span className="n7-num">{fmtMoney(v)}</span>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}

function LetterPicture() {
  const w = useT().shell.newInSeven.letter;
  return (
    <div className="n7-letter">
      <FileIcon size={18} />
      <div className="n7-letter-head">{w.head}</div>
      <span className="n7-bar" style={{ width: '82%' }} />
      <span className="n7-bar" style={{ width: '64%' }} />
      <div className="n7-letter-line">{w.line}</div>
      <span className="n7-bar" style={{ width: '40%' }} />
    </div>
  );
}

function SplitPicture() {
  const w = useT().shell.newInSeven.split;
  const rows: Array<[string, boolean]> = [['Lea', true], ['Tom', false]];
  return (
    <div className="n7-card n7-split">
      <div className="n7-split-head"><SplitIcon size={18} /><span className="n7-num">{fmtMoney(37.5)}</span></div>
      {rows.map(([name, paid]) => (
        <div key={name} className="n7-acct">
          <span className="n7-disc">{name[0]}</span>
          <span className="min-w-0 flex-1">{name}</span>
          <span className="n7-num">{fmtMoney(12.5)}</span>
          <span className={cx('n7-state', paid && 'n7-paid')}>{paid && <CheckIcon size={12} />}{paid ? w.paid : w.open}</span>
        </div>
      ))}
    </div>
  );
}

function ApiPicture() {
  const w = useT().shell.newInSeven.api;
  return (
    <div className="n7-card n7-api">
      <span className="n7-api-mark"><ApiMarkIcon size={22} /></span>
      <div className="n7-api-text">{w.asks}</div>
      <div className="n7-api-acts">
        <span className="n7-chip">{w.deny}</span>
        <span className="n7-chip n7-chip-on">{w.allow}</span>
      </div>
    </div>
  );
}

function SponsorPicture() {
  return <span className="n7-heart"><HeartIcon size={40} /></span>;
}
