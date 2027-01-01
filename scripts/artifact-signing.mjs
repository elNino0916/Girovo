// Azure Artifact Signing for Girovo's Windows programs
// (docs/mt-media-code-signing.md): the account, the identity a signature must
// carry, and Microsoft's client that SignTool loads.
//
// src-tauri/signing/artifact-signing.json holds all of it, for these scripts
// and for the app (src-tauri/src/api/mt_media.rs). Azure signs with
// certificates that live about 72 hours, so no thumbprint is kept anywhere:
// `identityEku` is the durable identity of the MT-Media certificate profile,
// an OID every certificate of that profile carries and no other profile's
// does. While it or `publisher` is null, nothing is signed and nothing counts
// as MT-Media's. Both come from scripts/azure-signing-identity.ps1, never
// from a file that is being checked.
//
// Usage:
//   node scripts/artifact-signing.mjs install <dir>   fetch the client (its SHA-512 is pinned) into <dir>;
//                                                     on GitHub its path goes into GITHUB_ENV
//   node scripts/artifact-signing.mjs check           do SignTool, the client and .NET fit together?
//   node scripts/artifact-signing.mjs identity        is the profile's identity filled in? (any system)
//
// Environment: ARTIFACT_SIGNING_DLIB (Azure.CodeSigning.Dlib.dll), SIGNTOOL.

import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const CONFIG_FILE = path.join(ROOT, 'src-tauri', 'signing', 'artifact-signing.json');
export const CONFIG = JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf8'));

/** Microsoft's client, from nuget.org; the hash is the one NuGet's catalog names for this version. */
export const CLIENT = {
  id: 'microsoft.artifactsigning.client',
  version: '1.0.151',
  sha512: 'BvPApD/Bxbzj2uf8qBYJ0wPoZYvAySHfrsIMZ2JkMQXy7NdTbQ81Gs71A0n/tOYOIWk3xpKY3YVZ1VtH0jcZhQ==',
};
/** The oldest SignTool Microsoft supports with the client, and the one SDK it names as unfit. */
const SIGNTOOL_MIN = [10, 0, 22621, 0];
const SIGNTOOL_UNFIT_BUILD = 20348;
const X64 = 0x8664;

/** Every Artifact Signing certificate of a public profile carries this one: it names nobody. */
export const GENERAL_EKU = '1.3.6.1.4.1.311.97.1.0';

/**
 * Is this OID a public profile's own identity? Those sit below
 * 1.3.6.1.4.1.311.97, outside its branch .1 (the general OID, private
 * trust), with a run of numbers of their own.
 */
export function isIdentityEku(oid) {
  return typeof oid === 'string' && /^1\.3\.6\.1\.4\.1\.311\.97\.(?!1\.)\d+(\.\d+){2,}$/.test(oid);
}

/** What the config's identity lacks, in one sentence; null when it is complete. */
export function identityProblem(config = CONFIG) {
  const how = 'Run scripts/azure-signing-identity.ps1 and enter its output in src-tauri/signing/artifact-signing.json (docs/mt-media-code-signing.md).';
  if (typeof config.publisher !== 'string' || !config.publisher.trim()) return `The publisher of the Azure profile is not set. ${how}`;
  if (!isIdentityEku(config.identityEku)) return `The identity EKU of the Azure profile is not set or not a profile's own. ${how}`;
  return null;
}

/**
 * The client's metadata.json. Every way to sign in but the Azure CLI's is
 * excluded: the session azure/login (or `az login`) made is the only one, and
 * GitHub's runners, Azure machines themselves, never offer their own.
 */
export function metadata(config = CONFIG) {
  return {
    Endpoint: config.endpoint,
    CodeSigningAccountName: config.account,
    CertificateProfileName: config.profile,
    ExcludeCredentials: [
      'EnvironmentCredential',
      'WorkloadIdentityCredential',
      'ManagedIdentityCredential',
      'SharedTokenCacheCredential',
      'VisualStudioCredential',
      'VisualStudioCodeCredential',
      'AzurePowerShellCredential',
      'AzureDeveloperCliCredential',
      'InteractiveBrowserCredential',
    ],
  };
}

