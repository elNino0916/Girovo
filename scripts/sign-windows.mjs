// Authenticode signing for Girovo's Windows programs with MT-Media's
// certificate profile in Azure Artifact Signing (docs/mt-media-code-signing.md,
// scripts/artifact-signing.mjs).
//
// No key and no certificate is on this machine: SignTool hands each file's
// digest to Azure through Microsoft's client, as whoever the Azure CLI is
// signed in as — azure/login's session in GitHub's signing job, `az login` on
// a PC. There is no other way to sign and no build that goes on unsigned: a
// file that fails fails the build.
//
// Every file is signed with SignTool (SHA-256 file digest, RFC 3161 timestamp
// with a SHA-256 digest) and then checked by `signtool verify /pa` and by
// PowerShell's Get-AuthenticodeSignature: a valid signature from a chain
// Windows trusts, the expected publisher, the durable identity EKU of
// MT-Media's own profile, and the timestamp, without which the signature
// would end with its 72-hour certificate. The certificate's thumbprint is
// logged and never compared: it changes every few days.
// Each file gets one line in the log (dist/signing-log.jsonl).
//
// Usage:
//   node scripts/sign-windows.mjs <file>              sign one program (Tauri's signCommand, `%1`)
//   node scripts/sign-windows.mjs --sign <paths…>     sign Girovo's release files in these folders/files
//   node scripts/sign-windows.mjs --verify <paths…>   check them, sign nothing
//   node scripts/sign-windows.mjs --check             are the tools and the profile's identity there?
//
// Environment: ARTIFACT_SIGNING_DLIB, SIGNTOOL (paths), GIROVO_SIGN_LOG.

import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { CONFIG, findDlib, findSigntool, identityProblem, metadata, signArgs, toolchainProblem } from './artifact-signing.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Times a file is tried: Azure and its timestamp server are one address each. */
const ATTEMPTS = 3;
const CODE_SIGNING = '1.3.6.1.5.5.7.3.3';
/** The unsigned attribute an RFC 3161 timestamp sits in (szOID_RFC3161_counterSign). */
const RFC3161 = '1.3.6.1.4.1.311.3.3.1';
export const LOG = process.env.GIROVO_SIGN_LOG || path.join(ROOT, 'dist', 'signing-log.jsonl');

/**
 * The release files a folder may hold that get signed: the installer, an MSI
 * should one ever be built, the app and its two helpers. Anything else in a
 * folder is left alone.
 */
export const ARTIFACT = /^(Girovo-[\w.+-]+-Setup\.exe|Girovo[\w.+-]*\.msi|Girovo\.exe|girovo-(update|mcp)\.exe)$/i;

/** Is this one of Girovo's release files, by its name? */
export function isArtifact(file) {
  return ARTIFACT.test(path.basename(file));
}

/**
 * Where Tauri's build hands files to sign from: this checkout (the app, its
 * helpers, the installer), the temp folder (NSIS writes the uninstaller
 * there) and Tauri's NSIS tool folder. Nothing outside is ever signed.
 */
export function inBuildPlace(file, { root = ROOT, temp = os.tmpdir(), localAppData = process.env.LOCALAPPDATA } = {}) {
  const abs = path.resolve(file).toLowerCase();
  const places = [root, temp, localAppData && path.join(localAppData, 'tauri')].filter(Boolean);
  return places.some((p) => {
    const dir = path.resolve(p).toLowerCase();
    return abs === dir || abs.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep);
  });
}

/** A Windows program or library: starts with "MZ". */
export function isPortableExecutable(file) {
  try {
    const fd = fs.openSync(file, 'r');
    const head = Buffer.alloc(2);
    fs.readSync(fd, head, 0, 2, 0);
    fs.closeSync(fd);
    return head.toString('latin1') === 'MZ';
  } catch {
    return false;
  }
}

