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
// Released packages: a module the modules' repository (GirovoModules) has
// released is not packed here again. modules/bundled.json names the modules
// the installer brings ("bring") and, per channel, the released package of
// each: its address, size and SHA-256, written down from the channel's
// signed list (scripts/pin-modules.mjs). The build fetches exactly those,
// and Core's code checks each against the keys the app carries. A module
// pinned like that is taken from there even when modules/ has a folder for
// it; the folder then only serves a build that cannot reach the releases
// (a build from source without a network), which says so. An official build
// stops instead. The list's number goes into seeds.json as "listFloor".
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

/** Which released packages the installer brings (scripts/pin-modules.mjs writes the channels). */
export const BUNDLED_FILE = path.join(MODULES, 'bundled.json');
/** Packages come from the releases of the modules' repository and from nowhere else (src-tauri/src/modules.rs PACKAGE_BASE). */
export const PACKAGE_BASE = 'https://github.com/elNino0916/GirovoModules/releases/download/';
/** The largest package a build fetches (src-tauri/core/src/list.rs MAX_PACKAGE_BYTES). */
const MAX_PACKAGE_BYTES = 64 * 1024 * 1024;
/** Fetched packages are kept here by their SHA-256, so a second build asks nobody. */
const PACKAGE_CACHE = path.join(ROOT, 'node_modules', '.cache', 'girovo-modules');

const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const HEX64 = /^[0-9a-f]{64}$/;
const NAME = /^[a-z0-9][a-z0-9.-]{0,63}$/;

/** modules/bundled.json, held to its form: { bring: [id], channels: { name: { serial, modules: [pin] } } }. */
export function readBundled(file = BUNDLED_FILE) {
  if (!fs.existsSync(file)) return { bring: [], channels: {} };
  const bundled = JSON.parse(fs.readFileSync(file, 'utf8'));
  const bad = (what) => new Error(`modules/bundled.json: ${what}`);
  if (!Array.isArray(bundled.bring) || !bundled.bring.every((id) => typeof id === 'string' && NAME.test(id))) throw bad('"bring" lists module names');
  if (!bundled.channels || typeof bundled.channels !== 'object' || Array.isArray(bundled.channels)) throw bad('"channels" is missing');
  for (const [channel, pins] of Object.entries(bundled.channels)) {
    if (!Number.isSafeInteger(pins?.serial) || pins.serial < 1 || !Array.isArray(pins.modules)) throw bad(`the ${channel} channel names no list and its modules`);
    for (const pin of pins.modules) {
      const fine = pin && typeof pin.id === 'string' && NAME.test(pin.id) && typeof pin.version === 'string' && NAME.test(pin.version)
        && pin.url === `${PACKAGE_BASE}${pin.id}-${pin.version}/${pin.id}-${pin.version}.gvm`
        && Number.isSafeInteger(pin.size) && pin.size > 0 && pin.size <= MAX_PACKAGE_BYTES && HEX64.test(pin.sha256) && HEX64.test(pin.manifestSha256);
      if (!fine) throw bad(`the ${channel} channel's entry for ${pin?.id ?? 'a module'} is not a released package of the modules' repository`);
    }
    if (new Set(pins.modules.map((pin) => pin.id)).size !== pins.modules.length) throw bad(`the ${channel} channel names a module twice`);
  }
  return bundled;
}

/** The channel a build of `version` belongs to. */
const channelOf = (version) => {
  const pre = version.split('-')[1];
  return !pre ? 'stable' : pre.startsWith('next.') ? 'next' : 'nightly';
};

/**
 * The released packages a build of `version` brings: { channel, serial,
 * modules } or null when its channel has none pinned. A build from source
 * takes packages of every channel, so it brings its own channel's or, where
 * that has none, those of the first channel that has. The pins are those of
 * "bring" and no others: a module taken out of it is left out, and one added
 * after the pins were written stops the build until they are written anew
 * (it would be left out without a word otherwise).
 */
export function pinsFor(version, official = true, bundled = readBundled()) {
  const own = channelOf(version);
  const channel = bundled.channels[own] ? own : official ? null : Object.keys(bundled.channels).sort()[0] ?? null;
  if (!channel) return null;
  const pins = bundled.channels[channel];
  const left = bundled.bring.filter((id) => !pins.modules.some((pin) => pin.id === id));
  if (left.length) throw new Error(`modules/bundled.json: the ${channel} channel has no package for ${left.join(', ')}: run node scripts/pin-modules.mjs --channel ${channel}`);
  return { channel, serial: pins.serial, modules: pins.modules.filter((pin) => bundled.bring.includes(pin.id)) };
}

/**
 * Fetches the pinned packages, or takes them from the cache: [{ ...pin, path }].
 * Each is held to the size and SHA-256 its pin names before anything reads it.
 */
