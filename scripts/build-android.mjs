// Builds the Android app.
//
//   1. the page, exported for the phone      GIROVO_TARGET=android next build → .next-android/
//   2. the phone runtime beside it           scripts/build-mobile.mjs → .next-android/mobile-runtime.js
//   3. both into the Android project         npx cap sync android
//   4. the app itself                        gradlew (android/)
//
// Usage:
//   node scripts/build-android.mjs                       debug APK, "github" flavour
//   node scripts/build-android.mjs --flavor play         … "play" flavour
//   node scripts/build-android.mjs --flavor fdroid       … "fdroid" flavour: no Google Play services, Tesseract inside
//   node scripts/build-android.mjs --release             signed release APK (github, fdroid) / AAB (play)
//   node scripts/build-android.mjs --release --unsigned  … without a signature: GitHub signs it in a job of its own (scripts/sign-android.mjs)
//   node scripts/build-android.mjs --install             … and install it on the connected device
//   node scripts/build-android.mjs --web-only            steps 1–3 only (Android Studio builds the rest)
//   node scripts/build-android.mjs --official            fails without the official values (npm run android:release)
//
// Without the official values (scripts/official.ts, docs/source-builds.md) it
// is a source build: an app of its own ID, name and icon, never called Girovo.
//
// Gradle runs on Android Studio's JDK unless JAVA_HOME says otherwise. A
// release build is signed with the keystore android/keystore.properties names
// (see android/README.md); without one it stops before building.

import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { staleWarning } from './attestation-revoked.mjs';
import { buildMobile } from './build-mobile.mjs';
import { officialOrExit } from './official.ts';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const ANDROID = path.join(ROOT, 'android');
const OUT = path.join(ROOT, '.next-android');

const has = (flag) => process.argv.includes(flag);
const arg = (name, fallback) => {
  const at = process.argv.indexOf(name);
  return at === -1 ? fallback : process.argv[at + 1];
};
const FLAVOR = arg('--flavor', 'github');
const RELEASE = has('--release');
const UNSIGNED = has('--unsigned');
const WEB_ONLY = has('--web-only');
if (!['github', 'play', 'fdroid'].includes(FLAVOR)) {
  console.error(`✗ unknown flavour "${FLAVOR}" — github, play or fdroid`);
  process.exit(1);
}
const OFFICIAL = officialOrExit() !== null;
// An unsigned release cannot be installed or uploaded: stop before the long build.
if (UNSIGNED && (!RELEASE || fs.existsSync(path.join(ANDROID, 'keystore.properties')))) {
  console.error('✗ --unsigned is for a --release build where there is no android/keystore.properties');
  process.exit(1);
}
if (RELEASE && !UNSIGNED && !WEB_ONLY && !fs.existsSync(path.join(ANDROID, 'keystore.properties'))) {
  console.error('✗ a release build is signed with android/keystore.properties — see android/README.md');
  process.exit(1);
}
// A release ships the list of revoked attestation keys as it stands in the
// repository (scripts/attestation-revoked.mjs). An old one still builds.
const STALE_LIST = RELEASE ? staleWarning() : null;
if (STALE_LIST) console.warn(`! ${STALE_LIST}`);

function run(cmd, args, opts = {}) {
  const result = spawnSync(cmd, args, { stdio: 'inherit', shell: process.platform === 'win32', ...opts });
  if (result.status !== 0) {
    console.error(`✗ ${cmd} ${args.join(' ')} failed`);
    process.exit(result.status ?? 1);
  }
}

console.log('› next build (Android export)');
fs.rmSync(OUT, { recursive: true, force: true });
run(process.execPath, [path.join(ROOT, 'node_modules', 'next', 'dist', 'bin', 'next'), 'build'], {
  cwd: ROOT,
  env: { ...process.env, GIROVO_TARGET: 'android', NODE_ENV: 'production' },
  shell: false,
});
// The design preview is a development page; it answers 404 in production anyway.
// Tesseract's files stay off the phone, which reads with ML Kit ('pdf': what an install before Girovo 8 left in public/).
for (const stale of ['design-preview', 'design-preview.html', 'design-preview.txt', 'ocr', 'pdf']) {
  fs.rmSync(path.join(OUT, stale), { recursive: true, force: true });
}

console.log('› phone runtime');
await buildMobile({ out: OUT });

console.log('› cap sync android');
run('npx', ['cap', 'sync', 'android'], { cwd: ROOT });

