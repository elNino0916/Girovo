'use client';

// Core's modules as the desktop shell reports them (window.electronModules,
// src-tauri/src/modules.rs): what is in use and whether each still passes its
// check. One answer for the page's life, asked when the page first needs it
// and again by "Nach Updates suchen" (Einstellungen → Updates) and after a
// repair.
//
// The newest version of each module comes from the channel's module list.
// The shell looks at it whenever the app's own update check has run, so a
// user who turned those checks off is asked nothing here either. Nothing but
// the list is fetched until the user presses "Installieren".
//
// The list also names modules that are not in use here: the ones Girovo
// installs on request, the first time a feature needs what they do, and that
// "Entfernen" takes out again (docs/modules.md, "Code modules").

import { store } from '@/lib/client-api';
import { useSyncExternalStore } from 'react';
import { availableFor, heldProvider, providerOf, stopModule } from '@/lib/kernel/modules';
import type { ModuleAvailable, ModuleInUse, ModuleOffer, ModulesStatus } from '@/types/electron-window';

/** A look by itself is left out this soon after another: "Nach Updates suchen" looks, and so does the app's check it starts. */
const LOOKED_JUST_NOW_MS = 5000;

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
  /** Modules the channel's list has that are not in use here. One removed in this session stays listed, with no size (0) until a look tells it. */
  available: ModuleAvailable[];
  /** The version the channel's list names for each module, newer or not; empty until a look has told. */
  newest: Record<string, string>;
  /** The list is being asked for. */
  looking: boolean;
  /** When the list was last had. */
  looked: number | null;
  /** The last look did not get the list (offline, or a list this build does not take). */
  lookFailed: boolean;
  /**
   * Parts of Girovo that are modules installed on request now, on a device
   * that had Girovo before: told once in Mitteilungen, until the module is
   * installed or the note is put away.
   */
  moved: string[];
  /** Those of them Mitteilungen has shown: the bell does not mark them again, at this start or a later one. */
  movedTold: string[];
  /** The module whose newer version is being fetched and taken into use. */
  installing: string | null;
  /** The last install that did not work: which module, and why by the shell's word ("network", "signature", …). */
  installFailed: { id: string; reason: string } | null;
  /** The modules that got a newer version since the page loaded: it is used from the next start. */
  installed: string[];
  /** The module being taken out of use. */
  removing: string | null;
  /** The module whose removal did not work. */
  removeFailed: string | null;
  /** The offers that have been looked at in Mitteilungen (offersKey): the bell stops marking them. */
  seen: string[];
};

/** A check is over in a blink: it is shown at work this long, so the answer is seen to be a new one. */
const CHECK_SHOWN_MS = 600;

const SERVER: ModulesState = {
  status: null, unreadable: false, busy: null, repairFailed: false, offers: [], available: [], newest: {}, looking: false, looked: null, lookFailed: false,
  moved: [],
  movedTold: [],
  installing: null, installFailed: null, installed: [], removing: null, removeFailed: null, seen: [],
};

let state: ModulesState = SERVER;
/** The app's update check this store last looked at the module list after (its checkedAt). */
let followed: number | null = null;
let following = false;
let asked = false;
/** The look under way: a second one asked for meanwhile is this one. */
let look: Promise<void> | null = null;
/** Counts the looks: an answer that comes after another bridge took over (the design preview) is dropped. */
let lookRun = 0;
const listeners = new Set<() => void>();

function set(change: Partial<ModulesState>) {
  state = { ...state, ...change };
  for (const l of listeners) l();
}

/** What Girovo had built in before Girovo 8 and now installs on request (docs/modules.md, "Pages"). */
const MOVED = ['girovo-taxyear'] as const;
const movedKey = (id: string) => `fints.moved.${id}`;

/**
 * The moved parts this device is still to be told of. Decided once per
 * part, at the first start that knows of it: a device that has signed in
 * to a bank before had the part and is told; a fresh one never had it.
 */
