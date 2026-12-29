// The desktop server's bundle (scripts/build-desktop.mjs → desktop-server.js):
// the route handlers (./index.ts) in a Web Worker beside the page, or on the
// page's own thread where no worker starts (mobile/worker/host.ts decides,
// mobile/worker/server.ts finds out which).
//
// In the worker, the shell is the page's: window.__girovoShell's shape
// (desktop/shell.ts), every call made on the page across the line — with
// the bytes of fs_write moved over, not copied. On the page the shell is
// already there (src-tauri/src/bridge.js).
//
// Nothing of the server is evaluated before the shell is in place: the
// imports below are dynamic, so esbuild keeps them in this one file and runs
// them on demand — ../env first, which reads the shell's platform.

import { wholeBuffer } from '../../mobile/worker/link';
import { inWorker, page, serve } from '../../mobile/worker/server';
import type { Shell } from '../shell';

serve(async (boot) => {
  if (inWorker) {
    const relayed: Shell = {
      platform: boot.platform,
      version: boot.version,
      invoke: <T>(cmd: string, args?: Record<string, unknown>) => page().call<T>('invoke', [cmd, args]),
      // fs_write's bytes are made for the call (desktop/capacitor/filesystem.ts): moved, not copied.
      invokeRaw: <T>(cmd: string, bytes: Uint8Array, headers?: Record<string, string>) =>
        page().call<T>('invokeRaw', [cmd, bytes, headers], wholeBuffer(bytes)),
      listen: (event, callback) => page().listen('shell', [event], callback),
    };
    (globalThis as { __girovoShell?: Shell }).__girovoShell = relayed;
  }
  await import('../env');
  // This computer's secret, before any sealed file is read: the PIN's keys take it (lib/machine-key.ts).
  const { shell } = await import('../shell');
  // The server's own clock, set by the PTB's servers like the page's (lib/clock.ts): in a worker it is
  // another world. A moment's wait, so the first request is dated right; never longer.
  if (inWorker) {
    const { atMost, syncClock } = await import('../../lib/clock');
    await atMost(syncClock(() => shell().invoke<number[]>('clock_samples')), 700);
  }
  const { setMachineSecret } = await import('../../lib/machine-key');
  setMachineSecret(await shell().invoke('linked_unlock_secret').catch(() => null));
  // The bank directory, from Core's module store: in place before lib/banks.ts reads it (./modules.ts).
  await (await import('./modules')).mountBankDirectory();
  const server = await import('./index');
  // Backups from before that: a month, then they go (lib/old-backups.ts). Never in the way of the start.
  void Promise.all([import('../../lib/old-backups'), import('../../lib/state-store')])
    .then(([backups, state]) => backups.sweepOldBackups(state.STATE_DIR))
    .catch(() => {});
  // The worker's own fetch: the bank's traffic through the shell (src-tauri/src/http.rs).
  if (inWorker) (await import('../../mobile/server/fetch')).installFetch(server.handle);
  return { ready: server.ready, handle: server.handle, calls: { flush: () => server.flushFiles() } };
});
