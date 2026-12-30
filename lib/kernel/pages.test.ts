// The user's press on a module's page, and what stands on it.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { layerOf, pageOf, pagePressed, pressedPage, registerLayer, registerPage, takePress, whenPageCloses } from './pages.ts';

const page = (slot = 'page.analysis') => ({ slot, draw: async () => true, close: () => {}, call: async () => null });

test('one press stands for one thing, for a while, on the page that is open', () => {
  // No page, no press.
  pagePressed('m', 1000);
  assert.equal(takePress('m', 1000), false);
  const down = registerPage('m', page());
  assert.equal(takePress('m', 1000), false, 'nothing pressed yet');
  pagePressed('m', 1000);
  assert.equal(takePress('other', 1000), false, 'another module\'s page');
  assert.equal(takePress('m', 2000), true);
  assert.equal(takePress('m', 2000), false, 'taken once');
  pagePressed('m', 1000);
  assert.equal(takePress('m', 62_000), false, 'too long ago');
  // A page that closed takes its press with it, also for the one opened next.
  pagePressed('m', 1000);
  down();
  assert.equal(pageOf('m'), null);
  const again = registerPage('m', page());
  assert.equal(takePress('m', 1000), false);
  again();
});

test('what waits on a page hears when it closes, once', () => {
  let told = 0;
  whenPageCloses('gone', () => (told += 1));
  assert.equal(told, 1, 'none open: told at once');
  const first = page();
  const down = registerPage('m', first);
  const quit = whenPageCloses('m', () => (told += 1));
  whenPageCloses('m', () => (told += 10));
  quit();
  // A newer page of the same module takes its place: taking the old one down leaves the new one up.
  const second = page();
  const downSecond = registerPage('m', second);
  down();
  assert.equal(pageOf('m'), second);
  assert.equal(told, 11, 'the first page\'s listener that stayed was told');
  downSecond();
  assert.equal(told, 11);
});

test('a module can have several places up, and its press is on one of them', () => {
  const tile = page('tile.payments');
  const view = page('page.payments');
  const downTile = registerPage('m', tile);
  const downView = registerPage('m', view);
  assert.equal(pageOf('m'), view, 'without a name: the one put up last');
  assert.equal(pageOf('m', 'tile.payments'), tile);
  assert.equal(pageOf('m', 'page.analysis'), null);
  pagePressed('m', 1000, tile);
  assert.equal(pressedPage('m'), tile);
  // The other place closing leaves the press standing.
  downView();
  assert.equal(pageOf('m'), tile);
  assert.equal(takePress('m', 1000), true);
  // The pressed place closing takes the press with it.
  pagePressed('m', 2000, tile);
  downTile();
  assert.equal(pressedPage('m'), null);
  assert.equal(takePress('m', 2000), false);
  // A press on a place that is not up counts for nothing.
  const other = registerPage('m', page());
  pagePressed('m', 3000, tile);
  assert.equal(takePress('m', 3000), false);
  other();
});

test('a layer belongs to a module with a place up, one at a time', () => {
  const layer = { draw: async () => true };
  const none = registerLayer('m', layer);
  assert.equal(layerOf('m'), null, 'no place, no layer');
  none();
  const down = registerPage('m', page());
  const off = registerLayer('m', layer);
  assert.equal(layerOf('m'), layer);
  const newer = { draw: async () => true };
  const offNewer = registerLayer('m', newer);
  off();
  assert.equal(layerOf('m'), newer, 'taking the old one down leaves the new one');
  offNewer();
  assert.equal(layerOf('m'), null);
  down();
});
