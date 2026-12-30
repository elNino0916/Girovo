// The kernel in the app: one host for the page, fed from Core's store through
// the desktop shell (window.electronModules, src-tauri/src/modules.rs).
//
// A feature asks for a contract, never for a module. Which module offers it
// is read from what Core reports in use; where nothing does, the channel's
// list may name a module to install (docs/modules.md, "Code modules").

import type { ModuleAvailable, ModuleInUse, ModulesStatus } from '@/types/electron-window';
import { CONTRACT_DATA, notGranted } from '../contracts/index.ts';
import { HOST_DATA, HOST_VERSIONS } from '../contracts/host.ts';
import { SealedWorker } from './frame.ts';
import { ModuleHost, type Remote } from './host.ts';
import { serves } from './protocol.ts';

/** The kernel's worker script, beside the page (scripts/build-kernel.mjs). */
const WORKER_URL = '/module-worker.js';

let host: ModuleHost | null = null;

/**
 * What Girovo answers a module that asks (lib/contracts/host.ts). The app
 * sets it once it holds the data (components/modules/ModuleBroker.tsx);
 * until then, and on a platform without it, a module that asks is told so.
 */
export type HostAnswers = (module: { id: string; version: string }, contract: string, method: string, input: unknown) => Promise<unknown>;
let answers: HostAnswers | null = null;
export function setHostAnswers(next: HostAnswers | null): void {
  answers = next;
}

const own = <T,>(map: Readonly<Record<string, T>>, name: string): T | null => (Object.prototype.hasOwnProperty.call(map, name) ? map[name] : null);

/** Nothing in use offers the contract. */
export class NoProvider extends Error {
  readonly contract: string;
  constructor(contract: string) {
    super(`no module in use offers ${contract}`);
    this.name = 'NoProvider';
    this.contract = contract;
  }
}

const offers = (m: ModuleInUse, contract: string, major: number): boolean =>
  m.state === 'ok' && !!m.version && !!m.script && !!m.provides[contract] && serves(m.provides[contract], major);

/** The modules in use that fill the place `slot` with a page of their own and can be asked. */
export function pagesFor(status: ModulesStatus | null, slot: string, major: number): ModuleInUse[] {
  return (status?.modules ?? []).filter((m) => offers(m, slot, major) && !heldBack(m, slot));
}

/**
 * Why a module in use is not asked for `contract`: its version was taken
 * back for security ('stopped'), or its manifest does not name the data the
 * contract carries ('access'). Null when it can be asked.
 */
export function heldBack(module: ModuleInUse, contract: string): 'stopped' | 'access' | null {
  if (module.stopped) return 'stopped';
  return notGranted(contract, module.data ?? [])?.length === 0 ? null : 'access';
}

/** The module in use that offers `contract` at `major`, passes its check and can be asked. */
export function providerOf(status: ModulesStatus | null, contract: string, major: number): ModuleInUse | null {
  return status?.modules.find((m) => offers(m, contract, major) && !heldBack(m, contract)) ?? null;
}

/** The module in use that offers `contract` and is held back, with the reason: a newer version of it is what helps. */
export function heldProvider(status: ModulesStatus | null, contract: string, major: number): { module: ModuleInUse; why: 'stopped' | 'access' } | null {
  if (providerOf(status, contract, major)) return null;
  const module = status?.modules.find((m) => offers(m, contract, major));
  const why = module ? heldBack(module, contract) : null;
  return module && why ? { module, why } : null;
}

/** The module the channel's list has for `contract` at `major`, when none is in use. */
export function availableFor(available: readonly ModuleAvailable[], contract: string, major: number): ModuleAvailable | null {
  return available.find((m) => !!m.provides[contract] && serves(m.provides[contract], major)) ?? null;
}

/**
 * The contract of the module in use that offers it, its worker started when
 * it is not running. Throws NoProvider where no module does, and a
 * ContractFailure when the module does not come up.
 */
export async function openContract(status: ModulesStatus | null, contract: string, major: number, only?: string): Promise<Remote> {
  const bridge = typeof window !== 'undefined' ? window.electronModules : undefined;
  // `only`: this module's, where several fill the same place (pages).
  const module = only ? pagesFor(status, contract, major).find((m) => m.id === only) ?? null : providerOf(status, contract, major);
  if (!bridge || !status || !module?.version || !module.script) throw new NoProvider(contract);
  host ??= new ModuleHost({
    workerUrl: WORKER_URL,
    core: status.core,
    carries: (name) => own(CONTRACT_DATA, name),
    offers: {
      version: (name) => own(HOST_VERSIONS, name),
      carries: (name) => own(HOST_DATA, name),
      answer: (from, name, method, input) => {
        if (!answers) throw new Error('Girovo is not ready to answer');
        return answers(from, name, method, input);
      },
    },
    log: (id, level, message) => console[level](`[module ${id}] ${message}`),
    // Behind the wall: a frame of no origin, under a policy with no address in it.
    spawn: (url, name) => new SealedWorker(url, name),
  });
  const { id } = module;
  return host.use(
    {
      id,
      version: module.version,
      entry: module.script,
      provides: module.provides,
      data: module.data ?? [],
      uses: module.uses ?? {},
      read: async (path) => {
        const bytes = (await bridge.read(id, path)) as ArrayBuffer | ArrayBufferView;
        // The worker takes the buffer over: a view's own bytes, never a larger buffer it looks into.
        return bytes instanceof ArrayBuffer ? bytes : (bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
      },
    },
    contract,
  );
}

/** Keeps a running module from the idle end while its page is open; the answer lets it go. */
export function holdModule(id: string): () => void {
  return host?.hold(id) ?? (() => {});
}

/** Ends a module's worker: it was removed, or another version of it is in use. */
export function stopModule(id: string): void {
  host?.stop(id);
}

/**
 * Ends every module's worker. A profile was signed out: what a module read
 * while it was signed in goes with its worker, and the next profile's asks
 * are answered to a module that has seen nothing.
 */
export function stopModules(): void {
  host?.stopAll();
}
