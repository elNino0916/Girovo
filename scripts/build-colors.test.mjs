import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { css, schemes } from './build-colors.mjs';

test('app/colors.css is what scripts/build-colors.mjs writes', async () => {
  const file = fs.readFileSync(new URL('../app/colors.css', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  assert.equal(file, css(await schemes()), 'run node scripts/build-colors.mjs');
});
