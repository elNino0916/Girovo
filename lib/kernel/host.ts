// The kernel's half in the page (docs/modules.md, "Code modules"): starts a
// module's script in a worker of its own, wires the contracts it offers, and
// carries calls to it and answers back. The other half runs inside that
// worker (worker.ts).
//
// A module is started the first time one of its contracts is asked for, and
// its worker is ended once nothing was asked of it for a while: a module
// that loads a large library gives the memory back. A worker that fails or
// takes too long to come up is ended, and whoever asked hears why.
//
// This half knows nothing of the shell. Whoever uses it says where a
// module's files come from (`ModuleSource.read`): Core's store in the app
// (lib/kernel/modules.ts), a folder in a test.

import type { ContractError } from './context.ts';
import { buffersIn, type FromWorker, type ToWorker } from './protocol.ts';

/** A module as Core has it in use, and the way to its files. */
export type ModuleSource = {
  id: string;
  version: string;
  /** The script to run, a path inside the package. */
  entry: string;
  /** Contract → version, as the signed manifest says. */
  provides: Record<string, string>;
  /** The kinds of the user's data the signed manifest asks for. */
  data?: readonly string[];
  /** One file of the package, checked against the manifest by whoever hands it out. */
  read(path: string): Promise<ArrayBuffer>;
};

/** A failure a contract's call ended in, as the page throws it. */
export class ContractFailure extends Error {
  readonly code: string;
  readonly retry: ContractError['retry'];
  constructor(error: ContractError) {
    super(error.message);
    this.name = 'ContractFailure';
    this.code = error.code;
    this.retry = error.retry;
  }
}

export type CallOptions = {
  /** How long the answer may take. */
  timeoutMs?: number;
};

/** One contract of a running module. */
export type Remote = {
  module: { id: string; version: string };
  contract: string;
  /** The version of the contract the module offers. */
  version: string;
  call<T>(method: string, input: unknown, options?: CallOptions): Promise<T>;
};

export type HostOptions = {
  /** The kernel's worker script (module-worker.js). */
  workerUrl: string;
  /** Core's version, told to the module. */
  core: string;
  /** How long a module may take to come up. */
  startMs?: number;
  /** After this long without a call a module's worker is ended. */
  idleMs?: number;
  /** How long a call may take unless it says otherwise. */
  callMs?: number;
  log?(module: string, level: 'info' | 'warn' | 'error', message: string): void;
  /**
   * The kinds of data a contract's calls carry to a module, or null for a
   * contract the app does not know. With this set, a module is asked only
   * for a known contract whose kinds its manifest names. Left out, nothing
   * is checked: the tests' hosts.
   */
  carries?(contract: string): readonly string[] | null;
  /** How a worker is made: the app's is sealed in a frame (frame.ts). */
  spawn?(url: string, name: string): WorkerLike;
};

/** What the host needs of a worker. */
export type WorkerLike = {
  postMessage(message: ToWorker, transfer?: Transferable[]): void;
  terminate(): void;
  onmessage: ((event: { data: FromWorker }) => void) | null;
  onerror: ((event: { message?: string }) => void) | null;
};

type Waiting = { resolve(value: unknown): void; reject(err: Error): void; timer: ReturnType<typeof setTimeout> };

type Running = {
  source: ModuleSource;
  worker: WorkerLike;
  /** Settles when the module is up, with what it offers. */
  ready: Promise<Record<string, string>>;
  waiting: Map<number, Waiting>;
  idle: ReturnType<typeof setTimeout> | null;
  /** Runs out when the module does not come up in time. */
  slow: ReturnType<typeof setTimeout> | null;
  /** Tells whoever waits for the start that it will not come. */
  down(err: Error): void;
  ended: boolean;
};

const crashed = (id: string, message: string): ContractError => ({ code: 'kernel.module-ended', message: `${id}: ${message}`, retry: 'later' });

