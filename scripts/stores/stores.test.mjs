// The store workflows (docs/store-releases.md) against made-up stores: which
// releases get through, which files, and above all what is written and what
// is not. No test reaches a real store.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { parse } from 'yaml';
import * as aab from './aab.mjs';
import * as play from './google-play.mjs';
import * as ms from './microsoft-store.mjs';
import * as msix from './msix.mjs';
import * as rel from './release.mjs';
import { redact } from './report.mjs';
import { openZip, readEntry } from './zip.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SHA = 'a'.repeat(40);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'girovo-stores-test-'));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

/** A ZIP archive with these files, packed or stored; `zip64` as makeappx writes it. */
function zipOf(name, files, { zip64 = false, deflate = true } = {}) {
  const parts = [];
  const dir = [];
  let at = 0;
  for (const [entry, content] of files) {
    const bytes = Buffer.from(content);
    const packed = deflate ? zlib.deflateRawSync(bytes) : bytes;
    const n = Buffer.from(entry);
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(n.length, 26);
    const extra = Buffer.alloc(zip64 ? 28 : 0);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(deflate ? 8 : 0, 10);
    c.writeUInt32LE(zlib.crc32(bytes), 16);
    for (const [value, field, x] of [[packed.length, 20, 12], [bytes.length, 24, 4], [at, 42, 20]]) {
      c.writeUInt32LE(zip64 ? 0xffffffff : value, field);
      if (zip64) extra.writeBigUInt64LE(BigInt(value), x);
    }
    if (zip64) (extra.writeUInt16LE(1, 0), extra.writeUInt16LE(24, 2));
    c.writeUInt16LE(n.length, 28);
    c.writeUInt16LE(extra.length, 30);
    dir.push(c, n, extra);
    parts.push(head, n, packed);
    at += 30 + n.length + packed.length;
  }
  const directory = Buffer.concat(dir);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(zip64 ? 0xffff : files.length, 10);
  end.writeUInt32LE(zip64 ? 0xffffffff : directory.length, 12);
  end.writeUInt32LE(zip64 ? 0xffffffff : at, 16);
  const end64 = Buffer.alloc(zip64 ? 76 : 0);
  if (zip64) {
    end64.writeUInt32LE(0x06064b50, 0);
    for (const [v, o] of [[files.length, 32], [directory.length, 40], [at, 48]]) end64.writeBigUInt64LE(BigInt(v), o);
    end64.writeUInt32LE(0x07064b50, 56);
    end64.writeBigUInt64LE(BigInt(at + directory.length), 64);
  }
  const file = path.join(tmp, name);
  fs.writeFileSync(file, Buffer.concat([...parts, directory, end64, end]));
  return file;
}

// ---- the release ------------------------------------------------------------

test('only plain versions are stable', () => {
  for (const [tag, version] of [['7.2.1', '7.2.1'], ['v7.2.1', '7.2.1'], ['10.0.0', '10.0.0']]) assert.equal(rel.stableVersion(tag), version);
  for (const tag of ['7.2.2-nightly.202701010944.g5bb456f', '8.0.0-next.202612301530.ga530bb8', '6.0.0-preview.3', '7.2.1-dev.4', '7.2.1-rc.1', '7.2', '7.2.1.0', 'V7.2.1', '07.2.1', '7.2.100', '7.2.1\n', ' 7.2.1', 'main', '', undefined]) {
    assert.equal(rel.stableVersion(tag), null, String(tag));
  }
});

