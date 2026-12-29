// Packs Girovo's own modules into the packages the installer brings
// (docs/modules.md): every folder in modules/ becomes one
// <id>-<version>.gvm in src-tauri/modules/, which Tauri bundles as a
// resource and Core takes into its store at the first start
// (src-tauri/src/modules.rs).
//
//   modules/<id>/module.json     the manifest, without its files
//   modules/<id>/sources.json    path in the package → path in the project (text,
//                                packed with plain line feeds), or
//                                { "from": path, "binary": true }
//   modules/<id>/released.json   version → SHA-256 of that version's manifest
//
// Packing, signing and checking are Core's own code, the `gvm` tool
// (src-tauri/core), so what the build makes is what the app reads.
//
// One version is one content: a module whose files changed needs a higher
// version in its module.json. released.json holds that to account. A new
// version is added to it here (commit the file); a known version whose
// manifest came out different stops the build.
//
// Signing: with --key <key file> or --key-env <NAME>, or by the version when
// neither is given: a Next build (…-next.…) takes GIROVO_NEXT_SIGNING_KEY,
// any other pre-release GIROVO_NIGHTLY_SIGNING_KEY, where the variable is
// set. Without a key the packages stay unsigned, which only a build from
// source accepts; an official build in CI stops instead.
//
// On GitHub no build job holds a key. The plan job signs each module's
// manifest (scripts/sign-modules.mjs) and the build jobs pack with what it
// made: --signatures <dir>, one <id>-<version>.signatures.json per module.
// A signature that is not for this manifest, or not by a key this build
// takes, stops the build.
//
// Usage:
//   node scripts/build-modules.mjs [--out <dir>] [--key <file> | --key-env <NAME> | --signatures <dir>] [--gvm <program>]

import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TRUSTED_KEYS } from '../mobile/updates/update-keys.ts';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const MODULES = path.join(ROOT, 'modules');
const CORE = path.join(ROOT, 'src-tauri', 'core');
export const SEEDS_DIR = path.join(ROOT, 'src-tauri', 'modules');
/** What build.rs reads to know whether the packages beside it are signed. */
export const SEEDS_FILE = 'seeds.json';

const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

function run(program, args, env = process.env) {
  const done = spawnSync(program, args, { cwd: ROOT, env, encoding: 'utf8' });
  if (done.status !== 0) {
    throw new Error(`${path.basename(program)} ${args[0]}: ${(done.stderr || done.stdout || done.error?.message || '').trim()}`);
  }
  return done.stdout.trim();
}

/** The gvm tool, built from src-tauri/core unless `given` names one. */
export function gvmProgram(given) {
  if (given) return path.resolve(ROOT, given);
  const built = spawnSync('cargo', ['build', '--release', '--locked', '--manifest-path', path.join(CORE, 'Cargo.toml'), '--bin', 'gvm'], { cwd: ROOT, stdio: ['ignore', 'inherit', 'inherit'] });
  if (built.status !== 0) throw new Error('gvm did not build (src-tauri/core)');
  return path.join(CORE, 'target', 'release', process.platform === 'win32' ? 'gvm.exe' : 'gvm');
}

/** The module folders, by name. */
export function moduleDirs() {
  return fs
    .readdirSync(MODULES, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(MODULES, entry.name, 'module.json')))
    .map((entry) => entry.name)
    .sort();
}

/** modules/<name>/module.json. */
export function readModule(name) {
  const module = JSON.parse(fs.readFileSync(path.join(MODULES, name, 'module.json'), 'utf8'));
  if (module.id !== name) throw new Error(`modules/${name}/module.json names the module ${module.id}`);
  return module;
}

/**
 * The files the module in modules/<name> brings, as they go into its package:
 * [{ inside, bytes }]. Text goes in with plain line feeds, whatever the
 * checkout made of them: the same package on Windows and on Linux.
 * { from, binary: true } is taken as it is.
 */
export function moduleFiles(name) {
  const sources = JSON.parse(fs.readFileSync(path.join(MODULES, name, 'sources.json'), 'utf8'));
  return Object.entries(sources).map(([inside, source]) => ({
    inside,
    bytes: typeof source === 'string' ? Buffer.from(fs.readFileSync(path.join(ROOT, source), 'utf8').replace(/\r\n/g, '\n')) : fs.readFileSync(path.join(ROOT, source.from)),
  }));
}

/** The file a module's signatures travel in between GitHub's jobs. */
export const signaturesName = (id, version) => `${id}-${version}.signatures.json`;

/** The variable that holds the key a build of `version` signs with, or null for a release (the stable key is not in CI). */
export function keyEnvFor(version) {
  const pre = version.split('-')[1];
  if (!pre) return null;
  return pre.startsWith('next.') ? 'GIROVO_NEXT_SIGNING_KEY' : 'GIROVO_NIGHTLY_SIGNING_KEY';
}

