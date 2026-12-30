// What a module is handed, and how its asks are read.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SerializedTransaction } from './fints-types';
import { txKey } from './categories.ts';
import {
  AskRefused, BookingNames, hostAccounts, hostBookings, hostCategories, hostReceipts, line, readBookingsAsk, readLoadAsk, readNamesAsk, readSaveAsk,
  readSheetAsk, readZipAsk, receiptEntryName,
} from './module-data.ts';

const tx = (over: Partial<SerializedTransaction>): SerializedTransaction => ({
  entryDate: '2025-03-04', valueDate: '2025-03-05', amount: -40, currency: 'EUR', remoteName: 'UNICEF Deutschland', remoteIban: 'DE02 1203 0000 0000 2020 51',
  purpose: 'Spende Maerz', bookingText: 'LASTSCHRIFT', bankReference: 'SECRET-BANK-REF', mandateReference: 'SECRET-MANDATE',
  ...over,
} as unknown as SerializedTransaction);

test('accounts go out with their name, number and the days that are loaded', () => {
  const out = hostAccounts(
    [
      { accountNumber: '1', iban: 'DE89 3704 0044 0532 0130 00', accountType: 'CheckingAccount', canStatements: true },
      { accountNumber: '2', iban: '', accountType: 'SecuritiesAccount', canStatements: true },
    ],
    { 1: { from: '2025-01-01T00:00:00.000Z', to: '2025-12-31' }, 2: null },
    (a) => `Konto ${a.accountNumber}`,
  );
  assert.deepEqual(out, [
    { id: '1', label: 'Konto 1', iban: 'DE89370400440532013000', bookings: true, loaded: { from: '2025-01-01', to: '2025-12-31' } },
    { id: '2', label: 'Konto 2', iban: '2', bookings: false, loaded: null },
  ]);
  // Where the bank names no IBAN the number is the bank's own, never the key Girovo tells two banks' accounts apart by.
  const [joint] = hostAccounts([{ accountNumber: '1234567@50010517', iban: '', accountType: 'CheckingAccount', canStatements: true }], {}, () => 'Konto');
  assert.deepEqual([joint.id, joint.iban], ['1234567@50010517', '1234567']);
});

test('categories go out with a side and the name of their glyph', () => {
  const out = hostCategories((id) => `glyph:${id}`);
  const taxes = out.find((c) => c.id === 'taxes');
  assert.deepEqual(taxes && { ...taxes, label: typeof taxes.label }, { id: 'taxes', label: 'string', direction: 'out', custom: false, neutral: false, icon: 'glyph:taxes' });
  assert.equal(out.find((c) => c.id === 'transfer')?.neutral, true);
  assert.equal(out.find((c) => c.id === 'transfer')?.direction, null);
});

