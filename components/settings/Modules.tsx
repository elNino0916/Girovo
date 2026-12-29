'use client';

// Einstellungen → Module, the desktop app only (docs/modules.md): the core and
// the modules in use, each with its version and whether it still passes its
// check, and the way to look again. A module that does not pass can be taken
// from the installation again right here, and a newer version its channel
// offers is installed here: nothing of it is fetched before the press.
//
// While Girovo runs this page is the modules' place. Core's own window
// (src-tauri/src/console.rs) comes only when a start cannot go on, because
// then there is no page to draw this.

import { useLocale, useT } from '@/lib/i18n/react';
import type { ModuleInUse } from '@/types/electron-window';
import { AlertCircleIcon, CheckCircleIcon, CheckIcon, RefreshIcon } from '../icons';
import { Button } from '../ui';
import { useUpdates } from '../updates/store';
import { checkModules, installModule, passes, repairModules, useModules } from './modules-store';
import { SettingItem, SettingsGroup } from './rows';

const APP_VERSION = process.env.NEXT_PUBLIC_APP_VERSION || '';

const VERSION = 'tnum text-[14px] leading-5 text-ink-2';

export function ModulesPage() {
  const t = useT();
  const { locale } = useLocale();
  const { state: update } = useUpdates();
  const { status, unreadable, busy, repairFailed, offers, installing, installFailed, installed } = useModules();
  const words = t.settings.modulesPage;
  const version = update?.current || APP_VERSION;
  const ok = !!status && passes(status);
  const known = !!status || unreadable;

  const nameOf = (m: ModuleInUse) => m.name[locale] || m.name.de || (words.names as Record<string, string>)[m.id] || m.id;
  const problemOf = (m: ModuleInUse) => (words.problems as Record<string, string>)[m.problem ?? 'missing'] ?? words.problems.content;

  return (
    <>
      <SettingsGroup>
        <SettingItem
          icon={!known || ok ? <CheckCircleIcon className={ok ? 'text-green' : undefined} /> : <AlertCircleIcon className="text-red" />}
          title={<span role="status">{!known ? words.asking : unreadable ? words.unreadable : ok ? words.ok : words.bad}</span>}
          // A module that does not pass says in its own row what helps.
          summary={unreadable ? words.unreadableHint : !known || ok ? words.hint : undefined}
          alert={known && !ok}
          trailing={(
            <Button variant="secondary" size="sm" iconLeft={<RefreshIcon size={16} />} busy={busy === 'check'} disabled={!!busy || !!installing || !known} onClick={checkModules}>
              {words.check}
            </Button>
          )}
        />
      </SettingsGroup>

      <SettingsGroup title={words.inUse}>
        {/* The core is the program itself: its version is the app's. */}
        <SettingItem
          icon={<CheckIcon />}
          title={words.core}
          summary={words.coreHint}
          trailing={version ? <span className={VERSION}>{version}</span> : undefined}
        />
        {status?.modules.map((m) => {
          const good = m.state === 'ok';
          // A newer version is offered only for a module that passes: a broken one is repaired first.
          const offer = good ? offers.find((o) => o.id === m.id) : undefined;
          const failed = offer && installFailed?.id === m.id ? installFailed.reason : null;
          return (
            <SettingItem
              key={m.id}
              icon={good ? <CheckIcon /> : <AlertCircleIcon className="text-red" />}
              title={nameOf(m)}
              summary={!good
                ? `${problemOf(m)}. ${busy === 'repair' ? words.repairing : repairFailed ? words.repairFailed : words.repairHint}`
                : !offer
                  // A version installed just now is used from the next start.
                  ? installed.includes(m.id) ? words.afterRestart : m.summary[locale] || m.summary.de
                  : installing === m.id
                    ? words.installing
                    : failed
                      ? failed === 'network' ? words.installFailed.network : failed === 'io' ? words.installFailed.io : words.installFailed.refused
                      : words.updateTo(offer.version)}
              alert={!good}
              trailing={!good
                ? (
                  <Button variant="secondary" size="sm" busy={busy === 'repair'} disabled={!!busy || !!installing} onClick={() => void repairModules()}>
                    {repairFailed ? words.again : words.repair}
                  </Button>
                )
                : (
                  <span className="flex items-center gap-3">
                    {m.version && <span className={offer ? `${VERSION} max-sm:hidden` : VERSION}>{m.version}</span>}
                    {offer && (
                      <Button variant="secondary" size="sm" busy={installing === m.id} disabled={!!installing || !!busy} onClick={() => void installModule(m.id, offer.version)}>
                        {failed ? words.again : words.install}
                      </Button>
                    )}
                  </span>
                )}
            />
          );
        })}
      </SettingsGroup>
    </>
  );
}
