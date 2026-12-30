'use client';

// A module's place drawn in line: a tile or a view on Girovo's own page
// (docs/modules.md, "Pages"). The frame has no ground of its own and is as
// tall as what the module drew; a module that draws nothing takes no room.
//
// Nothing around it says "module": the place reads as part of the page, and
// Einstellungen → Updates names whose it is. What asks for a PIN or a TAN is
// never drawn here, only in dialogs of Girovo's own.

import { useEffect, useRef, useState } from 'react';
import type { ModuleInUse } from '@/types/electron-window';
import type { AnalysisView } from '@/lib/contracts/host';
import { useLocale, useT } from '@/lib/i18n/react';
import { openContract, pagesFor } from '@/lib/kernel/modules';
import { line } from '@/lib/module-data';
import { useFints } from '../FintsProvider';
import { ChevronIcon, Icon } from '../icons';
import { useModules } from '../settings/modules-store';
import { Alert, cx } from '../ui';
import { useLook, useModulePlace } from './use-module-place';

/** The room at a drawing's sides that the frame reaches out into: a row's hover and a focus ring go there. */
const INSET = 20;

export function useModuleName() {
  const t = useT();
  const { locale } = useLocale();
  const names = t.settings.modulesPage.names as Record<string, string>;
  return (m: Pick<ModuleInUse, 'id' | 'name'>) => m.name[locale] || m.name.de || names[m.id] || m.id;
}

export function ModuleSurface({
  module, slot, major, title, view, className,
}: { module: ModuleInUse; slot: string; major: number; title: string; view?: AnalysisView; className?: string }) {
  const t = useT();
  const words = t.settings.modulesPage.page;
  const holder = useRef<HTMLDivElement>(null);
  const { phase, height } = useModulePlace({ module, slot, major, title, holder, shape: 'auto', inset: INSET, view });
  const broken = phase === 'failed' || phase === 'stopped';
  const shown = phase === 'up' && height > 0;
  return (
    <>
      {/* Out of the page's flow while there is nothing to see: no gap is kept for it. It stays laid out, so the frame can say how tall it wants to be. */}
      <div
        ref={holder}
        data-module-surface={module.id}
        data-module-phase={phase}
        aria-hidden={shown ? undefined : true}
        className={cx('min-w-0', shown ? className : 'invisible absolute h-0 w-full overflow-hidden')}
      />
      {broken && (
        <Alert tone="error" className={className ?? ''} title={title}>
          {phase === 'stopped' ? words.stopped : words.failed}
        </Alert>
      )}
    </>
  );
}

/** Every module in use that fills this place, each drawn in line. */
export function ModuleSurfaces({ slot, major, view, className }: { slot: string; major: number; view?: AnalysisView; className?: string }) {
  const { status } = useModules();
  const nameOf = useModuleName();
  return (
    <>
      {pagesFor(status, slot, major).map((m) => (
        <ModuleSurface key={`${m.id}@${m.version}`} module={m} slot={slot} major={major} title={nameOf(m)} view={view} className={className} />
      ))}
    </>
  );
}

/**
 * The row that leads to a module's view (lib/contracts/host.ts
 * "page.payments"): the module's name, and one line and a glyph the module
 * may give for it. The row is Girovo's; the line is the module's word.
 */
export function ModuleEntry({ module, slot, major, title, onOpen }: { module: ModuleInUse; slot: string; major: number; title: string; onOpen: () => void }) {
  const { status } = useModules();
  const { locale } = useLocale();
  const { privacy, txByAccount, statementInfo, vault } = useFints();
  const lookOf = useLook();
  const [said, setSaid] = useState<{ text: string; icon: string }>({ text: '', icon: '' });
  const now = useRef(status);
  now.current = status;
  const { id, version } = module;
  useEffect(() => {
    let gone = false;
    // Once things have settled: a load brings its bookings one account after the other.
    const timer = setTimeout(() => {
      openContract(now.current, slot, major, id)
        .then((remote) => remote.call('line', { look: lookOf() }))
        .then((answer) => {
          if (gone) return;
          const got = answer && typeof answer === 'object' ? answer as { text?: unknown; icon?: unknown } : {};
          setSaid({
            text: line(got.text, 120),
            icon: typeof got.icon === 'string' && /^[a-z0-9_]{1,40}$/.test(got.icon) ? got.icon : '',
          });
        })
        // A module that has no line to give, or is not there: the row stands without one.
        .catch(() => {});
    }, 150);
    return () => {
      gone = true;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, version, slot, major, locale, privacy, txByAccount, statementInfo, vault]);
  return (
    <section className="panel" aria-label={title}>
      <button
        type="button"
        data-module-entry={id}
        onClick={onOpen}
        className="row-focus flex min-h-16 w-full items-center gap-4 px-4 py-2.5 text-left transition-colors duration-150 hover:bg-[color-mix(in_srgb,var(--ink)_6%,transparent)] sm:px-5"
      >
        <span aria-hidden className="grid size-10 shrink-0 place-items-center rounded-full bg-inset text-ink-2">
          <Icon ms={said.icon || 'extension'} size={20}>{null}</Icon>
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[16px] leading-[22px] font-medium text-ink">{title}</span>
          {said.text && <span className="block truncate text-[14px] leading-5 text-ink-2">{said.text}</span>}
        </span>
        <ChevronIcon dir="right" size={24} className="shrink-0 text-ink-2" />
      </button>
    </section>
  );
}
