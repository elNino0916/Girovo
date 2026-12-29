'use client';

// Core's modules as the desktop shell reports them (window.electronModules,
// src-tauri/src/modules.rs): what is in use and whether each still passes its
// check. One answer for the page's life, asked when Einstellungen first shows
// and again by "Erneut prüfen" and after a repair.

import { useSyncExternalStore } from 'react';
import type { ModulesStatus } from '@/types/electron-window';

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
};

/** A check is over in a blink: it is shown at work this long, so the answer is seen to be a new one. */
const CHECK_SHOWN_MS = 600;

let state: ModulesState = { status: null, unreadable: false, busy: null, repairFailed: false };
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

/** Looks at every module again. */
export function checkModules(): void {
  if (state.busy || !hasModulesBridge()) return;
  void read('check');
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

const subscribe = (fn: () => void) => {
  listeners.add(fn);
  if (!asked && hasModulesBridge()) {
    asked = true;
    void read(null);
  }
  return () => listeners.delete(fn);
};

const SERVER: ModulesState = { status: null, unreadable: false, busy: null, repairFailed: false };

export function useModules(): ModulesState {
  return useSyncExternalStore(subscribe, () => state, () => SERVER);
}

/** The design preview installs another fake: the next look asks it afresh. */
export function resetModules(): void {
  asked = false;
  state = SERVER;
  for (const l of listeners) l();
  if (listeners.size && hasModulesBridge()) {
    asked = true;
    void read(null);
  }
}
