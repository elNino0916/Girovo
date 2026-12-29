// What the desktop server takes from Core's module store (src-tauri/src/modules.rs,
// docs/modules.md) before any route module is evaluated.
//
// The bank directory is a module of its own, girovo-bankdata-de: the shell
// hands out its file only after checking it against the package's signed
// manifest, and it is put where lib/banks.ts reads it while it loads. The
// desktop server's own bundle no longer holds it (scripts/build-desktop.mjs).
//
// A directory that cannot be had leaves an empty one: the app still starts,
// keeps what it has, and finds no bank to log in at. The shell knows the
// module is missing or broken and says so (modules_status).

import { mountAssets } from '../../mobile/shims/fs';
import { shell } from '../shell';

export const BANK_DIRECTORY = 'girovo-bankdata-de';
/** Where lib/banks.ts looks (process.cwd() is /app in the server's bundle). */
const BANKS_PATH = '/app/banks-data.json';

/** The module's file as text, or a refusal: the shell's reason ("missing", "content", "signature", …). */
async function moduleText(id: string, path: string): Promise<string> {
  const bytes = await shell().invoke<ArrayBuffer>('module_read', { id, path });
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

/** Puts the bank directory in place. True when it is the module's, false when it had to be left empty. */
export async function mountBankDirectory(): Promise<boolean> {
  try {
    const text = await moduleText(BANK_DIRECTORY, 'banks.json');
    const rows: unknown = JSON.parse(text);
    if (!Array.isArray(rows) || rows.length === 0) throw new Error('not a list of banks');
    mountAssets({ [BANKS_PATH]: text });
    // The modules in use work: Core keeps this state as the one to come back to.
    void shell().invoke('modules_confirm').catch(() => {});
    return true;
  } catch (err) {
    console.error('[modules] no bank directory', err);
    mountAssets({ [BANKS_PATH]: '[]' });
    return false;
  }
}
