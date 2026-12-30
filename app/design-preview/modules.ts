// A stand-in for Core's modules (window.electronModules) in the design
// preview: Einstellungen → Updates without the desktop shell or a store.
// ?modules=<state> on any view. No module's script runs here, but for the
// one look named under "taxyear" below.
//
// In use everywhere: the bank directory and Import and export, as the
// installer brings them. "Reparieren" works: it makes the module pass after
// a moment, except in the state where a repair does not help. In the update
// states the list offers the bank directory's 1.0.1: "Installieren" takes it
// after a moment, or fails as the state says.
//
// The Documents module is installed on request. In the "more" states the
// list has it ("Weitere Module", and the transfer's drop when a PDF is
// given); in "documents" it is in use, with "Entfernen" in its information.
//
// What a module is handed and what happens to a version taken back:
//   held             Documents from before modules named their data: not asked, 1.0.1 offered
//   stopped          Documents 1.0.0 taken back for security: stopped, 1.0.1 offered
//   stopped-waiting  the same with no newer version yet
//   fault            Import and export 1.0.0 taken back for a fault: still runs, 1.0.1 offered
//   new-access       an update of Import and export that asks for more data
//   files-missing    Import and export was removed: listed to install again
//
// A module with a page of its own (Steuerjahr, installed on request):
//   taxyear          in use: its tile in the Analyse, its page drawn by its own script when
//                    the module's files lie under public/preview-modules/ (a look at it, never
//                    committed), and "could not be opened" without them
//   taxyear-more     not in use and in the list: no tile, a note in Mitteilungen for a
//                    device that had it, and its row under "Weitere Module"
//
// The modules that draw a screen of Girovo's in line (Prognose, Budgets, Verträge, as the
// installer brings them):
//   screens          in use: the Prognose and the row to Verträge in Zahlungen, the Monatsbudgets
//                    in the Analyse, each drawn by its own script when the module's files lie
//                    under public/preview-modules/
//   screens-more     not in use and in the list: those places are empty

import type { ModuleAvailable, ModuleInUse, ModuleOffer, ModulesStatus } from '@/types/electron-window';
import { resetModules } from '@/components/settings/modules-store';
import { store } from '@/lib/client-api';

export const MODULES_STATES = [
  'ok', 'broken', 'missing', 'stuck', 'unreadable', 'update', 'update-offline', 'update-refused', 'more', 'more-offline', 'documents', 'documents-broken',
  'held', 'stopped', 'stopped-waiting', 'fault', 'new-access', 'files-missing', 'taxyear', 'taxyear-more', 'screens', 'screens-more',
] as const;
export type ModulesPreviewState = (typeof MODULES_STATES)[number];

export const isModulesState = (s: string): s is ModulesPreviewState => (MODULES_STATES as readonly string[]).includes(s);

/** The icons the modules' packages bring (GirovoModules, modules/<id>/icon.svg). */
const ICONS = {
  banks: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="6" fill="#2F5D8A"/><g fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6.5 10.25h11L12 6.5z"/><path d="M8.5 12.75v3M12 12.75v3M15.5 12.75v3"/><path d="M6.5 17.75h11"/></g></svg>',
  documents: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="6" fill="#B4552D"/><g fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M8.25 6.25h5L16 9v8.75H8.25z"/><path d="M13 6.5v2.75h2.75"/><path d="M10.5 12.5h3.25M10.5 15h3.25"/></g></svg>',
  files: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="6" fill="#1F7A6B"/><g fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M9.25 6.75v10.5"/><path d="M6.75 14.75l2.5 2.5 2.5-2.5"/><path d="M14.75 17.25V6.75"/><path d="M12.25 9.25l2.5-2.5 2.5 2.5"/></g></svg>',
  taxyear: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="6" fill="#8A6A1F"/><g fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="6.25" y="7.25" width="11.5" height="10.5" rx="1.75"/><path d="M6.25 10.75h11.5"/><path d="M9.25 5.75v2.5"/><path d="M14.75 5.75v2.5"/><path d="M9.75 14.25l1.6 1.6 2.9-3"/></g></svg>',
  forecast: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="6" fill="#2C6E9E"/><g fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6.25 7.75h3.75v3.5h3.75v3.5h4"/><path d="M6.25 17.75h.5M10.05 17.75h.5M13.85 17.75h.5M17.25 17.75h.5"/></g></svg>',
  budgets: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="6" fill="#5B4B9A"/><g fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6.75 8.25h10.5"/><path d="M6.75 12h10.5" stroke-opacity=".45"/><path d="M6.75 12h6.5"/><path d="M6.75 15.75h10.5" stroke-opacity=".45"/><path d="M6.75 15.75h3.5"/></g></svg>',
  contracts: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" rx="6" fill="#A23B67"/><g fill="none" stroke="#fff" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M17.07 10.64A5.25 5.25 0 0 0 7.45 9.38"/><path d="M7 6.75V9.5h2.75"/><path d="M6.93 13.36A5.25 5.25 0 0 0 16.55 14.62"/><path d="M17 17.25V14.5h-2.75"/></g></svg>',
};

