// The kernel's page half against a worker that is played by the test: what
// is sent to a module, what the host makes of its answers, and when a
// module's worker is ended. The real pair (host and worker.ts with a real
// module in a browser) is proved apart from this, headlessly.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ContractFailure, ModuleHost, type ModuleSource, type WorkerLike } from './host.ts';
import { heldProvider, providerOf } from './modules.ts';
import { buffersIn, parseOffer, serves, type FromWorker, type ToWorker } from './protocol.ts';

/** A worker whose module is a function: it answers what the host sends. */
class FakeWorker implements WorkerLike {
  onmessage: ((event: { data: FromWorker }) => void) | null = null;
  onerror: ((event: { message?: string }) => void) | null = null;
  readonly got: ToWorker[] = [];
  readonly transferred: Transferable[][] = [];
  terminated = false;
  private readonly play: (message: ToWorker, say: (answer: FromWorker) => void) => void;
  constructor(play: (message: ToWorker, say: (answer: FromWorker) => void) => void) {
    this.play = play;
  }
  postMessage(message: ToWorker, transfer: Transferable[] = []): void {
    this.got.push(message);
    this.transferred.push(transfer);
    queueMicrotask(() => this.play(message, (answer) => queueMicrotask(() => this.onmessage?.({ data: answer }))));
  }
  terminate(): void {
    this.terminated = true;
  }
}

const source = (provides: Record<string, string> = { 'echo.say': '1.0.0' }): ModuleSource => ({
  id: 'test-echo',
  version: '1.0.0',
  entry: 'module.js',
  provides,
  read: async (path) => {
    if (path === 'module.js') return new TextEncoder().encode('/* script */').buffer as ArrayBuffer;
    throw 'missing';
  },
});

/** A module that offers what it is told to and echoes every call. */
const echo = (offers: Record<string, string> = { 'echo.say': '1.0.0' }) => (message: ToWorker, say: (answer: FromWorker) => void) => {
  if (message.t === 'start') say({ t: 'ready', provides: offers });
  if (message.t === 'call') say({ t: 'result', n: message.n, output: { method: message.method, input: message.input } });
};

function hostWith(play: (message: ToWorker, say: (answer: FromWorker) => void) => void, options: { startMs?: number; idleMs?: number; callMs?: number } = {}) {
  const workers: FakeWorker[] = [];
  const host = new ModuleHost({
    workerUrl: '/module-worker.js',
    core: '1.1.0',
    idleMs: 0,
    ...options,
    spawn: () => {
      const worker = new FakeWorker(play);
      workers.push(worker);
      return worker;
    },
  });
  return { host, workers };
}

const failure = (code: string) => (err: unknown) => err instanceof ContractFailure && err.code === code;

test('a module is started on first use, told who it is, and asked through its contract', async () => {
  const { host, workers } = hostWith(echo());
  assert.equal(workers.length, 0);
  const remote = await host.use(source(), 'echo.say');
  assert.equal(workers.length, 1);
  const start = workers[0].got[0];
  assert.equal(start.t, 'start');
  assert.deepEqual(start.t === 'start' && [start.id, start.version, start.core, start.provides], ['test-echo', '1.0.0', '1.1.0', { 'echo.say': '1.0.0' }]);
  assert.equal(remote.version, '1.0.0');
  assert.deepEqual(await remote.call('hello', { a: 1 }), { method: 'hello', input: { a: 1 } });
  // A second use asks the same worker.
  await host.use(source(), 'echo.say');
  assert.equal(workers.length, 1);
  assert.deepEqual(host.active(), [{ id: 'test-echo', version: '1.0.0' }]);
  host.stopAll();
  assert.deepEqual(host.active(), []);
});

test('the bytes of a call go to the module without a copy', async () => {
  const { host, workers } = hostWith(echo());
  const remote = await host.use(source(), 'echo.say');
  const bytes = new Uint8Array([1, 2, 3]).buffer;
  await remote.call('read', { bytes, more: [{ other: new ArrayBuffer(2) }] });
  assert.equal(workers[0].transferred.at(-1)?.length, 2);
  assert.equal(workers[0].transferred.at(-1)?.[0], bytes);
  host.stopAll();
});

