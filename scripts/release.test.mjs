// A release made on GitHub (docs/release-on-github.md): what is signed, what
// is refused, and where in the workflow the keys are. Keys here are made for
// the test; nothing reaches GitHub.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ed25519 } from '@noble/curves/ed25519.js';
import { parse } from 'yaml';
import { keyId, signManifest, toBase64 } from '../mobile/updates/update-trust.ts';
import { checkFiles, checkUnused, createDraft, filesOf, releaseOf, uploadProblem } from './release-draft.mjs';
import { ENVIRONMENT, UPDATE_SECRET, environmentProblem, propertiesOf, updateKey } from './setup-release-keys.mjs';
import { SECRETS, badgingOf, certificateProblem, checkApk, needSecrets, signAndroid } from './sign-android.mjs';
import { makeKeyFile, openKeyFile } from './sign-update.mjs';
import { UPLOAD_CERTIFICATE } from './stores/aab.mjs';
import { buildManifest, manifestText } from './update-manifest.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const SHA = 'a'.repeat(40);
const V = '7.2.1';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'girovo-release-test-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const folder = () => fs.mkdtempSync(path.join(tmp, 'd-'));

const secret = ed25519.utils.randomSecretKey();
const keys = { stable: toBase64(ed25519.getPublicKey(secret)), nightly: '', next: '', reserve1: '', reserve2: '' };

/** The nine files of a release, made up, with a manifest signed by `by`. */
function release({ by = secret, change = (m) => m } = {}) {
  const dir = folder();
  for (const name of filesOf(V).slice(0, 7)) fs.writeFileSync(path.join(dir, name), `this is ${name}`);
  const text = manifestText(change(buildManifest({ dir, version: V, notes: 'neu' })));
  fs.writeFileSync(path.join(dir, 'girovo-update.json'), text);
  fs.writeFileSync(path.join(dir, 'girovo-update.json.sig'), signManifest(Buffer.from(text), by));
  return dir;
}

test('the nine files of a release, with the manifest that describes them', async () => {
  const hashes = await checkFiles(release(), V, keys);
  assert.deepEqual(Object.keys(hashes).sort(), filesOf(V).sort());
  assert.equal(Object.keys(hashes).length, 9);
});

test('a release with a file missing, too many, swapped or signed by another key is refused', async () => {
  const refused = async (dir, why) => assert.rejects(checkFiles(dir, V, keys), why);
  const missing = release();
  fs.rmSync(path.join(missing, `Girovo-${V}-play.aab`));
  await refused(missing, /Missing: Girovo-7\.2\.1-play\.aab/);
  const extra = release();
  fs.writeFileSync(path.join(extra, `Girovo-${V}-android-unsigned.apk`), 'x');
  await refused(extra, /Not part of it: .*unsigned/);
  for (const end of ['Setup.exe', 'Setup.exe.blockmap', 'Updater.exe', 'android.apk']) {
    const swapped = release();
    fs.writeFileSync(path.join(swapped, `Girovo-${V}-${end}`), 'another');
    await refused(swapped, /describes another/);
  }
  await refused(release({ by: ed25519.utils.randomSecretKey() }), /no key of Girovo/);
  await refused(release({ change: ({ updater, ...m }) => m }), /no update program/);
  await refused(release({ change: (m) => ({ ...m, files: m.files.slice(1) }) }), /names /);
  await refused(release({ change: (m) => ({ ...m, channel: 'nightly' }) }), /nightly/);
});

test('a version is released once', async () => {
  const api = (refs) => async () => ({ json: async () => refs.map((ref) => ({ ref })) });
  await checkUnused(api(['refs/tags/7.2.10', 'refs/tags/7.2.1-next.1']), V);
  await assert.rejects(checkUnused(api(['refs/tags/7.2.1']), V), /tag 7\.2\.1 already/);
  await assert.rejects(checkUnused(api(['refs/tags/v7.2.1']), V), /tag v7\.2\.1 already/);
});

test('the version on this branch has its notes, when it is a stable one that needs them', () => {
  const root = folder();
  const write = (file, text) => (fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }), fs.writeFileSync(path.join(root, file), text));
  write('package.json', '{"version":"7.2.1"}');
  assert.throws(() => releaseOf(root), /docs\/release-notes\/7\.2\.1\.md is missing/);
  write('docs/release-notes/7.2.1.md', '# Neu');
  assert.throws(() => releaseOf(root), /whats-new-7\.2\.1\.txt is missing/);
  write('android/store/whats-new-7.2.1.txt', '<de-DE>a</de-DE><en-US>b</en-US>');
  assert.deepEqual(releaseOf(root), { version: V, notes: '# Neu' });
  write('package.json', '{"version":"7.2.1-dev.3"}');
  assert.throws(() => releaseOf(root), /no stable version/);
});

