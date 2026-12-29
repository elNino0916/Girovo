// Builds the kernel's half that runs inside a module's worker
// (lib/kernel/worker.ts) into one script, module-worker.js. The page starts
// it once per code module and hands the module's own script after it
// (lib/kernel/host.ts, docs/modules.md "Code modules").
//
// It is built on its own, with nothing of the app in it: no alias, no shim.
//
// Usage:
//   node scripts/build-kernel.mjs <out file> [--dev]

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const MODULE_WORKER = 'module-worker.js';

export async function buildModuleWorker(outfile, { dev = false } = {}) {
  await esbuild.build({
    absWorkingDir: ROOT,
    entryPoints: [path.join(ROOT, 'lib', 'kernel', 'worker.ts')],
    outfile,
    bundle: true,
    format: 'iife',
    platform: 'browser',
    // WebView2 is evergreen on Windows; Linux has WebKitGTK.
    target: ['chrome111', 'safari16.4'],
    minify: !dev,
    sourcemap: dev ? 'inline' : false,
    legalComments: 'none',
    logLevel: 'warning',
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = process.argv[2];
  if (!out || out.startsWith('--')) {
    console.error('usage: node scripts/build-kernel.mjs <out file> [--dev]');
    process.exit(1);
  }
  await buildModuleWorker(path.resolve(out), { dev: process.argv.includes('--dev') });
}