test('bookings of the days asked for, field by field, and nothing of the bank that is not named', () => {
  const a = tx({});
  const b = tx({ entryDate: '2025-07-01', amount: -100, remoteName: 'Praxis' });
  const c = tx({ entryDate: '2024-12-31' });
  const names = new BookingNames('s');
  const out = hostBookings(
    { from: '2025-01-01', to: '2025-12-31' },
    {
      accounts: [{ accountNumber: '1', iban: '', accountType: 'CheckingAccount', canStatements: true }, { accountNumber: '9', iban: '', accountType: 'CheckingAccount', canStatements: true }],
      txByAccount: { 1: [a, b, c], 9: undefined },
      categoryOf: (t) => (t === b
        ? { id: 'health', source: 'user', parts: [{ id: 'health', amount: -70 }, { id: 'insurance', amount: -30 }] }
        : { id: 'donations', source: 'rule' }) as never,
      noteOf: (t) => (t === a ? 'Quittung liegt bei' : undefined),
      names,
    },
  );
  assert.deepEqual(out, [
    {
      key: 'bs-1', account: '1', day: '2025-03-04', valueDay: '2025-03-05', amount: -40, currency: 'EUR', name: 'UNICEF Deutschland',
      purpose: 'Spende Maerz', iban: 'DE02120300000000202051', category: 'donations', note: 'Quittung liegt bei',
    },
    {
      key: 'bs-2', account: '1', day: '2025-07-01', valueDay: '2025-03-05', amount: -100, currency: 'EUR', name: 'Praxis',
      purpose: 'Spende Maerz', iban: 'DE02120300000000202051', category: 'health',
      parts: [{ category: 'health', amount: -70 }, { category: 'insurance', amount: -30 }], note: '',
    },
  ]);
  // Girovo's own key holds the bank's reference: a module gets a name of this session instead.
  assert.ok(txKey(a).includes('SECRET'));
  assert.ok(!JSON.stringify(out).includes('SECRET'));
  assert.ok(names.keyOf('bs-1')?.includes(txKey(a)));
  // A name of another session is none here.
  assert.notEqual(new BookingNames().nameOf('x'), new BookingNames().nameOf('x'));
  assert.equal(names.keyOf(new BookingNames('t').nameOf('x')), undefined);
  // Two bookings the bank reports alike are two bookings, each with a name, the same ones whatever span is asked for.
  const twins = { accounts: [{ accountNumber: '1', iban: '', accountType: 'CheckingAccount', canStatements: true }], txByAccount: { 1: [tx({}), tx({}), b] }, categoryOf: () => ({ id: 'x' }) as never, noteOf: () => undefined, names: new BookingNames('w') };
  const march = hostBookings({ from: '2025-03-01', to: '2025-03-31' }, twins).map((t) => t.key);
  assert.equal(new Set(march).size, 2);
  assert.deepEqual(hostBookings({ from: '2025-01-01', to: '2025-12-31' }, twins).map((t) => t.key).slice(0, 2), march);
  // Only the accounts asked for.
  assert.equal(hostBookings({ from: '2025-01-01', to: '2025-12-31', accounts: ['9'] }, { accounts: [{ accountNumber: '1', iban: '', accountType: 'x', canStatements: true }], txByAccount: { 1: [a] }, categoryOf: () => ({ id: 'x' }) as never, noteOf: () => undefined, names }).length, 0);
});

test('receipts go out by name, for the bookings asked for', () => {
  const a = tx({});
  const b = tx({ entryDate: '2025-07-01' });
  const names = new BookingNames();
  const [{ key: name }] = hostBookings({ from: '2025-03-01', to: '2025-03-31' }, {
    accounts: [{ accountNumber: '1', iban: '', accountType: 'CheckingAccount', canStatements: true }], txByAccount: { 1: [a, b] }, categoryOf: () => ({ id: 'x' }) as never, noteOf: () => undefined, names,
  });
  // A name Girovo never gave out means nothing, and neither does its own key.
  const out = hostReceipts([name, 'no-such-name', txKey(b)], {
    names,
    txByAccount: { 1: [a, b] },
    receiptsOf: (t) => (t === a ? [{ id: 'r1', name: 'Quittung.pdf', secret: 'bytes' } as never] : [{ id: 'r2', name: 'andere.pdf' }]),
  });
  assert.deepEqual(out, [{ id: 'r1', booking: name, name: 'Quittung.pdf' }]);
});

