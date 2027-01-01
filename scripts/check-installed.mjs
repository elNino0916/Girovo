// Installs the signed Setup.exe on GitHub's throwaway Windows machine and
// checks what lands on a PC: Girovo.exe, its helpers and, above all, the
// uninstaller, which NSIS writes itself and no look into the Setup.exe shows
// (docs/mt-media-code-signing.md). Then uninstalls it again.
//
// Refuses to run anywhere else: it would replace the Girovo installed there.
//
// Usage: node scripts/check-installed.mjs     (dist/Girovo-<version>-Setup.exe)

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { record, verify } from './sign-windows.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
if (process.platform !== 'win32' || process.env.GITHUB_ACTIONS !== 'true' || process.env.RUNNER_ENVIRONMENT !== 'github-hosted') {
  console.error('✗ only on a Windows runner of GitHub\'s own: this installs and uninstalls Girovo');
  process.exit(1);
}
const { version } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const setup = path.join(ROOT, 'dist', `Girovo-${version}-Setup.exe`);
// Where the installer's hooks put it (src-tauri/windows/installer-hooks.nsh).
const dir = path.join(process.env.LOCALAPPDATA, 'Programs', 'Girovo');

const installed = spawnSync(setup, ['/S'], { stdio: 'inherit', timeout: 300_000 });
if (installed.status !== 0) {
  console.error(`✗ the installer ended with ${installed.status ?? installed.error?.message ?? installed.signal}`);
  process.exit(1);
}
let failed = 0;
const programs = fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).map(String).filter((f) => /\.exe$/i.test(f)) : [];
for (const name of ['girovo.exe', 'girovo-update.exe', 'girovo-mcp.exe', 'uninstall.exe']) {
  if (!programs.some((f) => f.toLowerCase() === name)) {
    console.error(`✗ no ${name} in ${dir}`);
    failed++;
  }
}
for (const f of programs) {
  const entry = { ...verify(path.join(dir, f)), action: 'verify (installed)' };
  record(entry);
  if (entry.result !== 'ok') failed++;
}
const removed = spawnSync(path.join(dir, 'uninstall.exe'), ['/S'], { stdio: 'inherit', timeout: 300_000 });
if (removed.status !== 0) {
  console.error(`✗ the uninstaller ended with ${removed.status ?? removed.error?.message ?? removed.signal}`);
  failed++;
}
if (failed) process.exit(1);
console.log(`✓ installed, ${programs.length} programs checked, uninstalled`);
