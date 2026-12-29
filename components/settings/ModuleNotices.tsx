'use client';

// Mitteilungen: a module's newer version, under the app's own news and in
// the same quiet row (components/updates/UpdateNotices.tsx UpdateInboxCard).
// It leads to Einstellungen → Updates, where the version is installed;
// nothing is fetched from here.

import { useLocale, useT } from '@/lib/i18n/react';
import { useFints } from '../FintsProvider';
import { ModuleIcon } from '../modules/ModuleIcon';
import { Button, cx } from '../ui';
import { openOffers, useModules } from './modules-store';

export function ModuleInboxCards() {
  const t = useT();
  const { locale } = useLocale();
  const { openSettings, setSettingsPage, setInboxOpen } = useFints();
  const modules = useModules();
  const { status } = modules;
  const words = t.settings.modulesPage;
  return openOffers(modules).map((offer) => {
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
}