test('a module that offers something other than its manifest says is ended', async () => {
  const cases: Record<string, string>[] = [{}, { 'echo.say': '2.0.0' }, { 'other.thing': '1.0.0' }];
  for (const offers of cases) {
    const { host, workers } = hostWith(echo(offers));
    await assert.rejects(host.use(source(), 'echo.say'), failure('kernel.module-ended'));
    assert.deepEqual(host.active(), []);
    assert.equal(workers[0].got.at(-1)?.t, 'stop');
  }
});

test('a contract the module does not offer is refused, and the module stays up', async () => {
  const { host } = hostWith(echo());
  await assert.rejects(host.use(source(), 'documents.read'), failure('kernel.no-contract'));
  assert.equal(host.active().length, 1);
  host.stopAll();
});

test('a module that does not come up, or says it failed, is ended and may be tried again', async () => {
  const silent = hostWith(() => {}, { startMs: 20 });
  await assert.rejects(silent.host.use(source(), 'echo.say'), failure('kernel.module-ended'));
  assert.deepEqual(silent.host.active(), []);

  let fails = true;
  const moody = hostWith((message, say) => {
    if (message.t !== 'start') return echo()(message, say);
    if (fails) say({ t: 'failed', message: 'its script threw' });
    else say({ t: 'ready', provides: { 'echo.say': '1.0.0' } });
  });
  await assert.rejects(moody.host.use(source(), 'echo.say'), /its script threw/);
  fails = false;
  const remote = await moody.host.use(source(), 'echo.say');
  assert.equal(moody.workers.length, 2);
  assert.deepEqual(await remote.call('again', null), { method: 'again', input: null });
  moody.host.stopAll();
});

test('a script that cannot be read ends the start', async () => {
  const { host } = hostWith(echo());
  await assert.rejects(host.use({ ...source(), entry: 'gone.js' }, 'echo.say'), /could not be read \(missing\)/);
});

test('a call that is not answered in time fails, and the module is ended', async () => {
  const { host, workers } = hostWith((message, say) => {
    if (message.t === 'start') say({ t: 'ready', provides: { 'echo.say': '1.0.0' } });
  });
  const remote = await host.use(source(), 'echo.say');
  await assert.rejects(remote.call('slow', null, { timeoutMs: 20 }), failure('kernel.timeout'));
  assert.deepEqual(host.active(), []);
  await assert.rejects(remote.call('after', null), failure('kernel.module-ended'));
  // The next use starts a worker of its own.
  await host.use(source(), 'echo.say');
  assert.equal(workers.length, 2);
  host.stopAll();
});

test('a failure the module reports keeps its code and its advice', async () => {
  const { host } = hostWith((message, say) => {
    if (message.t === 'start') say({ t: 'ready', provides: { 'echo.say': '1.0.0' } });
    if (message.t === 'call') say({ t: 'result', n: message.n, error: { code: 'documents.unreadable', message: 'not a PDF', retry: 'never' } });
  });
  const remote = await host.use(source(), 'echo.say');
  await assert.rejects(remote.call('x', null), (err: unknown) => err instanceof ContractFailure && err.code === 'documents.unreadable' && err.retry === 'never' && err.message === 'not a PDF');
  host.stopAll();
});

test('stopping a module fails what still waits on it', async () => {
  const { host, workers } = hostWith((message, say) => {
    if (message.t === 'start') say({ t: 'ready', provides: { 'echo.say': '1.0.0' } });
  });
  const remote = await host.use(source(), 'echo.say');
  const waiting = remote.call('never', null);
  host.stop('test-echo');
  await assert.rejects(waiting, failure('kernel.module-ended'));
  assert.equal(workers[0].got.at(-1)?.t, 'stop');
});

