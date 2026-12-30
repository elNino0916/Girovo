'use client';

// One place of a module's, put up and kept told (docs/modules.md, "Pages").
//
// The place is a frame the module's drawing goes into: the module describes
// it from its worker, Girovo's own script draws it (lib/kernel/page.ts), and
// what the user does there goes back to the module as events. The frame
// either fills a layer of Girovo's (shape "fill") or stands on Girovo's own
// page, as tall as what is drawn (shape "auto").
//
// The module is kept running while its place is up and is told when it
// closes, when Girovo's look changes, when the Analyse turns to another
// month, and when the data it may have asked for changed.

import { useEffect, useRef, useState, type RefObject } from 'react';
import type { ModuleInUse } from '@/types/electron-window';
import type { AnalysisView, Look, PageEvent } from '@/lib/contracts/host';
import { useLocale } from '@/lib/i18n/react';
import { ContractFailure, type Remote } from '@/lib/kernel/host';
import { holdModule, openContract } from '@/lib/kernel/modules';
import { PageFrame } from '@/lib/kernel/page';
import { pageFonts, pageLook } from '@/lib/kernel/page-look';
import type { PageShape } from '@/lib/kernel/page-protocol';
import { pagePressed, registerPage, type OpenPage } from '@/lib/kernel/pages';
import { subscribeTheme } from '@/lib/theme';
import { useFints } from '../FintsProvider';
import { useModules } from '../settings/modules-store';

const LOCALES: Record<string, string> = { de: 'de-DE', en: 'en-GB' };

export type PlacePhase = 'starting' | 'up' | 'failed' | 'stopped';

/** Girovo's look as a module is told of it. */
export function useLook(): () => Look {
  const { locale } = useLocale();
  const { privacy } = useFints();
  const now = useRef({ locale, privacy });
  now.current = { locale, privacy };
  return useRef((): Look => ({
    theme: document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
    lang: now.current.locale,
    locale: LOCALES[now.current.locale] ?? 'de-DE',
    veiled: now.current.privacy,
  })).current;
}

