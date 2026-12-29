'use client';

// Where a feature needs a module that is not in use: what is missing, what
// the module would be handed, and the button that installs it. Girovo
// fetches a module only on that button (owner, 2026-12-29), and the button
// is the user's yes to what the line above it says the module gets.
//
// The same line serves a module that is in use and not asked any more: one
// whose version was taken back for security, or one from before modules
// named their data. A newer version is what helps there, and the button
// installs it.
//
// Nothing is installed that this line did not show: the button installs the
// very version whose name and data stand above it. Where no look at the
// channel's list has told of one yet, the line looks first.
//
// When the module comes into use while this line stands, `onInstalled` runs.
// A line that comes back later, with the module there by then, does nothing
// by itself: the place may hold what the user did since.

import { useEffect, useId, useRef, useState } from 'react';
import { fmtBytes } from '@/lib/format';
import { useLocale, useT } from '@/lib/i18n/react';
import { heldProvider, providerOf } from '@/lib/kernel/modules';
import { findOffer, installOffered, offerFor, useModules } from '../settings/modules-store';
import { Button, cx } from '../ui';
import { ModuleIcon } from './ModuleIcon';

/** The kinds of data, in the user's words, as one line: the known kinds in the words' own order, then any this build has no word for. */
export function useAccessWords(): (kinds: readonly string[]) => string {
  const { none, ...words } = useT().settings.modulesPage.data;
  return (kinds) => {
    const known = Object.entries(words).filter(([kind]) => kinds.includes(kind)).map(([, word]) => word);
    const other = kinds.filter((kind) => !Object.prototype.hasOwnProperty.call(words, kind));
    return known.length + other.length ? [...known, ...other].join(', ') : none;
  };
}

export function ModuleNeeded({ contract, major, purpose, onInstalled, className, focus }: {
  contract: string;
  major: number;
  /** What it is needed for, in the words of the place that asks. */
  purpose: { needs: (name: string, size: string) => string; needsOne: string };
  onInstalled: () => void;
  className?: string;
  /** In a dialog of its own: the button is where the focus goes. */
  focus?: boolean;
}) {
  const t = useT();
  const words = t.settings.modulesPage.needed;
  const { locale } = useLocale();
  const accessOf = useAccessWords();
  const modules = useModules();
  const [busy, setBusy] = useState(false);
  // A failure is said of the version it happened with: once another is offered, the line shows that one first.
  const [failed, setFailed] = useState<{ how: 'offline' | 'failed'; with: string } | null>(null);
  const lineId = useId();
  const ready = !!providerOf(modules.status, contract, major);
  const target = ready ? null : offerFor(modules, contract, major);
  // No look has told what would help: one is made, once, so the line can say it before anything is pressed.
  const lookedHere = useRef(false);
  useEffect(() => {
    if (ready || target || lookedHere.current || modules.looking || modules.looked != null) return;
    lookedHere.current = true;
    void findOffer(contract, major);
  }, [ready, target, modules.looking, modules.looked, contract, major]);
  const done = useRef(onInstalled);
  done.current = onInstalled;
  // Whether the module was missing while this line stood.
  const [missed, setMissed] = useState(!ready);
  useEffect(() => {
    if (!ready) setMissed(true);
    // In use now, installed here or on Einstellungen → Updates: the place goes on.
    else if (missed) done.current();
  }, [ready, missed]);
  if (ready) return null;

  const held = heldProvider(modules.status, contract, major);
  const listed = held ? null : modules.available.find((m) => m.id === target?.id) ?? null;
  const named = held?.module ?? listed;
  const name = named ? named.name[locale] || named.name.de || (t.settings.modulesPage.names as Record<string, string>)[named.id] || named.id : null;
  const id = named?.id;
  // An install or another change under way elsewhere (Einstellungen → Updates) is this line's wait too.
  const installing = busy && !!target || (!!id && modules.installing === id);
  const searching = !target && (busy || modules.looking);
  const working = installing || searching;
  const blocked = working || !!modules.installing || !!modules.removing || !!modules.busy;
  // The list was asked and has nothing that helps, or could not be had.
  const none = !target && !searching ? (modules.lookFailed ? 'offline' : modules.looked != null ? 'unavailable' : null) : null;
  const offered = target ? `${target.id}@${target.version}` : null;
  const problem = (failed && failed.with === offered ? failed.how : null) ?? none;
  const press = async () => {
    if (blocked) return;
    setBusy(true);
    setFailed(null);
    if (!target) {
      // Only a look: what it brings is shown, and installed at the next press.
      await findOffer(contract, major);
      setBusy(false);
      return;
    }
    const how = await installOffered(target, contract, major);
    setBusy(false);
    if (how === 'offline' || how === 'failed') setFailed({ how, with: `${target.id}@${target.version}` });
  };
  const said = installing
    ? words.installing
    : problem
      ? held && problem === 'unavailable' ? words.noUpdate : words[problem]
      : held && name
        ? held.why === 'stopped' ? words.stopped(name) : words.needsUpdate(name)
        : name ? purpose.needs(name, target?.bytes ? fmtBytes(target.bytes) : '') : purpose.needsOne;
  // What the version to install would be handed: said before the button is pressed.
  const data = !working && !problem ? target?.data : undefined;
  return (
    <div className={cx('flex flex-wrap items-center justify-between gap-x-3 gap-y-2', className ?? 'mt-2')}>
      <div className="flex min-w-0 flex-1 basis-56 items-start gap-2.5">
        {named && <span className="mt-px shrink-0"><ModuleIcon svg={named.icon} size={20} /></span>}
        <p id={lineId} role="status" className={cx('min-w-0 text-[13.5px] leading-snug', !working && problem && problem !== 'unavailable' ? 'font-semibold text-red' : 'text-ink-2')}>
          {said}
          {data && <span className="block">{t.settings.modulesPage.accessLine(accessOf(data))}</span>}
        </p>
      </div>
      {/* The button is read with the line: what is missing and what the module would be handed. */}
      <Button variant="secondary" size="sm" busy={working} disabled={blocked} aria-describedby={lineId} data-autofocus={focus ? '' : undefined} onClick={() => void press()}>
        {problem ? words.again : held ? words.update : words.install}
      </Button>
    </div>
  );
}