test('stopping a module that is still coming up tells whoever waits at once', async () => {
  const { host } = hostWith(() => {}, { startMs: 5000 });
  const waiting = host.use(source(), 'echo.say');
  await new Promise((resolve) => setTimeout(resolve, 10));
  const before = Date.now();
  host.stop('test-echo');
  await assert.rejects(waiting, failure('kernel.module-ended'));
  assert.ok(Date.now() - before < 1000);
});

test('a log line with a level there is not is an info line', async () => {
  const lines: string[] = [];
  const workers: FakeWorker[] = [];
  const host = new ModuleHost({
    workerUrl: '/module-worker.js',
    core: '1.1.0',
    idleMs: 0,
    log: (id, level, message) => lines.push(`${id} ${level} ${message}`),
    spawn: () => {
      const worker = new FakeWorker((message, say) => {
        if (message.t !== 'start') return;
        say({ t: 'log', level: 'warning' as 'warn', message: 'odd' });
        say({ t: 'log', level: 'error', message: 'bad' });
        say({ t: 'ready', provides: { 'echo.say': '1.0.0' } });
      });
      workers.push(worker);
      return worker;
    },
  });
  await host.use(source(), 'echo.say');
  assert.deepEqual(lines, ['test-echo info odd', 'test-echo error bad']);
  host.stopAll();
});

test('a module nobody asks is ended after a while', async () => {
  const { host } = hostWith(echo(), { idleMs: 20 });
  const remote = await host.use(source(), 'echo.say');
  await remote.call('once', null);
  assert.equal(host.active().length, 1);
  await new Promise((resolve) => setTimeout(resolve, 60));
  assert.deepEqual(host.active(), []);
});

test('a file the module asks for comes from its own package, and a missing one is said', async () => {
  const answers: ToWorker[] = [];
  const { host } = hostWith((message, say) => {
    if (message.t === 'start') {
      say({ t: 'read', n: 1, path: 'module.js' });
      say({ t: 'read', n: 2, path: '../secret' });
    }
    if (message.t === 'file') {
      answers.push(message);
      if (answers.length === 2) say({ t: 'ready', provides: { 'echo.say': '1.0.0' } });
    }
  });
  await host.use(source(), 'echo.say');
  const [first, second] = [...answers].sort((a, b) => (a.t === 'file' && b.t === 'file' ? a.n - b.n : 0));
  assert.ok(first.t === 'file' && first.bytes instanceof ArrayBuffer && !first.error);
  assert.ok(second.t === 'file' && !second.bytes && second.error === 'missing');
  host.stopAll();
});

test('what a contract version serves, and how an offer is read', () => {
  assert.equal(serves('1.0.0', 1), true);
  assert.equal(serves('1.4.2', 1, 3), true);
  assert.equal(serves('1.2.0', 1, 3), false);
  assert.equal(serves('2.0.0', 1), false);
  assert.equal(serves('nonsense', 1), false);
  assert.deepEqual(parseOffer('documents.read@1.0.0'), { name: 'documents.read', version: '1.0.0' });
  assert.equal(parseOffer('documents.read'), null);
  const a = new ArrayBuffer(1);
  assert.deepEqual(buffersIn({ a, list: [a, { view: new Uint8Array(4) }] }).length >= 1, true);
});

