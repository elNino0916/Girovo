'use client';

// Einstellungen → Module, the desktop app only (docs/modules.md): the core and
// the modules in use, each with its version and whether it still passes its
// check, and the way to look again. A module that does not pass can be taken
// from the installation again right here.
//
// While Girovo runs this page is the modules' place. Core's own window
// (src-tauri/src/console.rs) comes only when a start cannot go on, because
// then there is no page to draw this.

import { useLocale, useT } from '@/lib/i18n/react';
import type { ModuleInUse } from '@/types/electron-window';
import { AlertCircleIcon, CheckCircleIcon, CheckIcon, RefreshIcon } from '../icons';
import { Button } from '../ui';
import { useUpdates } from '../updates/store';
import { checkModules, passes, repairModules, useModules } from './modules-store';
import { SettingItem, SettingsGroup } from './rows';

const APP_VERSION = process.env.NEXT_PUBLIC_APP_VERSION || '';

const VERSION = 'tnum text-[14px] leading-5 text-ink-2';

export function ModulesPage() {
  const t = useT();
  const { locale } = useLocale();
  const { state: update } = useUpdates();
  const { status, unreadable, busy, repairFailed } = useModules();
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
            <Button variant="secondary" size="sm" iconLeft={<RefreshIcon size={16} />} busy={busy === 'check'} disabled={!!busy || !known} onClick={checkModules}>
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
          return (
            <SettingItem
              key={m.id}
              icon={good ? <CheckIcon /> : <AlertCircleIcon className="text-red" />}
              title={nameOf(m)}
              summary={good
                ? m.summary[locale] || m.summary.de
                : `${problemOf(m)}. ${busy === 'repair' ? words.repairing : repairFailed ? words.repairFailed : words.repairHint}`}
              alert={!good}
              trailing={good
                ? m.version && <span className={VERSION}>{m.version}</span>
                : (
                  <Button variant="secondary" size="sm" busy={busy === 'repair'} disabled={!!busy} onClick={() => void repairModules()}>
                    {repairFailed ? words.again : words.repair}
                  </Button>
                )}
            />
          );
        })}
      </SettingsGroup>
    </>
  );
}