export class ModuleHost {
  private readonly running = new Map<string, Running>();
  private calls = 0;
  private readonly startMs: number;
  private readonly idleMs: number;
  private readonly callMs: number;
  private readonly options: HostOptions;

  constructor(options: HostOptions) {
    this.options = options;
    this.startMs = options.startMs ?? 15_000;
    this.idleMs = options.idleMs ?? 3 * 60_000;
    this.callMs = options.callMs ?? 120_000;
  }

  /** The modules whose workers run now. */
  active(): { id: string; version: string }[] {
    return [...this.running.values()].map((run) => ({ id: run.source.id, version: run.source.version }));
  }

  /**
   * The contract `name` of the module, started when it is not running. Throws
   * a ContractFailure when the module does not come up or does not offer it.
   */
  async use(source: ModuleSource, name: string): Promise<Remote> {
    // Before the module's script runs at all: what it was not granted, it is not asked for.
    const carried = this.options.carries ? this.options.carries(name) : [];
    const lacking = carried?.filter((kind) => !(source.data ?? []).includes(kind));
    if (!carried || lacking?.length) {
      throw new ContractFailure({
        code: 'kernel.not-granted',
        message: carried ? `${source.id} was not granted ${lacking?.join(', ')}, which ${name} carries` : `${name} is no contract Girovo knows`,
        retry: 'never',
      });
    }
    let run = this.running.get(source.id);
    // Another version is in use by now: the old worker goes once nothing waits on it.
    if (run && run.source.version !== source.version && run.waiting.size === 0) {
      this.end(run, 'replaced by another version');
      run = undefined;
    }
    run ??= this.start(source);
    const provides = await run.ready;
    const version = provides[name];
    if (!version) throw new ContractFailure({ code: 'kernel.no-contract', message: `${source.id} does not offer ${name}`, retry: 'never' });
    const started = run;
    return {
      module: { id: started.source.id, version: started.source.version },
      contract: name,
      version,
      call: <T>(method: string, input: unknown, options?: CallOptions) => this.call<T>(started, name, method, input, options),
    };
  }

  /** Ends a module's worker: after an update, a removal, or when the page lets go. */
  stop(id: string): void {
    const run = this.running.get(id);
    if (run) this.end(run, 'stopped');
  }

  stopAll(): void {
    for (const run of [...this.running.values()]) this.end(run, 'stopped');
  }

