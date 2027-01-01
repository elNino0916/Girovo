// Signs a release's Android files on GitHub (docs/release-on-github.md): the
// APK for the release page and the bundle for Google Play, both with Girovo's
// one app key. They come unsigned from the build job (scripts/build-android.mjs
// --release --unsigned); this script runs in a job that builds nothing, with
// the JDK's jarsigner and the Android SDK's own tools.
//
//   node scripts/sign-android.mjs <dir> --version X.Y.Z
//
// <dir> holds Girovo-<version>-android-unsigned.apk and -play-unsigned.aab;
// they are replaced by Girovo-<version>-android.apk and -play.aab. What is in
// them is checked first, the certificate afterwards: a file signed with any
// other key than the one installed copies know is deleted again.
//
// Environment: GIROVO_ANDROID_KEYSTORE_BASE64, GIROVO_ANDROID_KEYSTORE_PASSWORD,
// GIROVO_ANDROID_KEY_ALIAS, GIROVO_ANDROID_KEY_PASSWORD; ANDROID_HOME, JAVA_HOME.
// The passwords are handed on by name, never on a command line.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { APP_ID, UPLOAD_CERTIFICATE, checkManifest, checkSignature, manifestOf, versionCodeOf } from './stores/aab.mjs';
import { stableVersion } from './stores/release.mjs';
import { Stop, good, run } from './stores/report.mjs';

export const SECRETS = ['GIROVO_ANDROID_KEYSTORE_BASE64', 'GIROVO_ANDROID_KEYSTORE_PASSWORD', 'GIROVO_ANDROID_KEY_ALIAS', 'GIROVO_ANDROID_KEY_PASSWORD'];
const EXE = process.platform === 'win32' ? '.exe' : '';

/** Throws, by name, for a secret that is not there. */
export function needSecrets(env, names = SECRETS) {
  const missing = names.filter((name) => !env[name]?.trim());
  if (missing.length) throw new Stop(`Not set in the environment "release-signing": ${missing.join(', ')}. The owner of the keys enters them once, see docs/release-on-github.md.`);
}

/** The newest build tools of the Android SDK that have everything needed here. */
export function buildTools(sdk = process.env.ANDROID_HOME) {
  const root = path.join(sdk ?? '', 'build-tools');
  const versions = sdk && fs.existsSync(root) ? fs.readdirSync(root).filter((v) => /^\d+\.\d+\.\d+$/.test(v)) : [];
  versions.sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
  for (const v of versions) {
    const tools = { apksigner: path.join(root, v, 'lib', 'apksigner.jar'), aapt2: path.join(root, v, `aapt2${EXE}`), zipalign: path.join(root, v, `zipalign${EXE}`) };
    if (Object.values(tools).every((file) => fs.existsSync(file))) return tools;
  }
  throw new Error('no Android build tools found (ANDROID_HOME)');
}

const java = (tool) => (process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', tool) : tool);

function call(name, exe, args, env = process.env) {
  const r = spawnSync(exe, args, { encoding: 'utf8', env, maxBuffer: 64 << 20 });
  if (r.error) throw new Error(`${name} could not be started`, { cause: r.error });
  if (r.status !== 0) throw new Stop(`${name} failed: ${`${r.stderr}\n${r.stdout}`.trim().slice(0, 800)}`);
  return r.stdout;
}

/** What `aapt2 dump badging` says about an APK. */
export function badgingOf(text) {
  const [, appId, code, versionName] = /^package: name='([^']*)' versionCode='([^']*)' versionName='([^']*)'/m.exec(text) ?? [];
  return {
    appId,
    versionCode: Number(code || NaN),
    versionName,
    debuggable: /^application-debuggable/m.test(text),
    abis: [...(/^native-code: (.*)$/m.exec(text)?.[1] ?? '').matchAll(/'([^']+)'/g)].map((m) => m[1]),
  };
}

/** Throws unless the APK is the release's own, for phones. */
export function checkApk(apk, version) {
  if (apk.appId !== APP_ID) throw new Stop(`The APK is for ${apk.appId}, not ${APP_ID}.`);
  if (apk.versionName !== version || apk.versionCode !== versionCodeOf(version)) throw new Stop(`The APK is version ${apk.versionName} (${apk.versionCode}), the release ${version} (${versionCodeOf(version)}).`);
  if (apk.debuggable) throw new Stop('The APK is a debug build.');
  if (apk.abis.join() !== 'arm64-v8a') throw new Stop(`The APK holds code for ${apk.abis.join(', ') || 'no processor'}; the release page's is for arm64-v8a alone.`);
}