test('an ask that does not fit is refused with a reason, in Girovo\'s own words', () => {
  const refused = (fn: () => unknown, code: string) => assert.throws(fn, (err: unknown) => err instanceof AskRefused && err.code === code && err.retry === 'never');
  refused(() => readBookingsAsk(null), 'girovo.bookings.bad-input');
  refused(() => readBookingsAsk({ from: '2025-13-40', to: '2025-12-31' }), 'girovo.bookings.bad-input');
  refused(() => readBookingsAsk({ from: '2025-12-31', to: '2025-01-01' }), 'girovo.bookings.bad-input');
  assert.deepEqual(readBookingsAsk({ from: '2025-01-01', to: '2025-12-31', accounts: ['1', 7, null] }), { from: '2025-01-01', to: '2025-12-31', accounts: ['1'] });
  refused(() => readNamesAsk({}), 'girovo.receipts.bad-input');
  refused(() => readZipAsk({ name: 'x.zip', texts: [{ name: 'a.csv' }], receipts: [] }), 'girovo.receipts.bad-input');
  assert.deepEqual(readZipAsk({ name: ' Steuer\n2025.zip ', texts: [{ name: 'a.csv', text: 'x;y' }], receipts: [{ id: 'r1', name: 'q.pdf' }] }), {
    name: 'Steuer 2025.zip', texts: [{ name: 'a.csv', text: 'x;y' }], receipts: [{ id: 'r1', name: 'q.pdf' }],
  });
  refused(() => readLoadAsk({ account: '1', from: 'gestern', to: '2025-12-31' }), 'girovo.bank.bad-input');
  refused(() => readSaveAsk({ name: 'x.html', type: 'text/html', text: '<script>' }), 'girovo.files.bad-input');
  assert.deepEqual(readSaveAsk({ name: 'x.csv', type: 'text/csv', text: 'a;b' }), { name: 'x.csv', type: 'text/csv', text: 'a;b' });
  refused(() => readSheetAsk({ title: '', from: '2025-01-01', to: '2025-12-31' }), 'girovo.print.bad-input');
  // A day there is, and the first one first.
  refused(() => readBookingsAsk({ from: '2025-02-31', to: '2025-12-31' }), 'girovo.bookings.bad-input');
  refused(() => readBookingsAsk({ from: '0000-01-01', to: '2025-12-31' }), 'girovo.bookings.bad-input');
  refused(() => readSheetAsk({ title: 'x', from: '2025-12-31', to: '2025-01-01' }), 'girovo.print.bad-input');
  // Too many rows are counted before anything is made of them.
  const rows = new Array(30_000).fill({ day: '2025-01-01', amount: 1 });
  refused(() => readSheetAsk({ title: 'x', from: '2025-01-01', to: '2025-12-31', groups: [{ heading: 'a', rows }, { heading: 'b', rows }] }), 'girovo.print.bad-input');
  refused(() => readZipAsk({ name: 'x.zip', texts: new Array(21).fill({ name: 'a.csv', text: '' }), receipts: [] }), 'girovo.receipts.bad-input');
});

test('a file is of the kind Girovo says, whatever the module calls it', () => {
  // A table is saved as a table.
  assert.equal(readSaveAsk({ name: 'Steuerjahr_2025.exe', type: 'text/csv', text: '' }).name, 'Steuerjahr_2025.csv');
  assert.equal(readSaveAsk({ name: 'Steuerjahr 2025', type: 'text/csv', text: '' }).name, 'Steuerjahr 2025.csv');
  assert.throws(() => readSaveAsk({ name: 'x.txt', type: 'text/plain', text: '' }), AskRefused);
  assert.equal(readZipAsk({ name: 'Belege.cmd', texts: [], receipts: [] }).name, 'Belege.zip');
  // A text inside a ZIP is a table or plain words: nothing a double click would run.
  for (const name of ['start.html', 'run.bat', 'a.csv.lnk', 'plain']) {
    assert.throws(() => readZipAsk({ name: 'x.zip', texts: [{ name, text: '' }], receipts: [] }), AskRefused, name);
  }
  assert.equal(readZipAsk({ name: 'x.zip', texts: [{ name: 'Liste.TXT', text: '' }], receipts: [] }).texts[0].name, 'Liste.TXT');
  // A receipt is named by the module and is of the kind Girovo keeps.
  assert.equal(receiptEntryName('2025-03-04 UNICEF Quittung.pdf', 'Quittung.pdf'), '2025-03-04 UNICEF Quittung.pdf');
  assert.equal(receiptEntryName('Rechnung.exe', 'scan.PDF'), 'Rechnung.pdf');
  assert.equal(receiptEntryName('Rechnung', 'foto.jpg'), 'Rechnung.jpg');
  assert.equal(receiptEntryName('Rechnung.exe', 'ohne-endung'), 'Rechnung');
  // A long name is cut in its stem: the ending stays.
  const long = readZipAsk({ name: 'x.zip', texts: [], receipts: [{ id: 'r', name: `${'a'.repeat(300)}.pdf` }] }).receipts[0].name;
  assert.deepEqual([long.length, long.endsWith('.pdf')], [200, true]);
  // The ending is the last thing in the name also after every cut, here and where the file is saved (180 characters).
  const cut = readSaveAsk({ name: `${'x'.repeat(176)}.cmd${'y'.repeat(30)}`, type: 'text/csv', text: '' }).name;
  assert.deepEqual([cut.length <= 160, cut.endsWith('.csv'), cut.includes('.cmd')], [true, true, false]);
  assert.equal(readSaveAsk({ name: `${'Jahr '.repeat(60)}.csv`, type: 'text/csv', text: '' }).name.endsWith('.csv'), true);
  assert.equal(readZipAsk({ name: `${'x'.repeat(300)}`, texts: [], receipts: [] }).name.length, 160);
  assert.equal(readSaveAsk({ name: '.csv', type: 'text/csv', text: '' }).name, '_.csv');
  // A cut never leaves half a character.
  assert.equal(/[\ud800-\udbff]\.csv$/.test(readSaveAsk({ name: `${'e'.repeat(155)}\u{1F600}\u{1F600}.csv`, type: 'text/csv', text: '' }).name), false);
  // A figure is of a size money has.
  const big = readSheetAsk({ title: 'x', from: '2025-01-01', to: '2025-12-31', groups: [{ heading: 'a', total: 1e308, rows: [{ day: '2025-01-01', amount: Infinity }, { day: '2025-01-01', amount: 1e300 }] }] });
  assert.deepEqual([big.groups[0].total, big.groups[0].rows.map((r) => r.amount)], [0, [0, 0]]);
  // What joins an emoji stays; what turns a text around or stands in it unseen goes.
  assert.equal(line('a\u200Db'), 'a\u200Db');
  // What is read is what was written: no mark that turns a text around or stands in it unseen.
  assert.equal(line('Rechnung\u202Efdp.exe'), 'Rechnungfdp.exe');
  assert.equal(line('a\u200Bb\u2066c\uFEFF'), 'abc');
});

