// The Microsoft Store package of a release (docs/store-releases.md): where its
// signed Girovo MCP comes from, and whether the package is the one the Store
// expects. On Windows.
//
// The Store signs the package, not the programs in it, and Girovo knows its
// helper girovo-mcp.exe by its MT-Media signature alone. Azure signs only in
// the `signing` environment, which lets in main and no tag. So the helper is
// not signed again here: it is taken from the release's own Setup.exe, which
// was signed on main, and has to carry the signature of MT-Media's Azure
// profile (scripts/sign-windows.mjs; no thumbprint anywhere).
//
// Usage:
//   node scripts/stores/msix.mjs mcp <Setup.exe> <dir>   take girovo-mcp.exe out of it. Output: file
//   node scripts/stores/msix.mjs check <package>         is this the release's Store package? Output: sha256

import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Stop, good, output, run, summary, table } from './report.mjs';
import { sha256Of, thisRelease } from './release.mjs';
import { verify } from '../sign-windows.mjs';
import { openZip, readEntry } from './zip.mjs';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const MCP = 'girovo-mcp.exe';
export const IDENTITY = JSON.parse(fs.readFileSync(path.join(ROOT, 'src-tauri', 'msix', 'identity.json'), 'utf8'));
/** The package family Partner Center shows for Girovo. */
export const FAMILY = 'MT-Media.Girovo_dk57578qttwpe';

/** The package family name Windows makes of a package's name and publisher. */
export function familyOf(name, publisher) {
  const hash = createHash('sha256').update(Buffer.from(publisher, 'utf16le')).digest().subarray(0, 8);
  const bits = `${[...hash].map((b) => b.toString(2).padStart(8, '0')).join('')}0`;
  return `${name}_${bits.match(/.{5}/g).map((b) => '0123456789abcdefghjkmnpqrstvwxyz'[parseInt(b, 2)]).join('')}`;
}

/** The Store's version of a release: the fourth part is the Store's own and stays 0. */
export const msixVersion = (version) => `${version}.0`;

/** The identity in a package's manifest. */
export function packageOf(zip) {
  const manifest = readEntry(zip, 'AppxManifest.xml')?.toString('utf8');
  if (!manifest) throw new Stop(`${path.basename(zip.file)} is no MSIX package.`);
  const tag = /<Identity\s([^>]*?)\/?>/.exec(manifest)?.[1] ?? '';
  const text = (v) => v?.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
  const of = (key) => text(new RegExp(`(?:^|\\s)${key}="([^"]*)"`).exec(tag)?.[1]);
  return {
    name: of('Name'),
    publisher: of('Publisher'),
    version: of('Version'),
    architecture: of('ProcessorArchitecture'),
    publisherDisplayName: text(/<PublisherDisplayName>([^<]*)</.exec(manifest)?.[1]),
    signed: zip.entries.has('AppxSignature.p7x'),
  };
}

/** What keeps a package from being the release's own for the Store, in one sentence; null when nothing. */
export function packageProblem(p, version) {
  if (p.name !== IDENTITY.name || p.publisher !== IDENTITY.publisher) return `The package is ${p.name}, ${p.publisher}, not ${IDENTITY.name}, ${IDENTITY.publisher}.`;
  if (familyOf(p.name, p.publisher) !== FAMILY) return `The package's family is ${familyOf(p.name, p.publisher)}, the Store knows ${FAMILY}.`;
  if (p.publisherDisplayName !== IDENTITY.publisherDisplayName) return `The package's publisher is shown as "${p.publisherDisplayName}", not "${IDENTITY.publisherDisplayName}".`;
  if (p.version !== msixVersion(version)) return `The package is version ${p.version}; ${version} must be ${msixVersion(version)}.`;
  if (p.architecture !== 'x64') return `The package is for ${p.architecture}, not x64.`;
  if (p.signed) return 'The package is signed (a test package?). The Store signs it itself.';
  return null;
}

/** Checks a package, its Girovo MCP included. Returns its SHA-256. */
export function checkPackage(file, version, { verifyProgram = verify } = {}) {
  const zip = openZip(file);
  const problem = packageProblem(packageOf(zip), version);
  if (problem) throw new Stop(problem);
  const mcp = readEntry(zip, MCP);
  if (!mcp) throw new Stop(`The package holds no ${MCP}.`);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'girovo-store-'));
  try {
    fs.writeFileSync(path.join(dir, MCP), mcp);
    const signature = verifyProgram(path.join(dir, MCP));
    if (signature.result !== 'ok') throw new Stop(`${MCP} in the package carries no good MT-Media signature: ${signature.error}`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  return sha256Of(fs.readFileSync(file));
}

async function main([action, file, dir]) {
  const { release } = await thisRelease();
  if (action === 'mcp' && file && dir) {
    const how = 'The release\'s Setup.exe has to be the one "Build development artifacts" made with "release" (docs/mt-media-code-signing.md).';
    const setup = verify(file);
    if (setup.result !== 'ok') throw new Stop(`${path.basename(file)} is not signed by MT-Media's Azure profile: ${setup.error}. ${how}`);
    fs.mkdirSync(dir, { recursive: true });
    // 7-Zip comes with GitHub's Windows machines and reads NSIS installers: nothing is installed or run.
    const sevenZip = path.join(process.env.ProgramFiles ?? 'C:\\Program Files', '7-Zip', '7z.exe');
    const r = spawnSync(sevenZip, ['e', '-y', `-o${dir}`, file, MCP], { encoding: 'utf8' });
    const mcp = path.join(dir, MCP);
    if (r.status !== 0 || !fs.existsSync(mcp)) throw new Error(`${MCP} could not be taken out of ${path.basename(file)}: ${r.error?.message ?? r.stderr.trim()}`);
    const signature = verify(mcp);
    if (signature.result !== 'ok') throw new Stop(`${MCP} in ${path.basename(file)} is not signed by MT-Media's Azure profile: ${signature.error}. ${how}`);
    good(`${MCP} from ${path.basename(file)}: signed by ${signature.publisher}, ${signature.timestamp}`);
    output({ file: mcp });
    return 0;
  }
  if (action === 'check' && file) {
    const sha256 = checkPackage(file, release.version);
    good(`${IDENTITY.name} ${msixVersion(release.version)}, x64, unsigned, with a signed ${MCP}`);
    output({ sha256 });
    summary(`### Microsoft Store package\n\n${table([['Package', `${IDENTITY.name} ${msixVersion(release.version)}`], ['SHA-256', `\`${sha256}\``], [MCP, 'signed by MT-Media']])}`);
    return 0;
  }
  console.error('usage: msix.mjs mcp <Setup.exe> <dir> | check <package>');
  return 2;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) await run(main);
