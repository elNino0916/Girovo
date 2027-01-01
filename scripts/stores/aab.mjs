// Checks the signed Android app bundle of a release before it goes to Google
// Play (docs/store-releases.md): every file in it signed, by Girovo's upload
// certificate and no other, and the app ID, version name and version code of
// the release. The notes for Play come from android/store/whats-new-<version>.txt.
//
// Usage: node scripts/stores/aab.mjs <bundle>     (after release.mjs download play)
//
// The signature is read by the JDK's own jarsigner and keytool (JAVA_HOME, or
// the PATH), the manifest by the few lines below: in a bundle it is a
// protocol buffer (aapt2's Resources.proto), not text.

import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Stop, good, run, summary, table } from './report.mjs';
import { fileAt, thisRelease } from './release.mjs';
import { openZip, readEntry } from './zip.mjs';

export const APP_ID = 'de.elnino0916.android.girovo';
/** SHA-256 of the upload certificate, as the Play Console shows it. Public: every bundle carries the certificate. */
export const UPLOAD_CERTIFICATE = '7e4b7b7ea60e7a19b8649df062d639a2cb0daa85abf20de939980bad9ae6ce4c';
/** Google Play's limit for the notes of one language, in characters. */
export const NOTES_LIMIT = 500;
export const LANGUAGES = ['de-DE', 'en-US'];

/** The version code android/app/build.gradle gives a release. */
export function versionCodeOf(version) {
  const [major, minor, patch] = version.split('.').map(Number);
  return (major * 10000 + minor * 100 + patch) * 10;
}

/** The fields of one protocol buffer message: [number, value], a value being a BigInt or the bytes of a field. */
function* fields(bytes) {
  let at = 0;
  const varint = () => {
    let value = 0n;
    for (let shift = 0n; shift < 70n; shift += 7n) {
      if (at >= bytes.length) break;
      const b = bytes[at++];
      value |= BigInt(b & 0x7f) << shift;
      if (b < 0x80) return value;
    }
    throw new Error('the bundle\'s manifest is broken');
  };
  while (at < bytes.length) {
    const key = Number(varint());
    const wire = key & 7;
    if (wire === 0) yield [key >> 3, varint()];
    else {
      const length = wire === 2 ? Number(varint()) : wire === 1 ? 8 : wire === 5 ? 4 : NaN;
      if (!(at + length <= bytes.length)) throw new Error('the bundle\'s manifest is broken');
      yield [key >> 3, bytes.subarray(at, at + length)];
      at += length;
    }
  }
}

const ANDROID = 'http://schemas.android.com/apk/res/android';

/** An element of the manifest: its name, its attributes (Android's own under "android:") and its children. */
function elementOf(node) {
  const element = [...fields(node)].find(([n]) => n === 1)?.[1];
  if (!element) return null;
  const out = { name: '', attributes: {}, children: [] };
  for (const [n, value] of fields(element)) {
    if (n === 3) out.name = value.toString('utf8');
    if (n === 4) {
      const a = { uri: '', name: '', value: '' };
      for (const [k, v] of fields(value)) if (k >= 1 && k <= 3) a[['uri', 'name', 'value'][k - 1]] = v.toString('utf8');
      out.attributes[a.uri === ANDROID ? `android:${a.name}` : a.name] = a.value;
    }
    if (n === 5) {
      const child = elementOf(value);
      if (child) out.children.push(child);
    }
  }
  return out;
}

/** The app ID, version and debug flag in a bundle's manifest. */
export function manifestOf(file) {
  const bytes = readEntry(openZip(file), 'base/manifest/AndroidManifest.xml');
  if (!bytes) throw new Stop(`${path.basename(file)} is no Android app bundle.`);
  const root = elementOf(bytes);
  if (root?.name !== 'manifest') throw new Stop(`${path.basename(file)} has no readable manifest.`);
  return {
    appId: root.attributes.package ?? null,
    versionCode: Number(root.attributes['android:versionCode'] || NaN),
    versionName: root.attributes['android:versionName'] ?? null,
    debuggable: root.children.find((c) => c.name === 'application')?.attributes['android:debuggable'] === 'true',
  };
}

/** Throws unless the manifest is the release's own. Returns the version code. */
export function checkManifest(manifest, version) {
  const code = versionCodeOf(version);
  if (manifest.appId !== APP_ID) throw new Stop(`The bundle is for ${manifest.appId}, not ${APP_ID}.`);
  if (manifest.versionName !== version) throw new Stop(`The bundle is version ${manifest.versionName}, the release ${version}.`);
  if (manifest.versionCode !== code) throw new Stop(`The bundle has version code ${manifest.versionCode}; ${version} must have ${code}.`);
  if (manifest.debuggable) throw new Stop('The bundle is a debug build.');
  return code;
}