export function useModulePlace({
  module, slot, major, title, holder, shape, inset, view, onEscape, onClose,
}: {
  module: ModuleInUse;
  slot: string;
  major: number;
  /** The frame's name for a screen reader. */
  title: string;
  holder: RefObject<HTMLDivElement | null>;
  shape: PageShape;
  inset?: number;
  /** What the Analyse shows (tile.analysis). */
  view?: AnalysisView;
  /** Escape pressed in the frame. Left out, the module is told of it. */
  onEscape?: () => void;
  /** The module closes its own page. Left out, it cannot. */
  onClose?: () => void;
}): { phase: PlacePhase; height: number } {
  const { locale } = useLocale();
  const { status } = useModules();
  const {
    privacy, txByAccount, statementInfo, categoryOf, noteOf, receiptsOf, accountLabel, vault, balances, pendingCache, bankOrders, activeAccount,
  } = useFints();
  const lookOf = useLook();
  const [phase, setPhase] = useState<PlacePhase>('starting');
  const [height, setHeight] = useState(0);
  const live = useRef<{ frame: PageFrame; remote: Remote | null } | null>(null);
  // The newest of what an effect that runs once reads.
  const now = useRef({ status, onClose, onEscape, locale, privacy, view });
  now.current = { status, onClose, onEscape, locale, privacy, view };

  const { id } = module;
  useEffect(() => {
    const at = holder.current;
    if (!at) return;
    let gone = false;
    let release = () => {};
    const failed = (err: unknown) => {
      // A refusal of the module's own is its to show; one of the kernel's means the module is not there.
      if (gone || (err instanceof ContractFailure && !err.code.startsWith('kernel.'))) return;
      // A page that was up and is gone is said so: it did open.
      setPhase((was) => (was === 'up' || was === 'stopped' ? 'stopped' : 'failed'));
    };
    const send = (event: PageEvent, n: number | null) => {
      // Once the module has answered, a field takes what the module last said of it (lib/kernel/page-draw.ts settle).
      const answered = () => { if (n !== null) state.frame.settled(n); };
      if (!state.remote) answered();
      else void state.remote.call('event', event).catch(failed).finally(answered);
    };
    const frame = new PageFrame(title, {
      event: (event, n, press) => {
        // A press or a pick of the user's: what the module then asks Girovo for stands on it (lib/kernel/pages.ts).
        if (press) pagePressed(id, Date.now(), page);
        send(event, n);
      },
      escape: () => {
        if (now.current.onEscape) now.current.onEscape();
        // A place in line has no layer of Girovo's to close: the module hears of it (a menu it has open).
        else send({ key: '', type: 'escape' }, null);
      },
      drawn: () => !gone && setPhase((was) => (was === 'starting' ? 'up' : was)),
      size: (h) => {
        if (gone) return;
        frame.element.style.height = `${h}px`;
        setHeight(h);
      },
      failed: () => !gone && setPhase((was) => (was === 'up' || was === 'stopped' ? 'stopped' : 'failed')),
    }, { shape, inset });
    const state: { frame: PageFrame; remote: Remote | null } = { frame, remote: null };
    live.current = state;
    if (shape === 'auto') {
      // As wide as its place and the room at its sides (lib/kernel/page-kit.ts --g-inset), as tall as it says.
      const side = inset ?? 20;
      frame.element.className = 'block border-0';
      frame.element.style.width = `calc(100% + ${2 * side}px)`;
      frame.element.style.marginInline = `-${side}px`;
      frame.element.style.height = '0px';
    } else {
      frame.element.className = 'block size-full border-0';
    }
    at.append(frame.element);
    frame.look(pageLook(now.current.locale, now.current.privacy));
    void pageFonts().then((fonts) => !gone && fonts.length > 0 && frame.look(pageLook(now.current.locale, now.current.privacy), fonts));
    const page: OpenPage = {
      slot,
      draw: (drawing) => frame.draw(drawing),
      close: () => now.current.onClose?.(),
      call: (method, input) => (state.remote ? state.remote.call(method, input) : Promise.reject(new Error('the module is not there yet'))),
    };
    const unregister = registerPage(id, page);
    openContract(now.current.status, slot, major, id).then((remote) => {
      if (gone) return;
      state.remote = remote;
      release = holdModule(id);
      return remote.call('open', { look: lookOf(), ...(now.current.view ? { view: now.current.view } : {}) });
    }).catch((err) => {
      if (gone) return;
      // A page that did not open says so, whatever the module's reason: nothing else would end the wait.
      setPhase((was) => (was === 'starting' ? 'failed' : was));
      failed(err);
    });
    return () => {
      gone = true;
      unregister();
      void state.remote?.call('close', {}).catch(() => {});
      release();
      frame.remove();
      if (live.current === state) live.current = null;
    };
    // Put up once per module: what changes later is told below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, slot, major]);

  // The look: theme and colour (a change of either is told by the theme), language, hidden amounts.
  const first = useRef(true);
  useEffect(() => {
    const tell = () => {
      const state = live.current;
      if (!state) return;
      state.frame.look(pageLook(now.current.locale, now.current.privacy));
      void state.remote?.call('changed', { what: 'look', look: lookOf() }).catch(() => {});
    };
    if (!first.current) tell();
    first.current = false;
    return subscribeTheme(tell);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locale, privacy]);

  // The Analyse's view: told when it turns to another month or other accounts.
  const viewKey = view ? `${view.month}|${view.newest}|${view.scope}` : '';
  const viewed = useRef(viewKey);
  useEffect(() => {
    if (viewed.current === viewKey) return;
    viewed.current = viewKey;
    if (now.current.view) void live.current?.remote?.call('changed', { what: 'view', view: now.current.view }).catch(() => {});
  }, [viewKey]);

  // The data: told once things have settled, never once per booking. A module that is handed none is not told when it changes.
  const settled = useRef(false);
  const handed = (module.data ?? []).length > 0;
  const kept = [vault?.budgets, vault?.contractNames, vault?.contractReminders, vault?.manualContracts, vault?.dismissedRecurring];
  useEffect(() => {
    if (!settled.current) {
      settled.current = true;
      return;
    }
    if (!handed) return;
    const timer = setTimeout(() => void live.current?.remote?.call('changed', { what: 'data' }).catch(() => {}), 200);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [txByAccount, statementInfo, categoryOf, noteOf, receiptsOf, accountLabel, balances, pendingCache, bankOrders, activeAccount, handed, ...kept]);

  return { phase, height };
}
