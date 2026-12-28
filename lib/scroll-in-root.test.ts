import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scrollTopFor } from './scroll-in-root.ts';

const root = { top: 100, height: 600, scrollTop: 0, scrollHeight: 2000 };

test('a row is centred where the page can, and never past its ends', () => {
  assert.equal(scrollTopFor('center', { top: 900, height: 60 }, root), 530);
  // Near the top or the end the page stops there: nothing is left over for a box above it.
  assert.equal(scrollTopFor('center', { top: 150, height: 60 }, root), 0);
  assert.equal(scrollTopFor('center', { top: 2050, height: 60 }, root), 1400);
});

test('start puts it at the top, less its scroll margin, from wherever the page stands', () => {
  assert.equal(scrollTopFor('start', { top: 400, height: 60 }, { ...root, scrollTop: 250 }), 550);
  assert.equal(scrollTopFor('start', { top: 400, height: 60 }, { ...root, scrollTop: 250 }, 24), 526);
});