/** gh, made up: what it was asked, and a draft that holds `assets`. */
function fakeGh({ releases = [], assets = [] } = {}) {
  const asked = [];
  const call = (args) => {
    asked.push(args);
    if (args[0] === 'api') return releases.map((r) => r.join('\t')).join('\n');
    if (args[1] === 'create') releases.push([V, 'true', 'https://github.com/x/releases/tag/untagged-1']);
    return args[1] === 'view' ? JSON.stringify({ assets }) : '';
  };
  return { asked, call };
}

test('the draft is made from the built commit, and never published', () => {
  const hashes = { a: '1'.repeat(64), b: '2'.repeat(64) };
  const assets = Object.entries(hashes).map(([name, hash]) => ({ name, digest: `sha256:${hash}` }));
  const gh = fakeGh({ assets });
  assert.match(createDraft({ dir: 'd', version: V, sha: SHA, repo: 'o/r', hashes, call: gh.call }), /untagged-1/);
  const create = gh.asked.find((a) => a[1] === 'create');
  assert.ok(create.includes('--draft'));
  assert.equal(create[create.indexOf('--target') + 1], SHA);
  assert.equal(gh.asked.flat().some((a) => /^(edit|delete|upload|--clobber|--draft=false)$/.test(a)), false);
  assert.throws(() => createDraft({ dir: 'd', version: V, sha: SHA, repo: 'o/r', hashes, call: fakeGh({ assets: assets.slice(1) }).call }), /does not hold/);
  assert.match(uploadProblem([...assets, { name: 'c', digest: '' }], hashes), /more than expected/);
});

test('a release or a draft that is there is not touched', () => {
  for (const [tag, draft] of [[V, 'true'], [`v${V}`, 'false']]) {
    const gh = fakeGh({ releases: [[tag, draft, 'https://github.com/x']] });
    assert.throws(() => createDraft({ dir: 'd', version: V, sha: SHA, repo: 'o/r', hashes: {}, call: gh.call }), /already/);
    assert.equal(gh.asked.length, 1);
  }
});

const BADGING = "package: name='de.elnino0916.android.girovo' versionCode='702010' versionName='7.2.1' platformBuildVersionName='16'\nsdkVersion:'30'\nnative-code: 'arm64-v8a'\n";

test('only the release\'s own APK is signed', () => {
  checkApk(badgingOf(BADGING), V);
  const no = (from, to, why) => assert.throws(() => checkApk(badgingOf(BADGING.replace(from, to)), V), why);
  no('de.elnino0916.android.girovo', 'local.eigenerbuild.android', /is for local/);
  no("'702010'", "'702020'", /702020/);
  no("'7.2.1'", "'7.2.1-dev.1'", /dev/);
  no('native-code', 'application-debuggable\nnative-code', /debug/);
  no("'arm64-v8a'", "'arm64-v8a' 'x86_64'", /x86_64/);
  assert.throws(() => checkApk(badgingOf(''), V), /undefined/);
});

test('a certificate other than the one installed copies know is refused', () => {
  const line = (hash) => `V2 Signer: certificate SHA-256 digest: ${hash}\n`;
  assert.equal(certificateProblem(line(UPLOAD_CERTIFICATE)), null);
  assert.match(certificateProblem(line('0'.repeat(64))), /refuse/);
  assert.match(certificateProblem(line(UPLOAD_CERTIFICATE) + line('0'.repeat(64))), / and /);
  assert.match(certificateProblem(''), /no certificate/);
});

test('without the keys nothing is signed, and the message names them without a value', () => {
  const env = { GIROVO_ANDROID_KEYSTORE_PASSWORD: 'geheim' };
  assert.throws(() => needSecrets(env), (e) => /KEYSTORE_BASE64/.test(e.message) && !/geheim|KEYSTORE_PASSWORD/.test(e.message));
  assert.throws(() => signAndroid({ dir: folder(), version: '7.2.1-next.1', env, tools: {} }), /no stable version/);
});

test('the keystore\'s properties are read as Gradle reads them', () => {
  assert.deepEqual(propertiesOf('# x\nstoreFile=C:\\\\Keys\\\\a b.jks\r\nstorePassword = p=a:s\\u0073\\!\nkeyAlias:girovo\n\nkeyPassword=x#y \n'), {
    storeFile: 'C:\\Keys\\a b.jks', storePassword: 'p=a:ss!', keyAlias: 'girovo', keyPassword: 'x#y ',
  });
});

