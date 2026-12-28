import assert from 'node:assert/strict';
import test from 'node:test';
import { closesShort } from './closes-short.ts';

const bal = (balance: number, date: string) => ({ balance, currency: 'EUR', date });

test('a quiet account is not cut short: same figure, earlier day', () => {
  assert.equal(closesShort(bal(120.5, '2026-12-20'), bal(120.5, '2026-12-29')), false);
});

test('an earlier day with another figure is cut short', () => {
  assert.equal(closesShort(bal(100, '2026-12-20'), bal(120.5, '2026-12-29')), true);
});

test('nothing known, or the same or a later day, is never cut short', () => {
  assert.equal(closesShort(bal(100, '2026-12-20'), null), false);
  assert.equal(closesShort(bal(100, '2026-12-29'), bal(120.5, '2026-12-29')), false);
  assert.equal(closesShort(bal(100, '2026-12-30'), bal(120.5, '2026-12-29')), false);
});
