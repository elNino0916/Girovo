// The user's press on a module's page, and what stands on it.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pageOf, pagePressed, registerPage, takePress, whenPageCloses } from './pages.ts';

const page = () => ({ draw: async () => true, close: () => {} });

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
