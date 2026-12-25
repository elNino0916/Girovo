// Runs against the real banks-data.json (read from the working directory, as
// `npm test` runs from the project root).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { POPULAR_BANKS, lookupBlz, searchBanks } from './banks.ts';
import { COMPACT_LOGO, DARK_INVERT, ON_DARK } from './brands.ts';
import { CONNECT_PROVIDERS } from './fints-connect.ts';

const blzs = (q: string) => searchBanks(q).map((b) => b.blz);

test('the DKB tile picks Deutsche Kreditbank Berlin itself', () => {
  const dkb = POPULAR_BANKS.find((p) => p.key === 'dkb');
  assert.ok(dkb, 'DKB is a quick pick');
  assert.equal(dkb.blz, '12030000');
  assert.equal(dkb.search, undefined);
  assert.equal(dkb.fullName, 'Deutsche Kreditbank Berlin');
});

test('"DKB" finds DKB, not the Sparkasse whose BIC ends in DKB', () => {
  assert.deepEqual(blzs('DKB'), ['12030000']);
  assert.deepEqual(blzs('dkb berlin'), ['12030000']);
  // BYLADEM1DKB belongs to the Kreis- und Stadtsparkasse Dinkelsbühl.
  assert.ok(!blzs('DKB').includes('76551020'));
});

test('the short names people use find their bank first', () => {
  const olb = searchBanks('OLB');
  assert.ok(olb.length >= 1);
  assert.ok(olb.slice(0, 3).every((b) => b.brand === 'oldenburgische'), 'OLB rows lead');
  // GENODEM1OLB is a Volksbank's BIC, not a reason to show it for "OLB".
  assert.ok(!olb.some((b) => b.bic === 'GENODEM1OLB'));
  assert.equal(searchBanks('apoBank')[0]?.blz, '30060601');
  const hvb = searchBanks('HVB');
  assert.ok(hvb.length > 0 && hvb.every((b) => b.brand === 'hypovereinsbank'));
  // The institute's own name already carries ING-DiBa.
  assert.equal(searchBanks('ING-DiBa')[0]?.blz, '50010517');
});

test('a BIC is matched from its start only', () => {
  assert.equal(searchBanks('BYLADEM1DKB')[0]?.blz, '76551020');
  assert.ok(searchBanks('COBADEHD').every((b) => b.bic.startsWith('COBADEHD')));
  // BIC hits first, then names: "Deut" starts Deutsche Bank's BIC and names alike.
  assert.ok(searchBanks('Deut').length > 0);
});

test('a BLZ is found with the spaces the app prints it with', () => {
  assert.deepEqual(blzs('370 400 44'), ['37040044']);
  assert.equal(blzs('37040044')[0], '37040044');
  assert.ok(blzs('370').every((b) => b.startsWith('370')));
  // Too short or too long for a BLZ: nothing, rather than a name search.
  assert.deepEqual(blzs('37'), []);
  assert.deepEqual(blzs('370400440'), []);
});

test('an IBAN is never searched on the server — the browser sends its BLZ', () => {
  assert.deepEqual(searchBanks('DE89 3704 0044 0532 0130 00'), []);
});

test('rows of one name keep the order of their BLZ', () => {
  const rows = searchBanks('comdirect');
  assert.ok(rows.length > 1 && rows.every((b) => b.name === rows[0].name));
  const order = rows.map((b) => b.blz);
  assert.deepEqual(order, [...order].sort());
});

test('banks without FinTS are simply not in the list', () => {
  for (const q of ['Trade Republic', 'bunq']) assert.deepEqual(searchBanks(q), [], q);
});

test('lookupBlz answers for a listed BLZ and nothing else', () => {
  assert.equal(lookupBlz('12030000')?.brand, 'dkb');
  assert.equal(lookupBlz(' 12030000 ')?.blz, '12030000');
  assert.equal(lookupBlz('00000000'), null);
  assert.equal(lookupBlz(undefined), null);
});

const GERMAN_GROUPS = ['sparkasse', 'vrbank', 'hypovereinsbank', 'apobank'];

test('FinTS/Connect: its banks are found by name, town and country, and marked', () => {
  const names = (q: string) => searchBanks(q).filter((b) => b.connect).map((b) => b.name);
  const [paypal] = searchBanks('PayPal');
  assert.deepEqual([paypal.name, paypal.blz, paypal.country, paypal.connect], ['PayPal', '92020000', 'DE', true]);
  assert.deepEqual(names('amex'), ['American Express']);
  assert.equal(searchBanks('N26')[0].name, 'N26 Bank');
  const spaengler = searchBanks('Spängler')[0];
  assert.deepEqual([spaengler.location, spaengler.country], ['Salzburg', 'AT']);
  assert.ok(names('Österreich').length >= 20);
  assert.ok(names('Raiffeisen Linz').includes('Raiffeisenbanken'));
  // No Austrian bank wears a German group's mark.
  for (const q of ['Volksbanken Österreich', 'Raiffeisenbanken', 'UniCredit Bank Austria', 'Ärzte Wien']) {
    assert.ok(searchBanks(q).filter((b) => b.country === 'AT').every((b) => !GERMAN_GROUPS.includes(b.brand)), q);
  }
});

test('quick picks: eight or more for each country and eight online banks, the latter and all Austrian ones through FinTS/Connect', () => {
  const at = POPULAR_BANKS.filter((b) => b.country === 'AT');
  assert.equal(at.length, 8);
  assert.ok(at.every((b) => b.connect && b.blz === '92020000' && b.fullName));
  const online = POPULAR_BANKS.filter((b) => b.online);
  assert.equal(online.length, 8);
  assert.ok(online.every((b) => b.connect && b.blz === '92020000' && b.fullName));
  assert.ok(POPULAR_BANKS.filter((b) => b.country === 'DE' && !b.online).length >= 8);
  assert.ok(POPULAR_BANKS.every((b) => b.country !== 'DE' || !b.connect === !b.online), 'Germany\'s own picks are free');
  assert.equal(new Set(POPULAR_BANKS.map((b) => b.key)).size, POPULAR_BANKS.length);
});

test('every brand named for a bank has its logo file, and the theme lists name real files', () => {
  const files = new Set(fs.readdirSync('public/logos').map((f) => f.replace(/\.\w+$/, '')));
  for (const p of CONNECT_PROVIDERS) if (p.brand) assert.ok(files.has(p.brand), p.name);
  for (const b of POPULAR_BANKS) assert.ok(files.has(b.brand), b.key);
  for (const b of [...DARK_INVERT, ...ON_DARK, ...COMPACT_LOGO]) assert.ok(files.has(b), b);
});

test('FinTS/Connect comes after equally good matches Girovo reaches directly', () => {
  for (const q of ['Volksbank', 'Sparkasse', 'ING', 'Bank']) {
    const hits = searchBanks(q);
    assert.ok(!hits[0].connect, q);
  }
  // Reached directly and free: not offered through the paid service.
  assert.ok(searchBanks('DKB').every((b) => !b.connect));
  assert.ok(searchBanks('Commerzbank').every((b) => !b.connect));
});

test('FinTS/Connect: one BLZ, looked up as the service itself', () => {
  const c = lookupBlz('92020000');
  assert.deepEqual([c?.name, c?.url, c?.connect], ['FinTS/Connect', 'https://banksapi.io/fints', true]);
  assert.deepEqual(searchBanks('920 200 00').map((b) => b.name), ['FinTS/Connect']);
  // Every other bank is a German one of the list.
  assert.equal(lookupBlz('12030000')?.country, 'DE');
  assert.equal(lookupBlz('12030000')?.connect, undefined);
});