/** SignTool's arguments for one file (docs/mt-media-code-signing.md). */
export function signArgs({ dlib, metadataFile, file, config = CONFIG }) {
  return [
    'sign', '/v', '/fd', 'SHA256', '/tr', config.timestamp, '/td', 'SHA256',
    '/dlib', dlib, '/dmdf', metadataFile, '/d', 'Girovo', '/du', 'https://girovo.de', file,
  ];
}

const compare = (a, b) => {
  for (let i = 0; i < 4; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) - (b[i] ?? 0);
  return 0;
};
const numbers = (version) => version.split('.').map(Number);

/** The newest x64 SignTool of an installed Windows SDK, or SIGNTOOL. */
export function findSigntool() {
  if (process.env.SIGNTOOL) return fs.existsSync(process.env.SIGNTOOL) ? process.env.SIGNTOOL : null;
  const kits = path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Windows Kits', '10', 'bin');
  if (!fs.existsSync(kits)) return null;
  const versions = fs.readdirSync(kits)
    .filter((v) => /^\d+\.\d+\.\d+\.\d+$/.test(v))
    .sort((a, b) => compare(numbers(b), numbers(a)));
  for (const v of versions) {
    const exe = path.join(kits, v, 'x64', 'signtool.exe');
    if (fs.existsSync(exe)) return exe;
  }
  return null;
}

export function findDlib() {
  const dlib = process.env.ARTIFACT_SIGNING_DLIB;
  return dlib && fs.existsSync(dlib) ? path.resolve(dlib) : null;
}

/** The processor a Windows program or library is built for (its PE header), or null. */
export function machineOf(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const head = Buffer.alloc(64);
    if (fs.readSync(fd, head, 0, 64, 0) < 64 || head.toString('latin1', 0, 2) !== 'MZ') return null;
    const pe = Buffer.alloc(6);
    if (fs.readSync(fd, pe, 0, 6, head.readUInt32LE(0x3c)) < 6 || pe.toString('latin1', 0, 4) !== 'PE\0\0') return null;
    return pe.readUInt16LE(4);
  } finally {
    fs.closeSync(fd);
  }
}

/** Is this SignTool version one the client works with? */
export function signtoolFits(version) {
  const v = numbers(version);
  return v.length === 4 && v.every(Number.isInteger) && compare(v, SIGNTOOL_MIN) >= 0 && v[2] !== SIGNTOOL_UNFIT_BUILD;
}

/** The .NET major version the client asks for (its runtimeconfig.json). */
function runtimeNeeded(dlib) {
  const config = JSON.parse(fs.readFileSync(dlib.replace(/\.dll$/i, '.runtimeconfig.json'), 'utf8'));
  return Number(config.runtimeOptions.framework.version.split('.')[0]);
}

/** The x64 .NET runtimes of this machine. */
function runtimes() {
  const roots = [process.env.DOTNET_ROOT, path.join(process.env.ProgramFiles || 'C:\\Program Files', 'dotnet')].filter(Boolean);
  return roots.flatMap((root) => {
    const dir = path.join(root, 'shared', 'Microsoft.NETCore.App');
    return fs.existsSync(dir) ? fs.readdirSync(dir) : [];
  });
}

