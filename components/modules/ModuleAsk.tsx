'use client';

// A feature that needs a module and has no place of its own to say so (the
// CSV export: a menu entry, a palette command): a small dialog with what is
// missing, what the module would be handed, and "Installieren". Mounted once
// beside the app (app/page.tsx). The feature waits for the answer and goes
// on when the module is in use.
//
// The question belongs to the session it was asked in. When that ends (the
// user logs out, or is logged out for being away), the question is closed as
// a no: what the feature was about to do with that session's data is not
// done under the login screen.

import { useEffect, useSyncExternalStore } from 'react';
import { useT } from '@/lib/i18n/react';
import { providerOf } from '@/lib/kernel/modules';
import { useFints } from '../FintsProvider';
import { useModules } from '../settings/modules-store';
import { Button, Dialog } from '../ui';
import { ModuleNeeded } from './ModuleNeeded';

type Ask = {
  contract: string;
  major: number;
  title: string;
  purpose: { needs: (name: string, size: string) => string; needsOne: string };
  answer: (installed: boolean) => void;
};

let asked: { ask: Ask; open: boolean } | null = null;
const listeners = new Set<() => void>();
const set = (next: typeof asked) => {
  asked = next;
  listeners.forEach((listener) => listener());
};

/** Offers the module for `contract`. True once it is in use, false when the dialog was closed without. */
export function askForModule(ask: Omit<Ask, 'answer'>): Promise<boolean> {
  // One question at a time: a second one while the first stands is a no.
  if (asked?.open) return Promise.resolve(false);
  return new Promise((answer) => set({ ask: { ...ask, answer }, open: true }));
}

function close(installed: boolean) {
  if (!asked?.open) return;
  asked.ask.answer(installed);
  // The dialog keeps what it says while it leaves.
  set({ ask: asked.ask, open: false });
}

export function ModuleAsk() {
  const t = useT();
  const { view } = useFints();
  const now = useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, () => asked, () => null);
  const signedIn = view === 'dashboard';
  useEffect(() => {
    if (!signedIn) close(false);
  }, [signedIn]);
  // The module is in use after all (installed elsewhere a moment ago): nothing is left to ask.
  const modules = useModules();
  const there = !!now?.open && !!providerOf(modules.status, now.ask.contract, now.ask.major);
  useEffect(() => {
    if (there) close(true);
  }, [there]);
  // Unmounted with a question open (the demo ends): nobody is left to answer it.
  useEffect(() => () => close(false), []);
  if (!now) return null;
  const { ask, open } = now;
  return (
    <Dialog
      open={open}
      onClose={() => close(false)}
      title={ask.title}
      actions={<Button variant="tertiary" onClick={() => close(false)}>{t.common.cancel}</Button>}
    >
      {open && <ModuleNeeded contract={ask.contract} major={ask.major} purpose={ask.purpose} className="mt-0" focus onInstalled={() => close(true)} />}
    </Dialog>
  );
}
