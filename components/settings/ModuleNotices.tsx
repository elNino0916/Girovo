'use client';

// Mitteilungen: a module's newer version, under the app's own news and in
// the same quiet row (components/updates/UpdateNotices.tsx UpdateInboxCard).
// It leads to Einstellungen → Updates, where the version is installed;
// nothing is fetched from here.
//
// A part of Girovo that became a module installed on request (Steuerjahr)
// gets a row of its own on a device that had it: what it is handed, and
// "Installieren" right there. Girovo fetches it on that press and no sooner.

import { useState } from 'react';
import { useLocale, useT } from '@/lib/i18n/react';
import { useFints } from '../FintsProvider';
import { ModuleIcon } from '../modules/ModuleIcon';
import { useAccessWords } from '../modules/ModuleNeeded';
import { Button, cx } from '../ui';
import { dismissMoved, installModule, lookForModuleUpdates, movedNotes, openOffers, useModules } from './modules-store';

export function ModuleInboxCards() {
  const t = useT();
  const { locale } = useLocale();
  const { openSettings, setSettingsPage, setInboxOpen } = useFints();
  const modules = useModules();
  const { status } = modules;
  const words = t.settings.modulesPage;
  const accessOf = useAccessWords();
  // A look this card asked for: only then is its failing this card's to say.
  const [looked, setLooked] = useState(false);
  const moved = movedNotes(modules).map(({ id, listed }) => {
    const name = listed?.name[locale] || listed?.name.de || (words.names as Record<string, string>)[id] || id;
    const installing = modules.installing === id;
    const failed = modules.installFailed?.id === id ? modules.installFailed.reason : null;
    // No look has told of it yet: the first press only looks, so what the module is handed is read before it is installed.
    const none = !looked || listed || modules.looking ? null : modules.lookFailed ? words.needed.offline : null;
    return (
      <div key={`moved:${id}`} className="flex items-start gap-3">
        <span aria-hidden className={cx('mt-0.5 grid size-8 shrink-0 place-items-center', !listed?.icon && 'rounded-full bg-inset text-ink-2')}>
          <ModuleIcon svg={listed?.icon} size={32} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[14.5px] leading-snug font-semibold text-ink">{words.moved.title(name)}</p>
          <p className="mt-0.5 text-[13px] leading-snug text-ink-3">{words.moved.hint}</p>
          {listed && <p className="mt-0.5 text-[13px] leading-snug text-ink-3">{words.accessLine(accessOf(listed.data ?? []))}</p>}
          {(failed || none) && (
            <p role="alert" className="mt-1 text-[13px] leading-snug font-semibold text-red">
              {failed ? (failed === 'network' ? words.installFailed.network : failed === 'io' ? words.installFailed.io : words.installFailed.refusedModule) : none}
            </p>
          )}
          <div className="mt-1 -ml-3.5 flex flex-wrap gap-1">
            <Button
              variant="tertiary"
              size="xs"
              busy={installing || (!listed && modules.looking)}
              disabled={!!modules.installing || !!modules.busy || modules.looking}
              onClick={() => {
                if (listed) return void installModule(id, listed.version);
                setLooked(true);
                void lookForModuleUpdates();
              }}
            >
              {words.install}
            </Button>
            <Button variant="quiet" size="xs" disabled={installing} onClick={() => dismissMoved(id)}>{words.moved.hide}</Button>
          </div>
        </div>
      </div>
    );
  });
  const offered = openOffers(modules).map((offer) => {
    const module = status?.modules.find((m) => m.id === offer.id);
    const name = module?.name[locale] || module?.name.de || (words.names as Record<string, string>)[offer.id] || offer.id;
    return (
      <div key={offer.id} className="flex items-start gap-3">
        <span aria-hidden className={cx('mt-0.5 grid size-8 shrink-0 place-items-center', !module?.icon && 'rounded-full bg-inset text-ink-2')}>
          <ModuleIcon svg={module?.icon} size={32} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-[14.5px] leading-snug font-semibold text-ink">{words.inboxTitle(name, offer.version)}</p>
          <p className="mt-0.5 text-[13px] leading-snug text-ink-3">{module?.withdrawn ? words.inboxTaken[module.withdrawn] : words.inboxHint}</p>
          <Button
            variant="tertiary"
            size="xs"
            className="mt-1 -ml-3.5"
            onClick={() => {
              setInboxOpen(false);
              openSettings();
              setSettingsPage('updates');
            }}
          >
            {words.inboxOpen}
          </Button>
        </div>
      </div>
    );
  });
  return [...moved, ...offered];
}
