// Builds the iPhone app.
//
//   1. the page, exported for the phone      GIROVO_TARGET=ios next build → .next-ios/
//   2. the phone runtime beside it           scripts/build-mobile.mjs → .next-ios/mobile-runtime.js
//   3. both into the Xcode project           → ios/App/public/, ios/App/capacitor.config.json
//   4. what the project is built from        → ios/App/Edition.xcconfig (name, bundle ID, version, icon),
//                                              ios/Packages/ (Capacitor's Swift packages, out of node_modules)
//   5. the app itself, on a Mac only         xcodegen, xcodebuild
//
// Usage:
//   node scripts/build-ios.mjs                 all of it; without a Mac steps 1–4
//   node scripts/build-ios.mjs --web-only      steps 1–4 (Xcode builds the rest)
//   node scripts/build-ios.mjs --native-only   steps 4–5: only Swift changed
//   node scripts/build-ios.mjs --dev           the runtime unminified, with a source map
//   node scripts/build-ios.mjs --official      fails without the official values
//
// Steps 1–4 run on any computer. ios/remote.sh takes their result to a Mac
// over SSH and builds it there; ios/README.md says how, and how a build gets
// onto a phone.
//
// Not `npx cap sync ios`: that expects Capacitor's own project (ios/App/App)
// and writes absolute-ish paths into packages under node_modules, which would
// have to be on the Mac as well. ios/Packages has all of it in one place.
//
// Without the official values (scripts/official.ts, docs/source-builds.md) it
// is a source build: an app of its own ID, name and icon, never called Girovo.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { buildMobile } from './build-mobile.mjs';
import { iosEdition } from './ios-edition.mjs';
import { officialOrExit } from './official.ts';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const IOS = path.join(ROOT, 'ios');
const APP = path.join(IOS, 'App');
const OUT = path.join(ROOT, '.next-ios');

const has = (flag) => process.argv.includes(flag);
const NATIVE_ONLY = has('--native-only');
const WEB_ONLY = has('--web-only') || process.platform !== 'darwin';
process.env.GIROVO_TARGET = 'ios';

const OFFICIAL = officialOrExit() !== null;
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;

function run(cmd, args, opts = {}) {
  const result = spawnSync(cmd, args, { stdio: 'inherit', ...opts });
  if (result.status !== 0) {
    console.error(`✗ ${cmd} ${args.join(' ')} failed`);
    process.exit(result.status ?? 1);
  }
}

// ---------------------------------------------------------------------------

async function web() {
  console.log('› next build (iPhone export)');
  fs.rmSync(OUT, { recursive: true, force: true });
  run(process.execPath, [path.join(ROOT, 'node_modules', 'next', 'dist', 'bin', 'next'), 'build'], {
    cwd: ROOT,
    env: { ...process.env, GIROVO_TARGET: 'ios', NODE_ENV: 'production' },
  });
  // As in the Android app: the design preview is a development page, and the
  // phone reads text with its own system (Vision), not with Tesseract.
  for (const stale of ['design-preview', 'design-preview.html', 'design-preview.txt', 'ocr', 'pdf']) {
    fs.rmSync(path.join(OUT, stale), { recursive: true, force: true });
  }

  console.log('› phone runtime');
  await buildMobile({ out: OUT, dev: has('--dev'), platform: 'ios' });

  const target = path.join(APP, 'public');
  fs.rmSync(target, { recursive: true, force: true });
  fs.cpSync(OUT, target, { recursive: true });
  // Next's own notes about the build are no part of the page.
  for (const own of ['cache', 'types', 'trace', 'diagnostics']) fs.rmSync(path.join(target, own), { recursive: true, force: true });
  console.log(`› ios/App/public  ${(sizeOf(target) / 1024 / 1024).toFixed(1)} MB`);
}

const sizeOf = (dir) => fs.readdirSync(dir, { recursive: true, withFileTypes: true })
  .filter((f) => f.isFile())
  .reduce((sum, f) => sum + fs.statSync(path.join(f.parentPath, f.name)).size, 0);

/** Capacitor's configuration, as the app reads it from its bundle. */
async function config() {
  const module = await import(pathToFileURL(path.join(ROOT, 'capacitor.config.js')).href);
  const { android: _android, webDir: _webDir, ...rest } = module['module.exports'];
  const edition = iosEdition(OFFICIAL, VERSION);
  const text = {
    ...rest,
    appId: edition.bundleId,
    appName: edition.name,
    webDir: 'public',
    // The npm plugins the page uses (mobile/); the app's own ones are
    // registered in ios/App/Girovo/BridgeViewController.swift.
    packageClassList: ['AppPlugin', 'SplashScreenPlugin'],
  };
  fs.writeFileSync(path.join(APP, 'capacitor.config.json'), `${JSON.stringify(text, null, 2)}\n`);
  fs.writeFileSync(path.join(APP, 'Edition.xcconfig'), edition.xcconfig);
  console.log(`› ${edition.name} ${VERSION}  ${edition.bundleId}`);
}

/**
 * Capacitor and its two plugins as local Swift packages. A plugin's manifest
 * asks for Capacitor from GitHub; here it takes the copy beside it, so a
 * build needs no network and always has the version npm locked.
 */
function packages() {
  const from = path.join(ROOT, 'node_modules', '@capacitor');
  const to = path.join(IOS, 'Packages');
  fs.rmSync(to, { recursive: true, force: true });
  const copy = (name, parts, as) => {
    for (const part of parts) fs.cpSync(path.join(from, name, part), path.join(to, as, part), { recursive: true });
  };
  copy('ios', ['Package.swift', 'Sources', 'LICENSE'], 'capacitor');
  for (const [name, as] of [['app', 'CapacitorApp'], ['splash-screen', 'CapacitorSplashScreen']]) {
    copy(name, ['Package.swift', path.join('ios', 'Sources'), 'LICENSE'], as);
    const file = path.join(to, as, 'Package.swift');
    const manifest = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
    const local = manifest
      .replace(/\.package\(url: "https:\/\/github\.com\/ionic-team\/capacitor\.git", from: "[^"]+"\)/, '.package(path: "../capacitor")')
      // Its tests stay in npm's copy.
      .replace(/,\n\s*\.testTarget\([\s\S]*?path: "[^"]+"\)/, '');
    if (!local.includes('.package(path: "../capacitor")') || local.includes('testTarget')) {
      console.error(`✗ @capacitor/${name}: its Package.swift is not as expected (scripts/build-ios.mjs packages)`);
      process.exit(1);
    }
    fs.writeFileSync(file, local);
  }
  console.log('› ios/Packages');
}

// ---------------------------------------------------------------------------

if (!NATIVE_ONLY) await web();
else if (!fs.existsSync(path.join(APP, 'public', 'mobile-runtime.js'))) {
  console.error('✗ ios/App/public is missing — run without --native-only once');
  process.exit(1);
}
await config();
packages();

if (WEB_ONLY) {
  if (process.platform !== 'darwin' && !has('--web-only')) console.log('  The app itself is built on a Mac: ios/remote.sh, or Xcode (ios/README.md).');
  process.exit(0);
}
run('bash', [path.join(IOS, 'build.sh'), has('--release') ? 'Release' : 'Debug'], { cwd: IOS });
