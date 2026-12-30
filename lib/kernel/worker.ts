// The kernel's half inside a module's worker (docs/modules.md, "Code
// modules"). The page starts this script as a worker, one per module, and
// sends the module's own script after it (host.ts). This half closes the
// worker's ways out first, runs the module's script, calls its `activate`
// with a context, and from then on carries calls in and answers out.
//
// A worker has no bridge to the shell: no file, no key and no bank is in
// reach of a module but through what the page's half hands it. The page
// starts this worker inside a sealed frame (frame.ts), whose policy the
// engine holds: that is the wall. The network is closed here as well, in
// script (`lockdown`): a guard that gives a library a plain refusal, and no
// sandbox by itself. Script that means to get out
// can: a dynamic import() of an address cannot be closed from script, and
// what is closed here by assignment can be opened again the same way (a
// module's own worker has to wrap fetch itself, so it stays writable). A module is first-party code
// under MT-Media's signature; what keeps it honest is that signature and the
// review before it. A hard wall around its network needs a policy served
// with the worker's script, which comes with the service host.
//
// Built on its own into module-worker.js (scripts/build-desktop.mjs). It
// imports nothing of the app.

import type { ContractError, ContractMethod, ModuleContext, ModuleEntry } from './context.ts';
import { buffersIn, parseOffer, type FromWorker, type ToWorker } from './protocol.ts';

type Scope = {
  postMessage(message: FromWorker, transfer?: Transferable[]): void;
  addEventListener(type: string, listener: (event: never) => void): void;
  importScripts(...urls: string[]): void;
  close(): void;
  girovoModule?: ModuleEntry;
};
const scope = globalThis as unknown as Scope;

/**
 * Closes what a module needs none of: the network, other pages' channels and
 * the page's own storage. Addresses a script makes itself (blob:, data:)
 * stay, since that is how a module loads its own files. A worker the module
 * starts gets the same treatment before its script runs.
 *
 * Written to stand alone: its text is what a nested worker runs first, so it
 * may use nothing from outside itself.
 */