test('a module is asked only for a contract whose data its manifest names, and its script is not started for any other', async () => {
  const workers: FakeWorker[] = [];
  const host = new ModuleHost({
    workerUrl: '/module-worker.js',
    core: '1.2.0',
    idleMs: 0,
    carries: (contract) => ({ 'echo.say': ['bookings', 'accounts'], 'echo.plain': [] } as Record<string, string[]>)[contract] ?? null,
    spawn: () => {
      const worker = new FakeWorker(echo({ 'echo.say': '1.0.0', 'echo.plain': '1.0.0', 'echo.unknown': '1.0.0' }));
      workers.push(worker);
      return worker;
    },
  });
  const offered = { 'echo.say': '1.0.0', 'echo.plain': '1.0.0', 'echo.unknown': '1.0.0' };
  await assert.rejects(host.use(source(offered), 'echo.say'), failure('kernel.not-granted'));
  await assert.rejects(host.use({ ...source(offered), data: ['bookings'] }, 'echo.say'), failure('kernel.not-granted'));
  // A contract the app does not know carries who knows what: nobody is asked for it.
  await assert.rejects(host.use({ ...source(offered), data: ['bookings', 'accounts', 'documents'] }, 'echo.unknown'), failure('kernel.not-granted'));
  assert.equal(workers.length, 0);
  const remote = await host.use({ ...source(offered), data: ['accounts', 'bookings'] }, 'echo.say');
  assert.deepEqual(await remote.call('say', 1), { method: 'say', input: 1 });
  // One that carries nothing needs no grant.
  assert.equal((await host.use(source(offered), 'echo.plain')).contract, 'echo.plain');
  host.stopAll();
});

test('which module in use is asked, and why another is held back', () => {
  const module = (over: Record<string, unknown>) => ({
    id: 'girovo-documents', version: '1.0.1', name: {}, summary: {}, kind: 'service', state: 'ok', problem: null, detail: null, signedBy: 'next', required: false,
    bytes: 1, files: 1, publisher: 'MT-Media', dir: null, provides: { 'documents.read': '1.0.0' }, script: 'module.js', uses: {}, icon: null, data: ['documents'], withdrawn: null, stopped: false, ...over,
  });
  const status = (m: unknown) => ({ core: '1.2.0', generation: 1, confirmed: true, previous: null, previousCreated: null, usable: true, modules: [m] }) as never;
  assert.equal(providerOf(status(module({})), 'documents.read', 1)?.id, 'girovo-documents');
  assert.equal(heldProvider(status(module({})), 'documents.read', 1), null);
  // A version from before modules named their data: held until its update.
  assert.equal(providerOf(status(module({ data: [] })), 'documents.read', 1), null);
  assert.equal(heldProvider(status(module({ data: [] })), 'documents.read', 1)?.why, 'access');
  assert.equal(providerOf(status(module({ stopped: true, withdrawn: 'security' })), 'documents.read', 1), null);
  assert.equal(heldProvider(status(module({ stopped: true, withdrawn: 'security' })), 'documents.read', 1)?.why, 'stopped');
  // Taken back as faulty: told, and still asked.
  assert.equal(providerOf(status(module({ withdrawn: 'fault' })), 'documents.read', 1)?.id, 'girovo-documents');
  // A broken copy is neither.
  assert.equal(heldProvider(status(module({ state: 'broken' })), 'documents.read', 1), null);
});