test('what a run may do depends on where it was started', () => {
  const plan = (o) => rel.planOf({ event: 'workflow_dispatch', ...o });
  assert.deepEqual(rel.planOf({ event: 'release', ref: 'refs/tags/7.2.1' }), { mode: 'publish', tag: '7.2.1', access: true });
  assert.deepEqual(plan({ ref: 'refs/tags/7.2.1', mode: 'check' }), { mode: 'check', tag: '7.2.1', access: true });
  assert.deepEqual(plan({ ref: 'refs/heads/main', mode: 'check', tag: '7.2.1' }), { mode: 'check', tag: '7.2.1', access: false });
  for (const [bad, why] of [
    [{ ref: 'refs/heads/main', mode: 'publish', tag: '7.2.1' }, /from the release's tag/],
    [{ ref: 'refs/heads/main', mode: 'status', tag: '7.2.1' }, /from the release's tag/],
    [{ ref: 'refs/heads/main', mode: 'check' }, /needs the release's tag/],
    [{ ref: 'refs/heads/nightly', mode: 'check', tag: '7.2.1' }, /not from refs\/heads\/nightly/],
    [{ ref: 'refs/tags/7.2.1', mode: 'publish', tag: '7.2.0' }, /Leave the field empty/],
    [{ ref: 'refs/tags/7.2.1', mode: 'delete' }, /Unknown mode/],
  ]) assert.throws(() => plan(bad), why);
  assert.throws(() => rel.planOf({ event: 'push', ref: 'refs/tags/7.2.1' }), /does not run on/);
  assert.throws(() => rel.planOf({ event: 'release', ref: 'refs/heads/main' }), /on its tag/);
});

const BUNDLE = Buffer.from('a bundle');
const asset = (o = {}) => ({ id: 5, name: 'Girovo-7.2.1-play.aab', state: 'uploaded', size: BUNDLE.length, digest: `sha256:${rel.sha256Of(BUNDLE)}`, ...o });

/** GitHub as release.mjs asks it, with one release 7.2.1; `o` changes what it answers. */
function fakeGitHub(o = {}) {
  const asked = [];
  const routes = {
    'releases/tags/7.2.1': { tag_name: '7.2.1', draft: false, prerelease: false, published_at: '2027-01-02T00:00:00Z', assets: [asset()], html_url: 'https://github.com/x', ...o.release },
    'git/ref/tags/7.2.1': { object: o.annotated ? { type: 'tag', sha: 'b'.repeat(40) } : { type: 'commit', sha: SHA } },
    [`git/tags/${'b'.repeat(40)}`]: { object: { type: 'commit', sha: SHA } },
    [`compare/main...${SHA}?per_page=1`]: { status: o.compare ?? 'behind' },
    [`contents/package.json?ref=${SHA}`]: JSON.stringify({ version: o.version ?? '7.2.1' }),
    [`contents/android/store/whats-new-7.2.1.txt?ref=${SHA}`]: '<en-US>\nNew\n</en-US>\n<de-DE>\nNeu\n</de-DE>\n',
    'releases/assets/5': o.bytes ?? BUNDLE,
  };
  const fetch = async (url, init) => {
    assert.equal(init.method, undefined, 'GitHub is only read');
    const route = url.split('/repos/elNino0916/Girovo/')[1];
    asked.push(route);
    const answer = routes[route];
    if (answer === undefined) return new Response('{}', { status: 404 });
    return new Response(Buffer.isBuffer(answer) || typeof answer === 'string' ? answer : JSON.stringify(answer));
  };
  return { asked, api: rel.github({ repo: 'elNino0916/Girovo', token: 't', fetch, pause: 0 }) };
}

test('a stable release on main passes, also by an annotated tag', async () => {
  for (const o of [{}, { annotated: true }, { compare: 'identical' }]) {
    const release = await rel.checkRelease(fakeGitHub(o).api, '7.2.1', { sha: SHA });
    assert.deepEqual([release.version, release.sha], ['7.2.1', SHA]);
  }
});

test('any other release is refused', async () => {
  for (const [o, why, sha] of [
    [{ release: { draft: true } }, /is a draft/],
    [{ release: { published_at: null } }, /is a draft/],
    [{ release: { prerelease: true } }, /pre-release/],
    [{ release: { prerelease: undefined } }, /pre-release/],
    [{ compare: 'ahead' }, /not on main/],
    [{ compare: 'diverged' }, /not on main/],
    [{ version: '7.2.0' }, /package\.json/],
    [{}, /tag was moved/, 'c'.repeat(40)],
  ]) await assert.rejects(rel.checkRelease(fakeGitHub(o).api, '7.2.1', { sha }), why);
  await assert.rejects(rel.checkRelease(fakeGitHub().api, '7.2.3'), /no published release/);
  const nightly = fakeGitHub();
  await assert.rejects(rel.checkRelease(nightly.api, '7.2.2-nightly.202701010944.g5bb456f'), /no stable version/);
  assert.deepEqual(nightly.asked, [], 'a nightly is refused before anything is asked');
});

test('the release file is one of its name, whole, and the one GitHub knows', async () => {
  const of = (...assets) => rel.assetOf({ tag: '7.2.1', assets }, 'Girovo-7.2.1-play.aab');
  assert.equal(of(asset(), asset({ name: 'Girovo-7.2.1-android.apk' })).sha256, rel.sha256Of(BUNDLE));
  assert.throws(() => of(), /holds no file/);
  assert.throws(() => of(asset({ name: 'girovo-7.2.1-play.aab' })), /holds no file/);
  assert.throws(() => of(asset(), asset({ id: 6 })), /holds 2 files/);
  assert.throws(() => of(asset({ state: 'starter' })), /not uploaded completely/);
  assert.throws(() => of(asset({ digest: null })), /no SHA-256/);

  const dir = path.join(tmp, 'download');
  const good = of(asset());
  assert.deepEqual(fs.readFileSync(await rel.download(fakeGitHub().api, good, dir)), BUNDLE);
  fs.rmSync(dir, { recursive: true });
  await assert.rejects(rel.download(fakeGitHub({ bytes: Buffer.from('b bundle') }).api, good, dir), /arrived damaged/);
  await assert.rejects(rel.download(fakeGitHub().api, good, dir, { expected: 'f'.repeat(64) }), /no longer the file/);
  assert.equal(fs.existsSync(dir), false, 'a wrong file is never written');
});

// ---- the packages -------------------------------------------------------------

test('zip: stored, packed and ZIP64 files are read, damaged and doubled ones are not', () => {
  const files = [['a.txt', 'hello'], ['dir/b.txt', 'x'.repeat(5000)]];
  for (const o of [{}, { zip64: true }, { deflate: false }]) {
    const zip = openZip(zipOf('ok.zip', files, o));
    for (const [n, c] of files) assert.equal(readEntry(zip, n).toString(), c);
    assert.equal(readEntry(zip, 'none'), null);
  }
  assert.throws(() => openZip(zipOf('twice.zip', [['a', '1'], ['a', '2']])), /twice/);
  const file = zipOf('broken.zip', files, { deflate: false });
  const bytes = fs.readFileSync(file);
  bytes[36] ^= 1;
  fs.writeFileSync(file, bytes);
  assert.throws(() => readEntry(openZip(file), 'a.txt'), /damaged/);
  fs.writeFileSync(file, 'no zip at all, just text that is long enough');
  assert.throws(() => openZip(file), /no ZIP/);
});

const varint = (n) => (n < 128 ? [n] : [(n & 127) | 128, ...varint(n >> 7)]);
const field = (n, value) => Buffer.concat([Buffer.from(varint((n << 3) | 2)), Buffer.from(varint(Buffer.byteLength(value))), Buffer.from(value)]);
const attribute = (name, value, uri = '') => field(4, Buffer.concat([...(uri ? [field(1, uri)] : []), field(2, name), field(3, value), Buffer.from([0x28, 1])]));
function bundle(name, { id = aab.APP_ID, code = '702010', version = '7.2.1', debug } = {}) {
  const android = 'http://schemas.android.com/apk/res/android';
  const application = field(1, Buffer.concat([field(3, 'application'), ...(debug ? [attribute('debuggable', 'true', android)] : [])]));
  const manifest = field(1, Buffer.concat([field(3, 'manifest'), attribute('versionCode', code, android), attribute('versionName', version, android), attribute('package', id), field(5, application)]));
  return zipOf(name, [['BundleConfig.pb', ''], ['base/manifest/AndroidManifest.xml', manifest]]);
}

test('a bundle has to be the release\'s own', () => {
  assert.equal(aab.checkManifest(aab.manifestOf(bundle('good.aab')), '7.2.1'), 702010);
  for (const [o, why] of [
    [{ id: 'local.eigenerbuild.android' }, /is for local\.eigenerbuild/],
    [{ code: '702000' }, /must have 702010/],
    [{ version: '7.2.1-dev.3' }, /is version 7\.2\.1-dev\.3/],
    [{ debug: true }, /debug build/],
  ]) assert.throws(() => aab.checkManifest(aab.manifestOf(bundle('bad.aab', o)), '7.2.1'), why);
  assert.throws(() => aab.manifestOf(zipOf('no.aab', [['x', 'y']])), /no Android app bundle/);
});

test('the version code is the one Gradle gives', () => {
  const gradle = fs.readFileSync(path.join(ROOT, 'android', 'app', 'build.gradle'), 'utf8');
  assert.match(gradle, /girovoVersionCode = \(\(major \* 10000\) \+ \(minor \* 100\) \+ patch\) \* 10\b/);
  assert.match(gradle, new RegExp(`applicationId official \\? '${aab.APP_ID}'`));
  assert.equal(aab.versionCodeOf('7.2.0'), 702000);
  assert.equal(aab.versionCodeOf('10.11.12'), 1011120);
});

test('a bundle\'s signature: everything signed, by the upload certificate alone', () => {
  const colons = aab.UPLOAD_CERTIFICATE.toUpperCase().match(/../g).join(':');
  const cert = (c = colons, n = 1) => `Signer #${n}:\n\nCertificate #1:\nOwner: O=x\n\t SHA256: ${c}\n`;
  const ok = { status: 4, out: 'jar verified, with signer errors.\n' };
  assert.equal(aab.signatureProblem(ok, cert()), null);
  assert.equal(aab.signatureProblem({ status: 0, out: 'jar verified.\n' }, cert()), null);
  assert.match(aab.signatureProblem({ status: 20, out: 'jar verified, with signer errors.\n' }, cert()), /nobody signed/);
  assert.match(aab.signatureProblem({ status: 1, out: 'jarsigner: java.lang.SecurityException: digest error' }, cert()), /digest error/);
  assert.match(aab.signatureProblem({ status: 0, out: 'jar is unsigned.' }, ''), /unsigned/);
  assert.match(aab.signatureProblem(ok, cert(colons.replace(/^7E/, '7F'))), /another certificate/);
  assert.match(aab.signatureProblem(ok, cert() + cert(colons, 2)), /2 signers/);
});

test('notes: one block per language, within Play\'s limit', () => {
  const both = (de, en = 'New') => `\uFEFF<en-US>\r\n${en}\r\n</en-US>\r\n<de-DE>\r\n${de}\r\n</de-DE>\r\n`;
  assert.deepEqual(aab.notesOf(both('• Eins\r\n• Zwei')), [{ language: 'de-DE', text: '• Eins\n• Zwei' }, { language: 'en-US', text: 'New' }]);
  assert.equal(aab.notesOf(both('ü'.repeat(500))).length, 2);
  for (const [text, why] of [
    [both('ü'.repeat(501)), /501 characters/],
    [both(' '), /de-DE are empty/],
    ['<de-DE>\nNeu\n</de-DE>', /exactly one block each/],
    [`${both('Neu')}<de-DE>\nNeu\n</de-DE>`, /exactly one block each/],
    [`${both('Neu')}<fr-FR>\nNouveau\n</fr-FR>`, /exactly one block each/],
    [`${both('Neu')}loose`, /outside of the language blocks/],
  ]) assert.throws(() => aab.notesOf(text), why);
});

test('the notes of the version to be released next can go to Play', () => {
  const { version } = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const file = path.join(ROOT, 'android', 'store', `whats-new-${version}.txt`);
  if (fs.existsSync(file)) aab.notesOf(fs.readFileSync(file, 'utf8'), file);
});

function storePackage(name, { version = '7.2.1.0', id = msix.IDENTITY.name, publisher = msix.IDENTITY.publisher, arch = 'x64', files = [['girovo-mcp.exe', 'MZ mcp']] } = {}) {
  const manifest = `<?xml version="1.0"?>\n<Package>\n  <Identity Name="${id}" Publisher="${publisher}" Version="${version}" ProcessorArchitecture="${arch}" />\n  <Properties><PublisherDisplayName>MT-Media</PublisherDisplayName></Properties>\n</Package>`;
  return zipOf(name, [['AppxManifest.xml', manifest], ...files], { zip64: true });
}

test('the Store package has the Store\'s identity, the release\'s version and a signed Girovo MCP', () => {
  const signed = { verifyProgram: (f) => ({ result: fs.readFileSync(f, 'utf8') === 'MZ mcp' ? 'ok' : 'failed', error: 'no signature' }) };
  const file = storePackage('ok.msix');
  assert.equal(msix.familyOf(msix.IDENTITY.name, msix.IDENTITY.publisher), msix.FAMILY);
  assert.equal(msix.checkPackage(file, '7.2.1', signed), rel.sha256Of(fs.readFileSync(file)));
  for (const [o, why] of [
    [{ version: '7.2.0.0' }, /must be 7\.2\.1\.0/],
    [{ id: 'Other.App' }, /not MT-Media\.Girovo/],
    [{ publisher: 'CN=Someone' }, /CN=Someone/],
    [{ arch: 'arm64' }, /not x64/],
    [{ files: [['girovo-mcp.exe', 'MZ mcp'], ['AppxSignature.p7x', 's']] }, /is signed/],
    [{ files: [] }, /holds no girovo-mcp/],
    [{ files: [['girovo-mcp.exe', 'MZ other']] }, /no good MT-Media signature/],
  ]) assert.throws(() => msix.checkPackage(storePackage('bad.msix', o), '7.2.1', signed), why);
});

// ---- Google Play ----------------------------------------------------------------

const PLAY = { bytes: BUNDLE, sha256: rel.sha256Of(BUNDLE), version: '7.2.1', versionCode: 702010, notes: [{ language: 'de-DE', text: 'Neu' }, { language: 'en-US', text: 'New' }] };

/** Google Play with 7.2.0 in production; `o` changes what it answers, `calls` lists what was asked. */
function fakePlay(o = {}) {
  const calls = [];
  const base = `/androidpublisher/v3/applications/${aab.APP_ID}`;
  const fetch = async (url, init) => {
    const u = new URL(url);
    const key = `${init.method} ${u.pathname.replace(base, '')}`;
    calls.push({ key, search: u.search, body: init.body });
    const answer = (o[key] ?? {
      'GET /tracks/production/releases': { releases: [{ releaseName: '7.2.0', releaseLifecycleState: 'RELEASE_LIFECYCLE_STATE_PUBLISHED', activeArtifacts: [{ versionCode: 702000 }] }] },
      'GET /tracks/beta/releases': {},
      'GET /tracks/internal/releases': {},
      'POST /edits': { id: 'e1' },
      'GET /edits/e1/bundles': { bundles: [{ versionCode: 702000 }] },
      'GET /edits/e1/tracks/production': { releases: [{ name: '7.2.0', status: 'completed', versionCodes: ['702000'] }] },
      'POST /upload/edits/e1/bundles': { versionCode: 702010, sha256: PLAY.sha256 },
      'PUT /edits/e1/tracks/production': {},
      'POST /edits/e1:validate': {},
      'POST /edits/e1:commit': {},
      'DELETE /edits/e1': {},
    }[key]) ?? 404;
    if (answer instanceof Error) throw answer;
    if (typeof answer === 'number') return new Response(JSON.stringify({ error: { message: `no ${answer}` } }), { status: answer });
    return new Response(JSON.stringify(answer));
  };
  return { calls, keys: () => calls.map((c) => c.key), fetch, call: (write) => play.api({ token: 't', write, fetch, pause: 0 }) };
}

test('play: a run that may only read refuses every write before it leaves', async () => {
  const store = fakePlay();
  const call = store.call(false);
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) await assert.rejects(call(method, 'x', { what: 'x' }), /refused/);
  await assert.rejects(play.publish(call, PLAY), /refused/);
  assert.deepEqual(store.calls, []);
  await play.readStore(call, 702010);
  assert.ok(store.keys().length >= 5 && store.keys().every((k) => k.startsWith('GET ') && !k.includes('/edits')), store.keys().join());
});

test('play: what there is decides what happens', async () => {
  const release = (state, code, name = 'x') => ({ releases: [{ releaseName: name, releaseLifecycleState: `RELEASE_LIFECYCLE_STATE_${state}`, activeArtifacts: [{ versionCode: code }] }] });
  const of = async (o) => play.decide(await play.readStore(fakePlay(o).call(false), 702010), 702010);
  const production = 'GET /tracks/production/releases';
  assert.equal((await of({})).action, 'publish');
  // A preview of 8.0 in closed testing has a higher code and is in nobody's way.
  assert.equal((await of({ 'GET /tracks/alpha/releases': release('PUBLISHED', 799901) })).action, 'publish');
  for (const state of ['PUBLISHED', 'IN_REVIEW', 'QUEUED', 'APPROVED_NOT_PUBLISHED']) assert.equal((await of({ [production]: release(state, 702010) })).action, 'done', state);
  for (const [o, why] of [
    [{ [production]: release('NOT_APPROVED', 702010) }, /rejected/],
    [{ [production]: release('DRAFT', 702010) }, /draft/],
    [{ [production]: release('PUBLISHED', 703000) }, /higher version code 703000/],
    [{ [production]: release('IN_REVIEW', 702000, '7.2.0') }, /in production's way/],
    [{ 'GET /tracks/internal/releases': release('PUBLISHED', 702010) }, /can't be uploaded twice/],
    [{ 'GET /generatedApks/702010': { generatedApks: [] } }, /can't be uploaded twice/],
  ]) {
    const d = await of(o);
    assert.equal(d.action, 'stop');
    assert.match(d.why, why);
  }
  await assert.rejects(of({ [production]: 403 }), /HTTP 403/);
  await assert.rejects(of({ [production]: 404 }), /HTTP 404/);
  await assert.rejects(of({ 'GET /generatedApks/702010': 403 }), /HTTP 403/);
});

test('play: a publish uploads once, releases to production and withdraws no review', async () => {
  const store = fakePlay();
  await play.publish(store.call(true), PLAY);
  assert.deepEqual(store.keys().filter((k) => !k.startsWith('GET ')), ['POST /edits', 'POST /upload/edits/e1/bundles', 'PUT /edits/e1/tracks/production', 'POST /edits/e1:validate', 'POST /edits/e1:commit']);
  const body = JSON.parse(store.calls.find((c) => c.key.startsWith('PUT')).body);
  assert.deepEqual(body, { track: 'production', releases: [{ name: '7.2.1', versionCodes: ['702010'], status: 'completed', releaseNotes: PLAY.notes }] });
  assert.equal(store.calls.at(-1).search, '?changesInReviewBehavior=ERROR_IF_IN_REVIEW');
});

test('play: what fails before the commit is discarded, and nothing is sent', async () => {
  const track = (o) => ({ 'GET /edits/e1/tracks/production': { releases: [{ name: '7.2.0', versionCodes: ['702000'], status: 'completed', ...o }] } });
  for (const [o, why] of [
    [{ 'GET /edits/e1/bundles': { bundles: [{ versionCode: 702010 }] } }, /already has a bundle/],
    [track({ status: 'inProgress' }), /"inProgress"/],
    [track({ status: 'halted' }), /"halted"/],
    [track({ status: 'draft' }), /"draft"/],
    [track({ versionCodes: ['702000', '702001'] }), /several bundles/],
    [track({ versionCodes: ['703000'] }), /already at version code 703000/],
    [{ 'POST /upload/edits/e1/bundles': { versionCode: 702010, sha256: 'f'.repeat(64) } }, /another bundle than was sent/],
    [{ 'POST /upload/edits/e1/bundles': 500 }, /uploading the bundle: HTTP 500/],
    [{ 'POST /edits/e1:validate': 400 }, /HTTP 400/],
  ]) {
    const store = fakePlay(o);
    await assert.rejects(play.publish(store.call(true), PLAY), why);
    assert.equal(store.keys().at(-1), 'DELETE /edits/e1');
    assert.ok(!store.keys().some((k) => k.endsWith(':commit')));
    assert.ok(store.keys().filter((k) => k.includes('/upload/')).length <= 1, 'an upload is never tried twice');
  }
});

test('play: a commit refused is discarded, a commit without an answer is left alone and said so', async () => {
  const refused = fakePlay({ 'POST /edits/e1:commit': 400 });
  await assert.rejects(play.publish(refused.call(true), PLAY), /HTTP 400/);
  assert.equal(refused.keys().at(-1), 'DELETE /edits/e1');
  for (const answer of [new Error('socket closed'), 503]) {
    const store = fakePlay({ 'POST /edits/e1:commit': answer });
    await assert.rejects(play.publish(store.call(true), PLAY), /is not known/);
    assert.equal(store.keys().at(-1), 'POST /edits/e1:commit');
    assert.equal(store.keys().filter((k) => k.endsWith(':commit')).length, 1);
  }
});

// ---- Microsoft Store --------------------------------------------------------------

const submission = (o = {}) => ({
  Id: 's1', Status: 'Published', ApplicationCategory: 'PersonalFinance', Visibility: 'Public', Pricing: { PriceId: 'Free', MarketSpecificPricings: {} },
  Listings: { 'de-de': { BaseListing: { Title: 'Girovo', Description: 'Banking', Images: [{ Id: '1', ImageType: 'Screenshot' }] } } },
  ApplicationPackages: [{ FileName: 'Girovo-7.2.0-x64.msix', FileStatus: 'Uploaded', Version: '7.2.0.0' }],
  FileUploadUrl: 'https://blob.example/x?sig=SECRETSIG', StatusDetails: { Errors: [], Warnings: [], CertificationReports: [] }, ...o,
});

// A stand-in for msstore.exe: keeps its Store in a file, writes down each call, and
// deletes an open submission on `publish` just as the real one does.
const FAKE = path.join(tmp, 'msstore.mjs');
fs.writeFileSync(FAKE, `
import fs from 'node:fs';
const [file, ...args] = process.argv.slice(2);
const s = JSON.parse(fs.readFileSync(file, 'utf8'));
const leaks = Object.keys(process.env).filter((k) => /^(ACTIONS_|GITHUB_TOKEN|MSSTORE_(?!CLIENT_ASSERTION))/.test(k));
s.calls.push({ args, assertion: process.env.MSSTORE_CLIENT_ASSERTION, leaks });
const save = () => fs.writeFileSync(file, JSON.stringify(s));
const say = (v) => { console.error('Retrieving...'); console.log(JSON.stringify(v, null, 2)); };
const cmd = args[0] === 'apps' || args[0] === 'submission' ? args.slice(0, 2).join(' ') : args[0];
let code = 0;
if (cmd === 'reconfigure') { if (s.denied) { console.error('Really failed to auth.'); code = 255; } }
else if (cmd === 'apps get') say({ Id: args[2], PackageIdentityName: s.identity ?? 'MT-Media.Girovo', PackageFamilyName: 'MT-Media.Girovo_dk57578qttwpe', PendingApplicationSubmission: s.pending && { Id: s.pending.Id }, LastPublishedApplicationSubmission: s.published && { Id: s.published.Id } });
else if (cmd === 'submission get') say(s.pending ?? s.published);
else if (cmd === 'publish') {
  if (s.pending) s.deleted = s.pending.Id;
  s.pending = { ...s.published, Id: 's2', Status: s.fails ? 'CommitFailed' : 'PreProcessing', ...s.change,
    ApplicationPackages: [{ FileName: args[1].split(/[\\\\/]/).pop(), FileStatus: 'PendingUpload', Version: null }, { ...s.published.ApplicationPackages[0], FileStatus: 'PendingDelete' }] };
  if (s.fails) { console.error('Submission has failed. https://blob.example/x?sig=SECRETSIG'); code = 255; }
}
save();
process.exitCode = code;
`);
let stores = 0;
function fakeStore(state, { write = true } = {}) {
  const file = path.join(tmp, `store-${stores++}.json`);
  fs.writeFileSync(file, JSON.stringify({ calls: [], pending: null, published: submission(), ...state }));
  let n = 0;
  return { read: () => JSON.parse(fs.readFileSync(file, 'utf8')), call: ms.cli({ exe: process.execPath, command: [FAKE, file], write, token: async () => `token-${++n}` }) };
}
const MSIX = path.join(tmp, 'Girovo-7.2.1-x64.msix');

test('microsoft: a run that may only read starts nothing but reading commands', async () => {
  const store = fakeStore({}, { write: false });
  for (const args of [['publish', MSIX], ['publish', MSIX, '--noCommit'], ['submission', 'delete', 'P'], ['submission', 'publish', 'P'], ['submission', 'update', 'P'], ['flights', 'create'], ['init'], ['apps', 'list']]) await assert.rejects(store.call(args), /refused/);
  await assert.rejects(fakeStore({}).call(['submission', 'delete', 'P']), /refused/, 'not even a publish deletes');
  assert.deepEqual(store.read().calls, []);
});

test('microsoft: every call of the CLI gets its own token and none of the job\'s secrets', async () => {
  Object.assign(process.env, { MSSTORE_TENANT_ID: 't', ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'x' });
  const store = fakeStore({}, { write: false });
  await ms.signIn(store.call, { tenant: 't', client: 'c', seller: '1' });
  await ms.readStore(store.call, 'P');
  delete process.env.MSSTORE_TENANT_ID;
  delete process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  const { calls } = store.read();
  assert.deepEqual(calls.map((c) => c.assertion), calls.map((_, i) => `token-${i + 1}`));
  assert.deepEqual(calls.flatMap((c) => c.leaks), []);
  assert.deepEqual(calls[0].args, ['reconfigure', '--tenantId', 't', '--sellerId', '1', '--clientId', 'c', '--clientAssertion']);
  await assert.rejects(ms.signIn(fakeStore({ denied: true }).call, { tenant: 't', client: 'c', seller: '1', why: async () => 'Entra says: no.' }), /failed\. Entra says: no\. .*Really failed to auth/);
  await assert.rejects(ms.signIn(store.call, { tenant: 't', client: '', seller: '1' }), /MSSTORE_CLIENT_ID is missing/);
});

test('microsoft: what there is decides what happens', async () => {
  const of = async (state) => ms.decide(await ms.readStore(fakeStore(state).call, 'P'), '7.2.1.0');
  const packages = (...v) => ({ ApplicationPackages: v.map((Version) => ({ Version, FileStatus: 'Uploaded' })) });
  const own = { ApplicationPackages: [{ FileName: 'Girovo-7.2.1-x64.msix', FileStatus: 'PendingUpload', Version: null }] };
  assert.equal((await of({})).action, 'publish');
  assert.equal((await of({ published: submission(packages('7.2.0.0', '7.2.1.0')) })).action, 'done');
  assert.equal((await of({ pending: submission({ Id: 's2', Status: 'Certification', ...own }) })).action, 'done');
  for (const [state, why] of [
    [{ pending: submission({ Id: 's2', Status: 'PendingCommit' }) }, /open submission \(PendingCommit\).*never deleted/],
    [{ pending: submission({ Id: 's2', Status: 'PendingCommit', ...own }) }, /open submission/],
    [{ pending: submission({ Id: 's2', Status: 'CertificationFailed', ...own }) }, /open submission \(CertificationFailed\)/],
    [{ pending: submission({ Id: 's2', Status: 'Certification' }) }, /open submission/],
    [{ published: null }, /first one has to be made/],
    [{ published: submission(packages('7.10.0.0')) }, /higher version 7\.10\.0\.0/],
    [{ published: submission(packages()) }, /no package version/],
    [{ published: submission({ Pricing: { PriceId: 'Base' } }) }, /price/],
    [{ published: submission({ Pricing: null }) }, /price/],
    [{ published: submission({ Listings: {} }) }, /no Store listing/],
    [{ published: submission({ ApplicationCategory: 'NotSet' }) }, /no category/],
  ]) {
    const d = await of(state);
    assert.equal(d.action, 'stop', d.why);
    assert.match(d.why, why);
  }
  await assert.rejects(ms.readStore(fakeStore({ identity: 'Other.App' }).call, 'P'), /is Other\.App/);
});

test('microsoft: a publish submits once and deletes nothing', async () => {
  const store = fakeStore({});
  const result = await ms.publish(store.call, 'P', MSIX, '7.2.1.0');
  assert.equal(result.Status, 'PreProcessing');
  const { calls, deleted } = store.read();
  assert.equal(deleted, undefined);
  assert.deepEqual(calls.filter((c) => c.args[0] === 'publish').map((c) => c.args), [['publish', MSIX, '--appId', 'P', '--uploadTimeout', '1800']]);
});

test('microsoft: a submission opened before the upload stops it, and stays', async () => {
  const store = fakeStore({ pending: submission({ Id: 's9', Status: 'PendingCommit' }) });
  await assert.rejects(ms.publish(store.call, 'P', MSIX, '7.2.1.0'), /Right before the upload: The Store has an open submission/);
  assert.equal(store.read().pending.Id, 's9');
  assert.ok(!store.read().calls.some((c) => c.args[0] === 'publish'));
});

test('microsoft: a failed submission is told, left in place and not repeated', async () => {
  const store = fakeStore({ fails: true });
  await assert.rejects(ms.publish(store.call, 'P', MSIX, '7.2.1.0'), (e) => /Submission has failed.*left open \(CommitFailed\)/.test(e.message) && !e.message.includes('SECRETSIG'));
  assert.equal(store.read().calls.filter((c) => c.args[0] === 'publish').length, 1);
});

test('microsoft: changed listings or prices are noticed, new picture numbers are not', () => {
  const was = ms.metadata(submission());
  const listing = (o) => ({ Listings: { 'de-de': { BaseListing: { Title: 'Girovo', Description: 'Banking', Images: [{ Id: '9', ImageType: 'Screenshot' }], ...o } } } });
  assert.deepEqual(ms.metadata(submission(listing({}))), was);
  assert.notEqual(ms.metadata(submission(listing({ Description: 'Other' }))).listings, was.listings);
  assert.notEqual(ms.metadata(submission(listing({ Images: [] }))).listings, was.listings);
  assert.notEqual(ms.metadata(submission({ Pricing: { PriceId: 'Tier2' } })).Pricing, was.Pricing);
});

test('microsoft: a submission is followed to its end, its errors are named', async () => {
  const failed = submission({ Id: 's2', Status: 'CertificationFailed', StatusDetails: { Errors: [{ Code: 'X', Details: 'Policy 10.1' }], CertificationReports: [{ Date: '2027-01-03', ReportUrl: 'https://partner.microsoft.com/r' }] } });
  const last = await ms.watch(fakeStore({ pending: failed }).call, 'P', submission({ Status: 'Certification' }), 1, 1);
  assert.equal(last.Status, 'CertificationFailed');
  assert.deepEqual(ms.findings(last), ['Error X: Policy 10.1', 'Certification report of 2027-01-03: https://partner.microsoft.com/r']);
});

test('microsoft: a refused sign-in is explained without any token', async () => {
  const ask = (status, body) => ms.whyNot({ tenant: 't', client: 'c', token: async () => 'jwt', fetch: async () => new Response(JSON.stringify(body), { status }) });
  assert.equal(await ask(400, { error_description: 'AADSTS70021: No matching federated identity record. Trace ID: 1\r\nTimestamp: x' }), 'Entra says: AADSTS70021: No matching federated identity record.');
  const fine = await ask(200, { access_token: 'secret-token' });
  assert.match(fine, /role in Partner Center/);
  assert.ok(!fine.includes('secret-token'));
});

test('the OIDC token is asked for Entra\'s audience', async () => {
  const env = { ACTIONS_ID_TOKEN_REQUEST_URL: 'https://token.example/?v=1', ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'r' };
  const fetch = async (url, init) => (assert.equal(url, 'https://token.example/?v=1&audience=api%3A%2F%2FAzureADTokenExchange'), assert.equal(init.headers.authorization, 'bearer r'), new Response('{"value":"jwt"}'));
  assert.equal(await ms.assertion({ env, fetch }), 'jwt');
  await assert.rejects(ms.assertion({ env: {} }), /id-token: write/);
});

test('tokens and signed addresses stay out of what is said', () => {
  const text = redact('a eyJhbGciOi.eyJzdWIi.c2ln b https://blob.example/x?sv=1&sig=abc c ya29.a0Af_x-Y Bearer abcdefghijk');
  for (const secret of ['eyJ', 'sig=', 'ya29', 'abcdefghijk']) assert.ok(!text.includes(secret), text);
});

// ---- the workflows -----------------------------------------------------------------

for (const [file, store, environment] of [['google-play.yml', 'play', 'google-play'], ['store-release.yml', 'store', 'microsoft-store']]) {
  test(`${file}: one job alone reaches the store, behind its environment`, () => {
    const text = fs.readFileSync(path.join(ROOT, '.github', 'workflows', file), 'utf8');
    const flow = parse(text);
    assert.deepEqual(Object.keys(flow.on).sort(), ['release', 'workflow_dispatch']);
    assert.deepEqual(flow.on.release.types, ['published']);
    assert.equal(flow.on.workflow_dispatch.inputs.mode.default, 'check');
    assert.deepEqual(flow.on.workflow_dispatch.inputs.mode.options.toSorted(), rel.MODES.toSorted());
    assert.deepEqual(flow.permissions, { contents: 'read' });
    assert.equal(flow.concurrency['cancel-in-progress'], false);
    assert.match(flow.concurrency.group, /inputs\.mode != 'publish'\)\) && github\.run_id \|\| 'publish' \}\}$/);
    for (const [name, job] of Object.entries(flow.jobs)) {
      assert.equal(job.environment, name === store ? environment : undefined, name);
      assert.deepEqual(job.permissions, name === store ? { contents: 'read', 'id-token': 'write' } : undefined, name);
      for (const step of job.steps) {
        if (step.uses) assert.match(step.uses, /@[0-9a-f]{40}$/, step.uses);
        if (step.uses?.startsWith('actions/checkout')) assert.deepEqual(step.with, { ref: '${{ github.sha }}', 'persist-credentials': false });
        assert.doesNotMatch(step.run ?? '', /\$\{\{\s*(inputs|github\.(ref_name|event)|needs|secrets)/, 'no value from outside is pasted into a script');
        if (name !== store) assert.doesNotMatch(JSON.stringify(step), /secrets\.(GOOGLE|MSSTORE|AZURE)/);
      }
    }
    assert.match(flow.jobs[store].if, /outputs\.access == 'true'/);
    assert.doesNotMatch(JSON.stringify(flow.jobs[store].steps), /npm |npx |cargo/, 'no npm code beside the store\'s sign-in');
    assert.doesNotMatch(text, /credentials_json|client-?secret|continue-on-error|KEYSTORE|PFX/i);
    const first = Object.values(flow.jobs)[0];
    assert.match(first.if, /!github\.event\.release\.prerelease/);
    assert.ok(first.steps.some((s) => s.run === 'node scripts/stores/release.mjs plan'));
  });
}