const DIR = 'C:\\Users\\Du\\AppData\\Roaming\\Girovo\\modules\\packages\\';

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
  bytes: 483_120,
  files: 2,
  publisher: 'MT-Media',
  dir: `${DIR}girovo-bankdata-de\\1.0.0`,
  provides: { 'bankdata.directory': '1.0.0' },
  script: null,
  uses: {},
  icon: ICONS.banks,
  data: [],
  withdrawn: null,
  stopped: false,
};

const DOCUMENTS: ModuleInUse = {
  id: 'girovo-documents',
  version: '1.0.1',
  name: { de: 'Dokumente', en: 'Documents' },
  summary: { de: 'Liest Rechnungen aus PDF und Fotos', en: 'Reads invoices from PDFs and photos' },
  kind: 'service',
  state: 'ok',
  problem: null,
  detail: null,
  signedBy: 'next',
  required: false,
  bytes: 11_265_190,
  files: 34,
  publisher: 'MT-Media',
  dir: `${DIR}girovo-documents\\1.0.1`,
  provides: { 'documents.read': '1.0.0' },
  script: 'module.js',
  uses: {},
  icon: ICONS.documents,
  data: ['documents'],
  withdrawn: null,
  stopped: false,
};

const FILES: ModuleInUse = {
  id: 'girovo-import-export',
  version: '1.0.0',
  name: { de: 'Import und Export', en: 'Import and export' },
  summary: { de: 'Liest CSV-Dateien deiner Bank und schreibt den CSV-Export', en: 'Reads your bank\'s CSV files and writes the CSV export' },
  kind: 'service',
  state: 'ok',
  problem: null,
  detail: null,
  signedBy: 'next',
  required: false,
  bytes: 8_911,
  files: 2,
  publisher: 'MT-Media',
  dir: `${DIR}girovo-import-export\\1.0.0`,
  provides: { 'bookings.files': '1.0.0' },
  script: 'module.js',
  uses: {},
  icon: ICONS.files,
  data: ['accounts', 'bookings'],
  withdrawn: null,
  stopped: false,
};

const TAXYEAR: ModuleInUse = {
  id: 'girovo-taxyear',
  version: '1.0.0',
  name: { de: 'Steuerjahr', en: 'Tax year' },
  summary: { de: 'Ein Jahr Umsätze nach Kategorien für die Steuererklärung', en: 'A year of transactions by category for your tax return' },
  kind: 'service',
  state: 'ok',
  problem: null,
  detail: null,
  signedBy: 'next',
  required: false,
  bytes: 21_480,
  files: 2,
  publisher: 'MT-Media',
  dir: `${DIR}girovo-taxyear\\1.0.0`,
  provides: { 'page.analysis': '1.0.0' },
  script: 'module.js',
  uses: { 'girovo.page': '^1.0', 'girovo.bookings': '^1.0', 'girovo.receipts': '^1.0', 'girovo.bank': '^1.0', 'girovo.files': '^1.0', 'girovo.print': '^1.0' },
  icon: ICONS.taxyear,
  data: ['accounts', 'bookings', 'receipts'],
  withdrawn: null,
  stopped: false,
};