test('a module that asks Girovo is answered only for what its manifest names, at its version, with its data', async () => {
  const asked: unknown[] = [];
  const answers: FromWorker[] = [];
  const workers: FakeWorker[] = [];
  // The module asks once it is called: each call's input is the ask to make.
  const play = (message: ToWorker, say: (answer: FromWorker) => void) => {
    if (message.t === 'start') say({ t: 'ready', provides: { 'echo.say': '1.0.0' } });
    if (message.t === 'call') {
      const ask = message.input as { contract: string; n: number };
      say({ t: 'ask', n: ask.n, contract: ask.contract, method: 'list', input: { n: ask.n } });
      say({ t: 'result', n: message.n, output: null });
    }
    if (message.t === 'answer') answers.push(message as unknown as FromWorker);
  };
  const host = new ModuleHost({
    workerUrl: '/module-worker.js',
    core: '1.3.0',
    idleMs: 0,
    spawn: () => {
      const worker = new FakeWorker(play);
      workers.push(worker);
      return worker;
    },
    offers: {
      version: (contract) => ({ 'girovo.bookings': '1.2.0', 'girovo.files': '1.0.0', 'girovo.old': '2.0.0', 'girovo.breaks': '1.0.0' })[contract] ?? null,
      carries: (contract) => ({ 'girovo.bookings': ['bookings', 'accounts'], 'girovo.files': [], 'girovo.old': [], 'girovo.breaks': [] })[contract] ?? null,
      answer: async (module, contract, method, input) => {
        asked.push([module.id, contract, method, input]);
        if (contract === 'girovo.breaks') throw new Error('a secret of Girovo\'s own');
        return { ok: contract };
      },
    },
  });
  const module = {
    ...source(),
    data: ['bookings'],
    uses: { 'girovo.bookings': '^1.0', 'girovo.files': '^1.0', 'girovo.old': '^1.0', 'girovo.breaks': '^1' },
  };
  const remote = await host.use(module, 'echo.say');
  const answerTo = async (contract: string, n: number) => {
    await remote.call('say', { contract, n });
    await new Promise((resolve) => setTimeout(resolve, 5));
    return workers[0].got.find((m) => m.t === 'answer' && m.n === n) as Extract<ToWorker, { t: 'answer' }>;
  };
  // Named, offered in range, and it carries nothing: answered.
  assert.deepEqual((await answerTo('girovo.files', 1)).output, { ok: 'girovo.files' });
  // Named, but it carries accounts, which the manifest does not ask for.
  assert.equal((await answerTo('girovo.bookings', 2)).error?.code, 'kernel.not-granted');
  // Not named in the manifest, not offered by Girovo, and offered at another major.
  assert.equal((await answerTo('girovo.receipts', 3)).error?.code, 'kernel.not-granted');
  assert.equal((await answerTo('girovo.nothing', 4)).error?.code, 'kernel.not-granted');
  assert.equal((await answerTo('girovo.old', 5)).error?.code, 'kernel.not-granted');
  // A failure inside Girovo's answer does not carry its words to the module.
  const broke = (await answerTo('girovo.breaks', 6)).error;
  assert.deepEqual([broke?.code, broke?.message.includes('secret')], ['girovo.breaks.failed', false]);
  // Only the two that passed reached Girovo's answer at all.
  assert.deepEqual(asked.map((a) => (a as unknown[])[1]), ['girovo.files', 'girovo.breaks']);
  host.stopAll();

  // A host that offers nothing refuses every ask.
  const bare = hostWith(play);
  const alone = await bare.host.use(module, 'echo.say');
  await alone.call('say', { contract: 'girovo.files', n: 9 });
  await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal((bare.workers[0].got.find((m) => m.t === 'answer') as Extract<ToWorker, { t: 'answer' }>).error?.code, 'kernel.not-granted');
  bare.host.stopAll();
});

test('a module with something open is not ended for being idle until it is let go', async () => {
  const { host, workers } = hostWith(echo(), { idleMs: 15 });
  const remote = await host.use(source(), 'echo.say');
  await remote.call('say', 1);
  const release = host.hold('test-echo');
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(host.active().length, 1, 'held: still running');
  release();
  release();
  await new Promise((resolve) => setTimeout(resolve, 50));
  assert.equal(host.active().length, 0, 'let go: ended after a while');
  assert.ok(workers[0].got.some((m) => m.t === 'stop'));
});