/** What keeps SignTool, the client and .NET from working together, in one sentence; null when they fit. */
export function toolchainProblem() {
  if (process.platform !== 'win32') return 'Signing needs Windows (SignTool).';
  const tool = findSigntool();
  if (!tool) return 'SignTool was not found. Install the Windows SDK, or set SIGNTOOL to signtool.exe.';
  const version = spawnSync(
    'powershell.exe',
    ['-NoProfile', '-NonInteractive', '-Command', '$v = [Diagnostics.FileVersionInfo]::GetVersionInfo($env:GIROVO_TOOL); "$($v.FileMajorPart).$($v.FileMinorPart).$($v.FileBuildPart).$($v.FilePrivatePart)"'],
    { encoding: 'utf8', env: { ...process.env, GIROVO_TOOL: tool } },
  ).stdout?.trim() ?? '';
  if (!signtoolFits(version)) return `SignTool ${version || '(no version)'} does not work with Artifact Signing: ${SIGNTOOL_MIN.join('.')} or newer is needed, not ${SIGNTOOL_UNFIT_BUILD}.`;
  const dlib = findDlib();
  if (!dlib) return 'Artifact Signing’s client was not found. Run `node scripts/artifact-signing.mjs install <dir>` and set ARTIFACT_SIGNING_DLIB to the path it prints.';
  if (machineOf(tool) !== X64 || machineOf(dlib) !== X64) return 'SignTool and Azure.CodeSigning.Dlib.dll must both be the x64 ones.';
  const needed = runtimeNeeded(dlib);
  const found = runtimes();
  if (!found.some((v) => Number(v.split('.')[0]) >= needed)) return `The client needs the x64 .NET ${needed} runtime; found: ${found.join(', ') || 'none'}.`;
  return null;
}

/** Fetches the client into `dir`, held to the pinned hash. Returns the path of its x64 library. */
export async function install(dir) {
  const name = `${CLIENT.id}.${CLIENT.version}.nupkg`;
  const url = `https://api.nuget.org/v3-flatcontainer/${CLIENT.id}/${CLIENT.version}/${name}`;
  const answer = await fetch(url, { signal: AbortSignal.timeout(120_000) });
  if (!answer.ok) throw new Error(`${url}: HTTP ${answer.status}`);
  const bytes = Buffer.from(await answer.arrayBuffer());
  const hash = createHash('sha512').update(bytes).digest('base64');
  if (hash !== CLIENT.sha512) throw new Error(`${name} is not the package this build expects (SHA-512 ${hash})`);
  const target = path.resolve(dir);
  fs.rmSync(path.join(target, 'client'), { recursive: true, force: true });
  fs.mkdirSync(path.join(target, 'client'), { recursive: true });
  const archive = path.join(target, name);
  fs.writeFileSync(archive, bytes);
  // Windows' own tar reads zip files; Git's, which may come first in PATH, does not.
  const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
  const r = spawnSync(tar, ['-xf', archive, '-C', path.join(target, 'client')], { encoding: 'utf8' });
  fs.rmSync(archive, { force: true });
  if (r.status !== 0) throw new Error(`the package could not be unpacked: ${r.stderr || r.error?.message}`);
  const dlib = path.join(target, 'client', 'bin', 'x64', 'Azure.CodeSigning.Dlib.dll');
  if (!fs.existsSync(dlib)) throw new Error('the package holds no bin/x64/Azure.CodeSigning.Dlib.dll');
  return dlib;
}

async function main([action, dir]) {
  if (action === 'identity') {
    const missing = identityProblem();
    if (missing) console.error(`${process.env.GITHUB_ACTIONS ? '::error::' : '✗ '}${missing}`);
    else console.log(`✓ ${CONFIG.publisher}, ${CONFIG.identityEku}`);
    return missing ? 1 : 0;
  }
  if (action === 'install' && dir) {
    process.env.ARTIFACT_SIGNING_DLIB = await install(dir);
    if (process.env.GITHUB_ENV) fs.appendFileSync(process.env.GITHUB_ENV, `ARTIFACT_SIGNING_DLIB=${process.env.ARTIFACT_SIGNING_DLIB}\n`);
  } else if (action !== 'check') {
    console.error('usage: artifact-signing.mjs install <dir> | check | identity');
    return 2;
  }
  const problem = toolchainProblem();
  if (problem) {
    console.error(`✗ ${problem}`);
    return 1;
  }
  console.log(`✓ SignTool ${findSigntool()}`);
  console.log(`✓ Artifact Signing client ${findDlib()}`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (e) => {
      console.error(`✗ ${e.message}`);
      process.exit(1);
    },
  );
}
