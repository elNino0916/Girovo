// A stand-in for Core's modules (window.electronModules) in the design
// preview: Einstellungen → Module without the desktop shell or a store.
// ?modules=<state> on any view. "Reparieren" works: it makes the module pass
// after a moment, except in the state where a repair does not help.

import type { ModuleInUse, ModulesStatus } from '@/types/electron-window';
import { resetModules } from '@/components/settings/modules-store';

export const MODULES_STATES = ['ok', 'broken', 'missing', 'stuck', 'unreadable'] as const;
export type ModulesPreviewState = (typeof MODULES_STATES)[number];

export const isModulesState = (s: string): s is ModulesPreviewState => (MODULES_STATES as readonly string[]).includes(s);

const BANKS: ModuleInUse = {
  id: 'girovo-bankdata-de',
  version: '1.0.0',
  name: { de: 'Bankenverzeichnis Deutschland', en: 'German bank directory' },
  summary: { de: 'Die deutschen Banken mit FinTS-Zugang', en: 'The German banks with FinTS access' },
  kind: 'data',
  state: 'ok',
  problem: null,
  detail: null,
  signedBy: 'next',
  required: true,
  bytes: 412_000,
};

function status(state: ModulesPreviewState): ModulesStatus {
  const bad = state === 'broken' || state === 'stuck';
  const banks: ModuleInUse = state === 'ok'
    ? BANKS
    : { ...BANKS, version: state === 'missing' ? null : BANKS.version, name: {}, summary: {}, kind: null, state: bad ? 'broken' : 'missing', problem: bad ? 'content' : 'missing', signedBy: null, bytes: 0 };
  return { core: '1.0.0', generation: 1, confirmed: true, previous: null, previousCreated: null, usable: state === 'ok', modules: [banks] };
}

export function installFakeModules(state: ModulesPreviewState | null) {
  if (typeof window === 'undefined') return;
  if (!state) {
    delete window.electronModules;
    resetModules();
    return;
  }
  let now = state;
  window.electronModules = {
    status: async () => {
      if (now === 'unreadable') throw new Error('io');
      return status(now);
    },
    repair: () => new Promise((resolve) => setTimeout(() => {
      if (now !== 'stuck') now = 'ok';
      resolve(status(now));
    }, 900)),
  };
  resetModules();
}
