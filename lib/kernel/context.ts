// What a module's code sees of Girovo (docs/modules.md, "Code modules").
//
// A code module is one script that Core hands to a worker of its own. The
// script leaves `girovoModule.activate` on the worker's global, and the
// kernel calls it once with this context. The module has no other way out:
// the worker has no bridge to the shell, and what it offers and reads goes
// through here.
//
// This file is the whole surface a module is built against. It is copied
// into a module's sources (the modules' repository), never imported across:
// a module depends on this contract and on no file of the app.

/** The kernel's own version, as a module's `requires.core` ranges over it (Core's CORE_API). */
export type CoreApi = string;

/** A failure across a contract: data, so it survives the way between two scripts that share no class. */
export type ContractError = {
  /** Namespaced by its contract: "documents.unreadable". */
  code: string;
  message: string;
  /** Whether the same call may fare better: now, after something changed, or never. */
  retry: 'now' | 'later' | 'never';
};

/** One method of a contract: plain data in, plain data out. Buffers travel as they are. */
export type ContractMethod = (input: never) => unknown | Promise<unknown>;

export interface ModuleContext {
  self: { id: string; version: string; realm: 'worker' };
  core: { api: CoreApi };
  /**
   * Offers a contract under its name and version, "documents.read@1.0.0".
   * Only what the module's manifest lists under `provides` is taken.
   */
  provide(contract: string, methods: Record<string, ContractMethod>): void;
  /**
   * Asks Girovo through one of its own contracts, "girovo.bookings". The
   * module's manifest names each under `requires.contracts`. Rejects with a
   * ContractError: "kernel.not-granted" where the manifest does not name
   * the contract or the data it carries.
   */
  host: {
    ask<Output = unknown>(contract: string, method: string, input?: unknown): Promise<Output>;
  };
  /** The module's own files, as its package brought them, each checked against the signed manifest on the way. */
  files: {
    read(path: string): Promise<ArrayBuffer>;
  };
  log(level: 'info' | 'warn' | 'error', message: string): void;
}

/** What `activate` may answer: how the module lets go of what it holds before its worker ends. */
export type Deactivate = { dispose?(): void | Promise<void> };

/** The global a module's script leaves behind. */
export type ModuleEntry = { activate(ctx: ModuleContext): void | Deactivate | Promise<void | Deactivate> };

/** Throws what a contract's caller gets as its failure. */
export function fail(code: string, message: string, retry: ContractError['retry'] = 'never'): never {
  throw { code, message, retry } satisfies ContractError;
}
