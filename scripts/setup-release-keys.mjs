// Once, on the PC that holds Girovo's keys: brings copies of the app key and
// the stable update key to GitHub, so that releases are signed there
// (docs/release-on-github.md).
//
//   node scripts/setup-release-keys.mjs --update-key "<…>/girovo-update-stable.key" --check    only looks, changes nothing
//   node scripts/setup-release-keys.mjs --update-key "<…>/girovo-update-stable.key"
//        [--keystore-properties <file>]    default: android/keystore.properties
//
// No key is made or changed. It takes the two keys installed copies of Girovo
// know and no others, writes them nowhere but to GitHub, and shows none of
// them. They go into the environment "release-signing", which is made here
// first: main alone, and only after an approval. A secret that is there
// already is never overwritten; secrets outside the environment are not touched.
//
// Needs the GitHub command line, signed in as the repository's owner (gh auth
// login), and a JDK. The password of the update key is asked for.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { TRUSTED_KEYS } from '../mobile/updates/update-keys.ts';
import { SECRETS } from './sign-android.mjs';
import { askHidden, isEncrypted, makeKeyFile, openKeyFile } from './sign-update.mjs';
import { UPLOAD_CERTIFICATE } from './stores/aab.mjs';
import { Stop, good, run, say } from './stores/report.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPO = 'elNino0916/Girovo';
export const ENVIRONMENT = 'release-signing';
// The repository's owner alone (owner, 2027-01-02): nobody else approves a signing.
export const REVIEWERS = ['elNino0916'];
export const UPDATE_SECRET = 'GIROVO_STABLE_SIGNING_KEY';

