// A stand-in for Core's modules (window.electronModules) in the design
// preview: Einstellungen → Updates without the desktop shell or a store.
// ?modules=<state> on any view. "Reparieren" works: it makes the module pass
// after a moment, except in the state where a repair does not help. In the
// update states the list offers 1.0.1: "Installieren" takes it after a
// moment, or fails as the state says.

import type { ModuleInUse, ModuleOffer, ModulesStatus } from '@/types/electron-window';
import { resetModules } from '@/components/settings/modules-store';

export const MODULES_STATES = ['ok', 'broken', 'missing', 'stuck', 'unreadable', 'update', 'update-offline', 'update-refused'] as const;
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
  bytes: 481_492,
  files: 1,
  publisher: 'MT-Media',
  dir: 'C:\\Users\\Du\\AppData\\Roaming\\Girovo\\modules\\packages\\girovo-bankdata-de\\1.0.0',
};

const OFFER: ModuleOffer = { id: BANKS.id, version: '1.0.1', current: '1.0.0', bytes: 60_412 };

function status(state: ModulesPreviewState, version = '1.0.0'): ModulesStatus {
  const bad = state === 'broken' || state === 'stuck';
  const banks: ModuleInUse = state === 'ok' || state.startsWith('update')
    ? { ...BANKS, version }
    : { ...BANKS, version: state === 'missing' ? null : BANKS.version, name: {}, summary: {}, kind: null, state: bad ? 'broken' : 'missing', problem: bad ? 'content' : 'missing', signedBy: null, bytes: 0, files: 0, publisher: null, dir: state === 'missing' ? null : BANKS.dir };
  return { core: '1.0.0', generation: 1, confirmed: true, previous: null, previousCreated: null, usable: banks.state === 'ok', modules: [banks] };
}

export function installFakeModules(state: ModulesPreviewState | null) {
  if (typeof window === 'undefined') return;
  if (!state) {
    delete window.electronModules;
    resetModules();
    return;
  }
  let now = state;
  let version = '1.0.0';
  window.electronModules = {
    status: async () => {
      if (now === 'unreadable') throw new Error('io');
      return status(now, version);
    },
    check: async () => {
      const offered = now.startsWith('update');
      return { channel: 'next', listed: [{ id: BANKS.id, version: offered ? OFFER.version : version }], offers: offered && version === '1.0.0' ? [OFFER] : [] };
    },
    install: () => new Promise((resolve, reject) => setTimeout(() => {
      if (now === 'update-offline') return reject('network');
      if (now === 'update-refused') return reject('signature');
      version = OFFER.version;
      resolve(status(now, version));
    }, 900)),
    repair: () => new Promise((resolve) => setTimeout(() => {
      if (now !== 'stuck') now = 'ok';
      resolve(status(now));
    }, 900)),
  };
  resetModules();
}