export async function fetchPinned(pins, { cache = PACKAGE_CACHE, fetch = globalThis.fetch, log = console.log } = {}) {
  fs.mkdirSync(cache, { recursive: true });
  const fetched = [];
  for (const pin of pins.modules) {
    const kept = path.join(cache, `${pin.sha256}.gvm`);
    if (!fs.existsSync(kept) || sha256(fs.readFileSync(kept)) !== pin.sha256) {
      if (!pin.url.startsWith(PACKAGE_BASE)) throw new Error(`${pin.id} ${pin.version} lies outside the modules' releases`);
      let answer;
      try {
        answer = await fetch(pin.url, { signal: AbortSignal.timeout(180_000) });
      } catch (err) {
        throw Object.assign(new Error(`${pin.id} ${pin.version} could not be fetched (${err.message})`), { offline: true });
      }
      if (!answer.ok) throw new Error(`${pin.id} ${pin.version}: its release answered ${answer.status}`);
      const bytes = Buffer.from(await answer.arrayBuffer());
      if (bytes.length !== pin.size || sha256(bytes) !== pin.sha256) throw new Error(`${pin.id} ${pin.version}: what the release holds is not the package that was pinned`);
      fs.writeFileSync(kept, bytes);
      log(`  ${pin.id} ${pin.version}: fetched from its release`);
    }
    fetched.push({ ...pin, path: kept });
  }
  return fetched;
}

/**
 * The released packages for a build of `version`, fetched: { serial,
 * packages } for buildModules, or null when its channel has none pinned.
 * A build that may go without them (not official, not on CI) gets null and
 * a warning when the releases cannot be reached.
 */
export async function pinnedPackages(version, { official = true, log = console.log, ...how } = {}) {
  const pins = pinsFor(version, official);
  if (!pins) {
    // Said, so that a build without them is no surprise: what is not packed from modules/ either is installed from the channel's list on request.
    const left = readBundled().bring.filter((id) => !fs.existsSync(path.join(MODULES, id, 'module.json')));
    if (left.length) log(`  no released packages are pinned for this build's channel: the installer goes without ${left.join(', ')} (scripts/pin-modules.mjs)`);
    return null;
  }
  try {
    return { serial: pins.serial, packages: await fetchPinned(pins, { log, ...how }) };
  } catch (err) {
    if (official || process.env.CI || !err.offline) throw err;
    log(`  ${err.message}: this build brings only the modules packed from modules/`);
    return null;
  }
}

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

const keyArgs = (roles, trusted = TRUSTED_KEYS) =>
  Object.entries(trusted)
    .filter(([role]) => !roles || roles.includes(role))
    .flatMap(([role, key]) => ['--key', `${role}=${key}`]);

/**
 * Packs every module into `out`. Returns what it made: [{ id, version, file, signed }].
 * `key`: { file } or { env }, or null. `signatures`: a folder of signatures
 * made before (scripts/sign-modules.mjs), in place of a key. With neither
 * the packages stay unsigned. `roles`: the keys the build these are for
 * takes packages from; all of them when not given. `pinned`: the released
 * packages to bring as they are ({ serial, packages }, from pinnedPackages).
 */
export function buildModules({ out = SEEDS_DIR, key = null, signatures = null, roles = null, gvm = null, pinned = null, trusted = TRUSTED_KEYS, log = console.log } = {}) {
  if (key && signatures) throw new Error('a key or signatures made before, not both');
  const signed = Boolean(key || signatures);
  const program = gvmProgram(gvm);
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'girovo-modules-'));
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  const made = [];
  try {
    // Released packages first, as they are: a signature by a key this build takes, and the manifest that was pinned.
    for (const pin of pinned?.packages ?? []) {
      const file = path.join(out, `${pin.id}-${pin.version}.gvm`);
      fs.copyFileSync(pin.path, file);
      const checked = run(program, ['verify', file, ...keyArgs(roles, trusted)]);
      const shown = spawnSync(program, ['show', file], { cwd: ROOT });
      if (shown.status !== 0 || sha256(shown.stdout) !== pin.manifestSha256) {
        throw new Error(`${pin.id} ${pin.version}: the package's manifest is not the one that was pinned`);
      }
      log(`  ${checked} (released)`);
      made.push({ id: pin.id, version: pin.version, file: path.basename(file), signed: true, manifest: pin.manifestSha256 });
    }
    for (const name of moduleDirs()) {
      // Brought as its released package: not packed again.
      if (made.some((m) => m.id === name)) continue;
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
      const checked = run(program, ['verify', file, ...keyArgs(roles, trusted), ...(signed ? [] : ['--allow-unsigned'])]);
      log(`  ${checked}`);
      made.push({ id: name, version: module.version, file: path.basename(file), signed, manifest: digest });
    }
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
  // listFloor: the number of the list the released packages were pinned from. This build takes no older list (src-tauri/build.rs).
  fs.writeFileSync(path.join(out, SEEDS_FILE), `${JSON.stringify({ signed: made.every((m) => m.signed), ...(pinned ? { listFloor: pinned.serial } : {}), modules: made }, null, '\t')}\n`);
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
    // Without a key this is a build from source, which may go without the released packages.
    const pinned = await pinnedPackages(version, { official: Boolean(key || signatures) });
    buildModules({ out: arg('--out') ? path.resolve(ROOT, arg('--out')) : SEEDS_DIR, key, signatures, roles: key || signatures ? roles : null, gvm, pinned });
  } catch (err) {
    console.error(`build-modules: ${err.message}`);
    process.exit(1);
  }
}