/** A Java .properties file, as Gradle reads android/keystore.properties. */
export function propertiesOf(text) {
  const out = {};
  const plain = (s) => s.replace(/\\(?:u([0-9a-fA-F]{4})|([\s\S]))/g, (_, hex, c) => (hex ? String.fromCharCode(parseInt(hex, 16)) : { t: '\t', n: '\n', r: '\r', f: '\f' }[c] ?? c));
  for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    if (!line.trim() || /^\s*[#!]/.test(line)) continue;
    const m = /^\s*((?:\\.|[^\\\s=:])+)\s*[=:]?\s*(.*)$/.exec(line);
    if (m) out[plain(m[1])] = plain(m[2]);
  }
  return out;
}

/** What GitHub must say of the environment before a key goes in; null when it does. */
export function environmentProblem(environment, branches) {
  const review = environment.protection_rules?.find((r) => r.type === 'required_reviewers');
  const who = (review?.reviewers ?? []).map((r) => r.reviewer.login).sort().join();
  if (who !== [...REVIEWERS].sort().join()) return `its reviewers are ${who || 'nobody'}`;
  if (!environment.deployment_branch_policy?.custom_branch_policies) return 'it is not limited to main';
  const names = branches.map((b) => `${b.type ?? 'branch'} ${b.name}`).join(', ');
  return names === 'branch main' ? null : `it lets in ${names || 'nothing'}`;
}

function call(exe, args, { input, env = process.env, fail } = {}) {
  const r = spawnSync(exe, args, { encoding: 'utf8', input, env, maxBuffer: 16 << 20 });
  if (r.error) throw new Stop(`${exe} could not be started. Is it installed?`);
  if (r.status !== 0) {
    if (fail) return null;
    throw new Stop(`${path.basename(exe)} ${args.slice(0, 2).join(' ')} failed: ${r.stderr.trim().slice(0, 400) || r.stdout.trim().slice(0, 400)}`);
  }
  return r.stdout;
}
const api = (route, { method = 'GET', body, fail } = {}) => {
  const out = call('gh', ['api', '--method', method, route, ...(body ? ['--input', '-'] : [])], { input: body && JSON.stringify(body), fail });
  return out === null ? null : out.trim() ? JSON.parse(out) : {};
};

/** The app key's four values, after a look that it is the one every installed copy knows. */
export function androidKey(file, expected = UPLOAD_CERTIFICATE) {
  if (!fs.existsSync(file)) throw new Stop(`${file} is not there. Name it with --keystore-properties.`);
  const p = propertiesOf(fs.readFileSync(file, 'utf8'));
  for (const name of ['storeFile', 'storePassword', 'keyAlias', 'keyPassword']) if (!p[name]) throw new Stop(`${file} has no ${name}.`);
  const store = path.resolve(path.dirname(file), p.storeFile);
  if (!fs.existsSync(store)) throw new Stop(`The keystore ${store} is not there.`);
  const env = { ...process.env, GIROVO_STORE: p.storePassword, GIROVO_KEY: p.keyPassword };
  const keytool = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', 'keytool') : 'keytool';
  const common = ['-J-Duser.language=en', '-keystore', store, '-storepass:env', 'GIROVO_STORE', '-alias', p.keyAlias];
  const listed = call(keytool, ['-list', '-v', ...common], { env });
  const hash = /SHA256:\s*([0-9A-F:]{95})/i.exec(listed)?.[1].replace(/:/g, '').toLowerCase();
  if (hash !== expected) throw new Stop(`That is another key (SHA-256 ${hash}) than the one Girovo is signed with. Nothing was changed.`);
  // A request for a certificate is signed with the key itself: the key's password is right, too.
  call(keytool, ['-certreq', ...common, '-keypass:env', 'GIROVO_KEY'], { env });
  return Object.fromEntries(SECRETS.map((name, i) => [name, [fs.readFileSync(store).toString('base64'), p.storePassword, p.keyAlias, p.keyPassword][i]]));
}

/** The stable update key as the secret holds it: the same key, without the password of the file. */
export async function updateKey(file, { trusted = TRUSTED_KEYS.stable, ask = askHidden } = {}) {
  if (!fs.existsSync(file)) throw new Stop(`${file} is not there.`);
  const keyFile = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (keyFile.publicKey !== trusted) throw new Stop('That is not the stable update key installed copies know. Nothing was changed.');
  const secret = openKeyFile(keyFile, isEncrypted(keyFile) ? await ask('Password of the update key: ') : null);
  return JSON.stringify(makeKeyFile(secret, null));
}

async function main(args) {
  const arg = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
  const update = arg('--update-key');
  if (!update) {
    console.error('usage: setup-release-keys.mjs --update-key <file> [--keystore-properties <file>] [--check]');
    return 2;
  }
  if (!api(`repos/${REPO}`).permissions?.admin) throw new Stop(`gh is not signed in as an administrator of ${REPO} (gh auth login).`);
  good('signed in to GitHub as an administrator');
  const names = [...SECRETS, UPDATE_SECRET];
  const environment = `repos/${REPO}/environments/${ENVIRONMENT}`;
  const exists = (api(`repos/${REPO}/environments?per_page=100`).environments ?? []).some((e) => e.name === ENVIRONMENT);
  const there = exists ? api(`${environment}/secrets?per_page=100`).secrets.map((s) => s.name).filter((n) => names.includes(n)) : [];
  if (there.length) throw new Stop(`${there.join(', ')} ${there.length > 1 ? 'are' : 'is'} there already and not overwritten. Nothing was changed.`);

  const values = androidKey(path.resolve(arg('--keystore-properties') ?? path.join(ROOT, 'android', 'keystore.properties')));
  good('the app key is the one Girovo is signed with, and its passwords are right');
  values[UPDATE_SECRET] = await updateKey(update);
  good('the update key is the stable one installed copies know');
  if (args.includes('--check')) {
    say('Only checked: nothing was changed. Run it again without --check to bring the keys to GitHub.');
    return 0;
  }

  api(environment, { method: 'PUT', body: {
    reviewers: REVIEWERS.map((login) => ({ type: 'User', id: api(`users/${login}`).id })),
    prevent_self_review: false,
    deployment_branch_policy: { protected_branches: false, custom_branch_policies: true },
  } });
  const branches = () => api(`${environment}/deployment-branch-policies`).branch_policies ?? [];
  if (!branches().length) api(`${environment}/deployment-branch-policies`, { method: 'POST', body: { name: 'main', type: 'branch' } });
  const problem = environmentProblem(api(environment), branches());
  if (problem) throw new Stop(`The environment ${ENVIRONMENT} is not protected as it has to be: ${problem}. No key was sent.`);
  good(`environment ${ENVIRONMENT}: main only, after an approval by ${REVIEWERS.join(' or ')}`);
  for (const name of names) {
    call('gh', ['secret', 'set', name, '--env', ENVIRONMENT, '--repo', REPO], { input: values[name] });
    good(`${name} is on GitHub`);
  }
  say('Done. Keep the key files and their backup: GitHub never gives a secret back.');
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) await run(main);