test('a sheet is held to its form: lines of a length, a plain file name, numbers as numbers', () => {
  const sheet = readSheetAsk({
    file: '../../Steuer jahr 2025<script>',
    title: 'Jahresübersicht',
    facts: [{ label: 'Jahr', value: '2025' }, { label: '', value: 'x' }, 'no'],
    from: '2025-01-01',
    to: '2025-12-31',
    lead: 'Umsätze 2025\nnach Kategorien',
    accounts: [{ id: '1', note: 'ganzes Jahr' }, { note: 'no id' }],
    overview: { heading: 'Übersicht', label: 'Kategorie', count: 'Umsätze', rows: [{ label: 'Spenden', count: 2.4, amount: -140.004 }] },
    groups: [{ heading: 'Spenden', totalLabel: 'Summe', total: '-140', rows: [{ day: '2025-03-04', name: 'UNICEF', purpose: 'x'.repeat(900), iban: 'DE02 1203-0000', amount: -40, extra: 'gone' }, { day: 'kein Tag', amount: NaN }] }],
    notes: ['Keine Steuerberatung.', 7, ''],
    end: 'Ende',
    more: 'gone',
  });
  assert.equal(sheet.file, 'Steuer_jahr_2025_script');
  // The names of Girovo's own documents are Girovo's.
  const named = (file: string) => readSheetAsk({ file, title: 'x', from: '2025-01-01', to: '2025-12-31' }).file;
  assert.deepEqual([named('Kontoauszug_2025'), named('account_statement'), named('///'), named('Steuerjahr_2025')], ['Modul_Kontoauszug_2025', 'Modul_account_statement', 'Modul', 'Steuerjahr_2025']);
  assert.deepEqual(sheet.facts, [{ label: 'Jahr', value: '2025' }]);
  assert.equal(sheet.lead, 'Umsätze 2025 nach Kategorien');
  assert.deepEqual(sheet.accounts, [{ id: '1', note: 'ganzes Jahr' }]);
  assert.deepEqual(sheet.overview?.rows, [{ label: 'Spenden', count: 2, amount: -140 }]);
  assert.equal(sheet.groups[0].total, 0);
  assert.deepEqual({ ...sheet.groups[0].rows[0], purpose: sheet.groups[0].rows[0].purpose.length }, { day: '2025-03-04', name: 'UNICEF', purpose: 600, iban: 'DE0212030000', amount: -40, note: '' });
  assert.deepEqual(sheet.groups[0].rows[1], { day: '', name: '', purpose: '', iban: '', amount: 0, note: '' });
  assert.deepEqual(sheet.notes, ['Keine Steuerberatung.']);
  assert.ok(!('more' in sheet));
});
