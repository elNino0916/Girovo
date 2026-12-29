// A source build (docs/source-builds.md) must share nothing with Girovo that
// would let one touch the other: the names are spread over Tauri, Rust, NSIS
// and Android, and have to agree there.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { SOURCE_NAME } from '../lib/edition.ts';
import { buildNumber, iosEdition } from './ios-edition.mjs';

const ROOT = path.join(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const json = (rel) => JSON.parse(read(rel));

const source = json('src-tauri/tauri.conf.json');
const official = json('src-tauri/official/tauri.conf.json');

test('the desktop app: two programs, two identities', () => {
  for (const key of ['productName', 'mainBinaryName', 'identifier']) assert.notEqual(source[key], official[key], key);
  assert.equal(source.productName, SOURCE_NAME);
  assert.equal(official.productName, 'Girovo');
  assert.equal(official.identifier, 'de.elnino0916.sooskasse-fints', 'every installed Girovo goes by it');
  assert.notEqual(source.bundle.publisher, official.bundle.publisher);
  assert.doesNotMatch(JSON.stringify(source.bundle), /girovo|MT-Media/i);
});

test('the desktop app: the update and certificate programs come with the official one only', () => {
  assert.deepEqual(source.bundle.externalBin, ['binaries/eigener-build-mcp']);
  assert.equal(source.bundle.fileAssociations, undefined);
  assert.deepEqual(json('src-tauri/official/windows.conf.json').bundle.externalBin, ['binaries/girovo-update', 'binaries/girovo-cert', 'binaries/girovo-mcp']);
  assert.deepEqual(json('src-tauri/official/linux.conf.json').bundle.externalBin, ['binaries/girovo-mcp']);
  assert.ok(!fs.existsSync(path.join(ROOT, 'src-tauri/tauri.windows.conf.json')), 'Tauri would lay it over every build');
});

test('the desktop app: the shell and the installer mean the same names', () => {
  const edition = read('src-tauri/src/edition.rs');
  const run = /RUN_NAME: &str = if OFFICIAL \{ "([^"]+)" \} else \{ "([^"]+)" \}/.exec(edition);
  assert.deepEqual(run.slice(1), [official.identifier, source.identifier]);
  assert.ok(read('src-tauri/windows/installer-hooks.nsh').includes(`GIROVO_RUN_NAME "${official.identifier}"`));
  const hooks = read('src-tauri/windows/installer-hooks-source.nsh');
  assert.ok(hooks.includes(`SOURCE_RUN_NAME "${source.identifier}"`));
  assert.ok(hooks.includes(`RmDir /r "$APPDATA\\${SOURCE_NAME}"`));
  assert.doesNotMatch(hooks.replace(/^;.*$/gm, ''), /Girovo|Sooskasse/);
  assert.ok(read('src-tauri/src/paths.rs').includes(`{ "Girovo" } else { "${SOURCE_NAME}" }`));
  const names = (text) => /API_NAME: &str = if OFFICIAL \{ "([^"]+)" \} else \{ "([^"]+)" \}/.exec(text).slice(1);
  assert.deepEqual(names(read('src-tauri/mcp-helper/src/girovo.rs')), names(edition));
});

test('both icon sets have the same files', () => {
  assert.deepEqual(fs.readdirSync(path.join(ROOT, 'src-tauri/icons-source')).sort(), fs.readdirSync(path.join(ROOT, 'src-tauri/icons')).sort());
});

test('the Android app: an application ID, a name and shortcuts of its own', () => {
  const [, girovo, own] = /applicationId official \? '([^']+)' : '([^']+)'/.exec(read('android/app/build.gradle'));
  assert.equal(girovo, 'de.elnino0916.android.girovo');
  assert.notEqual(own, girovo);
  const res = 'android/app/src/source/res';
  assert.ok(read(`${res}/values/strings.xml`).includes(`<string name="app_name">${SOURCE_NAME}</string>`));
  const targets = [...read(`${res}/xml/shortcuts.xml`).matchAll(/targetPackage="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(targets)], [own]);
  const text = (file) => read(file).replace(/<!--[\s\S]*?-->/g, '');
  const strings = (file) => [...text(file).matchAll(/<string name="([^"]+)">([^<]*)</g)];
  for (const dir of ['values', 'values-en']) {
    const over = new Set(strings(`${res}/${dir}/strings.xml`).map((m) => m[1]));
    const left = strings(`android/app/src/main/res/${dir}/strings.xml`).filter(([, name, value]) => /girovo\b/i.test(value) && !over.has(name));
    assert.deepEqual(left.map((m) => m[1]), [], `${dir}: still called Girovo`);
  }
});

test('the iPhone app: a bundle ID, a name, an icon and an app group of its own', () => {
  const girovo = iosEdition(true, '7.2.0');
  const own = iosEdition(false, '7.2.0');
  assert.equal(girovo.bundleId, 'de.mtmedia.apple.girovo', 'every installed Girovo goes by it');
  assert.equal(girovo.name, 'Girovo');
  assert.notEqual(own.bundleId, girovo.bundleId);
  assert.equal(own.name, SOURCE_NAME);
  const values = (e) => Object.fromEntries([...e.xcconfig.matchAll(/^(\w+) = (.*)$/gm)].map((m) => [m[1], m[2]]));
  for (const key of ['GIROVO_BUNDLE_ID', 'GIROVO_NAME', 'GIROVO_APP_GROUP', 'ASSETCATALOG_COMPILER_APPICON_NAME', 'GIROVO_LAUNCH_SCREEN']) assert.notEqual(values(own)[key], values(girovo)[key], key);
  assert.doesNotMatch(JSON.stringify(Object.values(values(own))), /girovo/i);
  // The texts say the app's name through the project, never by themselves.
  for (const dir of ['App/Girovo', 'App/GirovoWidget']) {
    for (const lang of ['de', 'en']) {
      for (const file of ['Localizable.strings', 'InfoPlist.strings']) {
        const rel = `ios/${dir}/${lang}.lproj/${file}`;
        if (fs.existsSync(path.join(ROOT, rel))) assert.doesNotMatch(read(rel).replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '').replace(/^"[^"]*"\s*=/gm, ''), /girovo/i, rel);
      }
    }
  }
});

test('the iPhone app and its widget are for the iPhone alone, or App Store Connect asks for every iPad orientation', () => {
  const targets = read('ios/project.yml').replace(/\r\n/g, '\n').split(/^targets:\n/m)[1].split(/^  (?=\w+:\n)/m);
  for (const name of ['Girovo', 'GirovoWidget']) {
    assert.match(targets.find((s) => s.startsWith(`${name}:\n`)) ?? '', /^        TARGETED_DEVICE_FAMILY: "1"$/m, name);
  }
});

test('CarPlay stays out of the iPhone app unless GIROVO_CARPLAY=1 asks for it', () => {
  const before = process.env.GIROVO_CARPLAY;
  const line = (value) => {
    if (value === undefined) delete process.env.GIROVO_CARPLAY;
    else process.env.GIROVO_CARPLAY = value;
    return iosEdition(true, '7.2.0').xcconfig.match(/^GIROVO_CARPLAY = (.*)$/m)?.[1];
  };
  try {
    assert.equal(line(undefined), 'NO');
    assert.equal(line(''), 'NO');
    assert.equal(line('0'), 'NO');
    assert.equal(line('1'), 'YES');
  } finally {
    if (before === undefined) delete process.env.GIROVO_CARPLAY;
    else process.env.GIROVO_CARPLAY = before;
  }
  const project = read('ios/project.yml').replace(/\r\n/g, '\n');
  assert.match(project, /^ {8}"CODE_SIGN_ENTITLEMENTS\[sdk=iphone\*\]": \$\(GIROVO_ENTITLEMENTS_\$\(GIROVO_CARPLAY:default=NO\)\)$/m);
  assert.match(project, /^ {8}GIROVO_ENTITLEMENTS_NO: App\/Girovo\/Girovo\.entitlements$/m);
  assert.match(project, /^ {8}"INFOPLIST_FILE\[sdk=iphone\*\]": \$\(GIROVO_INFOPLIST_\$\(GIROVO_CARPLAY:default=NO\)\)$/m);
  assert.match(project, /^ {8}GIROVO_INFOPLIST_NO: App\/Girovo\/Info\.plist$/m);
  // The entitlement is in the one file only such a build signs with, and that has the app group as well.
  assert.doesNotMatch(project, /developer\.carplay/);
  const own = read('ios/App/Girovo/CarPlay.entitlements');
  assert.match(own, /<key>com\.apple\.developer\.carplay-driving-task<\/key>/);
  assert.match(own, /<string>\$\(GIROVO_APP_GROUP\)<\/string>/);
});

test('the iPhone app counts its builds as the Android app does', () => {
  assert.equal(buildNumber('7.2.0'), 70200);
  assert.equal(buildNumber('7.10.3-nightly.4'), 71003);
});

test('every GitHub build step gets the official values', () => {
  for (const file of ['build-development.yml', 'nightly.yml']) {
    const steps = read(`.github/workflows/${file}`).split(/\n {6}- /);
    const builds = steps.filter((s) => /node scripts\/(dist-desktop|build-android)\.mjs/.test(s) && !s.includes('--bundle-only'));
    assert.ok(builds.length >= 2, file);
    for (const step of builds) assert.match(step, /GIROVO_OFFICIAL_JSON: \$\{\{ secrets\.GIROVO_OFFICIAL_JSON \}\}/, `${file}: ${step.split('\n')[0]}`);
    // The signing jobs hold the certificate and none of these values.
    for (const step of steps.filter((s) => s.includes('--bundle-only'))) assert.doesNotMatch(step, /GIROVO_OFFICIAL_JSON/);
  }
});
