// The kernel in the app: one host for the page, fed from Core's store through
// the desktop shell (window.electronModules, src-tauri/src/modules.rs).
//
// A feature asks for a contract, never for a module. Which module offers it
// is read from what Core reports in use; where nothing does, the channel's
// list may name a module to install (docs/modules.md, "Code modules").

import type { ModuleAvailable, ModuleInUse, ModulesStatus } from '@/types/electron-window';
import { CONTRACT_DATA, notGranted } from '../contracts/index.ts';
import { SealedWorker } from './frame.ts';
import { ModuleHost, type Remote } from './host.ts';
import { serves } from './protocol.ts';

/** The kernel's worker script, beside the page (scripts/build-kernel.mjs). */
const WORKER_URL = '/module-worker.js';

let host: ModuleHost | null = null;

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
export async function openContract(status: ModulesStatus | null, contract: string, major: number): Promise<Remote> {
  const bridge = typeof window !== 'undefined' ? window.electronModules : undefined;
  const module = providerOf(status, contract, major);
  if (!bridge || !status || !module?.version || !module.script) throw new NoProvider(contract);
  host ??= new ModuleHost({
    workerUrl: WORKER_URL,
    core: status.core,
    carries: (name) => (Object.prototype.hasOwnProperty.call(CONTRACT_DATA, name) ? CONTRACT_DATA[name] : null),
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
      read: async (path) => {
        const bytes = (await bridge.read(id, path)) as ArrayBuffer | ArrayBufferView;
        // The worker takes the buffer over: a view's own bytes, never a larger buffer it looks into.
        return bytes instanceof ArrayBuffer ? bytes : (bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
      },
    },
    contract,
  );
}

/** Ends a module's worker: it was removed, or another version of it is in use. */
export function stopModule(id: string): void {
  host?.stop(id);
}
