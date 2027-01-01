import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { CONFIG, GENERAL_EKU, findSigntool, identityProblem, isIdentityEku, metadata, signArgs, signtoolFits } from './artifact-signing.mjs';
import { collect, inBuildPlace, isArtifact, isPortableExecutable, problemsOf, sign, signatureAt, timestampOf, verify } from './sign-windows.mjs';
import { takePrograms } from './take-programs.mjs';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'sign-windows.mjs');

test('only Girovo’s own release files count as artifacts', () => {
  for (const name of ['Girovo-7.0.0-Setup.exe', 'Girovo-7.0.0-next.202611141200.gabc1234-Setup.exe', 'Girovo.exe', 'girovo-update.exe', 'girovo-mcp.exe', 'Girovo-7.0.0.msi']) {
    assert.ok(isArtifact(name), name);
  }
  for (const name of ['notepad.exe', 'Setup.exe', 'Girovo-7.0.0-Setup.exe.blockmap', 'girovo-update.key', 'MT-Media-CodeSigning.pfx', 'evil-Girovo.exe', 'girovo-other.exe']) {
    assert.ok(!isArtifact(name), name);
  }
});

test('Tauri’s files are signed only from the checkout, the temp folder and Tauri’s NSIS folder', () => {
  const places = { root: 'C:\\repo', temp: 'C:\\Users\\me\\AppData\\Local\\Temp', localAppData: 'C:\\Users\\me\\AppData\\Local' };
  assert.ok(inBuildPlace('C:\\repo\\src-tauri\\target\\release\\Girovo.exe', places));
  assert.ok(inBuildPlace('C:\\Users\\me\\AppData\\Local\\Temp\\nst1.tmp', places));
  assert.ok(inBuildPlace('C:\\Users\\me\\AppData\\Local\\tauri\\NSIS\\Plugins\\x.dll', places));
  assert.ok(!inBuildPlace('C:\\Windows\\notepad.exe', places));
  assert.ok(!inBuildPlace('C:\\repo-other\\Girovo.exe', places), 'a sibling folder with the same prefix is outside');
  assert.ok(!inBuildPlace('C:\\Users\\me\\AppData\\Local\\Programs\\Girovo\\Girovo.exe', places), 'the installed app is not a build place');
});

test('the timestamp line of signtool verify', () => {
  assert.equal(timestampOf('Signing Certificate Chain:\r\nThe signature is timestamped: Sat Nov 14 11:49:41 2026\r\nTimestamp Verified by:'), 'Sat Nov 14 11:49:41 2026');
  assert.equal(timestampOf('File is not timestamped.\r\n'), null);
  assert.equal(timestampOf(''), null);
});