function lockdown(self: Record<string, unknown>): void {
  const own = (address: unknown): boolean => {
    const text = typeof address === 'string' ? address : address && typeof (address as { url?: unknown }).url === 'string' ? (address as { url: string }).url : String(address);
    return text.startsWith('blob:') || text.startsWith('data:');
  };
  const refuse = () => new TypeError('A module reaches no network.');
  const fetched = self.fetch as ((input: unknown, init?: unknown) => Promise<unknown>) | undefined;
  if (fetched) self.fetch = (input: unknown, init?: unknown) => (own(input) ? fetched.call(self, input, init) : Promise.reject(refuse()));
  for (const name of ['XMLHttpRequest', 'WebSocket', 'WebSocketStream', 'EventSource', 'WebTransport', 'RTCPeerConnection', 'BroadcastChannel', 'SharedWorker', 'indexedDB', 'caches']) {
    try {
      Object.defineProperty(self, name, { value: undefined, configurable: false, writable: false });
    } catch {
      /* not there, or not to be changed: nothing to close */
    }
  }
  const imported = self.importScripts as ((...urls: string[]) => void) | undefined;
  if (imported) {
    self.importScripts = (...urls: string[]) => {
      if (!urls.every(own)) throw refuse();
      imported.apply(self, urls);
    };
  }
  // A font from an address would be fetched: bytes and the module's own addresses only.
  const Font = self.FontFace as (new (family: string, source: unknown, descriptors?: unknown) => unknown) | undefined;
  if (Font) {
    const Guarded = function FontFace(family: string, source: unknown, descriptors?: unknown) {
      // Bytes are the font itself. Anything else is read as the text the engine makes of it.
      const bytes = source instanceof ArrayBuffer || ArrayBuffer.isView(source);
      const addresses = bytes ? [] : (String(source).match(/url\(\s*["']?[^)"']*/gi) ?? []);
      if (!addresses.every((address) => own(address.replace(/^url\(\s*["']?/i, '')))) throw refuse();
      return new Font(family, source, descriptors);
    };
    Guarded.prototype = Font.prototype;
    self.FontFace = Guarded;
  }
  const Real = self.Worker as (new (url: string, options?: { name?: string }) => unknown) | undefined;
  if (Real) {
    const text = lockdown.toString();
    self.Worker = function Nested(url: unknown, options?: { type?: string; name?: string }) {
      if (!own(url) || options?.type === 'module') throw refuse();
      const boot = `(${text})(self);importScripts(${JSON.stringify(String(url))});`;
      const blobs = self as unknown as { Blob: typeof Blob; URL: typeof URL };
      return new Real(blobs.URL.createObjectURL(new blobs.Blob([boot], { type: 'text/javascript' })), options?.name ? { name: options.name } : undefined);
    };
  }
}

lockdown(scope as unknown as Record<string, unknown>);

/** Where the page's half is: this worker's own channel, or the port a sealed frame handed on. */
let link: { postMessage(message: FromWorker, transfer?: Transferable[]): void } = scope;
const post = (message: FromWorker, transfer: Transferable[] = []) => link.postMessage(message, transfer);
const said = (err: unknown) => (err instanceof Error ? err.message : typeof err === 'string' ? err : JSON.stringify(err));

/** The contracts the module offers: name → its version and methods. */
const offered = new Map<string, { version: string; methods: Record<string, ContractMethod> }>();
/** Reads of the module's own files that wait for the page's answer. */
const reads = new Map<number, { resolve(bytes: ArrayBuffer): void; reject(err: Error): void }>();
/** What the module asked of Girovo and waits for. */
const asks = new Map<number, { resolve(output: unknown): void; reject(err: ContractError): void }>();
let asking = 0;
let reading = 0;
let started = false;
let dispose: (() => void | Promise<void>) | undefined;

function asContractError(contract: string, err: unknown): ContractError {
  const given = err as Partial<ContractError> | null;
  if (given && typeof given === 'object' && typeof given.code === 'string' && typeof given.message === 'string') {
    return { code: given.code, message: given.message, retry: given.retry === 'now' || given.retry === 'later' ? given.retry : 'never' };
  }
  return { code: `${contract}.failed`, message: said(err), retry: 'never' };
}

async function start(message: Extract<ToWorker, { t: 'start' }>): Promise<void> {
  const ctx: ModuleContext = {
    self: { id: message.id, version: message.version, realm: 'worker' },
    core: { api: message.core },
    provide(contract, methods) {
      const offer = parseOffer(contract);
      if (!offer) throw new Error(`"${contract}" names no contract and version`);
      // Only what the signed manifest says the module offers.
      if (message.provides[offer.name] !== offer.version) throw new Error(`${offer.name} ${offer.version} is not what this module's manifest offers`);
      offered.set(offer.name, { version: offer.version, methods });
    },
    host: {
      ask<Output>(contract: string, method: string, input?: unknown) {
        return new Promise<Output>((resolve, reject) => {
          asking += 1;
          asks.set(asking, { resolve: resolve as (output: unknown) => void, reject });
          try {
            post({ t: 'ask', n: asking, contract: String(contract), method: String(method), input });
          } catch (err) {
            asks.delete(asking);
            reject({ code: 'kernel.not-plain-data', message: said(err), retry: 'never' });
          }
        });
      },
    },
    files: {
      read(path) {
        return new Promise<ArrayBuffer>((resolve, reject) => {
          reading += 1;
          reads.set(reading, { resolve, reject });
          post({ t: 'read', n: reading, path });
        });
      },
    },
    log: (level, text) => post({ t: 'log', level: level === 'warn' || level === 'error' ? level : 'info', message: String(text).slice(0, 2000) }),
  };
  const url = URL.createObjectURL(new Blob([message.code], { type: 'text/javascript' }));
  try {
    scope.importScripts(url);
  } finally {
    URL.revokeObjectURL(url);
  }
  const entry = scope.girovoModule;
  if (!entry || typeof entry.activate !== 'function') throw new Error('the script leaves no girovoModule.activate');
  const left = await entry.activate(ctx);
  dispose = left && typeof left.dispose === 'function' ? () => left.dispose?.() : undefined;
  post({ t: 'ready', provides: Object.fromEntries([...offered].map(([name, { version }]) => [name, version])) });
}

async function call(message: Extract<ToWorker, { t: 'call' }>): Promise<void> {
  const contract = offered.get(message.contract);
  const method = contract && Object.prototype.hasOwnProperty.call(contract.methods, message.method) ? contract.methods[message.method] : undefined;
  if (typeof method !== 'function') {
    post({ t: 'result', n: message.n, error: { code: 'kernel.unknown-method', message: `${message.contract} has no ${message.method}`, retry: 'never' } });
    return;
  }
  try {
    const output = await method(message.input as never);
    post({ t: 'result', n: message.n, output }, buffersIn(output));
  } catch (err) {
    post({ t: 'result', n: message.n, error: asContractError(message.contract, err) });
  }
}

scope.addEventListener('message', (event: { data: ToWorker | { t: 'port' }; ports?: readonly MessagePort[] }) => {
  // Linked to a port, this worker hears the page there and nowhere else.
  if (link !== scope) return;
  const port = event.ports?.[0];
  if (event.data.t === 'port') {
    if (!port) return;
    link = port;
    port.onmessage = (told) => heard(told.data as ToWorker);
    return;
  }
  heard(event.data);
});

function heard(message: ToWorker): void {
  if (message.t === 'start') {
    if (started) return;
    started = true;
    start(message).catch((err) => post({ t: 'failed', message: said(err) }));
  } else if (message.t === 'call') {
    void call(message);
  } else if (message.t === 'answer') {
    const waiting = asks.get(message.n);
    asks.delete(message.n);
    if (message.error) waiting?.reject(message.error);
    else waiting?.resolve(message.output);
  } else if (message.t === 'file') {
    const waiting = reads.get(message.n);
    reads.delete(message.n);
    if (message.bytes) waiting?.resolve(message.bytes);
    else waiting?.reject(new Error(message.error ?? 'missing'));
  } else if (message.t === 'stop') {
    Promise.resolve()
      .then(() => dispose?.())
      .catch(() => {})
      .then(() => {
        post({ t: 'stopped' });
        scope.close();
      });
  }
}
scope.addEventListener('unhandledrejection', (event: { reason: unknown }) => post({ t: 'log', level: 'error', message: `unhandled: ${said(event.reason)}`.slice(0, 2000) }));
