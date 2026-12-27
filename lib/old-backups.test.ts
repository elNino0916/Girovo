import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sealWithPin } from './crypto-box.ts';
import { sealWithPinBound, setMachineSecret } from './machine-key.ts';
import { OLD_BACKUP_MS, sweepOldBackups } from './old-backups.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fints-bak-'));
after(() => { setMachineSecret(null); fs.rmSync(dir, { recursive: true, force: true }); });

const put = (name: string, contents: unknown) => fs.writeFileSync(path.join(dir, name), typeof contents === 'string' ? contents : JSON.stringify(contents));
const names = () => fs.readdirSync(dir).sort();
const NOW = 1_800_000_000_000;

test('an old PIN-only backup gets a month, then goes; everything else stays', async () => {
  const old = sealWithPin('12345', Buffer.from('x'));
  put('a.vault.bak', old);
  put(`b.history.${NOW - OLD_BACKUP_MS}.bak`, old);
  put(`c.history.${NOW - OLD_BACKUP_MS + 1}.bak`, old);
  put('d.vault', old); // a live file of a bank not logged in to yet
  put('profile.bak', { v: 2, locks: {} }); // no box of this kind
  put('e.vault.bak', 'not json');

  // Without a secret nothing is bound, and a backup is no worse than the file beside it.
  setMachineSecret(null);
  assert.equal(await sweepOldBackups(dir, NOW), 0);
  assert.equal(names().length, 6);

  setMachineSecret(crypto.randomBytes(32).toString('base64'));
  put('f.vault.bak', sealWithPinBound('12345', Buffer.from('x'))); // set aside by this build: bound
  assert.equal(await sweepOldBackups(dir, NOW), 1);
  assert.deepEqual(names(), [
    `a.vault.${NOW}.bak`, `c.history.${NOW - OLD_BACKUP_MS + 1}.bak`, 'd.vault', 'e.vault.bak', 'f.vault.bak', 'profile.bak',
  ]);
  // A month on, the one stamped today goes too.
  assert.equal(await sweepOldBackups(dir, NOW + OLD_BACKUP_MS), 2);
  assert.deepEqual(names(), ['d.vault', 'e.vault.bak', 'f.vault.bak', 'profile.bak']);
  assert.equal(await sweepOldBackups(path.join(dir, 'missing'), NOW), 0);
});
