'use client';

// The tiles of the modules that fill a place in the Analyse with a page of
// their own (lib/contracts/host.ts "page.analysis"): one per module in use,
// with its name, what it is, and the way into its page. A module that is
// not installed has no tile.

import { useState } from 'react';
import { PAGE_ANALYSIS, PAGE_ANALYSIS_MAJOR } from '@/lib/contracts/host';
import { useLocale, useT } from '@/lib/i18n/react';
import { pagesFor } from '@/lib/kernel/modules';
import { InsightTile } from '../insights/shared';
import { useModules } from '../settings/modules-store';
import { Button } from '../ui';
import { ModulePage } from './ModulePage';

export function AnalysisModuleTiles() {
  const t = useT();
  const { locale } = useLocale();
  const { status } = useModules();
  const [open, setOpen] = useState<string | null>(null);
  const pages = pagesFor(status, PAGE_ANALYSIS, PAGE_ANALYSIS_MAJOR);
  const names = t.settings.modulesPage.names as Record<string, string>;
  const nameOf = (m: (typeof pages)[number]) => m.name[locale] || m.name.de || names[m.id] || m.id;
  const opened = pages.find((m) => m.id === open);
  return (
    <>
      {pages.map((m) => (
        <InsightTile
          key={m.id}
          title={nameOf(m)}
          actions={<Button variant="secondary" size="sm" aria-haspopup="dialog" aria-label={t.settings.modulesPage.page.openNamed(nameOf(m))} data-module-page={m.id} onClick={() => setOpen(m.id)}>{t.settings.modulesPage.page.open}</Button>}
        >
          <p className="px-4 pb-4 text-[14px] leading-snug text-ink-2 sm:px-5 sm:pb-5">{m.summary[locale] || m.summary.de}</p>
        </InsightTile>
      ))}
      {opened && <ModulePage key={`${opened.id}@${opened.version}`} module={opened} slot={PAGE_ANALYSIS} major={PAGE_ANALYSIS_MAJOR} title={nameOf(opened)} onClose={() => setOpen(null)} />}
    </>
  );
}
