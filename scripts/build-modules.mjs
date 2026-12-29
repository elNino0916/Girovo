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
// Usage:
//   node scripts/build-modules.mjs [--out <dir>] [--key <file> | --key-env <NAME>] [--gvm <program>]
//   node scripts/build-modules.mjs --check <dir>     the packages in <dir> against modules/ and the app's keys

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
 * `key`: { file } or { env }, or null for unsigned packages. `roles`: the
 * keys the build these are for takes packages from; all of them when not given.
 */
export function buildModules({ out = SEEDS_DIR, key = null, roles = null, gvm = null, log = console.log } = {}) {
  const program = gvmProgram(gvm);
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'girovo-modules-'));
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  const made = [];
  try {
    for (const name of moduleDirs()) {
      const dir = path.join(MODULES, name);
      const module = JSON.parse(fs.readFileSync(path.join(dir, 'module.json'), 'utf8'));
      if (module.id !== name) throw new Error(`modules/${name}/module.json names the module ${module.id}`);
      const files = path.join(stage, name, 'files');
      for (const [inside, source] of Object.entries(JSON.parse(fs.readFileSync(path.join(dir, 'sources.json'), 'utf8')))) {
        const target = path.join(files, ...inside.split('/'));
        fs.mkdirSync(path.dirname(target), { recursive: true });
        // Text goes in with plain line feeds, whatever the checkout made of them: the
        // same package on Windows and on Linux. { from, binary: true } copies as is.
        if (typeof source === 'string') fs.writeFileSync(target, fs.readFileSync(path.join(ROOT, source), 'utf8').replace(/\r\n/g, '\n'));
        else fs.copyFileSync(path.join(ROOT, source.from), target);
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
        const signatures = path.join(stage, name, 'signatures.json');
        run(program, ['sign', manifest, ...(key.file ? ['--key', key.file] : ['--key-env', key.env]), '--out', signatures]);
        packArgs.push('--signatures', signatures);
      }
      const file = path.join(out, `${name}-${module.version}.gvm`);
      run(program, [...packArgs, '--out', file]);
      // Read back as the app will read it.
      const checked = run(program, ['verify', file, ...keyArgs(roles), ...(key ? [] : ['--allow-unsigned'])]);
      log(`  ${checked}`);
      made.push({ id: name, version: module.version, file: path.basename(file), signed: Boolean(key), manifest: digest });
    }
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
  fs.writeFileSync(path.join(out, SEEDS_FILE), `${JSON.stringify({ signed: made.every((m) => m.signed), modules: made }, null, '\t')}\n`);
  return made;
}

/**
 * The packages in `dir`, made elsewhere (CI's modules job), against this
 * project: each module at its version, as the app's keys read it. Writes
 * seeds.json beside them.
 */
export function checkModules({ dir = SEEDS_DIR, roles = null, gvm = null, log = console.log } = {}) {
  const program = gvmProgram(gvm);
  const made = [];
  for (const name of moduleDirs()) {
    const module = JSON.parse(fs.readFileSync(path.join(MODULES, name, 'module.json'), 'utf8'));
    const file = path.join(dir, `${name}-${module.version}.gvm`);
    if (!fs.existsSync(file)) throw new Error(`${path.basename(file)} is not in ${path.relative(ROOT, dir)}`);
    const released = JSON.parse(fs.readFileSync(path.join(MODULES, name, 'released.json'), 'utf8'));
    const shown = run(program, ['show', file]);
    // gvm prints the manifest's bytes; its trailing line break is cut by run().
    if (sha256(`${shown}\n`) !== released[module.version]) throw new Error(`${path.basename(file)} is not ${name} ${module.version} as modules/${name}/released.json names it`);
    log(`  ${run(program, ['verify', file, ...keyArgs(roles)])}`);
    made.push({ id: name, version: module.version, file: path.basename(file), signed: true, manifest: released[module.version] });
  }
  fs.writeFileSync(path.join(dir, SEEDS_FILE), `${JSON.stringify({ signed: true, modules: made }, null, '\t')}\n`);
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
    if (arg('--check')) {
      console.log('› modules (made before, checked here)');
      checkModules({ dir: path.resolve(ROOT, arg('--check')), roles, gvm });
    } else {
      const byVersion = keyEnvFor(version);
      const key = arg('--key') ? { file: path.resolve(arg('--key')) } : arg('--key-env') ? { env: arg('--key-env') } : byVersion && process.env[byVersion] ? { env: byVersion } : null;
      console.log(`› modules${key ? '' : ' (unsigned)'}`);
      buildModules({ out: arg('--out') ? path.resolve(ROOT, arg('--out')) : SEEDS_DIR, key, roles: key ? roles : null, gvm });
    }
  } catch (err) {
    console.error(`build-modules: ${err.message}`);
    process.exit(1);
  }
}
