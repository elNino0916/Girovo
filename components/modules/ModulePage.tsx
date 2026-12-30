'use client';

// A module's own page, in a layer of Girovo's (docs/modules.md, "Pages").
//
// The layer, its title and its close button are Girovo's. What is under the
// title is a frame the module's page is drawn into (use-module-place.ts).

import { useRef } from 'react';
import type { ModuleInUse } from '@/types/electron-window';
import { useT } from '@/lib/i18n/react';
import { Alert, Button, Drawer, Spinner } from '../ui';
import { useModulePlace } from './use-module-place';

export function ModulePage({
  module, slot, major, title, onClose,
}: { module: ModuleInUse; slot: string; major: number; title: string; onClose: () => void }) {
  const t = useT();
  const words = t.settings.modulesPage.page;
  const holder = useRef<HTMLDivElement>(null);
  const { phase } = useModulePlace({ module, slot, major, title, holder, shape: 'fill', onEscape: onClose, onClose });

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