function sha256(file) {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

/**
 * Windows PowerShell 5.1, with the module path it builds itself. Started from
 * PowerShell 7 (GitHub's `pwsh` steps, a pwsh terminal) it would inherit 7's
 * PSModulePath, load 7's Microsoft.PowerShell.Security and lose both the
 * Cert: drive and Get-AuthenticodeSignature.
 */
function powershell(script) {
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.toLowerCase() === 'psmodulepath') delete env[key];
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', `[Console]::OutputEncoding = [Text.Encoding]::UTF8; ${script}`], { encoding: 'utf8', env });
  return { status: r.status, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() };
}

/** What is missing for signing, in one sentence; null when it can go ahead. Whether Azure lets us in shows at the first file. */
export function readiness() {
  return toolchainProblem() ?? identityProblem();
}

/** The timestamp line of `signtool verify /v`, or null when the file has none. */
export function timestampOf(verifyOutput) {
  if (/File is not timestamped/i.test(verifyOutput)) return null;
  const m = verifyOutput.match(/The signature is timestamped:\s*(.+)/i);
  return m ? m[1].trim() : null;
}

/** Writes an entry to the log and the console. */
export function record(entry) {
  append(entry);
  say(entry);
}

function append(entry) {
  fs.mkdirSync(path.dirname(LOG), { recursive: true });
  fs.appendFileSync(LOG, `${JSON.stringify(entry)}\n`);
}

function say(entry) {
  const mark = entry.result === 'ok' ? '✓' : '✗';
  const ts = entry.timestamp ? `timestamp ${entry.timestamp}` : 'NO timestamp';
  console.log(`${mark} ${entry.action} ${entry.file}  sha256 ${entry.sha256 ?? '-'}  signer ${entry.publisher ?? '-'} ${entry.thumbprint ?? '-'}  ${ts}${entry.error ? `  (${entry.error})` : ''}`);
}

/**
 * Where a program's embedded signature (PKCS #7) is in the file, from its PE
 * header; null for a file without one.
 */
export function signatureAt(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const read = (length, at) => {
      const b = Buffer.alloc(length);
      return fs.readSync(fd, b, 0, length, at) === length ? b : null;
    };
    const dos = read(64, 0);
    if (!dos || dos.toString('latin1', 0, 2) !== 'MZ') return null;
    const pe = dos.readUInt32LE(0x3c);
    const head = read(26, pe);
    if (!head || head.toString('latin1', 0, 4) !== 'PE\0\0') return null;
    // The security directory is the fifth; PE32+ has 16 bytes more before the directories.
    const entry = read(8, pe + 24 + (head.readUInt16LE(24) === 0x20b ? 112 : 96) + 4 * 8);
    const at = entry?.readUInt32LE(0);
    if (!at || !entry.readUInt32LE(4)) return null;
    const cert = read(8, at);
    return cert && cert.readUInt32LE(0) > 8 ? { offset: at + 8, length: cert.readUInt32LE(0) - 8 } : null;
  } finally {
    fs.closeSync(fd);
  }
}

/**
 * What is wrong with a signature, as read by verify(), for the identity in
 * `config`. Every check holds without exception: an empty answer is a failed
 * check, never a pass. The identity EKU is compared whole: the general
 * Artifact Signing EKU and every other profile's share its beginning.
 */
export function problemsOf(sig, config = CONFIG) {
  const problems = [];
  const unset = identityProblem(config);
  if (unset) problems.push(unset);
  if (sig.status !== 'Valid') problems.push(`Get-AuthenticodeSignature: ${sig.status || 'no status'}${sig.message ? ` (${sig.message})` : ''}`);
  if (!sig.publisher || sig.publisher !== config.publisher) problems.push(`publisher is ${sig.publisher || 'missing'}, not ${config.publisher}`);
  const ekus = Array.isArray(sig.ekus) ? sig.ekus : [];
  if (!ekus.includes(CODE_SIGNING)) problems.push('the certificate is not for code signing');
  if (unset || !ekus.includes(config.identityEku)) problems.push(`not signed by MT-Media's Azure profile (EKUs: ${ekus.join(', ') || 'none'})`);
  if (!sig.timestamp || !sig.timestampAuthority || sig.rfc3161 !== true) problems.push('no valid RFC 3161 timestamp');
  return problems;
}

