'use client';

// Under the transfer's drop on the desktop, when a PDF or a photo was given
// and no module in use reads documents: what is missing, and the button that
// installs it. Girovo fetches the module only on that button (owner,
// 2026-12-29: on request). When it comes into use while this line stands,
// the file is read. A line that comes back later, with the module there by
// then, reads nothing by itself: the form may hold what the user typed since.

import { useEffect, useRef, useState } from 'react';
import { DOCUMENTS_READ, DOCUMENTS_READ_MAJOR } from '@/lib/contracts/documents-read';
import { fmtBytes } from '@/lib/format';
import { useLocale, useT } from '@/lib/i18n/react';
import { availableFor, providerOf } from '@/lib/kernel/modules';
import { installProvider, useModules } from '../settings/modules-store';
import { Button, cx } from '../ui';

export function ModuleNeeded({ onInstalled }: { onInstalled: () => void }) {
  const words = useT().transfer.giro.module;
  const { locale } = useLocale();
  const modules = useModules();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<'offline' | 'unavailable' | 'failed' | null>(null);
  const ready = !!providerOf(modules.status, DOCUMENTS_READ, DOCUMENTS_READ_MAJOR);
  const done = useRef(onInstalled);
  done.current = onInstalled;
  // Whether the module was missing while this line stood.
  const [missed, setMissed] = useState(!ready);
  useEffect(() => {
    if (!ready) setMissed(true);
    // In use now, installed here or on Einstellungen → Updates: the file is read.
    else if (missed) done.current();
  }, [ready, missed]);
  if (ready) return null;

  const offer = availableFor(modules.available, DOCUMENTS_READ, DOCUMENTS_READ_MAJOR);
  const name = offer ? offer.name[locale] || offer.name.de || offer.id : null;
  // An install or another change under way elsewhere (Einstellungen → Updates) is this line's wait too.
  const working = busy || (!!offer && modules.installing === offer.id);
  const blocked = working || !!modules.installing || !!modules.removing || !!modules.busy;
  const install = async () => {
    if (blocked) return;
    setBusy(true);
    setProblem(null);
    const how = await installProvider(DOCUMENTS_READ, DOCUMENTS_READ_MAJOR);
    setBusy(false);
    if (how !== 'installed') setProblem(how);
  };
  return (
    <div className="mt-2 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
      <p role="status" className={cx('min-w-0 flex-1 basis-56 text-[13.5px] leading-snug', !working && problem && problem !== 'unavailable' ? 'font-semibold text-red' : 'text-ink-2')}>
        {working ? words.installing : problem ? words[problem] : name ? words.needs(name, offer?.bytes ? fmtBytes(offer.bytes) : '') : words.needsOne}
      </p>
      <Button variant="secondary" size="sm" busy={working} disabled={blocked} onClick={() => void install()}>
        {problem ? words.again : words.install}
      </Button>
    </div>
  );
}
