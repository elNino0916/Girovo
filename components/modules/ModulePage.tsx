'use client';

// A module's own page, in a layer of Girovo's (docs/modules.md, "Pages").
//
// The layer, its title and its close button are Girovo's. What is under the
// title is a frame the module's page is drawn into: the module describes the
// page from its worker, Girovo's own script draws it (lib/kernel/page.ts),
// and what the user does there goes back to the module as events.
//
// The module is kept running while its page is open and is told when the
// page closes, when Girovo's look changes, and when the data it may have
// asked for changed (a bank load ended, a category was renamed).

import { useEffect, useRef, useState } from 'react';
import type { ModuleInUse } from '@/types/electron-window';
import type { Look } from '@/lib/contracts/host';
import { useLocale, useT } from '@/lib/i18n/react';
import { ContractFailure, type Remote } from '@/lib/kernel/host';
import { holdModule, openContract } from '@/lib/kernel/modules';
import { PageFrame } from '@/lib/kernel/page';
import { pageFonts, pageLook } from '@/lib/kernel/page-look';
import { pagePressed, registerPage } from '@/lib/kernel/pages';
import { subscribeTheme } from '@/lib/theme';
import { useFints } from '../FintsProvider';
import { useModules } from '../settings/modules-store';
import { Alert, Button, Drawer, Spinner } from '../ui';

const LOCALES: Record<string, string> = { de: 'de-DE', en: 'en-GB' };

export function ModulePage({
  module, slot, major, title, onClose,
}: { module: ModuleInUse; slot: string; major: number; title: string; onClose: () => void }) {
  const t = useT();
  const words = t.settings.modulesPage.page;
  const { locale } = useLocale();
  const { status } = useModules();
  const { privacy, txByAccount, statementInfo, categoryOf, noteOf, receiptsOf, accountLabel } = useFints();
  const holder = useRef<HTMLDivElement>(null);
  const [phase, setPhase] = useState<'starting' | 'up' | 'failed' | 'stopped'>('starting');
  const live = useRef<{ frame: PageFrame; remote: Remote | null } | null>(null);
  // The newest of what an effect that runs once reads.
  const now = useRef({ status, onClose, locale, privacy });
  now.current = { status, onClose, locale, privacy };

  const lookOf = (): Look => ({
    theme: document.documentElement.dataset.theme === 'dark' ? 'dark' : 'light',
    lang: now.current.locale,
    locale: LOCALES[now.current.locale] ?? 'de-DE',
    veiled: now.current.privacy,
  });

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
    const frame = new PageFrame(title, {
      event: (event, n, press) => {
        // A press or a pick of the user's: what the module then asks Girovo to show stands on it (lib/kernel/pages.ts).
        if (press) pagePressed(id);
        // Once the module has answered, a field takes what the module last said of it (lib/kernel/page-draw.ts settle).
        const answered = () => state.frame.settled(n);
        if (!state.remote) answered();
        else void state.remote.call('event', event).catch(failed).finally(answered);
      },
      escape: () => now.current.onClose(),
      drawn: () => !gone && setPhase((was) => (was === 'starting' ? 'up' : was)),
      failed: () => !gone && setPhase((was) => (was === 'up' || was === 'stopped' ? 'stopped' : 'failed')),
    });
    const state: { frame: PageFrame; remote: Remote | null } = { frame, remote: null };
    live.current = state;
    frame.element.className = 'block size-full border-0';
    at.append(frame.element);
    frame.look(pageLook(now.current.locale, now.current.privacy));
    void pageFonts().then((fonts) => !gone && fonts.length > 0 && frame.look(pageLook(now.current.locale, now.current.privacy), fonts));
    const unregister = registerPage(id, { draw: (drawing) => frame.draw(drawing), close: () => now.current.onClose() });
    openContract(now.current.status, slot, major, id).then((remote) => {
      if (gone) return;
      state.remote = remote;
      release = holdModule(id);
      return remote.call('open', { look: lookOf() });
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

  // The data: told once things have settled, never once per booking. A module that is handed none is not told when it changes.
  const settled = useRef(false);
  const handed = (module.data ?? []).length > 0;
  useEffect(() => {
    if (!settled.current) {
      settled.current = true;
      return;
    }
    if (!handed) return;
    const timer = setTimeout(() => void live.current?.remote?.call('changed', { what: 'data' }).catch(() => {}), 200);
    return () => clearTimeout(timer);
  }, [txByAccount, statementInfo, categoryOf, noteOf, receiptsOf, accountLabel, handed]);

  return (
    <Drawer
      open
      onClose={onClose}
      width="lg"
      bodyClassName="relative"
      // The title row is Girovo's and says whose page is under it. Girovo itself asks for a PIN or a TAN only in dialogs of its own.
      title={<>{title}<span className="ml-2 rounded-full bg-inset px-2 py-0.5 align-middle text-[12px] leading-[18px] font-medium text-ink-2">{words.kind}</span></>}
    >
      <div ref={holder} className="absolute inset-0" style={{ visibility: phase === 'up' ? 'visible' : 'hidden' }} />
      {phase === 'starting' && (
        <div role="status" aria-label={words.opening} className="absolute inset-0 grid place-items-center text-ink-3">
          <Spinner size={24} />
        </div>
      )}
      {(phase === 'failed' || phase === 'stopped') && (
        <div className="px-4 py-5 sm:px-6">
          <Alert tone="error" className="" action={<Button variant="secondary" size="sm" onClick={onClose}>{t.common.close}</Button>}>
            {phase === 'stopped' ? words.stopped : words.failed}
          </Alert>
        </div>
      )}
    </Drawer>
  );
}