const screen = (id: string, name: [string, string], summary: [string, string], provides: Record<string, string>, uses: string[], data: string[], bytes: number, icon: string): ModuleInUse => ({
  ...TAXYEAR,
  id,
  name: { de: name[0], en: name[1] },
  summary: { de: summary[0], en: summary[1] },
  bytes,
  dir: `${DIR}${id}\\1.0.0`,
  provides,
  uses: Object.fromEntries(['girovo.page', ...uses].map((c) => [c, c === 'girovo.page' ? '^1.1' : '^1.0'])),
  icon,
  data,
});
// i18n-data-start
const FORECAST = screen('girovo-forecast', ['Prognose', 'Forecast'], ['Wohin dein Kontostand bis zum Monatsende geht', 'Where your balance is heading by the end of the month'],
  { 'tile.payments': '1.0.0' }, ['girovo.forecast'], ['balances', 'contracts'], 12_480, ICONS.forecast);
const BUDGETS = screen('girovo-budgets', ['Budgets', 'Budgets'], ['Monatsbudgets je Kategorie, und wie weit der Monat schon ist', 'Monthly budgets per category, and how far the month has come'],
  { 'tile.analysis': '1.0.0' }, ['girovo.budgets'], ['budgets'], 18_050, ICONS.budgets);
const CONTRACTS = screen('girovo-contracts', ['Verträge', 'Contracts'], ['Deine Verträge und Abos, mit Erinnerung an die Kündigungsfrist und Kündigungsschreiben', 'Your contracts and subscriptions, with a reminder of the notice period and a cancellation letter'],
  { 'page.payments': '1.0.0' }, ['girovo.contracts', 'girovo.bank', 'girovo.storage'], ['contracts', 'bookings', 'accounts'], 51_900, ICONS.contracts);
// i18n-data-end
const SCREENS = [FORECAST, BUDGETS, CONTRACTS];

/** Documents as the first Next build fetched it: no icon, and it names no data. */
const DOCUMENTS_OLD: ModuleInUse = { ...DOCUMENTS, version: '1.0.0', dir: `${DIR}girovo-documents\\1.0.0`, icon: null, data: [], bytes: 11_264_648, files: 33 };

const listed = (mod: ModuleInUse, bytes: number): ModuleAvailable => ({ id: mod.id, version: mod.version!, name: mod.name, summary: mod.summary, provides: mod.provides, bytes, icon: mod.icon, data: mod.data });
const DOCUMENTS_LISTED = listed(DOCUMENTS, 7_000_000);
const FILES_LISTED = listed(FILES, 4_210);
const TAXYEAR_LISTED = listed(TAXYEAR, 9_870);

const offer = (mod: ModuleInUse, version: string, bytes: number, data = mod.data): ModuleOffer => ({ id: mod.id, version, current: mod.version!, bytes, data });

/** What a state starts with: the modules in use besides the bank directory, the newer versions the list has, and what it has to install. */
function start(state: ModulesPreviewState): { used: ModuleInUse[]; offers: ModuleOffer[]; available: ModuleAvailable[] } {
  switch (state) {
    case 'update': case 'update-offline': case 'update-refused':
      return { used: [FILES], offers: [offer(BANKS, '1.0.1', 60_412)], available: [] };
    case 'more': case 'more-offline':
      return { used: [FILES], offers: [], available: [DOCUMENTS_LISTED] };
    case 'documents':
      return { used: [FILES, DOCUMENTS], offers: [], available: [] };
    case 'documents-broken':
      return { used: [FILES, { ...DOCUMENTS, state: 'broken', problem: 'content', provides: {}, script: null, icon: null, data: [] }], offers: [], available: [DOCUMENTS_LISTED] };
    case 'held':
      return { used: [FILES, DOCUMENTS_OLD], offers: [offer(DOCUMENTS_OLD, '1.0.1', 7_000_000, ['documents'])], available: [] };
    case 'stopped':
      return { used: [FILES, { ...DOCUMENTS, version: '1.0.0', withdrawn: 'security', stopped: true }], offers: [{ ...offer(DOCUMENTS, '1.0.1', 7_000_000), current: '1.0.0' }], available: [] };
    case 'stopped-waiting':
      return { used: [FILES, { ...DOCUMENTS, withdrawn: 'security', stopped: true }], offers: [], available: [] };
    case 'fault':
      return { used: [{ ...FILES, withdrawn: 'fault' }], offers: [offer(FILES, '1.0.1', 4_300)], available: [] };
    case 'new-access':
      return { used: [FILES], offers: [offer(FILES, '1.1.0', 5_100, ['accounts', 'bookings', 'documents'])], available: [] };
    case 'files-missing':
      return { used: [], offers: [], available: [FILES_LISTED] };
    case 'taxyear':
      return { used: [FILES, TAXYEAR], offers: [], available: [] };
    case 'taxyear-more':
      return { used: [FILES], offers: [], available: [TAXYEAR_LISTED] };
    case 'screens':
      return { used: [FILES, TAXYEAR, ...SCREENS], offers: [], available: [] };
    case 'screens-more':
      return { used: [FILES], offers: [], available: SCREENS.map((mod) => listed(mod, mod.bytes)) };
    default:
      return { used: [FILES], offers: [], available: [] };
  }
}