// The F-Droid build reads an invoice with Tesseract instead of ML Kit: its
// files (scripts/ocr-assets.mjs, at npm install) go into that flavour's
// assets alone, beside the page's, so Play and GitHub stay ~8 MB lighter.
const FDROID_OCR = path.join(ANDROID, 'app', 'src', 'fdroid', 'assets', 'public', 'ocr');
fs.rmSync(FDROID_OCR, { recursive: true, force: true });
if (FLAVOR === 'fdroid') {
  const ocr = path.join(ROOT, 'public', 'ocr');
  if (!fs.existsSync(path.join(ocr, 'worker.min.js'))) {
    console.error('✗ public/ocr is missing — run npm install (scripts/ocr-assets.mjs)');
    process.exit(1);
  }
  fs.cpSync(ocr, FDROID_OCR, { recursive: true });
  console.log(`› Tesseract's files into the F-Droid assets (${fs.readdirSync(FDROID_OCR).length} files)`);
}

if (WEB_ONLY) process.exit(0);

function javaHome() {
  if (process.env.JAVA_HOME) return process.env.JAVA_HOME;
  const studio = {
    win32: path.join(os.homedir(), 'AppData', 'Local', 'Programs', 'Android Studio', 'jbr'),
    darwin: '/Applications/Android Studio.app/Contents/jbr/Contents/Home',
    linux: '/opt/android-studio/jbr',
  }[process.platform];
  return studio && fs.existsSync(studio) ? studio : undefined;
}

const variant = `${FLAVOR[0].toUpperCase()}${FLAVOR.slice(1)}${RELEASE ? 'Release' : 'Debug'}`;
// Play takes an app bundle; GitHub hands out an APK.
const task = RELEASE && FLAVOR === 'play' ? `bundle${variant}` : `assemble${variant}`;
console.log(`› gradle ${task}`);
const gradlew = path.join(ANDROID, process.platform === 'win32' ? 'gradlew.bat' : 'gradlew');
// A checkout made on Windows may not carry the wrapper's executable bit.
if (process.platform !== 'win32') fs.chmodSync(gradlew, 0o755);
run(gradlew, [task, '--console=plain'], { cwd: ANDROID, env: { ...process.env, JAVA_HOME: javaHome() ?? '' } });

const outputs = path.join(ANDROID, 'app', 'build', 'outputs');
const kind = task.startsWith('bundle') ? 'bundle' : 'apk';
const dir = kind === 'bundle'
  ? path.join(outputs, 'bundle', `${FLAVOR}${RELEASE ? 'Release' : 'Debug'}`)
  : path.join(outputs, 'apk', FLAVOR, RELEASE ? 'release' : 'debug');
const built = fs.readdirSync(dir).filter((f) => /\.(apk|aab)$/.test(f)).map((f) => path.join(dir, f));
for (const file of built) console.log(`  ${path.relative(ROOT, file)}  ${(fs.statSync(file).size / 1024 / 1024).toFixed(1)} MB`);

// A release goes to dist/ under the names the release page carries: the
// GitHub build's phone APK as "Girovo-<version>-android.apk" — the name the
// app's own updater looks for (mobile/updates/update-logic.cjs) — the F-Droid
// build's as "Girovo-<version>-fdroid.apk" for Girovo's F-Droid repository
// (scripts/fdroid-repo.mjs), and the Play bundle for the Play Console.
if (RELEASE) {
  const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
  const dist = path.join(ROOT, 'dist');
  fs.mkdirSync(dist, { recursive: true });
  const pick = kind === 'bundle' ? built[0] : built.find((f) => /arm64-v8a/.test(path.basename(f)));
  if (!pick) {
    console.error('✗ no arm64-v8a APK among the outputs');
    process.exit(1);
  }
  const app = OFFICIAL ? 'Girovo' : 'Eigener-Build';
  const end = UNSIGNED ? '-unsigned' : '';
  const name = kind === 'bundle' ? `${app}-${version}-play${end}.aab`
    : FLAVOR === 'fdroid' ? `${app}-${version}-fdroid${end}.apk` : `${app}-${version}-android${end}.apk`;
  fs.copyFileSync(pick, path.join(dist, name));
  const digest = crypto.createHash('sha256').update(fs.readFileSync(pick)).digest('hex');
  console.log(`› dist/${name}
  sha256 ${digest}`);
}

// Said again under the build's long output, where it is read.
if (STALE_LIST) console.warn(`! ${STALE_LIST}`);

if (has('--install') && kind === 'apk') {
  const sdk = process.env.ANDROID_HOME ?? path.join(os.homedir(), 'AppData', 'Local', 'Android', 'Sdk');
  const adb = path.join(sdk, 'platform-tools', process.platform === 'win32' ? 'adb.exe' : 'adb');
  console.log('› adb install');
  run(adb, ['install', '-r', built[0]], { shell: false });
  run(adb, ['shell', 'am', 'start', '-n', `${OFFICIAL ? 'de.elnino0916.android.girovo' : 'local.eigenerbuild.android'}/de.elnino0916.android.girovo.MainActivity`], { shell: false });
}
