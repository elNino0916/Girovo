'use client';

// The top app bar: where you are, and whose session.
//
// Material's small top app bar on every platform: the page's name on the
// left (title large), the actions on the right — icons, each named by its
// tooltip and label, with the search as a pill on a wide window (Strg K).
// The app's own mark sits at the head of the navigation rail (BottomBar).
//
// The Übersicht has no title in it: its head is Material's search bar —
// "Umsätze suchen oder fragen", Girovo's AI mark where Nano can answer, Strg K
// where there is a keyboard, the holder's avatar at its end — and a press
// opens the search (components/CommandPalette.tsx). The phone's first
// (owner, 2026-10-23), every width's since the desktop followed it ("Suche
// oben", 2026-10-24); there the bar spans the Übersicht's column. The other
// pages keep their name, with the search as an icon (a phone) or a pill (a
// wide window) beside "Beträge ausblenden". The bell stands on those pages
// of a wide window; elsewhere the Mitteilungen are a row of the Sitzung
// panel, and the avatar carries their dot.
//
// In the desktop shell it is also the window's title bar: the whole band is a
// drag handle except for its controls, it is as tall as the caption buttons
// at its right end (--barbar-h, components/shell/CaptionButtons.tsx), and its
// right padding keeps the actions clear of them (the .bar-caption-safe rule, see ./edges). On a
// wide window its content lines up with the page's 1280px column, so the
// page title and the first section share one left edge; only the search
// bar stops dragging the window.

import { useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { hasOverview } from '@/lib/account-overview';
import { useT } from '@/lib/i18n/react';
import { IS_ANDROID } from '@/lib/platform';
import { useFints } from '../FintsProvider';
import { ThemeMenu } from '../ThemeToggle';
import { useCanAsk } from '../insights/ask-gate';
import { openAsk } from '../insights/ask-thread-store';
import { useContractNotices } from '../insights/contract-notices';
import { useSettingsPages } from '../settings/Settings';
import { useUnseenModules } from '../settings/modules-store';
import { unseenUpdate, useUpdates } from '../updates/store';
import { BackIcon, BellIcon, AiMarkIcon, SearchIcon } from '../icons';
import { Dot, IconButton, cx } from '../ui';
import { MASTHEAD_EDGES, SEARCH_EDGES, SPLIT_SEARCH_EDGES } from './edges';
import { useSplitOverview } from './useWide';
import { PAGE_TITLE_ID } from './ids';
import { PrivacyToggle } from './PrivacyToggle';
import { ProfileMenu } from './ProfileMenu';
import { usePhone } from './usePhone';

const DRAG = { WebkitAppRegion: 'drag' } as CSSProperties;
const NO_DRAG = { WebkitAppRegion: 'no-drag' } as CSSProperties;


/** The page's name, as Material's top app bar says where you are — or an account's, on its page. */
function PageTitle({ hidden = false, text }: { hidden?: boolean; text?: ReactNode }) {
  const { tab } = useFints();
  const t = useT();
  return (
    <h1 id={PAGE_TITLE_ID} tabIndex={-1} data-topbar-title className={cx('min-w-0 truncate outline-none', hidden && 'sr-only')}>
      {text ?? t.common.nav[tab]}
    </h1>
  );
}

/**
 * The phone's Übersicht opens on this: Material's search bar, 56dp and fully
 * round, light on the brand field (from 640px on the container-high tone). The
 * whole bar is the way into the search except the avatar at its end, which
 * is the Sitzung panel's.
 */
function SearchBar() {
  const { setPaletteOpen } = useFints();
  const t = useT();
  const canAsk = useCanAsk();
  const placeholder = canAsk ? t.shell.searchBar.ask : t.shell.searchBar.plain;
  return (
    // 56dp on a phone; in the desktop's title bar (60px, less when zoomed) 48 at most.
    <div
      data-search-bar
      className="flex h-14 min-w-0 flex-1 items-center rounded-full bg-[var(--search-bg,var(--md-surface-container-high))] pr-1 [--dot-ring:var(--search-bg,var(--md-surface-container-high))] sm:h-[max(32px,min(48px,calc(var(--barbar-h)_-_12px)))]"
      style={NO_DRAG}
    >
      <button
        type="button"
        aria-haspopup="dialog"
        aria-keyshortcuts={IS_ANDROID ? undefined : 'Control+K Meta+K'}
        onClick={() => setPaletteOpen(true)}
        className="flex h-full min-w-0 flex-1 items-center gap-3 rounded-l-full pl-4 text-left text-[16px] text-bar-ink-2 outline-offset-[-2px]"
      >
        <SearchIcon size={22} className="shrink-0 text-bar-ink" />
        <span className="min-w-0 flex-1 truncate">{placeholder}</span>
        {/* Where there is likely a keyboard: the way in without the mouse. */}
        {!IS_ANDROID && (
          <kbd
            aria-hidden
            className="mr-2 hidden h-[22px] shrink-0 items-center rounded-[5px] bg-[var(--md-surface-container-lowest)] px-1.5 font-sans text-[12px] leading-none font-medium text-bar-ink-2 sm:inline-flex"
          >
            {`${t.shell.ctrl} K`}
          </kbd>
        )}
      </button>
      {/* Girovo AI's mark in the phone's search bar is its way in: a button of its own, not part of the search. */}
      {canAsk && IS_ANDROID && (
        <IconButton tone="bar" size="md" aria-label={t.ask.thread.title} onClick={() => openAsk()}>
          <AiMarkIcon size={20} />
        </IconButton>
      )}
      <ProfileMenu />
    </div>
  );
}

export function Masthead() {
  const {
    unreadCount: bankUnread, inboxOpen, setInboxOpen, setPaletteOpen, singleKeyShortcuts,
    tab, leaveSettings, accountOpen, accounts, banks, activeAccount, accountLabel, closeAccount, ordersOpen, closeOrders,
    settingsPage, setSettingsPage,
  } = useFints();
  const t = useT();
  const phone = usePhone();
  // On a phone Einstellungen is a page under another, as Android's settings
  // screens are: the way back in front of its name, and none of the places'
  // actions behind it. From 640px it is the rail's fifth place.
  const subPage = tab === 'settings';
  // One of its pages (lib/settings-pages.ts): its name in the bar, and the way back to their list at every width.
  const settingsPages = useSettingsPages();
  const settingsOn = subPage ? settingsPages.find((p) => p.id === settingsPage) ?? null : null;
  // An account's page under every account (issue #19): on a phone its own top
  // bar — the way back, the account's name, the search and the eye; from
  // 640px the search bar stays and the way back heads the balance (AccountHero).
  const accountPage = tab === 'overview' && accountOpen && !!activeAccount && hasOverview(accounts, banks);
  const phoneAccount = phone && accountPage;
  // The bank's orders, a level below Zahlungen (6.0): the way back at every width — the rail has no other.
  const ordersPage = tab === 'contracts' && ordersOpen;
  // The Übersicht: the search bar in place of the title and actions — over
  // the wider column when every account stands beside the open one.
  const searchHead = tab === 'overview' && !phoneAccount;
  const split = useSplitOverview();
  // A newer version of the app (desktop only) waits in Mitteilungen too. The
  // number counts the bank's messages only; the app's own news is marked by
  // the dot alone, so it never reads as one more message from the bank.
  const updateSnapshot = useUpdates();
  const appUnseen = unseenUpdate(updateSnapshot);
  // A module's newer version (components/settings/modules-store.ts) marks the bell the same way.
  const moduleUnseen = useUnseenModules();
  const updateUnseen = appUnseen || moduleUnseen;
  // So does what a contract's price or notice period has to say (lib/contract-watch.ts) — a dot as well.
  const contractUnseen = useContractNotices().unseen.length > 0;
  const inboxName = [
    t.common.nav.messages,
    bankUnread > 0 ? t.shell.unread(bankUnread) : '',
    appUnseen ? t.shell.masthead.newAppVersion : '',
    moduleUnseen ? t.shell.masthead.newModuleVersion : '',
    contractUnseen ? t.shell.masthead.newContractNews : '',
  ].filter(Boolean).join(', ');
  // Opening the drawer marks everything read. Were the count badge to go out
  // at that moment, the items left of it would jump sideways behind the
  // scrim; so the bell keeps showing what it showed when it was pressed, and
  // settles once the drawer has closed.
  const [shown, setShown] = useState({ unread: bankUnread, update: updateUnseen, contract: contractUnseen });
  if (!inboxOpen && (shown.unread !== bankUnread || shown.update !== updateUnseen || shown.contract !== contractUnseen)) {
    setShown({ unread: bankUnread, update: updateUnseen, contract: contractUnseen });
  }
  const shownUnread = shown.unread;

  return (
    <div
      data-topbar
      className={cx('on-bar relative z-40 shrink-0 bg-bar text-bar-ink', searchHead ? (split ? SPLIT_SEARCH_EDGES : SEARCH_EDGES) : MASTHEAD_EDGES)}
      style={{ height: 'var(--barbar-h)', ...DRAG }}
    >
      {/* The page's first stop for a keyboard. It lives in here, not before
          the masthead: the desktop shell applies app-region rectangles in
          page order, later ones winning, so a no-drag link placed before
          this drag band would still drag the window when clicked. As its
          first child it comes after the band and wins. */}
      <a
        href="#main"
        onClick={(e) => {
          e.preventDefault();
          document.getElementById(PAGE_TITLE_ID)?.focus();
        }}
        // not-sr-only also zeroes the padding; the pill gets it back.
        className="sr-only z-200 rounded-full bg-accent font-semibold text-accent-ink focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:px-4! focus:py-2!"
        style={NO_DRAG}
      >
        {t.shell.masthead.skip}
      </a>

      {searchHead ? (
        <div className="flex h-full min-w-0 items-center">
          <PageTitle hidden />
          <SearchBar />
        </div>
      ) : (
      <div className="@container/mast flex h-full min-w-0 items-center gap-2 sm:gap-3">
        {(subPage || phoneAccount || ordersPage) && (
          <IconButton
            tone="bar"
            size="md"
            aria-label={subPage ? t.common.back : ordersPage ? t.common.nav.contracts : t.insights.accounts.back}
            onClick={settingsOn ? () => setSettingsPage(null) : subPage ? leaveSettings : ordersPage ? closeOrders : closeAccount}
            // Material's navigation icon: its glyph, not its state layer, on the bar's edge.
            className={cx('-ml-2', !ordersPage && !settingsOn && 'sm:hidden')}
            style={NO_DRAG}
          >
            <BackIcon size={22} />
          </IconButton>
        )}
        <PageTitle
          text={settingsOn ? settingsOn.brand ?? settingsOn.title : phoneAccount && activeAccount ? accountLabel(activeAccount) : ordersPage ? t.orders.page.title : undefined}
        />

        <div className="min-w-2 flex-1" />

        <div data-bar-actions className={cx('flex shrink-0 items-center gap-1', subPage && 'max-sm:hidden')} style={NO_DRAG}>
          {/* Search: a pill, as Material's search bar sits in a wide top app
              bar — on a phone it is "Mehr" in the navigation bar. Android has
              no Darstellung either: the phone's light and dark. */}
          {!IS_ANDROID && <button
            type="button"
            className={cx(
              'mr-1 inline-flex h-10 items-center gap-2.5 rounded-full bg-[var(--md-surface-container-high)] pr-2.5 pl-3.5 text-[14px] text-bar-ink-2',
              'transition-colors duration-150 hover:bg-[var(--md-surface-container-highest)] hover:text-bar-ink max-sm:hidden',
              '@max-[719.98px]/mast:size-10 @max-[719.98px]/mast:justify-center @max-[719.98px]/mast:px-0',
            )}
            aria-label={t.common.search}
            aria-keyshortcuts="Control+K Meta+K"
            title={`${t.common.search} (${t.shell.ctrl}+K)`}
            onClick={() => setPaletteOpen(true)}
          >
            <SearchIcon size={18} />
            <span className="w-[clamp(6rem,14vw,12rem)] text-left @max-[719.98px]/mast:hidden">{t.common.search}</span>
            <kbd
              aria-hidden
              className="inline-flex h-[22px] items-center rounded-[5px] bg-[var(--md-surface-container-lowest)] px-1.5 font-sans text-[12.5px] leading-none font-medium text-bar-ink-2 @max-[899.98px]/mast:hidden"
            >
              {`${t.shell.ctrl} K`}
            </kbd>
          </button>}

          {/* A phone's search, on the pages whose head is their name. */}
          {phone && (
            <IconButton tone="bar" size="md" aria-label={t.common.search} aria-haspopup="dialog" onClick={() => setPaletteOpen(true)}>
              <SearchIcon size={22} />
            </IconButton>
          )}

          {/* The actions: M3E's standard icon buttons, 40px round. On a phone
              the Mitteilungen are the Sitzung panel's (ProfileMenu). */}
          {!phone && <IconButton
            tone="bar"
            size="md"
            aria-label={inboxName}
            aria-haspopup="dialog"
            data-inbox-trigger
            onClick={() => setInboxOpen(true)}
          >
            <span className="relative inline-flex">
              <BellIcon />
              {/* The dot is the narrow-window form of the count (where the
                  badge shows, it would say the same thing twice) — and, at
                  every width, the mark of a new app version. */}
              {(shownUnread > 0 || shown.update || shown.contract) && <Dot className="absolute top-0.5 -right-0.5 ring-2 ring-bar" />}
            </span>
          </IconButton>}

          <PrivacyToggle bar shortcut={singleKeyShortcuts} />

          {!IS_ANDROID && <ThemeMenu variant="icon" className="max-sm:hidden" />}

          {/* Abmelden lives in the Sitzung panel behind this chip, with the
              session it ends — the bar stays a row of places to go. An
              account's page on a phone leaves it to every account's search bar. */}
          {!phoneAccount && <ProfileMenu />}
        </div>
      </div>
      )}
    </div>
  );
}
