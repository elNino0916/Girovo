// Signs Girovo's own modules where the key is: GitHub's plan job, before
// anything is installed or built (docs/modules.md, .github/workflows/nightly.yml).
//
// This script runs Node alone, with what the repository holds: no npm
// package and no Rust program is near the key. It makes each module's
// manifest from modules/<id>/ as `gvm manifest` would, holds it to the
// SHA-256 modules/<id>/released.json names for that version, and signs
// exactly those bytes. So the key signs only what the repository has
// released under a version, and a manifest that came out differently here
// than in Core's own code stops the run instead of getting a signature.
//
// The build jobs take the signatures (GIROVO_MODULE_SIGNATURES, read by
// scripts/build-desktop.mjs) and pack the packages with them; Core's code
// checks each one there against the keys the app carries.
//
// The key by the version: a Next build (…-next.…) signs with
// GIROVO_NEXT_SIGNING_KEY, any other pre-release with
// GIROVO_NIGHTLY_SIGNING_KEY. A release's stable key is not on GitHub.
//
// Usage:
//   node scripts/sign-modules.mjs --version <app version> --out <dir>
//     writes <dir>/<id>-<version>.signatures.json for every module

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TRUSTED_KEYS } from '../mobile/updates/update-keys.ts';
import { keyEnvFor, moduleDirs, moduleFiles, readModule, signaturesName } from './build-modules.mjs';

/** What a package's signature is made over, before the manifest's bytes (src-tauri/core/src/sign.rs). */
const PREFIX = 'girovo-package/1\n';
/** An Ed25519 secret key's 32 bytes as PKCS#8, which is what Node takes. */
const PKCS8 = Buffer.from('302e020100300506032b657004220420', 'hex');

const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

/** `value` with every object's keys in order, as Core writes a manifest. */
function sorted(value) {
  if (Array.isArray(value)) return value.map(sorted);
  if (value === null || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sorted(value[key])]));
}

/** The manifest of the module in modules/<name>: module.json and the files it brings, as `gvm manifest` writes it. */
export function manifestOf(name) {
  const module = readModule(name);
  if ('files' in module) throw new Error(`modules/${name}/module.json lists no files itself`);
  const files = moduleFiles(name)
    .map(({ inside, bytes }) => ({ path: inside, sha256: sha256(bytes), size: bytes.length }))
    .sort((a, b) => Buffer.compare(Buffer.from(a.path), Buffer.from(b.path)));
  return Buffer.from(`${JSON.stringify(sorted({ ...module, files }), null, 2)}\n`);
}

/** The secret key in a plain key file's text (scripts/sign-update.mjs keygen --plain), with its public half. */
export function openKey(text) {
  let file;
  try {
    file = JSON.parse(text);
  } catch {
    throw new Error('not a key file');
  }
  if (file?.format !== 'girovo-update-key' || file.v !== 1) throw new Error('not a Girovo signing key');
  if (typeof file.ciphertext === 'string') throw new Error('this key is password-protected: modules are signed here with a plain key only');
  const seed = Buffer.from(String(file.secretKey ?? ''), 'base64');
  if (seed.length !== 32) throw new Error('the key file holds no key');
  const secret = crypto.createPrivateKey({ key: Buffer.concat([PKCS8, seed]), format: 'der', type: 'pkcs8' });
  const publicKey = crypto.createPublicKey(secret).export({ format: 'der', type: 'spki' }).subarray(-32);
  if (publicKey.toString('base64') !== file.publicKey) throw new Error('the key file does not hold the key it names');
  return { secret, publicKey };
}

/** signatures.json for `manifest`, as Core reads it. */
export function signManifest(manifest, { secret, publicKey }) {
  const sig = crypto.sign(null, Buffer.concat([Buffer.from(PREFIX), manifest]), secret).toString('base64');
  const list = { format: 'girovo-signatures', formatVersion: 1, manifestSha256: sha256(manifest), signatures: [{ keyid: sha256(publicKey).slice(0, 16), alg: 'ed25519', sig }] };
  return `${JSON.stringify(list, null, 2)}\n`;
}

/**
 * Signs every module for a build of `version` with the key text `keyText`,
 * into `out`. `trusted`: the public keys by role the app carries. Returns [{ id, version, file }].
 */
export function signModules({ version, keyText, out, trusted = TRUSTED_KEYS, log = console.log }) {
  const role = version.split('-')[1]?.startsWith('next.') ? 'next' : 'nightly';
  const key = openKey(keyText);
  // A secret that holds another key than the app trusts for this build would sign packages no copy takes.
  if (key.publicKey.toString('base64') !== trusted[role]) throw new Error(`this is not the ${role} key the app carries`);
  fs.mkdirSync(out, { recursive: true });
  const made = [];
  for (const name of moduleDirs()) {
    const module = readModule(name);
    const manifest = manifestOf(name);
    const released = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'modules', name, 'released.json'), 'utf8'));
    if (!released[module.version]) throw new Error(`${name} ${module.version} is not in modules/${name}/released.json: build once locally and commit the file.`);
    if (released[module.version] !== sha256(manifest)) {
      throw new Error(`${name} ${module.version} is not what modules/${name}/released.json names under that version: its files changed (raise the version), or its manifest comes out differently here than in Core.`);
    }
    const file = signaturesName(name, module.version);
    fs.writeFileSync(path.join(out, file), signManifest(manifest, key));
    log(`  ${name} ${module.version}: signed with the ${role} key ${sha256(key.publicKey).slice(0, 16)}`);
    made.push({ id: name, version: module.version, file });
  }
  return made;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = (name) => {
    const at = process.argv.indexOf(name);
    return at === -1 ? null : process.argv[at + 1];
  };
  try {
    const version = arg('--version');
    const out = arg('--out');
    if (!version || !out) throw new Error('usage: node scripts/sign-modules.mjs --version <app version> --out <dir>');
    const keyEnv = keyEnvFor(version);
    if (!keyEnv) throw new Error(`${version} is a release: its modules are signed with the stable key, which is not here`);
    const keyText = process.env[keyEnv];
    if (!keyText?.trim()) throw new Error(`${keyEnv} holds no key`);
    console.log('› module signatures');
    signModules({ version, keyText, out: path.resolve(out) });
  } catch (err) {
    console.error(`sign-modules: ${err.message}`);
    process.exit(1);
  }
}