  private start(source: ModuleSource): Running {
    const spawn = this.options.spawn ?? ((url: string, name: string) => new Worker(url, { name }) as unknown as WorkerLike);
    const worker = spawn(this.options.workerUrl, source.id);
    let up: (provides: Record<string, string>) => void = () => {};
    let down: (err: Error) => void = () => {};
    const ready = new Promise<Record<string, string>>((resolve, reject) => {
      up = resolve;
      down = reject;
    });
    // Whoever asked hears of a failed start; a start nobody waits for any more fails quietly.
    ready.catch(() => {});
    const run: Running = { source, worker, ready, waiting: new Map(), idle: null, slow: null, down, ended: false };
    this.running.set(source.id, run);
    const giveUp = (message: string) => this.end(run, message);
    run.slow = setTimeout(() => giveUp('did not come up in time'), this.startMs);
    const came = (provides: Record<string, string>) => {
      if (run.slow) clearTimeout(run.slow);
      run.slow = null;
      up(provides);
    };
    /** A message for the worker; one that cannot be sent ends the module, since its answer would never come. */
    const send = (message: ToWorker, transfer: Transferable[] = []) => {
      if (run.ended) return;
      try {
        worker.postMessage(message, transfer);
      } catch (err) {
        giveUp(err instanceof Error ? err.message : 'a message could not be sent to it');
      }
    };

    worker.onerror = (event) => giveUp(event.message || 'its worker failed');
    worker.onmessage = ({ data }) => {
      if (run.ended) return;
      if (data.t === 'ready') {
        // The module offers what its manifest says: all of it. (Its worker's half lets it offer nothing else.)
        const missing = Object.entries(source.provides).find(([contract, version]) => data.provides[contract] !== version);
        if (missing) return giveUp(`it does not offer ${missing[0]} ${missing[1]}, which its manifest names`);
        came(data.provides);
        this.rest(run);
      } else if (data.t === 'failed') {
        giveUp(data.message);
      } else if (data.t === 'result') {
        const waiting = run.waiting.get(data.n);
        if (!waiting) return;
        run.waiting.delete(data.n);
        clearTimeout(waiting.timer);
        if (data.error) waiting.reject(new ContractFailure(data.error));
        else waiting.resolve(data.output);
        this.rest(run);
      } else if (data.t === 'read') {
        source.read(data.path).then(
          (bytes) => send({ t: 'file', n: data.n, bytes }, [bytes]),
          (err) => send({ t: 'file', n: data.n, error: typeof err === 'string' ? err : 'missing' }),
        );
      } else if (data.t === 'log') {
        // The level is the module's word: only the three there are.
        const level = data.level === 'warn' || data.level === 'error' ? data.level : 'info';
        this.options.log?.(source.id, level, String(data.message));
      }
    };

    source.read(source.entry).then(
      (code) => send({ t: 'start', id: source.id, version: source.version, core: this.options.core, provides: source.provides, code }, [code]),
      (err) => giveUp(`its script could not be read (${typeof err === 'string' ? err : 'missing'})`),
    );
    return run;
  }

  private call<T>(run: Running, contract: string, method: string, input: unknown, options?: CallOptions): Promise<T> {
    if (run.ended) return Promise.reject(new ContractFailure(crashed(run.source.id, 'its worker has ended')));
    if (run.idle) clearTimeout(run.idle);
    run.idle = null;
    this.calls += 1;
    const n = this.calls;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        run.waiting.delete(n);
        reject(new ContractFailure({ code: 'kernel.timeout', message: `${contract}.${method} took too long`, retry: 'later' }));
        // A module that does not answer is not asked again in this state.
        this.end(run, 'a call was not answered in time');
      }, options?.timeoutMs ?? this.callMs);
      run.waiting.set(n, { resolve: resolve as (value: unknown) => void, reject, timer });
      try {
        run.worker.postMessage({ t: 'call', n, contract, method, input }, buffersIn(input));
      } catch (err) {
        run.waiting.delete(n);
        clearTimeout(timer);
        reject(new ContractFailure({ code: 'kernel.not-plain-data', message: err instanceof Error ? err.message : 'the input could not be sent', retry: 'never' }));
        this.rest(run);
      }
    });
  }

  /** Nothing waits on the module: its worker goes after a while. */
  private rest(run: Running): void {
    if (run.ended || run.waiting.size > 0 || this.idleMs <= 0) return;
    if (run.idle) clearTimeout(run.idle);
    run.idle = setTimeout(() => this.end(run, 'idle'), this.idleMs);
  }

  private end(run: Running, why: string): void {
    if (run.ended) return;
    run.ended = true;
    if (run.idle) clearTimeout(run.idle);
    if (run.slow) clearTimeout(run.slow);
    run.slow = null;
    // Whoever still waits for the start hears now, not when its time runs out.
    run.down(new ContractFailure(crashed(run.source.id, why)));
    if (this.running.get(run.source.id) === run) this.running.delete(run.source.id);
    for (const [, waiting] of run.waiting) {
      clearTimeout(waiting.timer);
      waiting.reject(new ContractFailure(crashed(run.source.id, why)));
    }
    run.waiting.clear();
    // A word first, so the module can let go of what it holds; the worker ends either way.
    try {
      run.worker.postMessage({ t: 'stop' });
    } catch {
      /* already gone */
    }
    setTimeout(() => run.worker.terminate(), 500);
  }
}
