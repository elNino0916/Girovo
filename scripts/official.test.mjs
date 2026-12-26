import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { appConfig, officialRequired, officialValues, parseOfficial } from './official.ts';

const VALUES = { productId: 'TESTID', fallbackProductId: 'OLDID', brandfetchClientId: 'logo', telemetry: { endpoint: 'https://example.test', key: 'k' } };
const JSON_TEXT = JSON.stringify(VALUES);

function folder(files = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'girovo-official-'));
  for (const [name, text] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), text);
  return dir;
}

test('without the values it is a source build', () => {
  assert.equal(officialValues({}, folder(), []), null);
  assert.equal(officialValues({ GIROVO_OFFICIAL_JSON: '  ' }, folder(), []), null, 'an unset secret arrives as an empty text');
});

test('the secret or the file makes it official, and the switch turns that off', () => {
  assert.equal(officialValues({ GIROVO_OFFICIAL_JSON: JSON_TEXT }, folder(), [])?.productId, 'TESTID');
  assert.equal(officialValues({}, folder({ 'official.json': JSON_TEXT }), [])?.productId, 'TESTID');
  assert.equal(officialValues({ GIROVO_SOURCE_BUILD: '1', GIROVO_OFFICIAL_JSON: JSON_TEXT }, folder({ 'official.json': JSON_TEXT }), []), null);
});

test('a release without the values fails', () => {
  assert.throws(() => officialValues({}, folder(), ['--official']), /has to be the official/);
  assert.throws(() => officialValues({ GIROVO_REQUIRE_OFFICIAL: '1' }, folder(), []), /has to be the official/);
  const ci = { GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: 'elNino0916/Girovo' };
  assert.throws(() => officialValues(ci, folder(), []), /has to be the official/);
  assert.throws(() => officialValues({ ...ci, GIROVO_SOURCE_BUILD: '1', GIROVO_OFFICIAL_JSON: JSON_TEXT }, folder(), []), /has to be the official/);
  assert.equal(officialValues({ ...ci, GIROVO_OFFICIAL_JSON: JSON_TEXT }, folder(), [])?.productId, 'TESTID');
});

test("a fork's GitHub runs make source builds", () => {
  const fork = { GITHUB_ACTIONS: 'true', GITHUB_REPOSITORY: 'someone/Girovo' };
  assert.equal(officialRequired(fork, []), false);
  assert.equal(officialValues(fork, folder(), []), null);
});

test('incomplete values fail with their names, never what they hold', () => {
  const half = JSON.stringify({ productId: 'SECRETID', telemetry: { endpoint: 'https://example.test' } });
  assert.throws(() => parseOfficial(half, 'official.json'), (err) => {
    assert.match(err.message, /brandfetchClientId, telemetry\.key/);
    assert.doesNotMatch(err.message, /SECRETID/);
    return true;
  });
  assert.throws(() => parseOfficial('{"productId": "SECRETID"', 'official.json'), (err) => !/SECRETID/.test(err.message));
});

test('the app gets config.json, with the official values over it', () => {
  const dir = folder({ 'config.json': '{"productId":"OWN","debug":true}' });
  assert.deepEqual(appConfig(null, dir), { productId: 'OWN', debug: true });
  assert.equal(appConfig(VALUES, dir).productId, 'TESTID');
  assert.equal(appConfig(VALUES, dir).debug, true);
});

test('the repository carries none of the values', () => {
  const root = path.join(import.meta.dirname, '..');
  const own = JSON.parse(fs.readFileSync(path.join(root, 'config.json'), 'utf8'));
  assert.equal(own.productId, '');
  assert.equal(own.brandfetchClientId, '');
  assert.equal(own.telemetry, undefined);
  assert.equal(own.fallbackProductId, undefined);
  assert.match(fs.readFileSync(path.join(root, '.gitignore'), 'utf8'), /^\/official\.json$/m);
});