test('the update key goes to GitHub as it is: the same key, and no other', async () => {
  const file = path.join(folder(), 'k.key');
  fs.writeFileSync(file, JSON.stringify(makeKeyFile(secret, 'ein langes Passwort')));
  const sent = JSON.parse(await updateKey(file, { trusted: keys.stable, ask: async () => 'ein langes Passwort' }));
  assert.equal(sent.publicKey, keys.stable);
  assert.deepEqual(openKeyFile(sent, null), secret);
  await assert.rejects(updateKey(file, { trusted: keys.stable, ask: async () => 'falsch' }), /wrong password/);
  await assert.rejects(updateKey(file, { ask: async () => assert.fail('asked for the password of a foreign key') }), /not the stable update key/);
});

test('no key goes into an environment that is not protected', () => {
  const reviewers = (...logins) => [{ type: 'required_reviewers', reviewers: logins.map((login) => ({ type: 'User', reviewer: { login } })) }];
  const policy = { deployment_branch_policy: { protected_branches: false, custom_branch_policies: true } };
  const both = reviewers('elNino0916');
  const main = [{ name: 'main', type: 'branch' }];
  assert.equal(environmentProblem({ protection_rules: both, ...policy }, main), null);
  assert.match(environmentProblem({ protection_rules: [], ...policy }, main), /nobody/);
  assert.match(environmentProblem({ protection_rules: reviewers('elNino0916', 'x'), ...policy }, main), /x/);
  // The owner alone: a second reviewer is a problem, whoever it is.
  assert.match(environmentProblem({ protection_rules: reviewers('MORITZ0405', 'elNino0916'), ...policy }, main), /MORITZ0405/);
  assert.match(environmentProblem({ protection_rules: both, deployment_branch_policy: null }, main), /not limited/);
  assert.match(environmentProblem({ protection_rules: both, ...policy }, [...main, { name: '*', type: 'branch' }]), /\*/);
  assert.match(environmentProblem({ protection_rules: both, ...policy }, [{ name: 'main', type: 'tag' }]), /tag main/);
});

test('the setup adds secrets and never changes or deletes one', () => {
  const text = fs.readFileSync(path.join(ROOT, 'scripts', 'setup-release-keys.mjs'), 'utf8');
  assert.doesNotMatch(text, /DELETE|secret', 'delete|keygen|genkeypair|randomSecretKey/);
  assert.match(text, /'secret', 'set', name, '--env', ENVIRONMENT/);
});

test('the workflow: the keys in one job alone, which cannot write, and no publishing', () => {
  const file = path.join(ROOT, '.github', 'workflows', 'build-development.yml');
  const text = fs.readFileSync(file, 'utf8');
  const { jobs, permissions } = parse(text);
  assert.deepEqual(permissions, { contents: 'read' });
  const names = [...SECRETS, UPDATE_SECRET];
  for (const [id, job] of Object.entries(jobs)) {
    const own = JSON.stringify(job);
    for (const name of names) assert.equal(own.includes(`secrets.${name} `), id === 'sign-release', `${name} in ${id}`);
    assert.equal(job.permissions?.contents === 'write', id === 'draft-release', id);
  }
  const { 'sign-release': sign, 'draft-release': draft } = jobs;
  assert.equal(sign.environment, ENVIRONMENT);
  assert.deepEqual(sign.permissions, { contents: 'read' });
  for (const job of [sign, draft]) {
    assert.equal(job.if, 'inputs.release');
    for (const s of job.steps) {
      if (s.uses) assert.match(s.uses, /@[0-9a-f]{40}$/);
      if (/npm/.test(s.run ?? '')) assert.match(s.run, /^npm ci --ignore-scripts/);
    }
  }
  const withKeys = sign.steps.filter((s) => JSON.stringify(s.env ?? {}).includes('secrets.'));
  assert.deepEqual(withKeys.map((s) => s.run.split(' ')[1]), ['scripts/sign-android.mjs', 'scripts/sign-update.mjs']);
  for (const s of withKeys) assert.doesNotMatch(s.run, /secrets\.|npm|\n/);
  assert.doesNotMatch(text, /draft=false|release edit|npm publish/);
});

test('a key id is what a .sig names', () => assert.match(keyId(ed25519.getPublicKey(secret)), /^[0-9a-f]{16}$/));