function jdk(tool, args) {
  const exe = process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', tool) : tool;
  const r = spawnSync(exe, ['-J-Duser.language=en', '-J-Duser.country=US', ...args], { encoding: 'utf8', maxBuffer: 64 << 20 });
  if (r.error) throw new Error(`${tool} could not be started: a JDK is needed`, { cause: r.error });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}

/**
 * What is wrong with a bundle's signature, in one sentence; null when it is
 * good. jarsigner -strict answers with a sum: 4 stands for a chain nobody
 * vouches for, which every self-made upload certificate has; anything else
 * (16: a file nobody signed; 1: a changed file or a broken signature) fails.
 */
export function signatureProblem({ status, out }, certificates, expected = UPLOAD_CERTIFICATE) {
  if (!/^jar verified/m.test(out) || (status !== 0 && status !== 4)) {
    const why = (status & 16) === 16 ? 'it holds files nobody signed' : out.split(/\r?\n/).find((l) => /jarsigner:|unsigned|no manifest|error/i.test(l))?.trim();
    return `The bundle's signature is not valid: ${why || `jarsigner answered ${status}`}.`;
  }
  const signers = [...certificates.matchAll(/^Signer #\d+:/gm)].length;
  const first = /SHA256:\s*([0-9A-F:]{95})/i.exec(certificates)?.[1].replace(/:/g, '').toLowerCase();
  if (signers !== 1 || !first) return `The bundle has ${signers} signers; exactly one is expected.`;
  if (first !== expected) return `The bundle is signed with another certificate (SHA-256 ${first}) than Google Play knows as Girovo's upload certificate.`;
  return null;
}

export function checkSignature(file, expected) {
  const problem = signatureProblem(jdk('jarsigner', ['-verify', '-strict', file]), jdk('keytool', ['-printcert', '-jarfile', file]).out, expected);
  if (problem) throw new Stop(problem);
}

/**
 * The notes of a release for Play, by language, out of the repository's file:
 * one block per language, <de-DE>…</de-DE> and <en-US>…</en-US>. Both must be
 * there, filled in and within Play's limit: nothing is cut off silently.
 */
export function notesOf(text, file = 'the notes') {
  const notes = [];
  const rest = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').replace(/<([A-Za-z]{2,3}(?:-[A-Za-z0-9]+)*)>([\s\S]*?)<\/\1>/g, (_, language, body) => {
    notes.push({ language, text: body.trim() });
    return '';
  });
  if (rest.trim()) throw new Stop(`${file}: text outside of the language blocks: "${rest.trim().slice(0, 60)}"`);
  const languages = notes.map((n) => n.language).sort();
  if (languages.join() !== LANGUAGES.join()) throw new Stop(`${file} must hold exactly one block each for ${LANGUAGES.join(' and ')}; it holds ${languages.join(', ') || 'none'}.`);
  for (const n of notes) {
    const length = [...n.text].length;
    if (!length) throw new Stop(`${file}: the notes for ${n.language} are empty.`);
    if (length > NOTES_LIMIT) throw new Stop(`${file}: the notes for ${n.language} have ${length} characters; Google Play takes ${NOTES_LIMIT}.`);
  }
  return notes.sort((a, b) => a.language.localeCompare(b.language));
}

/** The release's notes, from its own commit. */
export async function notesFor(api, release) {
  const file = `android/store/whats-new-${release.version}.txt`;
  return notesOf(await fileAt(api, release.sha, file), file);
}

async function main([file]) {
  if (!file) {
    console.error('usage: aab.mjs <bundle>');
    return 2;
  }
  const { api, release } = await thisRelease();
  checkSignature(file);
  good('every file of the bundle is signed, by Girovo\'s upload certificate alone');
  const code = checkManifest(manifestOf(file), release.version);
  good(`${APP_ID} ${release.version}, version code ${code}`);
  const notes = await notesFor(api, release);
  for (const n of notes) good(`notes ${n.language}: ${[...n.text].length} of ${NOTES_LIMIT} characters`);
  summary(`### Android app bundle\n\n${table([['App ID', APP_ID], ['Version', `${release.version} (${code})`], ['Upload certificate', `\`${UPLOAD_CERTIFICATE}\``], ...notes.map((n) => [`Notes ${n.language}`, n.text])])}`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) await run(main);