/** Checks one file against `config`'s identity (problemsOf) and with SignTool's Authenticode policy. Never signs. */
export function verify(file, config = CONFIG) {
  const tool = findSigntool();
  const entry = { time: new Date().toISOString(), action: 'verify', file: path.basename(file), path: path.resolve(file), sha256: sha256(file) };
  const problems = [];
  if (!tool) problems.push('SignTool not found');
  const st = tool ? spawnSync(tool, ['verify', '/pa', '/v', file], { encoding: 'utf8' }) : null;
  const stOut = st ? `${st.stdout || ''}${st.stderr || ''}` : '';
  if (st && st.status !== 0) problems.push(`signtool verify failed: ${errorLine(stOut) || `exit ${st.status}`}`);
  const quoted = `'${path.resolve(file).replace(/'/g, "''")}'`;
  const at = signatureAt(file);
  const ps = powershell(
    `$s = Get-AuthenticodeSignature -LiteralPath ${quoted}; $c = $s.SignerCertificate; $ekus = @(); $rfc = $false; ` +
      `if ($c) { $ekus = @($c.Extensions | Where-Object { $_.Oid.Value -eq '2.5.29.37' } | ForEach-Object { $_.EnhancedKeyUsages } | ForEach-Object { $_.Value }) }; ` +
      (at
        ? `Add-Type -AssemblyName System.Security; $f = [IO.File]::Open(${quoted}, 'Open', 'Read', 'Read'); ` +
          `try { $b = New-Object byte[] ${at.length}; $null = $f.Seek(${at.offset}, 'Begin'); $null = $f.Read($b, 0, $b.Length) } finally { $f.Dispose() }; ` +
          `$p = New-Object Security.Cryptography.Pkcs.SignedCms; $p.Decode($b); ` +
          `$rfc = @($p.SignerInfos[0].UnsignedAttributes | Where-Object { $_.Oid.Value -eq '${RFC3161}' }).Count -gt 0; `
        : '') +
      `[pscustomobject]@{ status = [string]$s.Status; message = $s.StatusMessage; thumbprint = $c.Thumbprint; ` +
      `publisher = $(if ($c) { $c.GetNameInfo('SimpleName', $false) }); issuer = $(if ($c) { $c.GetNameInfo('SimpleName', $true) }); ` +
      `ekus = $ekus; rfc3161 = $rfc; tsa = $(if ($s.TimeStamperCertificate) { $s.TimeStamperCertificate.GetNameInfo('SimpleName', $false) }) } | ConvertTo-Json -Compress`,
  );
  let sig = {};
  try {
    sig = JSON.parse(ps.out);
  } catch {
    problems.push(`Get-AuthenticodeSignature gave no answer${ps.err ? `: ${ps.err}` : ''}`);
  }
  Object.assign(entry, {
    thumbprint: sig.thumbprint || null,
    publisher: sig.publisher || null,
    issuer: sig.issuer || null,
    ekus: sig.ekus || [],
    status: sig.status || null,
    timestamp: timestampOf(stOut),
    timestampAuthority: sig.tsa || null,
  });
  problems.push(...problemsOf({ ...entry, message: sig.message, rfc3161: sig.rfc3161 }, config));
  entry.result = problems.length ? 'failed' : 'ok';
  if (problems.length) entry.error = problems.join('; ');
  return entry;
}