/** The roles whose packages a build of `version` takes (src-tauri/src/modules.rs, accepted). A build from source takes all three. */
export function rolesFor(version, official = true) {
  if (!official) return ['stable', 'nightly', 'next'];
  const pre = version.split('-')[1];
  if (!pre) return ['stable'];
  return pre.startsWith('next.') ? ['stable', 'next'] : ['stable', 'nightly'];
}

const keyArgs = (roles) =>
  Object.entries(TRUSTED_KEYS)
    .filter(([role]) => !roles || roles.includes(role))
    .flatMap(([role, key]) => ['--key', `${role}=${key}`]);

/**
 * Packs every module into `out`. Returns what it made: [{ id, version, file, signed }].
 * `key`: { file } or { env }, or null. `signatures`: a folder of signatures
 * made before (scripts/sign-modules.mjs), in place of a key. With neither
 * the packages stay unsigned. `roles`: the keys the build these are for
 * takes packages from; all of them when not given.
 */
export function buildModules({ out = SEEDS_DIR, key = null, signatures = null, roles = null, gvm = null, log = console.log } = {}) {
  if (key && signatures) throw new Error('a key or signatures made before, not both');
  const signed = Boolean(key || signatures);
  const program = gvmProgram(gvm);
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'girovo-modules-'));
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  const made = [];
  try {
    for (const name of moduleDirs()) {
      const dir = path.join(MODULES, name);
      const module = readModule(name);
      const files = path.join(stage, name, 'files');
      for (const { inside, bytes } of moduleFiles(name)) {
        const target = path.join(files, ...inside.split('/'));
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, bytes);
      }
      const manifest = path.join(stage, name, 'manifest.json');
      run(program, ['manifest', path.join(dir, 'module.json'), files, '--out', manifest]);

      // One version, one content.
      const releasedPath = path.join(dir, 'released.json');
      const released = fs.existsSync(releasedPath) ? JSON.parse(fs.readFileSync(releasedPath, 'utf8')) : {};
      const digest = sha256(fs.readFileSync(manifest));
      if (released[module.version] && released[module.version] !== digest) {
        throw new Error(`${name} ${module.version} is not what was released under that version: its files changed. Raise the version in modules/${name}/module.json.`);
      }
      if (!released[module.version]) {
        if (process.env.CI) throw new Error(`${name} ${module.version} is not in modules/${name}/released.json: build once locally and commit the file.`);
        released[module.version] = digest;
        fs.writeFileSync(releasedPath, `${JSON.stringify(released, null, '\t')}\n`);
        log(`  ${name} ${module.version} is new: modules/${name}/released.json now names it`);
      }

      const packArgs = ['pack', manifest, files];
      if (key) {
        const made = path.join(stage, name, 'signatures.json');
        run(program, ['sign', manifest, ...(key.file ? ['--key', key.file] : ['--key-env', key.env]), '--out', made]);
        packArgs.push('--signatures', made);
      } else if (signatures) {
        const given = path.join(signatures, signaturesName(name, module.version));
        if (!fs.existsSync(given)) throw new Error(`no signatures for ${name} ${module.version}: ${signaturesName(name, module.version)} is not in ${path.relative(ROOT, signatures) || '.'}`);
        packArgs.push('--signatures', given);
      }
      const file = path.join(out, `${name}-${module.version}.gvm`);
      run(program, [...packArgs, '--out', file]);
      // Read back as the app will read it.
      const checked = run(program, ['verify', file, ...keyArgs(roles), ...(signed ? [] : ['--allow-unsigned'])]);
      log(`  ${checked}`);
      made.push({ id: name, version: module.version, file: path.basename(file), signed, manifest: digest });
    }
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
  fs.writeFileSync(path.join(out, SEEDS_FILE), `${JSON.stringify({ signed: made.every((m) => m.signed), modules: made }, null, '\t')}\n`);
  return made;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = (name) => {
    const at = process.argv.indexOf(name);
    return at === -1 ? null : process.argv[at + 1];
  };
  try {
    const gvm = arg('--gvm');
    const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
    // --roles stable,next: the keys the build these are for takes. Without it, the ones this version's official build takes.
    const roles = arg('--roles') ? arg('--roles').split(',') : rolesFor(version);
    const signatures = arg('--signatures') ? path.resolve(ROOT, arg('--signatures')) : null;
    const byVersion = keyEnvFor(version);
    const key = signatures ? null : arg('--key') ? { file: path.resolve(arg('--key')) } : arg('--key-env') ? { env: arg('--key-env') } : byVersion && process.env[byVersion] ? { env: byVersion } : null;
    console.log(`› modules${key || signatures ? '' : ' (unsigned)'}`);
    buildModules({ out: arg('--out') ? path.resolve(ROOT, arg('--out')) : SEEDS_DIR, key, signatures, roles: key || signatures ? roles : null, gvm });
  } catch (err) {
    console.error(`build-modules: ${err.message}`);
    process.exit(1);
  }
}