/** A host whose answers are the test's, for a module that asks what each call tells it to. */
function askingHost(answer: (contract: string, method: string, input: unknown) => Promise<unknown>, options: { callMs?: number; idleMs?: number } = {}) {
  const workers: FakeWorker[] = [];
  const says: ((message: FromWorker) => void)[] = [];
  const play = (message: ToWorker, say: (answer: FromWorker) => void) => {
    says[0] = say;
    if (message.t === 'start') say({ t: 'ready', provides: { 'echo.say': '1.0.0' } });
    if (message.t === 'call') {
      const plan = message.input as { asks?: number; then?: 'wait' };
      for (let i = 0; i < (plan.asks ?? 0); i += 1) say({ t: 'ask', n: 100 + i, contract: 'girovo.files', method: 'save', input: i });
      if (plan.then !== 'wait') say({ t: 'result', n: message.n, output: null });
      else pending.push(message.n);
    }
    // The module answers its call once Girovo has answered its ask.
    if (message.t === 'answer' && pending.length) say({ t: 'result', n: pending.shift()!, output: message.output ?? message.error?.code });
  };
  const pending: number[] = [];
  const host = new ModuleHost({
    workerUrl: '/module-worker.js',
    core: '1.3.0',
    idleMs: 0,
    ...options,
    spawn: () => {
      const worker = new FakeWorker(play);
      workers.push(worker);
      return worker;
    },
    offers: { version: () => '1.0.0', carries: () => [], answer: (_module, contract, method, input) => answer(contract, method, input) },
  });
  const module = { ...source(), data: [], uses: { 'girovo.files': '^1.0' } };
  const answersOf = () => workers[0].got.filter((m): m is Extract<ToWorker, { t: 'answer' }> => m.t === 'answer');
  return { host, module, workers, answersOf, say: (message: FromWorker) => says[0](message) };
}
const soon = (ms = 5) => new Promise((resolve) => setTimeout(resolve, ms));

test('a module asks Girovo only while Girovo has asked it, or holds it open', async () => {
  let reached = 0;
  const m = askingHost(async () => {
    reached += 1;
    return 'ok';
  });
  const remote = await m.host.use(m.module, 'echo.say');
  await remote.call('say', {});
  // Nobody called it and nothing of its is open: an ask out of nowhere is not answered.
  m.say({ t: 'ask', n: 1, contract: 'girovo.files', method: 'save', input: null });
  await soon();
  assert.deepEqual([m.answersOf().at(-1)?.error?.code, reached], ['kernel.not-active', 0]);
  // Its page is open: it may ask.
  const release = m.host.hold('test-echo');
  m.say({ t: 'ask', n: 2, contract: 'girovo.files', method: 'save', input: null });
  await soon();
  assert.deepEqual([m.answersOf().at(-1)?.output, reached], ['ok', 1]);
  release();
  // What is no message at all is passed over, and the module stays up.
  m.say(null as never);
  m.say('ready' as never);
  m.say({ t: 'ready', provides: { 'echo.other': '1.0.0' } });
  await soon();
  assert.equal(m.host.active().length, 1);
  m.host.stopAll();
});

test('a module that asks without end is refused past a number, and cannot keep itself running by asking', async () => {
  let open = 0;
  const waits: (() => void)[] = [];
  const m = askingHost(() => {
    open += 1;
    return new Promise((resolve) => waits.push(() => resolve('ok')));
  }, { idleMs: 20 });
  const remote = await m.host.use(m.module, 'echo.say');
  await remote.call('say', { asks: 40 });
  await soon();
  assert.equal(open, 32);
  assert.equal(m.answersOf().filter((a) => a.error?.code === 'kernel.too-many').length, 8);
  // Its call is answered: nothing new is taken from it, however often it asks.
  m.say({ t: 'ask', n: 500, contract: 'girovo.files', method: 'save', input: null });
  await soon(60);
  assert.equal(open, 32);
  assert.equal(m.answersOf().at(-1)?.error?.code, 'kernel.not-active');
  // What Girovo still owes it is answered, and then it is ended for being idle like any other.
  assert.equal(m.host.active().length, 1);
  for (const done of waits) done();
  await soon(60);
  assert.equal(m.host.active().length, 0);
});

test('a call is not timed out while Girovo itself is still answering the module', async () => {
  // Girovo's answer waits for the user (a save dialog): longer than a call may take.
  const m = askingHost(() => new Promise((resolve) => setTimeout(() => resolve('saved'), 80)), { callMs: 25 });
  const remote = await m.host.use(m.module, 'echo.say');
  assert.equal(await remote.call('say', { asks: 1, then: 'wait' }), 'saved');
  // A module that just does not answer is still ended in time.
  const silent = askingHost(async () => 'ok', { callMs: 25 });
  const other = await silent.host.use(silent.module, 'echo.say');
  await assert.rejects(other.call('say', { then: 'wait' }), failure('kernel.timeout'));
  assert.equal(silent.host.active().length, 0);
  m.host.stopAll();
});