test('folders give their release files only; a stray file named directly is refused', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'girovo-sign-test-'));
  try {
    for (const f of ['Girovo-7.0.0-Setup.exe', 'other.exe', 'girovo-update-stable.key']) fs.writeFileSync(path.join(dir, f), 'MZ');
    assert.deepEqual(collect([dir]).map((f) => path.basename(f)), ['Girovo-7.0.0-Setup.exe']);
    assert.throws(() => collect([path.join(dir, 'other.exe')]), /not one of Girovo's release files/);
    assert.throws(() => collect([path.join(dir, 'missing')]), /no such path/);
    assert.ok(isPortableExecutable(path.join(dir, 'other.exe')));
    fs.writeFileSync(path.join(dir, 'notes.txt'), 'hello');
    assert.ok(!isPortableExecutable(path.join(dir, 'notes.txt')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the script refuses to sign outside the build places', () => {
  const r = spawnSync(process.execPath, [SCRIPT, path.join(os.homedir(), 'Desktop', 'not-girovo.exe')], { encoding: 'utf8' });
  // The home folder holds the checkout's parent, not the checkout: refused before anything is read.
  assert.notEqual(r.status, 0);
});

const signtool = process.platform === 'win32' ? findSigntool() : null;

test('an unsigned program fails verification', { skip: !signtool && 'needs Windows and SignTool' }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'girovo-sign-test-'));
  try {
    // Any file that starts like a program but carries no signature.
    const file = path.join(dir, 'Girovo.exe');
    fs.writeFileSync(file, Buffer.concat([Buffer.from('MZ'), Buffer.alloc(1024)]));
    const entry = verify(file);
    assert.equal(entry.result, 'failed');
    assert.equal(entry.thumbprint, null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('started from PowerShell 7, the signature is still read', { skip: !signtool && 'needs Windows and SignTool' }, () => {
  // GitHub's pwsh steps hand PowerShell 7's module path down; Windows
  // PowerShell must not take it (it lost Get-AuthenticodeSignature and Cert:).
  const saved = process.env.PSModulePath;
  process.env.PSModulePath = 'C:\\Program Files\\PowerShell\\7\\Modules;C:\\Program Files\\PowerShell\\Modules';
  try {
    const entry = verify(signtool);
    assert.ok(entry.thumbprint, 'Microsoft’s signature on SignTool was read');
    assert.equal(entry.status, 'Valid');
  } finally {
    if (saved === undefined) delete process.env.PSModulePath;
    else process.env.PSModulePath = saved;
  }
});

test('a program signed by someone else fails verification', { skip: !signtool && 'needs Windows and SignTool' }, () => {
  // SignTool itself carries Microsoft's signature: valid, but not MT-Media's.
  const entry = verify(signtool);
  assert.equal(entry.status, 'Valid');
  assert.equal(entry.result, 'failed');
  assert.match(entry.error, /not signed by MT-Media's Azure profile/);
});

// Made up, as is the publisher: neither is a real profile's.
const IDENTITY = { ...CONFIG, publisher: 'Example', identityEku: '1.3.6.1.4.1.311.97.11.22.33.44' };
const GOOD = {
  status: 'Valid', publisher: 'Example', ekus: [GENERAL_EKU, '1.3.6.1.5.5.7.3.3', IDENTITY.identityEku], thumbprint: 'AA',
  timestamp: 'Fri Jan 1 20:30:00 2027', timestampAuthority: 'Microsoft Public RSA Time Stamping Authority', rfc3161: true,
};

test('only the exact identity of the profile counts, whatever certificate it was', () => {
  assert.deepEqual(problemsOf(GOOD, IDENTITY), []);
  assert.deepEqual(problemsOf({ ...GOOD, thumbprint: 'BB' }, IDENTITY), [], 'Azure’s next certificate');
  const bad = {
    'the general EKU alone': { ekus: GOOD.ekus.slice(0, 2) },
    'another profile': { ekus: [GENERAL_EKU, '1.3.6.1.5.5.7.3.3', '1.3.6.1.4.1.311.97.11.22.33.45'] },
    'a longer OID': { ekus: [GENERAL_EKU, '1.3.6.1.5.5.7.3.3', `${IDENTITY.identityEku}5`] },
    'not for code signing': { ekus: [GENERAL_EKU, IDENTITY.identityEku] },
    'another publisher': { publisher: 'Example GmbH' },
    'no publisher': { publisher: null },
    'a changed file': { status: 'HashMismatch' },
    'an untrusted chain': { status: 'UnknownError' },
    'no timestamp': { timestamp: null, timestampAuthority: null, rfc3161: false },
    'an old-style timestamp': { rfc3161: false },
    'no EKUs': { ekus: undefined },
  };
  for (const [what, change] of Object.entries(bad)) assert.notDeepEqual(problemsOf({ ...GOOD, ...change }, IDENTITY), [], what);
  assert.notDeepEqual(problemsOf({}, IDENTITY), []);
});

test('without the profile’s identity nothing is signed and nothing passes', () => {
  for (const missing of [{ publisher: null }, { publisher: ' ' }, { identityEku: null }, { identityEku: GENERAL_EKU }, { identityEku: '1.3.6.1.4.1.311.97.' }]) {
    const config = { ...IDENTITY, ...missing };
    assert.ok(identityProblem(config), JSON.stringify(missing));
    assert.notDeepEqual(problemsOf({ ...GOOD, publisher: config.publisher, ekus: [...GOOD.ekus, config.identityEku] }, config), []);
  }
  assert.equal(identityProblem(IDENTITY), null);
});

test('a profile’s own EKU, not Microsoft’s general ones', () => {
  assert.ok(isIdentityEku('1.3.6.1.4.1.311.97.990309390.766961637.194916062.941502583'));
  for (const oid of [GENERAL_EKU, '1.3.6.1.4.1.311.97.1.3.1.29433.35007', '1.3.6.1.4.1.311.97.5', '1.3.6.1.4.1.311.97.5.6.x', '1.3.6.1.5.5.7.3.3', '', null]) assert.ok(!isIdentityEku(oid), String(oid));
});

test('the config names the account and is whole or plainly without an identity', () => {
  assert.equal(CONFIG.endpoint, 'https://neu.codesigning.azure.net/');
  assert.equal(CONFIG.account, 'MT-Media');
  assert.equal(CONFIG.profile, 'MT-Media');
  assert.equal(CONFIG.timestamp, 'http://timestamp.acs.microsoft.com');
  if (CONFIG.publisher !== null || CONFIG.identityEku !== null) assert.equal(identityProblem(), null);
});

test('SignTool gets every value as an argument of its own, and the Azure CLI is the only sign-in', () => {
  const args = signArgs({ dlib: 'C:\\a b\\x.dll', metadataFile: 'C:\\t t\\m.json', file: 'C:\\p p\\Girovo.exe' });
  assert.deepEqual(args.slice(0, 12), ['sign', '/v', '/fd', 'SHA256', '/tr', 'http://timestamp.acs.microsoft.com', '/td', 'SHA256', '/dlib', 'C:\\a b\\x.dll', '/dmdf', 'C:\\t t\\m.json']);
  assert.equal(args.at(-1), 'C:\\p p\\Girovo.exe');
  for (const flag of ['/sha1', '/f', '/p', '/s']) assert.ok(!args.includes(flag), 'no certificate of this machine');
  const m = metadata();
  assert.deepEqual([m.Endpoint, m.CodeSigningAccountName, m.CertificateProfileName], [CONFIG.endpoint, 'MT-Media', 'MT-Media']);
  assert.ok(!m.ExcludeCredentials.includes('AzureCliCredential'));
  assert.ok(m.ExcludeCredentials.includes('ManagedIdentityCredential'));
});

test('only a SignTool the client works with', () => {
  for (const v of ['10.0.22621.755', '10.0.26100.0']) assert.ok(signtoolFits(v), v);
  for (const v of ['10.0.19041.0', '10.0.20348.0', '6.3.9600.0', '', 'x']) assert.ok(!signtoolFits(v), v);
});

test('a file that cannot be signed is a failure, never a pass', () => {
  const saved = process.env.ARTIFACT_SIGNING_DLIB;
  delete process.env.ARTIFACT_SIGNING_DLIB;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'girovo-sign-test-'));
  try {
    const file = path.join(dir, 'Girovo.exe');
    fs.writeFileSync(file, Buffer.concat([Buffer.from('MZ'), Buffer.alloc(1024)]));
    assert.equal(signatureAt(file), null);
    assert.equal(sign(file).result, 'failed');
    assert.equal(spawnSync(process.execPath, [SCRIPT, file], { encoding: 'utf8', env: { ...process.env, GIROVO_SIGN_LOG: path.join(dir, 'log.jsonl') } }).status, 1);
  } finally {
    if (saved !== undefined) process.env.ARTIFACT_SIGNING_DLIB = saved;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// A program signed through Azure by anyone (GIROVO_AZURE_SIGNED_EXE): read only.
const azure = process.env.GIROVO_AZURE_SIGNED_EXE;
test('a real Azure signature counts for its own profile only, and not once changed', { skip: !(signtool && azure) && 'needs GIROVO_AZURE_SIGNED_EXE' }, () => {
  const seen = verify(azure);
  const own = { ...CONFIG, publisher: seen.publisher, identityEku: seen.ekus.find(isIdentityEku) };
  assert.equal(verify(azure, own).result, 'ok', verify(azure, own).error);
  assert.equal(verify(azure, { ...own, identityEku: `${own.identityEku}1` }).result, 'failed');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'girovo-sign-test-'));
  try {
    const bytes = fs.readFileSync(azure);
    bytes[Math.floor(signatureAt(azure).offset / 2)] ^= 1;
    const changed = path.join(dir, 'Girovo.exe');
    fs.writeFileSync(changed, bytes);
    assert.equal(verify(changed, own).result, 'failed');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the signing job takes the programs from the build job and nothing else', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'girovo-programs-test-'));
  try {
    const from = path.join(dir, 'artifact');
    const root = path.join(dir, 'checkout');
    const put = (rel) => {
      fs.mkdirSync(path.dirname(path.join(from, rel)), { recursive: true });
      fs.writeFileSync(path.join(from, rel), rel);
    };
    put('src-tauri/target/release/Girovo.exe');
    put('src-tauri/binaries/girovo-mcp-x86_64-pc-windows-msvc.exe');
    put('src-tauri/onnxruntime/onnxruntime.dll');
    assert.throws(() => takePrograms(from, root), /holds no models\/category-model/);
    put('models/category-model/model.onnx');
    assert.equal(takePrograms(from, root).length, 4);
    assert.ok(fs.existsSync(path.join(root, 'src-tauri/target/release/Girovo.exe')));
    for (const stray of ['scripts/sign-windows.mjs', 'package.json', 'src-tauri/binaries-other/x.exe']) {
      put(stray);
      assert.throws(() => takePrograms(from, root), /none of the programs/, stray);
      fs.rmSync(path.join(from, stray));
    }
    assert.ok(!fs.existsSync(path.join(root, 'scripts')));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// The workflows, as GitHub reads them.
for (const [file, signer] of [['build-development.yml', 'sign-windows'], ['nightly.yml', 'windows-signed']]) {
  test(`${file}: one job signs, in the signing environment, without a key`, () => {
    const text = fs.readFileSync(path.join(path.dirname(SCRIPT), '..', '.github', 'workflows', file), 'utf8');
    const flow = parse(text);
    assert.deepEqual(flow.permissions, { contents: 'read' });
    for (const [name, job] of Object.entries(flow.jobs)) {
      assert.equal(job.permissions?.['id-token'], name === signer ? 'write' : undefined, name);
      // Girovo's own keys are another environment's, which has no way to Azure (scripts/release.test.mjs).
      assert.equal(job.environment, { [signer]: 'signing', 'sign-release': 'release-signing' }[name], name);
      if (name !== signer) assert.ok(!JSON.stringify(job).includes('secrets.AZURE_'), name);
      if (job.permissions?.contents === 'write') assert.equal(name, { 'build-development.yml': 'draft-release', 'nightly.yml': 'publish' }[file]);
    }
    const job = flow.jobs[signer];
    assert.deepEqual(job.permissions, { 'id-token': 'write', contents: 'read' });
    assert.match(job.steps[0].run, /refs\/heads\/main[\s\S]*compare\/(main|\$branch)\.\.\./, 'the commit is checked before any of its code runs');
    for (const step of job.steps.filter((x) => x.uses)) assert.match(step.uses, /@[0-9a-f]{40}$/, step.uses);
    assert.ok(!/MT_MEDIA_PFX|client-secret|continue-on-error/i.test(text));
    const at = (part) => job.steps.findIndex((x) => JSON.stringify(x).includes(part));
    assert.ok(at('azure/login@') < at('--bundle-only --sign') && at('--bundle-only --sign') < at('az logout') && at('az logout') < at('check-installed.mjs'));
    assert.ok(at('check-installed.mjs') < at('-Setup.exe.blockmap'), 'nothing unchecked is handed on');
    assert.ok(!('pull_request' in flow.on) && !('pull_request_target' in flow.on));
  });
}

test('signing is a choice, and a nightly only from Girovo’s own branches', () => {
  const flows = ['build-development.yml', 'nightly.yml'].map((f) => parse(fs.readFileSync(path.join(path.dirname(SCRIPT), '..', '.github', 'workflows', f), 'utf8')));
  for (const flow of flows) assert.equal(flow.on.workflow_dispatch.inputs.sign.default, false);
  const [, nightly] = flows;
  for (const step of [nightly.jobs['windows-signed'].steps[0], nightly.jobs.plan.steps.find((x) => x.id === 'plan')]) {
    assert.match(step.run, /for branch in main nightly girovo-next; do/);
  }
});

test('a nightly meant to be signed is never published without its signature', () => {
  const flow = parse(fs.readFileSync(path.join(path.dirname(SCRIPT), '..', '.github', 'workflows', 'nightly.yml'), 'utf8'));
  assert.match(flow.jobs.publish.if, /needs\.windows-signed\.result == \(needs\.plan\.outputs\.sign == 'true' && 'success' \|\| 'skipped'\)/);
});
