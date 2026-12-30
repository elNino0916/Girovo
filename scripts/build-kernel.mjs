// Builds the kernel's half that runs inside a module's worker
// (lib/kernel/worker.ts) into one script, module-worker.js. The page starts
// it once per code module and hands the module's own script after it
// (lib/kernel/host.ts, docs/modules.md "Code modules"). With --page it
// builds Girovo's script for a module's page frame instead
// (lib/kernel/page-draw.ts → module-page.js, docs/modules.md "Pages").
//
// It is built on its own, with nothing of the app in it: no alias, no shim.
//
// Usage:
//   node scripts/build-kernel.mjs <out file> [--dev] [--page]

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const MODULE_WORKER = 'module-worker.js';

/** Girovo's own script inside a module's page frame (lib/kernel/page-draw.ts, docs/modules.md "Pages"). */
export const MODULE_PAGE = 'module-page.js';

async function build(entry, outfile, dev) {
  await esbuild.build({
    absWorkingDir: ROOT,
    entryPoints: [path.join(ROOT, 'lib', 'kernel', entry)],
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

export async function buildModuleWorker(outfile, { dev = false } = {}) {
  await build('worker.ts', outfile, dev);
}

export async function buildModulePage(outfile, { dev = false } = {}) {
  await build('page-draw.ts', outfile, dev);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = process.argv[2];
  if (!out || out.startsWith('--')) {
    console.error('usage: node scripts/build-kernel.mjs <out file> [--dev] [--page]');
    process.exit(1);
  }
  const dev = process.argv.includes('--dev');
  await (process.argv.includes('--page') ? buildModulePage : buildModuleWorker)(path.resolve(out), { dev });
}