let movedDecided = false;
function decideMoved(): void {
  if (movedDecided) return;
  movedDecided = true;
  movedToTell();
}

function movedToTell(): string[] {
  return MOVED.filter((id) => {
    let kept = store.get(movedKey(id));
    if (kept == null) {
      let last: { blz?: string } | null = null;
      try {
        last = JSON.parse(store.get('fints.lastBank') ?? 'null');
      } catch {
        /* a stale value: a device that had Girovo */
        last = { blz: '?' };
      }
      // A bank that was forgotten takes its last sign-in with it: what Girovo 6 and 7 noted at their first start stays.
      const before = store.get('fints.newInSix') != null || (store.get('fints.newInSeven') ?? 'skip') !== 'skip';
      kept = last?.blz || before ? 'tell' : 'skip';
      store.set(movedKey(id), kept);
    }
    return kept === 'tell' || kept === 'told';
  });
}

const movedTold = (): string[] => MOVED.filter((id) => store.get(movedKey(id)) === 'told');

/** The note is put away: by the user, or because the module is installed. */
export function dismissMoved(id: string): void {
  store.set(movedKey(id), 'done');
  if (state.moved.includes(id)) set({ moved: state.moved.filter((m) => m !== id) });
}

export type MovedNote = { id: string; listed: ModuleAvailable | null };

/**
 * The moved parts to tell of right now: those nothing in use brings. What
 * the channel's list says of one is there once a look was made; the note
 * does not wait for that, since a look may never come by itself (updates
 * are looked for only when asked, or the device is offline).
 */
export const movedNotes = ({ moved, available, status, looked }: ModulesState): MovedNote[] =>
  moved
    .filter((id) => !status?.modules.some((m) => m.id === id && m.version))
    .map((id) => ({ id, listed: available.find((a) => a.id === id) ?? null }))
    // A look that was made and found no such module on this channel leaves nothing to offer.
    .filter((note) => note.listed || looked == null);

async function read(busy: 'check' | null) {
  const bridge = window.electronModules;
  if (!bridge) return;
  if (busy) set({ busy });
  const shown = busy ? new Promise((resolve) => setTimeout(resolve, CHECK_SHOWN_MS)) : null;
  try {
    const status = await bridge.status();
    await shown;
    // Modules that pass again leave no word of an earlier repair behind.
    // A moved part that is in use, however it came (the installer, a repair), needs no note, now or after an Entfernen.
    for (const id of MOVED) if (status.modules.some((m) => m.id === id && m.version) && store.get(movedKey(id)) !== 'done') store.set(movedKey(id), 'done');
    set({ status, unreadable: false, busy: null, repairFailed: state.repairFailed && !passes(status), moved: movedToTell(), movedTold: movedTold() });
  } catch {
    await shown;
    set({ status: null, unreadable: true, busy: null });
  }
}

/** What Core has in use, asked for when this page has not asked yet. Null outside the desktop app and when the modules' folder cannot be opened. */
export async function currentModules(): Promise<ModulesStatus | null> {
  if (!hasModulesBridge()) return null;
  if (!state.status && !state.unreadable) {
    asked = true;
    await read(null);
  }
  return state.status;
}

/** Every module in use passes its check. */
export const passes = (status: ModulesStatus): boolean => status.modules.every((m) => m.state === 'ok');

