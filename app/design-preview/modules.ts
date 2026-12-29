// A stand-in for Core's modules (window.electronModules) in the design
// preview: Einstellungen → Updates without the desktop shell or a store.
// ?modules=<state> on any view. "Reparieren" works: it makes the module pass
// after a moment, except in the state where a repair does not help. In the
// update states the list offers 1.0.1: "Installieren" takes it after a
// moment, or fails as the state says. In the "more" states the list has the
// Documents module to install on request ("Weitere Module", and the
// transfer's drop when a PDF is given); in "documents" it is in use, with
// "Entfernen" in its information. No module's script runs here.

import type { ModuleAvailable, ModuleInUse, ModuleOffer, ModulesStatus } from '@/types/electron-window';
import { resetModules } from '@/components/settings/modules-store';

export const MODULES_STATES = ['ok', 'broken', 'missing', 'stuck', 'unreadable', 'update', 'update-offline', 'update-refused', 'more', 'more-offline', 'documents', 'documents-broken'] as const;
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
  provides: { 'bankdata.directory': '1.0.0' },
  script: null,
};

const DOCUMENTS: ModuleInUse = {
  id: 'girovo-documents',
  version: '1.0.0',
  name: { de: 'Dokumente', en: 'Documents' },
  summary: { de: 'Liest Rechnungen aus PDF und Fotos', en: 'Reads invoices from PDFs and photos' },
  kind: 'service',
  state: 'ok',
  problem: null,
  detail: null,
  signedBy: 'next',
  required: false,
  bytes: 11264648,
  files: 33,
  publisher: 'MT-Media',
  dir: 'C:\\Users\\Du\\AppData\\Roaming\\Girovo\\modules\\packages\\girovo-documents\\1.0.0',
  provides: { 'documents.read': '1.0.0' },
  script: 'module.js',
};

const DOCUMENTS_LISTED: ModuleAvailable = { id: DOCUMENTS.id, version: '1.0.0', name: DOCUMENTS.name, summary: DOCUMENTS.summary, provides: DOCUMENTS.provides, bytes: 7_000_000 };

const OFFER: ModuleOffer = { id: BANKS.id, version: '1.0.1', current: '1.0.0', bytes: 60_412 };

function status(state: ModulesPreviewState, version = '1.0.0', documents = false, spoilt = false): ModulesStatus {
  const bad = state === 'broken' || state === 'stuck';
  const banks: ModuleInUse = state === 'ok' || state.startsWith('update') || state.startsWith('more') || state.startsWith('documents')
    ? { ...BANKS, version }
    : { ...BANKS, version: state === 'missing' ? null : BANKS.version, name: {}, summary: {}, kind: null, state: bad ? 'broken' : 'missing', problem: bad ? 'content' : 'missing', signedBy: null, bytes: 0, files: 0, publisher: null, dir: state === 'missing' ? null : BANKS.dir };
  return { core: '1.1.0', generation: 1, confirmed: true, previous: null, previousCreated: null, usable: banks.state === 'ok', modules: documents ? [banks, spoilt ? { ...DOCUMENTS, state: 'broken', problem: 'content', provides: {}, script: null } : DOCUMENTS] : [banks] };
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
  // Whether the Documents module is in use, and whether the list has it.
  let documents = state.startsWith('documents');
  // Its copy no longer passes: the list has it to install anew.
  let spoilt = state === 'documents-broken';
  const lists = state.startsWith('more') || state.startsWith('documents');
  window.electronModules = {
    status: async () => {
      if (now === 'unreadable') throw new Error('io');
      return status(now, version, documents, spoilt);
    },
    check: async () => {
      const offered = now.startsWith('update');
      return {
        channel: 'next',
        listed: [{ id: BANKS.id, version: offered ? OFFER.version : version }, ...(lists ? [{ id: DOCUMENTS.id, version: DOCUMENTS_LISTED.version }] : [])],
        offers: offered && version === '1.0.0' ? [OFFER] : [],
        available: lists && (!documents || spoilt) ? [DOCUMENTS_LISTED] : [],
      };
    },
    install: (id) => new Promise((resolve, reject) => setTimeout(() => {
      if (now === 'update-offline' || now === 'more-offline') return reject('network');
      if (now === 'update-refused') return reject('signature');
      if (id === DOCUMENTS.id) [documents, spoilt] = [true, false];
      else version = OFFER.version;
      resolve(status(now, version, documents, spoilt));
    }, 900)),
    remove: (id) => new Promise((resolve, reject) => setTimeout(() => {
      if (id !== DOCUMENTS.id) return reject('unsupported');
      [documents, spoilt] = [false, false];
      resolve(status(now, version, documents, spoilt));
    }, 400)),
    // The preview holds no module's files.
    read: async () => Promise.reject('missing'),
    repair: () => new Promise((resolve) => setTimeout(() => {
      if (now !== 'stuck') now = 'ok';
      resolve(status(now, version, documents, spoilt));
    }, 900)),
  };
  resetModules();
}
