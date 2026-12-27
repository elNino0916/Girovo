// The Vorgemerkten among the days of the Umsätze list
// (components/transactions/model.ts withPending). The module imports by the
// app's '@/' paths, so it is bundled first.
import assert from 'node:assert/strict';
import path from 'node:path';
import test from 'node:test';
import { build } from 'esbuild';

const ROOT = path.join(import.meta.dirname, '..');
const { outputFiles } = await build({
  entryPoints: [path.join(ROOT, 'components/transactions/model.ts')],
  bundle: true, write: false, format: 'esm', platform: 'node', alias: { '@': ROOT }, logLevel: 'silent',
});
const { groupByDay, newestFirst, withPending } = await import(
  `data:text/javascript;base64,${Buffer.from(outputFiles[0].contents).toString('base64')}`
);

const day = (offset) => {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const tx = (entry, value, amount, currency = 'EUR') => ({ entryDate: entry, valueDate: value, amount, currency });
const list = (booked, pending) => withPending(groupByDay(newestFirst(booked)), pending);
const shape = (groups) => groups.map((g) => [g.key, g.future, g.txs.length, g.net]);

test('one with a day ahead joins the bookings dated that day, sum included', () => {
  const booked = [tx(day(1), day(1), 40), tx(day(1), day(1), 160), tx(day(-2), day(-2), -10)];
  assert.deepEqual(shape(list(booked, [tx('', day(1), -99)])), [[day(1), true, 3, 101], [day(-2), false, 1, -10]]);
});

test('its Wertstellung ahead counts though it was announced today', () => {
  assert.deepEqual(shape(list([], [tx(day(0), day(2), -5)])), [[day(2), true, 1, -5]]);
  assert.deepEqual(shape(list([], [tx(day(3), day(1), -5)])), [[day(3), true, 1, -5]], 'the later of the two');
});

test('without a day ahead: a section of their own, after the days ahead and before the booked ones', () => {
  const booked = [tx(day(1), day(1), 40), tx(day(0), day(0), -7)];
  const groups = list(booked, [tx(day(0), day(0), -20), tx('', '', -1.1), tx(day(4), day(4), 3)]);
  assert.deepEqual(shape(groups), [[day(4), true, 1, 3], [day(1), true, 1, 40], ['pending', false, 2, -21.1], [day(0), false, 1, -7]]);
  assert.equal(groups[2].pending, true);
});

test('two currencies are never added, and the days given stay as they were', () => {
  const days = groupByDay([tx(day(1), day(1), 40)]);
  assert.equal(withPending(days, [tx('', day(1), -9, 'USD')])[0].net, null);
  assert.deepEqual(shape(days), [[day(1), true, 1, 40]]);
  assert.deepEqual(withPending(days, []), days);
});
