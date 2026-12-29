'use client';

// Core's modules as the desktop shell reports them (window.electronModules,
// src-tauri/src/modules.rs): what is in use and whether each still passes its
// check. One answer for the page's life, asked when the page first needs it
// and again by "Erneut prüfen" and after a repair.
//
// Newer versions of modules come from the channel's module list. The shell
// looks at it whenever the app's own update check has run, so a user who
// turned those checks off is asked nothing here either. Nothing but the list
// is fetched until the user presses "Installieren".

import { useSyncExternalStore } from 'react';
import type { ModuleOffer, ModulesStatus } from '@/types/electron-window';

/** Whether this shell has modules at all: the desktop app, or the design preview's fake. */
export const hasModulesBridge = (): boolean => typeof window !== 'undefined' && !!window.electronModules;

export type ModulesState = {
  /** Null until the shell has said, and when it could not open the modules' folder. */
  status: ModulesStatus | null;
  /** The shell did not answer: the modules' folder cannot be opened. */
  unreadable: boolean;
  busy: 'check' | 'repair' | null;
  /** A repair ran and a module still does not pass. */
  repairFailed: boolean;
  /** Newer versions of modules in use, as the channel's list offers them. */
  offers: ModuleOffer[];
  /** The module whose newer version is being fetched and taken into use. */
  installing: string | null;
  /** The last install that did not work: which module, and why by the shell's word ("network", "signature", …). */
  installFailed: { id: string; reason: string } | null;
  /** The modules that got a newer version since the page loaded: it is used from the next start. */
  installed: string[];
  /** The offers that have been looked at in Mitteilungen (offersKey): the bell stops marking them. */
  seen: string | null;
};

/** A check is over in a blink: it is shown at work this long, so the answer is seen to be a new one. */
const CHECK_SHOWN_MS = 600;

const SERVER: ModulesState = { status: null, unreadable: false, busy: null, repairFailed: false, offers: [], installing: null, installFailed: null, installed: [], seen: null };

let state: ModulesState = SERVER;
/** The app's update check this store last looked at the module list after (its checkedAt). */
let followed: number | null = null;
let following = false;
let asked = false;
const listeners = new Set<() => void>();

function set(change: Partial<ModulesState>) {
  state = { ...state, ...change };
  for (const l of listeners) l();
}

async function read(busy: 'check' | null) {
  const bridge = window.electronModules;
  if (!bridge) return;
  if (busy) set({ busy });
  const shown = busy ? new Promise((resolve) => setTimeout(resolve, CHECK_SHOWN_MS)) : null;
  try {
    const status = await bridge.status();
    await shown;
    // Modules that pass again leave no word of an earlier repair behind.
    set({ status, unreadable: false, busy: null, repairFailed: state.repairFailed && !passes(status) });
  } catch {
    await shown;
    set({ status: null, unreadable: true, busy: null });
  }
}

/** Every module in use passes its check. */
export const passes = (status: ModulesStatus): boolean => status.modules.every((m) => m.state === 'ok');

/** Looks at every module again, and at the channel's list for newer versions: the user asked. */
export function checkModules(): void {
  if (state.busy || state.installing || !hasModulesBridge()) return;
  void read('check');
  void lookForModuleUpdates();
}

/** Takes the installer's packages again, then says how the modules fare. */
export async function repairModules(): Promise<void> {
  const bridge = typeof window !== 'undefined' ? window.electronModules : undefined;
  if (state.busy || !bridge) return;
  set({ busy: 'repair' });
  try {
    const status = await bridge.repair();
    set({ status, unreadable: false, busy: null, repairFailed: !passes(status) });
  } catch {
    set({ busy: null, repairFailed: true });
  }
}

/** Looks at the channel's module list. A list that cannot be had changes nothing: the next look may fare better. */
export async function lookForModuleUpdates(): Promise<void> {
  const bridge = typeof window !== 'undefined' ? window.electronModules : undefined;
  // An install asks for the list itself and says what is left afterwards.
  if (!bridge || state.installing) return;
  try {
    const offers = await bridge.check();
    if (state.installing) return;
    set({ offers, installFailed: state.installFailed && offers.some((o) => o.id === state.installFailed?.id) ? state.installFailed : null });
  } catch {
    /* offline, or a list this build does not take: what was known stays */
  }
}

/** Fetches the version offered for a module and takes it into use. */
export async function installModule(id: string, version: string): Promise<void> {
  const bridge = typeof window !== 'undefined' ? window.electronModules : undefined;
  if (!bridge || state.installing || state.busy) return;
  set({ installing: id, installFailed: null });
  try {
    const status = await bridge.install(id, version);
    set({ status, unreadable: false, installing: null, offers: state.offers.filter((o) => o.id !== id), installed: [...state.installed.filter((i) => i !== id), id] });
  } catch (err) {
    const reason = typeof err === 'string' ? err : 'io';
    // The channel offers something else by now: show that instead of a failure.
    const moved = reason === 'changed' || reason === 'missing';
    set({ installing: null, installFailed: moved ? null : { id, reason } });
    if (moved) void lookForModuleUpdates();
  }
}

/** The module list is looked at after each of the app's own update checks (the updater's checkedAt). */
function follow() {
  const updater = typeof window !== 'undefined' ? window.electronUpdater : undefined;
  if (following || !updater) return;
  following = true;
  const after = (update: { checkedAt: number | null } | null | undefined) => {
    if (!update?.checkedAt || update.checkedAt === followed) return;
    followed = update.checkedAt;
    void lookForModuleUpdates();
  };
  try {
    updater.onState(after);
    updater.getState().then(after, () => {});
  } catch {
    /* no updater in this shell: no look by itself */
  }
}

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  if (!asked && hasModulesBridge()) {
    asked = true;
    void read(null);
    follow();
  }
  return () => listeners.delete(fn);
};

/**
 * The offers that can be installed right now: those for a module that
 * passes its check. A module that does not is repaired first, so its newer
 * version is not announced anywhere until then.
 */
export const openOffers = ({ status, offers }: ModulesState): ModuleOffer[] =>
  offers.filter((o) => status?.modules.some((m) => m.id === o.id && m.state === 'ok'));

/** What the bell's mark is about: which versions are offered. Null with none. */
const offersKey = (offers: ModuleOffer[]): string | null => (offers.length ? offers.map((o) => `${o.id}@${o.version}`).join(',') : null);

/** Mitteilungen has shown the offers: the bell stops marking them. */
export function markModulesSeen(): void {
  const key = offersKey(openOffers(state));
  if (key && state.seen !== key) set({ seen: key });
}

/** A newer module version that Mitteilungen has not shown yet. */
export function useUnseenModules(): boolean {
  const modules = useModules();
  const key = offersKey(openOffers(modules));
  return key != null && modules.seen !== key;
}

export function useModules(): ModulesState {
  return useSyncExternalStore(subscribe, () => state, () => SERVER);
}

/** The design preview installs another fake: the next look asks it afresh, the list included. */
export function resetModules(): void {
  asked = false;
  state = SERVER;
  for (const l of listeners) l();
  if (hasModulesBridge()) {
    if (listeners.size) {
      asked = true;
      void read(null);
    }
    void lookForModuleUpdates();
  }
}
