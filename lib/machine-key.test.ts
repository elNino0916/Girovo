// The PIN's keys bound to this computer (lib/machine-key.ts): what a copied
// data folder no longer opens, and that files from before still open and are
// sealed again, bound.
import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Session } from './session';

// STATE_DIR is read when state-store.ts loads: the scratch directory first.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fints-machine-'));
process.env.FINTS_STATE_DIR = dir;
const mk = await import('./machine-key.ts');
const box = await import('./crypto-box.ts');
const vault = await import('./vault.ts');
const docs = await import('./doc-store.ts');
const state = await import('./state-store.ts');
const { EMPTY_VAULT } = await import('./app-types.ts');

after(() => fs.rmSync(dir, { recursive: true, force: true }));
beforeEach(() => { mk.setMachineSecret(null); });

const SECRET = crypto.randomBytes(32).toString('base64');
const OTHER = crypto.randomBytes(32).toString('base64');
const session = (userId: string, pin = '12345') =>
  ({ meta: { blz: '12345678' }, client: { config: { userId, pin } }, pinAccepted: true }) as unknown as Session;
const files = () => fs.readdirSync(dir).filter((n) => !n.endsWith('.tmp'));
const marked = (name: string) => JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')).m === 1;

test('only 32 bytes in base64 are a secret', () => {
  assert.equal(mk.setMachineSecret(SECRET), true);
  for (const bad of [null, undefined, '', 'abc', 42, crypto.randomBytes(31).toString('base64'), 'x'.repeat(500)]) {
    assert.equal(mk.setMachineSecret(bad), false);
    assert.equal(mk.hasMachineSecret(), false);
  }
});

test('without a secret a box is sealed as it always was', () => {
  const salt = box.newSalt();
  const key = box.deriveKeySync('12345', salt);
  const sealed = mk.sealBound(key, salt, Buffer.from('x'));
  assert.equal('m' in sealed, false);
  assert.equal(box.openBox(key, sealed).toString(), 'x');
  assert.equal(mk.needsBinding(sealed), false);
});

test('a bound box opens with the PIN and this secret, and with neither alone', () => {
  mk.setMachineSecret(SECRET);
  const salt = box.newSalt();
  const key = box.deriveKeySync('12345', salt);
  const sealed = mk.parseBound(JSON.parse(JSON.stringify(mk.sealBound(key, salt, Buffer.from('x'), Buffer.from('aad')))))!;
  assert.equal(sealed.m, 1);
  assert.equal(mk.openBound(key, sealed, Buffer.from('aad')).toString(), 'x');
  // The PIN's key alone, as someone with a copy of the folder has it after guessing the PIN.
  assert.throws(() => box.openBox(key, sealed, Buffer.from('aad')));
  assert.throws(() => mk.openBound(box.deriveKeySync('54321', salt), sealed, Buffer.from('aad')));
  mk.setMachineSecret(OTHER);
  assert.throws(() => mk.openBound(key, sealed, Buffer.from('aad')), (e: Error) => !(e instanceof mk.MachineKeyMissing));
  mk.setMachineSecret(null);
  assert.throws(() => mk.openBound(key, sealed, Buffer.from('aad')), mk.MachineKeyMissing);
});

test('the vault: a file from before opens, is sealed again bound, and then needs the secret', async () => {
  const s = () => session('vault');
  await vault.saveVault(s(), { ...EMPTY_VAULT, aliases: { '1': 'Haushalt' } });
  const [name] = files();
  assert.equal(marked(name), false);

  mk.setMachineSecret(SECRET);
  const opened = await vault.loadVault(s());
  assert.equal(opened.status === 'ready' && opened.data?.aliases?.['1'], 'Haushalt');
  assert.equal(marked(name), true);
  assert.equal((await vault.loadVault(s())).status, 'ready');
  // Another PIN is still "another PIN".
  assert.deepEqual(await vault.loadVault(session('vault', '99999')), { status: 'error', reason: 'decrypt' });

  // No secret this run: an error to try again on, never "another PIN" (which offers to start over).
  mk.setMachineSecret(null);
  await assert.rejects(vault.loadVault(s()), (e: Error) => (e as InstanceType<typeof vault.VaultError>).status === 503);
  await assert.rejects(vault.saveVault(s(), EMPTY_VAULT));
  assert.equal(marked(name), true);
  mk.setMachineSecret(SECRET);
  const again = await vault.loadVault(s());
  assert.equal(again.status === 'ready' && again.data?.aliases?.['1'], 'Haushalt');
});

test('the documents: index and every document are sealed again, and stay readable', async () => {
  const s = () => session('docs');
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
  const before = new Set(files());
  const a = await docs.addReceipt(s(), { name: 'a.png', data: PNG, accountNumber: '42', tx: 'k1', awaiting: null });
  const b = await docs.addReceipt(s(), { name: 'b.png', data: PNG, accountNumber: '42', tx: 'k2', awaiting: null });
  const mine = files().filter((n) => !before.has(n));
  assert.equal(mine.length, 3);
  assert.ok(mine.every((n) => !marked(n)));

  mk.setMachineSecret(SECRET);
  assert.equal((await docs.listDocs(s())).docs.length, 2);
  assert.ok(mine.every(marked));
  assert.deepEqual((await docs.readDoc(s(), a.id)).bytes, PNG);
  assert.deepEqual((await docs.readDoc(s(), b.id)).bytes, PNG);

  mk.setMachineSecret(null);
  await assert.rejects(docs.listDocs(s()), (e: Error) => (e as InstanceType<typeof docs.DocError>).status === 503);
  // Nothing is set aside for it either.
  await assert.rejects(docs.resetDocs(s()));
  assert.ok(mine.every((n) => fs.existsSync(path.join(dir, n))));
});

test('the remembered device: opens from before, bound afterwards, its age kept', () => {
  const profile = { systemId: 'sys', bankingInformation: {} } as never;
  const before = new Set(files());
  assert.equal(state.saveProfile('12345678', 'device', '12345', profile), true);
  const [name] = files().filter((n) => !before.has(n));
  assert.equal(marked(name), false);
  mk.setMachineSecret(SECRET);
  assert.equal(state.openProfile('12345678', 'device', '12345').state, 'opens');
  assert.equal(marked(name), true);
  assert.equal(state.openProfile('12345678', 'device', '99999').state, 'locked');
  mk.setMachineSecret(null);
  // Bound now: without the secret it says nothing about the PIN.
  assert.equal(state.openProfile('12345678', 'device', '12345').state, 'damaged');
  mk.setMachineSecret(SECRET);
  assert.equal(state.openProfile('12345678', 'device', '12345').state, 'opens');
});