/** Looks at every module again, and at the channel's list for newer versions: the user asked. */
export function checkModules(): void {
  if (state.busy || state.installing || !hasModulesBridge()) return;
  // One after the other: the look reads the modules anew once the list is noted, and that reading is the one that stays.
  void read('check').then(() => lookForModuleUpdates());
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

/** Looks at the channel's module list. A list that cannot be had leaves what was known: the next look may fare better. */
export function lookForModuleUpdates(): Promise<void> {
  const bridge = typeof window !== 'undefined' ? window.electronModules : undefined;
  // An install asks for the list itself and says what is left afterwards.
  if (!bridge || state.installing) return Promise.resolve();
  if (look) return look;
  set({ looking: true });
  const run = ++lookRun;
  look = (async () => {
    try {
      const { listed, offers, available } = await bridge.check();
      // The list may have taken a version back, or given one back: what Core says of the modules in use is read anew.
      const status = await bridge.status().catch(() => null);
      // Another bridge took this one's place meanwhile (the design preview): its answer is stale.
      if (run !== lookRun) return;
      look = null;
      if (state.installing) return set({ looking: false });
      // A version stopped just now: a worker still running it ends.
      for (const module of status?.modules ?? []) if (module.stopped) stopModule(module.id);
      set({
        ...(status ? { status, unreadable: false } : {}),
        looking: false,
        looked: Date.now(),
        lookFailed: false,
        offers,
        available: available ?? [],
        newest: Object.fromEntries(listed.map((l) => [l.id, l.version])),
        installFailed: state.installFailed && (offers.some((o) => o.id === state.installFailed?.id) || (available ?? []).some((a) => a.id === state.installFailed?.id)) ? state.installFailed : null,
      });
    } catch {
      if (run !== lookRun) return;
      look = null;
      set({ looking: false, lookFailed: true });
    }
  })();
  return look;
}

/** Whether the module runs script of its own: the kernel starts it afresh, so a change to it needs no restart of Girovo. */
const hasCode = (module: ModuleInUse | undefined): boolean => !!module?.script;

/** Fetches the version offered for a module and takes it into use: a newer one of a module in use, or a module that was not in use yet. */
export async function installModule(id: string, version: string): Promise<void> {
  const bridge = typeof window !== 'undefined' ? window.electronModules : undefined;
  if (!bridge || state.installing || state.removing || state.busy) return;
  set({ installing: id, installFailed: null, removeFailed: null });
  try {
    const status = await bridge.install(id, version);
    // A worker still running the version before ends: the next call starts this one.
    stopModule(id);
    const atOnce = hasCode(status.modules.find((m) => m.id === id));
    if ((MOVED as readonly string[]).includes(id)) dismissMoved(id);
    set({
      status,
      unreadable: false,
      installing: null,
      offers: state.offers.filter((o) => o.id !== id),
      available: state.available.filter((a) => a.id !== id),
      installed: atOnce ? state.installed.filter((i) => i !== id) : [...state.installed.filter((i) => i !== id), id],
    });
  } catch (err) {
    const reason = typeof err === 'string' ? err : 'io';
    // The channel offers something else by now: show that instead of a failure.
    const moved = reason === 'changed' || reason === 'missing';
    set({ installing: null, installFailed: moved ? null : { id, reason } });
    if (moved) void lookForModuleUpdates();
  }
}

/**
 * What would bring `contract` into use, as the last look told it: the newer
 * version of a module in use that is held back (its version taken back, or
 * from before modules named their data), else a module that is not in use
 * yet. It names the data that version is handed, which is shown before it
 * is installed.
 */
export function offerFor(
  modules: ModulesState,
  contract: string,
  major: number,
): { id: string; version: string; bytes: number; data: string[] } | null {
  const held = heldProvider(modules.status, contract, major);
  return held ? openOffers(modules).find((o) => o.id === held.module.id) ?? null : availableFor(modules.available, contract, major);
}

/** Looks at the channel's list for what would bring `contract` into use. Installs nothing. */
export async function findOffer(contract: string, major: number): Promise<'found' | 'offline' | 'unavailable'> {
  await lookForModuleUpdates();
  return offerFor(state, contract, major) ? 'found' : state.lookFailed ? 'offline' : 'unavailable';
}

/**
 * Installs the very version a feature's line offered, on the user's word.
 * 'changed': the channel has another version by now. Nothing was installed,
 * a look is done, and the line shows what it brought.
 */
export async function installOffered(offer: { id: string; version: string }, contract: string, major: number): Promise<'installed' | 'offline' | 'changed' | 'failed'> {
  if (!hasModulesBridge()) return 'failed';
  if (providerOf(state.status, contract, major)) return 'installed';
  await installModule(offer.id, offer.version);
  if (providerOf(state.status, contract, major)) return 'installed';
  if (state.installFailed) return state.installFailed.reason === 'network' ? 'offline' : 'failed';
  await look;
  return 'changed';
}

/**
 * A module the installer does not bring, whose copy no longer passes its
 * check: installed anew from the channel's list, which is its repair.
 */
export async function reinstallModule(id: string): Promise<void> {
  if (!hasModulesBridge() || state.installing || state.removing || state.busy) return;
  const listed = () => state.available.find((a) => a.id === id);
  if (!listed()) await lookForModuleUpdates();
  const entry = listed();
  if (!entry) {
    set({ installFailed: { id, reason: state.lookFailed ? 'network' : 'unsupported' } });
    return;
  }
  await installModule(id, entry.version);
}

/** Takes a module out of use that Girovo runs without. It stays listed, to install again. */
export async function removeModule(id: string): Promise<void> {
  const bridge = typeof window !== 'undefined' ? window.electronModules : undefined;
  const module = state.status?.modules.find((m) => m.id === id);
  if (!bridge || !module || module.required || state.installing || state.removing || state.busy) return;
  set({ removing: id, removeFailed: null });
  try {
    const status = await bridge.remove(id);
    stopModule(id);
    // What Core said of it while it was in use is what the list says of that version: no look is needed to offer it again.
    // Where the list has another version by now, only a look knows what that one is handed.
    // A version the list took back is offered to nobody: only a look knows whether there is another.
    const same = !!module.version && !module.withdrawn && (!state.newest[id] || state.newest[id] === module.version);
    const again: ModuleAvailable | null = same
      ? { id, version: module.version!, name: module.name, summary: module.summary, provides: module.provides, bytes: 0, icon: module.icon ?? null, data: module.data ?? [] }
      : null;
    set({
      status,
      unreadable: false,
      removing: null,
      offers: state.offers.filter((o) => o.id !== id),
      available: again ? [...state.available.filter((a) => a.id !== id), again] : state.available,
      installed: state.installed.filter((i) => i !== id),
    });
    if (!same) void lookForModuleUpdates();
  } catch {
    set({ removing: null, removeFailed: id });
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
    if (state.looked != null && Date.now() - state.looked < LOOKED_JUST_NOW_MS) return;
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
    // Whether this device had Girovo before is read now, before a first sign-in leaves its mark.
    decideMoved();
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

/** What the bell's mark is about: which versions are offered, and which moved parts are told of. */
const notices = (modules: ModulesState): string[] => [
  ...openOffers(modules).map((o) => `${o.id}@${o.version}`),
  ...movedNotes(modules).filter((a) => !modules.movedTold.includes(a.id)).map((a) => `moved:${a.id}`),
];

/** Mitteilungen has shown the offers: the bell stops marking them. Each is kept by itself, so one that leaves does not bring the others back. */
export function markModulesSeen(): void {
  const fresh = notices(state).filter((n) => !state.seen.includes(n));
  // A moved part's note is remembered past this start: it stays in Mitteilungen, and the bell is done with it.
  const told = movedNotes(state).map((a) => a.id).filter((id) => !state.movedTold.includes(id));
  for (const id of told) store.set(movedKey(id), 'told');
  if (fresh.length || told.length) set({ seen: [...state.seen, ...fresh].slice(-200), movedTold: [...state.movedTold, ...told] });
}

/** A newer module version, or a moved part, that Mitteilungen has not shown yet. */
export function useUnseenModules(): boolean {
  const modules = useModules();
  return notices(modules).some((n) => !modules.seen.includes(n));
}

export function useModules(): ModulesState {
  return useSyncExternalStore(subscribe, () => state, () => SERVER);
}

/** The design preview installs another fake: the next look asks it afresh, the list included. */
export function resetModules(): void {
  asked = false;
  look = null;
  lookRun += 1;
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
