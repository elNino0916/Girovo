'use client';

// Pull to refresh, in the Android app: pulling the page down past its top
// fetches the account's Umsätze and balance again — what the Umsätze tile's
// refresh button does (refreshAccount), so it may ask for an approval as that
// one may. On the Übersicht of every account it reads every balance again
// (loadAllBalances with `again`), the ones already known today too. M3E's contained loading indicator comes down from under the top
// bar with the finger, its shape turning and growing until the pull is far
// enough (a haptic tick says so), and morphs from shape to shape while the
// fetch runs.

import { M3eLoadingIndicator } from '@m3e/react/loading-indicator';
import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, RefObject } from 'react';
import { useT } from '@/lib/i18n/react';
import { IS_IOS } from '@/lib/platform';
import { useFints } from '../FintsProvider';
import { IosSpinner } from '../ui/ios';
import { haptic } from './haptics';

/** How far (after damping) a pull must go to refresh, and how far it can. */
const TRIGGER = 72;
const MAX = 112;
/** The finger moves twice as far as the indicator. */
const DAMPING = 0.5;
/** Where the indicator rests while the fetch runs. */
const REST = 64;
/** How far the finger moves before the gesture's direction counts — under the browser's own touch slop (8dp), so it has not started scrolling yet. */
const SLOP = 6;

/**
 * Whether a touch can start a pull: only on the page itself. A touch in an
 * open layer (a sheet, a dialog, a menu) belongs to that layer, and one in
 * something that can still scroll up on its own scrolls that first.
 */
function onPage(target: EventTarget | null, root: HTMLElement): boolean {
  // A sheet or dialog has locked the page.
  if (getComputedStyle(root).overflowY === 'hidden') return false;
  for (let el = target instanceof Element ? target : null; el && el !== root; el = el.parentElement) {
    if (el.matches('[role="dialog"], m3e-menu') || el.scrollTop > 0) return false;
  }
  return true;
}

