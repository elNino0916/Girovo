import assert from 'node:assert/strict';
import test from 'node:test';
import { TERMS_VERSION, readTermsVersion, requiredTerms, termsState } from './terms-version.ts';

const now = Date.parse('2027-03-10T12:00:00Z');

test('only a real date that is not ahead of today is a version', () => {
  assert.equal(readTermsVersion('2027-03-01', now), '2027-03-01');
  assert.equal(readTermsVersion('2027-03-11', now), '2027-03-11');
  for (const bad of ['2027-03-12', '9999-12-31', '2027-13-01', '1.3.2027', '', null, 20270301, { version: '2027-03-01' }]) {
    assert.equal(readTermsVersion(bad, now), null, String(bad));
  }
});

test('the newer of the build and girovo.de counts', () => {
  assert.equal(requiredTerms(null, now), TERMS_VERSION);
  assert.equal(requiredTerms('2026-01-01', now), TERMS_VERSION);
  assert.equal(requiredTerms('9999-12-31', now), TERMS_VERSION);
  assert.equal(requiredTerms('2027-03-01', now), '2027-03-01');
});

test('a first start, an agreement that still counts, and one that a change overtook', () => {
  assert.equal(termsState(null, null, now), 'new');
  assert.equal(termsState(TERMS_VERSION, null, now), 'agreed');
  assert.equal(termsState('2026-11-10', null, now), 'changed');
  assert.equal(termsState(TERMS_VERSION, '2027-03-01', now), 'changed');
  assert.equal(termsState('2027-03-01', '2027-03-01', now), 'agreed');
  // An older build of the same copy: agreed to more than it knows.
  assert.equal(termsState('2027-03-01', null, now), 'agreed');
});
