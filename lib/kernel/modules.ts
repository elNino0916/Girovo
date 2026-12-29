// The kernel in the app: one host for the page, fed from Core's store through
// the desktop shell (window.electronModules, src-tauri/src/modules.rs).
//
// A feature asks for a contract, never for a module. Which module offers it
// is read from what Core reports in use; where nothing does, the channel's
// list may name a module to install (docs/modules.md, "Code modules").

import type { ModuleAvailable, ModuleInUse, ModulesStatus } from '@/types/electron-window';
import { ModuleHost, type Remote } from './host';
import { serves } from './protocol';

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

/** The module in use that offers `contract` at `major` and passes its check. */
export function providerOf(status: ModulesStatus | null, contract: string, major: number): ModuleInUse | null {
  return status?.modules.find((m) => m.state === 'ok' && !!m.version && !!m.script && !!m.provides[contract] && serves(m.provides[contract], major)) ?? null;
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
    log: (id, level, message) => console[level](`[module ${id}] ${message}`),
  });
  const { id } = module;
  return host.use(
    {
      id,
      version: module.version,
      entry: module.script,
      provides: module.provides,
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
