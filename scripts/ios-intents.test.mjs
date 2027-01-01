// App Store Connect turns a build away (ITMS-90626) for a title or description
// of a Siri action that has "Siri" in it, and it reads the keys, not only the
// texts. Xcode builds and exports such an app without a word.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

const APP = path.join(import.meta.dirname, '..', 'ios', 'App');
const read = (rel) => fs.readFileSync(path.join(APP, rel), 'utf8');

for (const [folder, file, count] of [
  ['Girovo', 'Intents.swift', 5],
  ['Watch', 'BalanceIntent.swift', 1],
]) {
  test(`${folder}: what the actions are called and do, in every language, without the word Siri`, () => {
    const swift = read(`${folder}/${file}`);
    const about = [...swift.matchAll(/IntentDescription\("([^"]+)"\)/g)].map((m) => m[1]);
    const names = [...swift.matchAll(/(?:static let title: LocalizedStringResource =|shortTitle:) "([^"]+)"/g)].map((m) => m[1]);
    assert.equal(about.length, count);
    assert.equal(names.length, count * 2);
    for (const lang of ['de', 'en']) {
      const strings = new Map([...read(`${folder}/${lang}.lproj/Localizable.strings`).matchAll(/^"([^"]+)" = "(.*)";/gm)].map((m) => [m[1], m[2]]));
      for (const key of [...about, ...names]) {
        assert.ok(strings.get(key), `${lang}: ${key}`);
        assert.doesNotMatch(`${key} ${strings.get(key)}`, /siri/i, `${lang}: ${key}`);
      }
      assert.doesNotMatch(read(`${folder}/${lang}.lproj/AppShortcuts.strings`), /siri/i);
    }
  });
}
