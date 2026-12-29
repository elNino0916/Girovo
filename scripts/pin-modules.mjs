// Writes down which released packages the installer brings: modules/bundled.json
// (docs/modules.md, "The installer's modules").
//
// The modules have a repository of their own (GirovoModules), where each
// version is packed, signed and released once. The installer brings some of
// them (bundled.json, "bring"), and it brings those very packages: the build
// fetches them by the address, size and SHA-256 this script notes, and Core's
// code checks each against the keys the app carries.
//
// This script reads a channel's module list as the app does: from girovo.de,
// with its signatures, checked by Core's own code (`gvm list-verify`) with
// the keys this build carries. Nothing of a list that does not pass is
// written down. The list's serial becomes the build's floor: a copy made
// with these pins takes no older list.
//
// Run it after a release in GirovoModules and commit the file:
//   node scripts/pin-modules.mjs [--channel next] [--gvm <program>]

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TRUSTED_KEYS } from '../mobile/updates/update-keys.ts';
import { BUNDLED_FILE, PACKAGE_BASE, gvmProgram, readBundled } from './build-modules.mjs';

/** Where the channels' lists lie (src-tauri/src/modules.rs LIST_BASE). */
const LIST_BASE = 'https://girovo.de/modules/v1/';
/** The key roles whose list a channel's copies take (src-tauri/src/modules.rs accepted). */
const ROLES = { stable: ['stable'], nightly: ['stable', 'nightly'], next: ['stable', 'next'] };

/**
 * The pins for `bring` out of a list that passed its check: [{ id, version,
 * url, size, sha256, manifestSha256 }]. A module the list does not have, or
 * a package from anywhere but the modules' releases, stops it.
 */
export function pinsFrom(list, bring) {
  return bring.map((id) => {
    const entry = list.modules.find((m) => m.id === id);
    if (!entry) throw new Error(`the list has no ${id}`);
    const { url, size, sha256 } = entry.package;
    if (!url.startsWith(PACKAGE_BASE)) throw new Error(`${id} ${entry.version} lies outside the modules' releases`);
    return { id, version: entry.version, url, size, sha256, manifestSha256: entry.manifestSha256 };
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = (name) => {
    const at = process.argv.indexOf(name);
    return at === -1 ? null : process.argv[at + 1];
  };
  const stage = fs.mkdtempSync(path.join(os.tmpdir(), 'girovo-pins-'));
  try {
    const channel = arg('--channel') ?? 'next';
    if (!ROLES[channel]) throw new Error(`${channel} is no channel`);
    const bundled = readBundled();
    const answer = await fetch(`${LIST_BASE}${channel}.json`, { redirect: 'error', signal: AbortSignal.timeout(60_000) });
    if (!answer.ok) throw new Error(`girovo.de answered ${answer.status} for the ${channel} list`);
    const signed = await answer.json();
    if (typeof signed?.list !== 'string' || typeof signed.signatures !== 'string') throw new Error('not a signed module list');
    const listFile = path.join(stage, 'list.json');
    const signaturesFile = path.join(stage, 'signatures.json');
    fs.writeFileSync(listFile, signed.list);
    fs.writeFileSync(signaturesFile, signed.signatures);
    const keys = ROLES[channel].flatMap((role) => ['--key', `${role}=${TRUSTED_KEYS[role]}`]);
    const checked = spawnSync(gvmProgram(arg('--gvm')), ['list-verify', listFile, signaturesFile, '--channel', channel, ...keys], { encoding: 'utf8' });
    if (checked.status !== 0) throw new Error(`the list does not pass: ${(checked.stderr || checked.stdout || '').trim()}`);
    console.log(`  ${checked.stdout.trim()}`);
    const list = JSON.parse(signed.list);
    const before = bundled.channels[channel];
    if (before && before.serial > list.serial) throw new Error(`the list is number ${list.serial}, older than the ${before.serial} pinned before`);
    bundled.channels[channel] = { serial: list.serial, modules: pinsFrom(list, bundled.bring) };
    fs.writeFileSync(BUNDLED_FILE, `${JSON.stringify(bundled, null, '\t')}\n`);
    for (const pin of bundled.channels[channel].modules) console.log(`  ${pin.id} ${pin.version}`);
    console.log(`modules/bundled.json: the ${channel} channel's installer brings these, from list ${list.serial}`);
  } catch (err) {
    console.error(`pin-modules: ${err.message}`);
    process.exitCode = 1;
  } finally {
    fs.rmSync(stage, { recursive: true, force: true });
  }
}
