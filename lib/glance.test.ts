import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GLANCE_NEXT_MAX, GLANCE_TEXT_MAX, carPinProblem, glanceDay, glanceOf, glanceText } from './glance.ts';
import { setActiveLocale } from './i18n/index.ts';
import type { WatchedNext } from './payment-alerts.ts';

const plain = (s: string) => s.replace(/\u00a0/g, ' ');
const booking = (over: Partial<WatchedNext> = {}): WatchedNext =>
  ({ id: 'a', key: 'a', on: '2027-01-03', name: 'Netflix', cents: -1299, currency: 'EUR', ...over });
const total = { cents: 123456, at: new Date(2026, 11, 29, 14, 5).getTime() };

test('a snapshot as Siri, the watch and the car show it', () => {
  setActiveLocale('de');
  const g = glanceOf(total, [booking(), booking({ on: '2026-12-30', name: 'Strom', cents: -8000, about: true })]);
  assert.equal(g.title, 'Gesamtsaldo');
  assert.equal(plain(g.amount), '1.234,56 €');
  assert.match(g.stamp, /^Stand 29\. Dez\., 14:05 Uhr$/);
  assert.equal(g.nextTitle, 'Als Nächstes');
  assert.deepEqual(g.next.map((n) => ({ ...n, amount: plain(n.amount) })), [
    { name: 'Strom', amount: 'etwa −80,00 €', day: '30. Dez.', on: '2026-12-30' },
    { name: 'Netflix', amount: '−12,99 €', day: '3. Jan.', on: '2027-01-03' },
  ]);
});

test('no more bookings and no longer texts than the iPhone keeps', () => {
  setActiveLocale('de');
  const many = Array.from({ length: 9 }, (_, i) => booking({ id: `${i}`, on: `2027-01-0${9 - i}`, name: '😀'.repeat(200) }));
  const g = glanceOf(total, many);
  assert.equal(g.next.length, GLANCE_NEXT_MAX);
  assert.equal(g.next[0].day, '1. Jan.');
  assert.equal([...g.next[0].name].length, GLANCE_TEXT_MAX);
  assert.ok(g.next[0].name.endsWith('😀…'));
  assert.equal(glanceText('  zwei   Wörter '), 'zwei Wörter');
});

test('the day as a date, in both languages: it may be read out days later', () => {
  setActiveLocale('en');
  assert.equal(glanceDay('2027-01-03'), '3 Jan');
  setActiveLocale('de');
  assert.equal(glanceDay('2026-12-30'), '30. Dez.');
});

test('a PIN for the car: four digits from 1 to 8, typed twice', () => {
  assert.equal(carPinProblem('1288', '1288'), null);
  for (const bad of ['', '123', '12345', '1290', '1239', '12a4', ' 1234', '1234\n', '١٢٣٤']) assert.equal(carPinProblem(bad, bad), 'digits', bad);
  assert.equal(carPinProblem('1234', '1243'), 'mismatch');
  assert.equal(carPinProblem('1290', '1243'), 'digits');
});