const errorLine = (output) => {
  const lines = output.split(/\r?\n/);
  return (lines.find((l) => /SignTool Error:|Exception:/.test(l)) ?? lines.find((l) => /error/i.test(l)))?.trim().slice(0, 400);
};
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/** Signs one file and checks the result. Returns the log entry; never throws. */
export function sign(file) {
  const entry = { time: new Date().toISOString(), action: 'sign', file: path.basename(file), path: path.resolve(file) };
  const fail = (error) => {
    Object.assign(entry, { result: 'failed', error, sha256: fs.existsSync(file) ? sha256(file) : null });
    return entry;
  };
  if (!fs.existsSync(file)) return fail('no such file');
  if (!isPortableExecutable(file)) return fail('not a Windows program');
  const ready = readiness();
  if (ready) return fail(ready);
  let checked = signatureAt(file) ? verify(file) : null;
  // Signed by us before (Tauri may hand over a helper twice): once is enough.
  if (checked?.result === 'ok') entry.already = true;
  else {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'girovo-artifact-signing-'));
    try {
      const metadataFile = path.join(dir, 'metadata.json');
      fs.writeFileSync(metadataFile, JSON.stringify(metadata()));
      const args = signArgs({ dlib: findDlib(), metadataFile, file: path.resolve(file) });
      let output = '';
      let signed = false;
      for (let attempt = 1; attempt <= ATTEMPTS && !signed; attempt++) {
        if (attempt > 1) pause(5000 * (attempt - 1));
        const r = spawnSync(findSigntool(), args, { encoding: 'utf8' });
        output = `${r.stdout || ''}${r.stderr || ''}${r.error ? r.error.message : ''}`.trim();
        signed = r.status === 0;
      }
      if (!signed) {
        console.error(output.split(/\r?\n/).slice(-25).join('\n'));
        return fail(`Azure Artifact Signing failed ${ATTEMPTS} times: ${errorLine(output) || 'no answer from SignTool'}`);
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    checked = verify(file);
  }
  const { time, action, ...facts } = checked;
  return Object.assign(entry, facts);
}

/** The release files under these paths: files as given (if they are release files), folders one level deep. */
export function collect(paths) {
  const out = [];
  for (const p of paths) {
    if (!fs.existsSync(p)) throw new Error(`no such path: ${p}`);
    if (fs.statSync(p).isDirectory()) {
      for (const f of fs.readdirSync(p)) if (isArtifact(f) && fs.statSync(path.join(p, f)).isFile()) out.push(path.join(p, f));
    } else if (isArtifact(p)) {
      out.push(p);
    } else {
      throw new Error(`not one of Girovo's release files: ${p}`);
    }
  }
  return out;
}

function main(argv) {
  const [first, ...rest] = argv;
  if (first === '--check') {
    const ready = readiness();
    if (ready) {
      console.error(`✗ ${ready}`);
      return 1;
    }
    console.log(`✓ SignTool ${findSigntool()}; Azure profile ${CONFIG.account}/${CONFIG.profile}, publisher ${CONFIG.publisher}`);
    return 0;
  }
  if (first === '--sign' || first === '--verify') {
    let files;
    try {
      files = collect(rest);
    } catch (e) {
      console.error(`✗ ${e.message}`);
      return 1;
    }
    if (!files.length) {
      console.error(`✗ no Girovo release files in ${rest.join(', ') || '(nothing given)'}`);
      return 1;
    }
    let failed = 0;
    for (const f of files) {
      const entry = first === '--sign' ? sign(f) : verify(f);
      append(entry);
      say(entry);
      if (entry.result !== 'ok') failed++;
    }
    if (failed) console.error(`✗ ${failed} of ${files.length} file(s) not validly signed`);
    return failed ? 1 : 0;
  }
  if (!first || first.startsWith('--') || rest.length) {
    console.error('usage: sign-windows.mjs <file> | --sign <paths…> | --verify <paths…> | --check');
    return 2;
  }
  // Tauri's signCommand: whatever its build hands over, from its own places only.
  if (!inBuildPlace(first)) {
    console.error(`✗ refusing to sign ${first}: outside this checkout and the build's temp folders`);
    return 1;
  }
  const entry = sign(first);
  append(entry);
  say(entry);
  return entry.result === 'ok' ? 0 : 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  process.exit(main(process.argv.slice(2)));
}