/** What is wrong with the certificates `apksigner verify --print-certs` lists; null when it is `expected` alone. */
export function certificateProblem(text, expected = UPLOAD_CERTIFICATE) {
  const found = [...new Set([...text.matchAll(/certificate SHA-256 digest: ([0-9a-f]{64})/gi)].map((m) => m[1].toLowerCase()))];
  if (found.length === 1 && found[0] === expected) return null;
  return `The APK is signed with ${found.join(' and ') || 'no certificate'}, not with Girovo's (${expected}). Installed copies would refuse it.`;
}

/** Signs both files in `dir`. `expected` is another certificate in tests only. */
export function signAndroid({ dir, version, env = process.env, expected = UPLOAD_CERTIFICATE, tools = buildTools() }) {
  if (stableVersion(version) !== version) throw new Stop(`${version} is no stable version; nothing else is signed with the app key.`);
  needSecrets(env);
  const file = (end) => path.join(dir, `Girovo-${version}-${end}`);
  const [apkIn, aabIn, apk, aab] = ['android-unsigned.apk', 'play-unsigned.aab', 'android.apk', 'play.aab'].map(file);
  for (const f of [apkIn, aabIn]) if (!fs.existsSync(f)) throw new Stop(`${path.basename(f)} is missing.`);
  checkApk(badgingOf(call('aapt2', tools.aapt2, ['dump', 'badging', apkIn])), version);
  checkManifest(manifestOf(aabIn), version);

  const safe = fs.mkdtempSync(path.join(os.tmpdir(), 'girovo-key-'));
  let done = false;
  try {
    const store = path.join(safe, 'app.keystore');
    fs.writeFileSync(store, Buffer.from(env.GIROVO_ANDROID_KEYSTORE_BASE64, 'base64'), { mode: 0o600 });
    // v2 alone, as Gradle signs it for Android 11 and newer: as every release so far.
    call('apksigner', java('java'), ['-jar', tools.apksigner, 'sign', '--ks', store, '--ks-key-alias', env.GIROVO_ANDROID_KEY_ALIAS,
      '--ks-pass', 'env:GIROVO_ANDROID_KEYSTORE_PASSWORD', '--key-pass', 'env:GIROVO_ANDROID_KEY_PASSWORD',
      '--v1-signing-enabled', 'false', '--v2-signing-enabled', 'true', '--v3-signing-enabled', 'false', '--v4-signing-enabled', 'false',
      '--out', apk, apkIn], env);
    call('jarsigner', java('jarsigner'), ['-keystore', store, '-storepass:env', 'GIROVO_ANDROID_KEYSTORE_PASSWORD', '-keypass:env', 'GIROVO_ANDROID_KEY_PASSWORD',
      '-sigalg', 'SHA256withRSA', '-digestalg', 'SHA-256', '-signedjar', aab, aabIn, env.GIROVO_ANDROID_KEY_ALIAS], env);

    const problem = certificateProblem(call('apksigner', java('java'), ['-jar', tools.apksigner, 'verify', '--print-certs', apk]), expected);
    if (problem) throw new Stop(problem);
    call('zipalign', tools.zipalign, ['-c', '4', apk]);
    checkSignature(aab, expected);
    done = true;
  } finally {
    fs.rmSync(safe, { recursive: true, force: true });
    if (!done) for (const f of [apk, aab]) fs.rmSync(f, { force: true });
  }
  for (const f of [apkIn, aabIn]) fs.rmSync(f);
  return [apk, aab];
}

async function main([dir, flag, version]) {
  if (!dir || flag !== '--version' || !version) {
    console.error('usage: sign-android.mjs <dir> --version X.Y.Z');
    return 2;
  }
  for (const file of signAndroid({ dir, version })) good(`${path.basename(file)}: signed with Girovo's app key, ${(fs.statSync(file).size / 1e6).toFixed(1)} MB`);
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) await run(main);
