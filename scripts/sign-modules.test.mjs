// scripts/sign-modules.mjs: the manifest it signs is the one Core makes, and
// what it writes is a signature Core's rules take (docs/modules.md).
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { TRUSTED_KEYS } from '../mobile/updates/update-keys.ts';
import { moduleDirs, readModule, signaturesName } from './build-modules.mjs';
import { manifestOf, openKey, signModules } from './sign-modules.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

/** A key made for the test, as a plain key file's text, with its public half in base64. */
function throwaway() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ed25519');
  const secretKey = privateKey.export({ format: 'der', type: 'pkcs8' }).subarray(-32).toString('base64');
  const publicBytes = publicKey.export({ format: 'der', type: 'spki' }).subarray(-32);
  return { text: JSON.stringify({ format: 'girovo-update-key', v: 1, publicKey: publicBytes.toString('base64'), secretKey }), publicKey, publicBase64: publicBytes.toString('base64') };
}

test('every module’s manifest comes out here as released.json names it', () => {
  for (const name of moduleDirs()) {
    const released = JSON.parse(fs.readFileSync(path.join(ROOT, 'modules', name, 'released.json'), 'utf8'));
    assert.equal(sha256(manifestOf(name)), released[readModule(name).version], name);
  }
});

test('a signature is over the package prefix and the manifest, named as Core reads it', () => {
  const key = throwaway();
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'girovo-sign-'));
  try {
    const made = signModules({ version: '8.0.0-next.202612300000.gabcdef0', keyText: key.text, out, trusted: { next: key.publicBase64 }, log: () => {} });
    assert.deepEqual(made.map((m) => m.id), moduleDirs());
    for (const { id, version, file } of made) {
      assert.equal(file, signaturesName(id, version));
      const list = JSON.parse(fs.readFileSync(path.join(out, file), 'utf8'));
      const manifest = manifestOf(id);
      assert.deepEqual(Object.keys(list), ['format', 'formatVersion', 'manifestSha256', 'signatures']);
      assert.deepEqual([list.format, list.formatVersion, list.manifestSha256], ['girovo-signatures', 1, sha256(manifest)]);
      const [signature] = list.signatures;
      assert.deepEqual([list.signatures.length, signature.alg, signature.keyid], [1, 'ed25519', sha256(Buffer.from(key.publicBase64, 'base64')).slice(0, 16)]);
      assert.ok(crypto.verify(null, Buffer.concat([Buffer.from('girovo-package/1\n'), manifest]), key.publicKey, Buffer.from(signature.sig, 'base64')));
    }
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});

test('only the key the app carries for the build’s channel signs', () => {
  const key = throwaway();
  const out = path.join(os.tmpdir(), 'girovo-sign-never');
  const sign = (version, trusted) => signModules({ version, keyText: key.text, out, trusted, log: () => {} });
  // Not the app's Next key.
  assert.throws(() => sign('8.0.0-next.1.gabcdef0', TRUSTED_KEYS), /not the next key/);
  // A nightly version asks for the nightly key, whatever the Next key is.
  assert.throws(() => sign('8.0.0-nightly.1.gabcdef0', { next: key.publicBase64 }), /not the nightly key/);
  assert.equal(fs.existsSync(out), false);
});

test('a key file that is password-protected, damaged or names another key is refused', () => {
  const key = JSON.parse(throwaway().text);
  assert.throws(() => openKey('{'), /not a key file/);
  assert.throws(() => openKey(JSON.stringify({ ...key, format: 'other' })), /not a Girovo signing key/);
  assert.throws(() => openKey(JSON.stringify({ ...key, ciphertext: 'x' })), /password-protected/);
  assert.throws(() => openKey(JSON.stringify({ ...key, secretKey: 'AAAA' })), /holds no key/);
  assert.throws(() => openKey(JSON.stringify({ ...key, publicKey: JSON.parse(throwaway().text).publicKey })), /does not hold the key it names/);
});