test('an ask that names no contract or method is refused and counted nowhere', async () => {
  const m = askingHost(async () => 'ok', { callMs: 30, idleMs: 20 });
  const remote = await m.host.use(m.module, 'echo.say');
  const release = m.host.hold('test-echo');
  // Something that cannot be made a text: turning it into one would throw.
  m.say({ t: 'ask', n: 1, contract: 'girovo.files', method: { toString: 1, valueOf: 1 } as never, input: null });
  m.say({ t: 'ask', n: 2, contract: 7 as never, method: 'save', input: null });
  m.say({ t: 'log', level: 'info', message: { toString: 1 } as never });
  m.say({ t: 'failed', message: undefined as never } as never);
  await soon();
  assert.deepEqual(m.answersOf().map((a) => a.error?.code), ['kernel.not-granted', 'kernel.not-granted']);
  m.host.stopAll();

  // Nothing is left counting: a call that is not answered still runs out, and an idle module is still ended.
  const again = askingHost(async () => 'ok', { callMs: 30, idleMs: 20 });
  const other = await again.host.use(again.module, 'echo.say');
  const hold = again.host.hold('test-echo');
  again.say({ t: 'ask', n: 1, contract: 'girovo.files', method: { toString: 1 } as never, input: null });
  await soon();
  await assert.rejects(other.call('say', { then: 'wait' }), failure('kernel.timeout'));
  hold();
  release();
  void remote;
});

test('a failure a module reports is a failure, whatever it sent in its place', async () => {
  const shapes: unknown[] = ['x', 7, { code: 9 }, { code: 'own.code', message: 'own words', retry: 'later' }];
  const { host } = hostWith((message, say) => {
    if (message.t === 'start') say({ t: 'ready', provides: { 'echo.say': '1.0.0' } });
    if (message.t === 'call') say({ t: 'result', n: message.n, error: shapes[message.input as number] as never });
  });
  const remote = await host.use(source(), 'echo.say');
  const got: [string, string, string][] = [];
  for (let i = 0; i < shapes.length; i += 1) {
    await remote.call('say', i).catch((err: ContractFailure) => got.push([err.code, err.message, err.retry]));
  }
  assert.deepEqual(got, [
    ['module.failed', 'the module failed', 'never'], ['module.failed', 'the module failed', 'never'], ['module.failed', 'the module failed', 'never'],
    ['own.code', 'own words', 'later'],
  ]);
  host.stopAll();
});

test('a module\'s time starts over when Girovo has answered it', async () => {
  // Girovo answers after 50 ms of a call that may take 60; the module then needs 30 more of its own.
  const workers: FakeWorker[] = [];
  let call = 0;
  const play = (message: ToWorker, say: (answer: FromWorker) => void) => {
    if (message.t === 'start') say({ t: 'ready', provides: { 'echo.say': '1.0.0' } });
    if (message.t === 'call') {
      call = message.n;
      say({ t: 'ask', n: 1, contract: 'girovo.files', method: 'save', input: null });
    }
    if (message.t === 'answer') setTimeout(() => say({ t: 'result', n: call, output: 'done' }), 30);
  };
  const host = new ModuleHost({
    workerUrl: '/module-worker.js', core: '1.3.0', idleMs: 0, callMs: 60,
    spawn: () => {
      const worker = new FakeWorker(play);
      workers.push(worker);
      return worker;
    },
    offers: { version: () => '1.0.0', carries: () => [], answer: () => new Promise((resolve) => setTimeout(() => resolve('saved'), 50)) },
  });
  const remote = await host.use({ ...source(), data: [], uses: { 'girovo.files': '^1.0' } }, 'echo.say');
  assert.equal(await remote.call('say', null), 'done');
  host.stopAll();
});
