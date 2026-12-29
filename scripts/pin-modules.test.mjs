// The installer's released packages: what modules/bundled.json may say, which
// pins a build takes, and that a package is held to its pin before anything
// reads it (scripts/build-modules.mjs, scripts/pin-modules.mjs).

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { PACKAGE_BASE, fetchPinned, pinsFor, readBundled } from './build-modules.mjs';
import { pinsFrom } from './pin-modules.mjs';

const sha256 = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');
const temp = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'girovo-pins-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};

const PACKAGE = Buffer.from('a package, as far as this test goes');
const pin = (over = {}) => ({
  id: 'girovo-import-export',
  version: '1.0.0',
  url: `${PACKAGE_BASE}girovo-import-export-1.0.0/girovo-import-export-1.0.0.gvm`,
  size: PACKAGE.length,
  sha256: sha256(PACKAGE),
  manifestSha256: 'ab'.repeat(32),
  ...over,
});
const bundledFile = (t, channels, bring = ['girovo-import-export']) => {
  const file = path.join(temp(t), 'bundled.json');
  fs.writeFileSync(file, JSON.stringify({ bring, channels }));
  return file;
};
const answers = (bytes, status = 200) => async () => ({ ok: status === 200, status, arrayBuffer: async () => bytes });

test('the repository\'s own bundled.json reads', () => {
  const bundled = readBundled();
  assert.ok(bundled.bring.includes('girovo-bankdata-de'));
});

test('a pin names a released package of the modules\' repository and nothing else', (t) => {
  assert.deepEqual(readBundled(bundledFile(t, { next: { serial: 3, modules: [pin()] } })).channels.next.modules, [pin()]);
  for (const over of [
    { url: 'https://example.org/girovo-import-export-1.0.0.gvm' },
    { url: `${PACKAGE_BASE}girovo-import-export-1.0.0/other.gvm` },
    { url: `${PACKAGE_BASE}girovo-import-export-1.0.0/girovo-import-export-1.0.0.gvm?x=1` },
    { id: 'girovo-other' },
    { size: 0 },
    { size: 65 * 1024 * 1024 },
    { sha256: 'xyz' },
    { manifestSha256: undefined },
  ]) {
    assert.throws(() => readBundled(bundledFile(t, { next: { serial: 3, modules: [pin(over)] } })), /bundled\.json/, JSON.stringify(over));
  }
  assert.throws(() => readBundled(bundledFile(t, { next: { serial: 0, modules: [] } })), /bundled\.json/);
  assert.throws(() => readBundled(bundledFile(t, { next: { serial: 3, modules: [pin(), pin()] } })), /twice/);
});

test('a build brings its own channel\'s packages; one from source any channel\'s', (t) => {
  const bundled = readBundled(bundledFile(t, { next: { serial: 3, modules: [pin()] } }));
  assert.equal(pinsFor('8.0.0-next.202612292159.g84d7798', true, bundled).serial, 3);
  assert.equal(pinsFor('8.0.0-nightly.202612292159.g84d7798', true, bundled), null);
  assert.equal(pinsFor('8.0.0', true, bundled), null);
  assert.equal(pinsFor('8.0.0', false, bundled).channel, 'next');
  assert.equal(pinsFor('8.0.0', false, { bring: [], channels: {} }), null);
  // A module added to "bring" after the pins were written stops the build; one taken out is left out. The file itself still reads, so the pins can be written anew.
  const more = readBundled(bundledFile(t, { next: { serial: 3, modules: [pin()] } }, ['girovo-import-export', 'girovo-bankdata-de']));
  assert.throws(() => pinsFor('8.0.0-next.202612292159.g84d7798', true, more), /pin-modules/);
  const fewer = readBundled(bundledFile(t, { next: { serial: 3, modules: [pin()] } }, []));
  assert.deepEqual(pinsFor('8.0.0-next.202612292159.g84d7798', true, fewer).modules, []);
});

test('a fetched package is held to its pin and kept for the next build', async (t) => {
  const cache = temp(t);
  const pins = { modules: [pin()] };
  const quiet = () => {};
  await assert.rejects(fetchPinned(pins, { cache, fetch: answers(Buffer.from('another package')), log: quiet }), /not the package that was pinned/);
  await assert.rejects(fetchPinned(pins, { cache, fetch: answers(PACKAGE, 404), log: quiet }), /404/);
  await assert.rejects(fetchPinned(pins, { cache, fetch: async () => { throw new Error('no network'); }, log: quiet }), (err) => err.offline === true);
  assert.deepEqual(fs.readdirSync(cache), [], 'nothing that failed is kept');

  let asked = 0;
  const counted = async (url) => {
    asked += 1;
    assert.equal(url, pin().url);
    return answers(PACKAGE)();
  };
  const [first] = await fetchPinned(pins, { cache, fetch: counted, log: quiet });
  assert.deepEqual(fs.readFileSync(first.path), PACKAGE);
  await fetchPinned(pins, { cache, fetch: counted, log: quiet });
  assert.equal(asked, 1, 'the second build asks nobody');

  // A kept file that is no longer the package is fetched again.
  fs.writeFileSync(first.path, 'spoilt');
  await fetchPinned(pins, { cache, fetch: counted, log: quiet });
  assert.equal(asked, 2);
  assert.deepEqual(fs.readFileSync(first.path), PACKAGE);
});

test('pins are taken from the list for the modules the installer brings', () => {
  const entry = { id: 'girovo-import-export', version: '1.0.0', manifestSha256: 'ab'.repeat(32), package: { url: pin().url, size: PACKAGE.length, sha256: sha256(PACKAGE) } };
  assert.deepEqual(pinsFrom({ modules: [entry] }, ['girovo-import-export']), [pin()]);
  assert.throws(() => pinsFrom({ modules: [entry] }, ['girovo-bankdata-de']), /has no girovo-bankdata-de/);
  assert.throws(() => pinsFrom({ modules: [{ ...entry, package: { ...entry.package, url: 'https://example.org/a.gvm' } }] }, ['girovo-import-export']), /outside/);
});