export function PullToRefresh({ scrollRef, overview = false }: {
  scrollRef: RefObject<HTMLElement | null>;
  /** The Übersicht of every account is on screen: a pull reads all balances. */
  overview?: boolean;
}) {
  const { activeAccount, refreshAccount, loadAllBalances, loadingAllBalances, accounts, busy } = useFints();
  const t = useT();
  const [pull, setPull] = useState(0);
  const [refreshing, setRefreshing] = useState(false);

  // The latest of what the touch handlers need, without re-binding them.
  const can = !busy && (overview ? accounts.length > 0 : !!activeAccount?.canStatements);
  const live = useRef({ can, refresh: () => {} });
  live.current = {
    can,
    refresh: () => {
      if (overview) {
        setRefreshing(true);
        loadAllBalances(undefined, { again: true });
        return;
      }
      if (!activeAccount) return;
      setRefreshing(true);
      refreshAccount(activeAccount);
    },
  };

  // The indicator stays until the fetch it started has run: one account's
  // read (busy), or the whole round of balances, which is busy and idle in
  // turn between its accounts.
  const working = overview ? loadingAllBalances : busy;
  const sawBusy = useRef(false);
  useEffect(() => {
    if (!refreshing) return;
    if (working) {
      sawBusy.current = true;
      return;
    }
    if (sawBusy.current) {
      sawBusy.current = false;
      setRefreshing(false);
      return;
    }
    // Nothing started (already up to date in flight elsewhere): let it go.
    const timer = setTimeout(() => setRefreshing(false), 1200);
    return () => clearTimeout(timer);
  }, [refreshing, working]);

  useEffect(() => {
    const root = scrollRef.current;
    if (!root) return;
    let startX = 0;
    let startY = 0;
    let active = false;
    let decided = false;
    let armed = false;
    let distance = 0;

    const onStart = (e: TouchEvent) => {
      active = live.current.can && root.scrollTop <= 0 && e.touches.length === 1 && onPage(e.target, root);
      startX = e.touches[0]?.clientX ?? 0;
      startY = e.touches[0]?.clientY ?? 0;
      decided = false;
      armed = false;
      distance = 0;
    };
    const onMove = (e: TouchEvent) => {
      if (!active) return;
      const dx = (e.touches[0]?.clientX ?? 0) - startX;
      const dy = (e.touches[0]?.clientY ?? 0) - startY;
      // The first few pixels say what the gesture is. Sideways (the filter
      // chips' row) or up is a scroll, and the pull leaves it alone to the
      // end: held back, it would end as a tap on whatever is under the finger.
      if (!decided) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) < SLOP) return;
        decided = true;
        if (Math.abs(dx) >= Math.abs(dy) || dy < 0) {
          active = false;
          return;
        }
      }
      if (dy <= 0 || root.scrollTop > 0) {
        if (distance) setPull((distance = 0));
        return;
      }
      // The page itself must not stretch under the indicator.
      if (e.cancelable) e.preventDefault();
      distance = Math.min(MAX, dy * DAMPING);
      setPull(distance);
      const now = distance >= TRIGGER;
      if (now && !armed) haptic('threshold');
      armed = now;
    };
    const onEnd = () => {
      if (!active) return;
      active = false;
      if (armed) live.current.refresh();
      armed = false;
      setPull((distance = 0));
    };

    // The move handler may hold the page back (preventDefault), so the WebView
    // has to wait for it before it scrolls. Only at the very top, where a pull
    // can begin: further down the list scrolls without asking the page first
    // (owner, 2026-12-29: scrolling with the finger felt off).
    let listening = false;
    const sync = () => {
      const atTop = root.scrollTop <= 0;
      if (atTop === listening) return;
      listening = atTop;
      if (atTop) root.addEventListener('touchmove', onMove, { passive: false });
      else root.removeEventListener('touchmove', onMove);
    };
    sync();
    root.addEventListener('scroll', sync, { passive: true });
    root.addEventListener('touchstart', onStart, { passive: true });
    root.addEventListener('touchend', onEnd);
    root.addEventListener('touchcancel', onEnd);
    return () => {
      root.removeEventListener('scroll', sync);
      root.removeEventListener('touchstart', onStart);
      root.removeEventListener('touchmove', onMove);
      root.removeEventListener('touchend', onEnd);
      root.removeEventListener('touchcancel', onEnd);
    };
  }, [scrollRef]);

  const y = refreshing ? REST : pull;
  const progress = Math.min(1, pull / TRIGGER);

  // iOS's: the activity indicator, turned by the finger, running once the refresh does.
  if (IS_IOS) {
    return (
      <>
        <span className="sr-only" role="status">{refreshing ? t.android.refresh.refreshing : ''}</span>
        <span
          aria-hidden="true"
          data-pull-indicator
          data-pulled={refreshing ? undefined : ''}
          className="pointer-events-none fixed left-1/2 z-30 text-ink-2"
          style={{
            top: 'calc(var(--barbar-h) + 4px)',
            transform: `translate(-50%, ${y * 0.5 - 12}px) rotate(${refreshing ? 0 : progress * 180}deg)`,
            opacity: refreshing ? 1 : progress,
            transition: pull > 0 ? 'none' : 'transform 0.3s cubic-bezier(0.2, 0, 0, 1), opacity 0.2s',
          }}
        >
          <IosSpinner size={30} className="block" />
        </span>
      </>
    );
  }

  return (
    <>
      <span className="sr-only" role="status">{refreshing ? t.android.refresh.refreshing : ''}</span>
      {/* Material 3 Expressive's pull to refresh: M3E's contained loading
          indicator, its shape turning with the pull and morphing from shape
          to shape once the refresh runs. */}
      <M3eLoadingIndicator
        aria-hidden="true"
        data-pull-indicator
        variant="contained"
        // A turn and a half over the pull; null once it refreshes, which starts the morph.
        pullProgress={refreshing ? null : progress * 1.5}
        className="pointer-events-none fixed left-1/2 z-30 rounded-full"
        style={{
          top: 'var(--barbar-h)',
          width: 48,
          height: 48,
          '--m3e-loading-indicator-container-size': '48px',
          '--m3e-loading-indicator-active-indicator-size': '38px',
          transform: `translate(-50%, ${y - 56}px) scale(${refreshing ? 1 : 0.6 + 0.4 * progress})`,
          opacity: y > 0 ? 1 : 0,
          transition: pull > 0 ? 'none' : 'transform 0.3s cubic-bezier(0.2, 0, 0, 1), opacity 0.2s',
        } as CSSProperties}
      />
    </>
  );
}
