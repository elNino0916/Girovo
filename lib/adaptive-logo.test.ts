import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adaptLogo } from './adaptive-logo.ts';

const W = 16;
/** A W × W icon: `ground` all round, `mark` in the middle 8 × 8, `hole` (if any) in its centre 2 × 2. */
function icon(ground: number[], mark: number[], hole?: number[]): Uint8ClampedArray {
  const d = new Uint8ClampedArray(W * W * 4);
  for (let y = 0; y < W; y++) {
    for (let x = 0; x < W; x++) {
      const inMark = x >= 4 && x < 12 && y >= 4 && y < 12;
      const inHole = hole && x >= 7 && x < 9 && y >= 7 && y < 9;
      const c = inHole ? hole : inMark ? mark : ground;
      d.set([c[0], c[1], c[2], 255], (y * W + x) * 4);
    }
  }
  return d;
}
const px = (d: Uint8ClampedArray, x: number, y: number) => Array.from(d.slice((y * W + x) * 4, (y * W + x) * 4 + 4));

test('a white ground stays on the light theme: the tile is white anyway', () => {
  assert.equal(adaptLogo(icon([255, 255, 255], [0, 0, 0]), W, W, 'light').kind, 'keep');
});

test('dark theme: a black mark on white loses its ground, its letters\' counters too, and takes the text colour', () => {
  const r = adaptLogo(icon([255, 255, 255], [0, 0, 0], [255, 255, 255]), W, W, 'dark');
  assert.equal(r.kind, 'own');
  if (r.kind !== 'own') return;
  assert.equal(px(r.data, 0, 0)[3], 0);
  assert.deepEqual(px(r.data, 5, 5), [232, 234, 237, 255]);
  assert.equal(px(r.data, 7, 7)[3], 0);
});

test('a mark in two colours keeps the white inside it: only the ground reached from the edges goes', () => {
  // A yellow mark with a blue centre and a white ring between them (Lidl's way).
  const d = icon([255, 255, 255], [255, 220, 0], [0, 80, 170]);
  for (const [x, y] of [[6, 6], [9, 6], [6, 9], [9, 9]]) d.set([255, 255, 255, 255], (y * W + x) * 4);
  const r = adaptLogo(d, W, W, 'dark');
  assert.equal(r.kind, 'own');
  if (r.kind !== 'own') return;
  assert.equal(px(r.data, 0, 0)[3], 0);
  assert.deepEqual(px(r.data, 6, 6), [255, 255, 255, 255]);
});

test('a red mark on black loses its ground on both themes and keeps its red', () => {
  for (const theme of ['light', 'dark'] as const) {
    const r = adaptLogo(icon([0, 0, 0], [229, 9, 20]), W, W, theme);
    assert.equal(r.kind, 'own');
    if (r.kind !== 'own') continue;
    assert.equal(px(r.data, 0, 0)[3], 0);
    assert.deepEqual(px(r.data, 6, 6), [229, 9, 20, 255]);
  }
});

test('a navy mark on white keeps its white tile on the dark theme: navy would vanish, and recolouring it would lose the brand', () => {
  assert.equal(adaptLogo(icon([255, 255, 255], [0, 40, 120]), W, W, 'dark').kind, 'keep');
});

test('a coloured ground is the brand\'s own tile and stays', () => {
  assert.equal(adaptLogo(icon([30, 215, 96], [0, 0, 0]), W, W, 'dark').kind, 'keep');
  assert.equal(adaptLogo(icon([30, 215, 96], [0, 0, 0]), W, W, 'light').kind, 'keep');
});
