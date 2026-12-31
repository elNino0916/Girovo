import { test } from 'node:test';
import assert from 'node:assert/strict';
import { copyrightYears } from './copyright.ts';

test('the first year alone, then a range up to the year of the build', () => {
  assert.equal(copyrightYears(2026), '2026');
  assert.equal(copyrightYears('2027'), '2026 - 2027');
  assert.equal(copyrightYears(2031), '2026 - 2031');
  // No year, an earlier one or nonsense: the first year.
  for (const bad of [undefined, '', 'x', 2025, 2027.5, 99999]) assert.equal(copyrightYears(bad), '2026');
});