export function installFakeModules(state: ModulesPreviewState | null) {
  if (typeof window === 'undefined') return;
  if (!state) {
    delete window.electronModules;
    resetModules();
    return;
  }
  let now = state;
  // The note in Mitteilungen is for a device that had Steuerjahr: this state is one.
  if (state === 'taxyear-more') store.set('fints.moved.girovo-taxyear', 'tell');
  let banksVersion = BANKS.version!;
  let { used, offers, available } = start(state);
  const status = (): ModulesStatus => {
    const bad = now === 'broken' || now === 'stuck';
    const banks: ModuleInUse = bad || now === 'missing'
      ? { ...BANKS, version: now === 'missing' ? null : BANKS.version, name: {}, summary: {}, kind: null, state: bad ? 'broken' : 'missing', problem: bad ? 'content' : 'missing', signedBy: null, bytes: 0, files: 0, publisher: null, dir: now === 'missing' ? null : BANKS.dir, icon: null }
      : { ...BANKS, version: banksVersion };
    return { core: '1.4.0', generation: 1, confirmed: true, previous: null, previousCreated: null, usable: banks.state === 'ok', modules: [banks, ...used] };
  };
  window.electronModules = {
    status: async () => {
      if (now === 'unreadable') throw new Error('io');
      return status();
    },
    check: async () => ({
      channel: 'next',
      listed: [BANKS, FILES, DOCUMENTS, TAXYEAR, ...SCREENS].map((mod) => ({ id: mod.id, version: offers.find((o) => o.id === mod.id)?.version ?? (mod.id === BANKS.id ? banksVersion : used.find((u) => u.id === mod.id)?.version ?? mod.version!) })),
      offers,
      available,
    }),
    install: (id) => new Promise((resolve, reject) => setTimeout(() => {
      if (now === 'update-offline' || now === 'more-offline') return reject('network');
      if (now === 'update-refused') return reject('signature');
      const taken = offers.find((o) => o.id === id);
      const fresh = [DOCUMENTS, FILES, TAXYEAR, ...SCREENS].find((mod) => mod.id === id);
      if (id === BANKS.id && taken) banksVersion = taken.version;
      else if (fresh) used = [...used.filter((mod) => mod.id !== id), taken ? { ...fresh, version: taken.version, data: taken.data } : fresh];
      offers = offers.filter((o) => o.id !== id);
      available = available.filter((mod) => mod.id !== id);
      resolve(status());
    }, 900)),
    remove: (id) => new Promise((resolve, reject) => setTimeout(() => {
      const gone = used.find((mod) => mod.id === id);
      if (!gone) return reject('unsupported');
      used = used.filter((mod) => mod.id !== id);
      offers = offers.filter((o) => o.id !== id);
      const again = SCREENS.find((mod) => mod.id === id);
      available = [...available.filter((mod) => mod.id !== id), again ? listed(again, again.bytes) : id === FILES.id ? FILES_LISTED : id === TAXYEAR.id ? TAXYEAR_LISTED : DOCUMENTS_LISTED];
      resolve(status());
    }, 400)),
    // The preview holds no module's files, unless a look at a module put them under public/preview-modules/.
    read: async (id, path) => {
      const got = await fetch(`/preview-modules/${encodeURIComponent(id)}/${path.split('/').map(encodeURIComponent).join('/')}`).catch(() => null);
      if (!got?.ok || !(got.headers.get('content-type') ?? '').includes('javascript')) throw 'missing';
      return got.arrayBuffer();
    },
    repair: () => new Promise((resolve) => setTimeout(() => {
      if (now !== 'stuck') now = 'ok';
      resolve(status());
    }, 900)),
  };
  resetModules();
}
