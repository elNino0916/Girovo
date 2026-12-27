// The backups a reset set aside before the PIN's keys took this computer's
// secret (lib/machine-key.ts).
//
// A reset never deletes: the vault, the kept Umsätze and the documents' index
// are moved to `.bak` (lib/sealed-file.ts moveAside), for a PIN remembered
// later. Those from an older build are sealed under the old PIN alone, and
// nothing here can seal them again: the PIN that opens them is the one that
// was lost. So each stays a file to try PINs against in a copied folder. They
// get a month from the first start that sees them, then they go.
//
// Only where this computer has a secret, and only a backup that is a sealed
// box without the mark. One sealed bound stays as long as it likes, and so
// does everything that is no box of this kind (the profile's `.bak`, which
// never opened with a PIN alone).

import fs from 'node:fs';
import path from 'node:path';
import { hasMachineSecret, parseBound } from './machine-key.ts';
import { removeRetrying, renameRetrying } from './sealed-file.ts';

/** How long an old backup stays once seen. */
export const OLD_BACKUP_MS = 30 * 24 * 60 * 60 * 1000;

const STAMPED = /\.(\d{13})\.bak$/;

function unboundBox(file: string): boolean {
  try {
    const box = parseBound(JSON.parse(fs.readFileSync(file, 'utf8')));
    return !!box && box.m !== 1;
  } catch {
    return false;
  }
}

/**
 * One pass over `dir`. A plain `.bak` gets the time in its name, which starts
 * its month; one whose month is over is deleted. Answers how many went.
 */
export async function sweepOldBackups(dir: string, now: number = Date.now()): Promise<number> {
  if (!hasMachineSecret()) return 0;
  let names: string[];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return 0;
  }
  let removed = 0;
  for (const name of names) {
    if (!name.endsWith('.bak')) continue;
    const file = path.join(dir, name);
    try {
      if (!unboundBox(file)) continue;
      const stamp = STAMPED.exec(name);
      if (!stamp) {
        await renameRetrying(file, path.join(dir, `${name.slice(0, -'.bak'.length)}.${now}.bak`));
      } else if (now - Number(stamp[1]) >= OLD_BACKUP_MS) {
        await removeRetrying(file);
        removed += 1;
      }
    } catch (err) {
      console.warn('[backups] an old backup stays:', (err as NodeJS.ErrnoException)?.code || 'unknown');
    }
  }
  if (removed) console.log(`[backups] ${removed} old backup(s) removed`);
  return removed;
}
