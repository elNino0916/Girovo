// What the modules that draw a screen of Girovo's are handed, and how their asks are read.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { RecurringModel } from '../components/insights/recurring-model';
import type { SerializedAccount, SerializedTransaction } from './fints-types';
import type { Forecast } from './forecast.ts';
import { AskRefused, BookingNames } from './module-data.ts';
import {
  candidateNamed, contractNamed, forecastDays, hostBudgetForm, hostBudgets, hostCandidates, hostContractList, hostForecast, readAdd, readBudgetsSet,
  readCategoryAsk, readLayerAsk, readLetterAsk, readLetterWay, readMonthAsk, readRemind, readRename, readStorageKey, readStorageValue,
} from './module-screens.ts';
import type { RecurringSeries } from './recurring.ts';

const refused = (run: () => unknown, code: string) => assert.throws(run, (err) => err instanceof AskRefused && err.code === code);
const icon = (id: string) => `glyph_${id}`;

const forecast: Forecast = {
  today: '2026-12-28', until: '2026-12-31', start: 100, usualPerDay: -10, usualMonths: 3,
  events: [
    { date: '2026-12-28', amount: -5, kind: 'pending', name: '', approximate: false },
    { date: '2026-12-29', amount: -60, kind: 'series', name: 'Miete', approximate: false },
    { date: '2026-12-30', amount: 2000, kind: 'order', name: 'ARBEITGEBER GMBH', approximate: true },
  ],
  end: 2005, low: { date: '2026-12-29', balance: 25 }, breach: null,
};

test('the forecast goes out as plain figures, day by day', () => {
  assert.deepEqual(forecastDays(forecast), [
    { day: '2026-12-28', balance: 95 },
    { day: '2026-12-29', balance: 25 },
    { day: '2026-12-30', balance: 2015 },
    { day: '2026-12-31', balance: 2005 },
  ]);
  const out = hostForecast({ currency: 'EUR', f: forecast }, { account: 'Giro', none: false });
  assert.equal(out.state, 'ready');
  if (out.state !== 'ready') return;
  assert.deepEqual(out.low, { day: '2026-12-29', balance: 25 });
  assert.deepEqual(out.due.map((e) => [e.day, e.kind, e.approximate]), [['2026-12-29', 'contract', false], ['2026-12-30', 'order', true]]);
  assert.deepEqual(out.basis, { pending: 1, contracts: 1, orders: 1, usualMonths: 3 });
  assert.equal(hostForecast({ currency: 'EUR', f: { ...forecast, usualPerDay: null } }, { account: '', none: false }).state, 'ready');
});

test('no forecast where there is nothing to project', () => {
  assert.deepEqual(hostForecast(null, { account: '', none: false }), { state: 'none', account: '' });
  assert.deepEqual(hostForecast('stale', { account: 'Giro', none: false }), { state: 'stale', account: 'Giro' });
  // A card or a Depot: none, whatever was worked out.
  assert.equal(hostForecast({ currency: 'EUR', f: forecast }, { account: '', none: true }).state, 'none');
});

test('the budgets against a month, and the form', () => {
  const month = { month: '2026-11', from: '2026-11-01', to: '2026-11-30' };
  const out = hostBudgets({
    budgets: { groceries: 30000, leisure: 5000 },
    month,
    spending: [{ id: 'groceries', amount: 212.4, count: 9 }, { id: 'leisure', amount: 80, count: 2 }],
    currency: 'EUR', today: '2026-12-30', sessionOnly: false, icon,
  });
  assert.equal(out.coverage, 'full');
  assert.deepEqual(out.month, month);
  const groceries = out.lines.find((l) => l.id === 'groceries')!;
  assert.deepEqual([groceries.budget, groceries.spent, groceries.rest, groceries.state, groceries.icon], [30000, 21240, 8760, 'left', 'glyph_groceries']);
  assert.deepEqual([out.lines.find((l) => l.id === 'leisure')!.state, out.lines.find((l) => l.id === 'leisure')!.rest], ['over', 3000]);
  // The whole range on view: nothing is measured.
  const whole = hostBudgets({ budgets: { groceries: 30000 }, month: null, spending: [], currency: 'EUR', today: '2026-12-30', sessionOnly: true, icon });
  assert.deepEqual([whole.month, whole.coverage, whole.lines[0].state, whole.sessionOnly], [null, null, 'unknown', true]);
  const form = hostBudgetForm({ budgets: { groceries: 30000 }, averages: new Map([['groceries', 25010.4]]), currency: 'EUR', sessionOnly: false, icon });
  const field = form.fields.find((f) => f.id === 'groceries')!;
  assert.deepEqual([field.budget, field.average, form.max], [30000, 25010, 99_999_999]);
  assert.ok(form.fields.every((f) => f.id !== 'salary'), 'income has no budget');
});

test('a module\'s budgets are held to what a budget is', () => {
  assert.deepEqual(readBudgetsSet({ budgets: { groceries: 30000 } }), { groceries: 30000 });
  assert.deepEqual(readBudgetsSet({ budgets: {} }), {});
  refused(() => readBudgetsSet({ budgets: { groceries: 300.5 } }), 'girovo.budgets.bad-input');
  refused(() => readBudgetsSet({ budgets: { groceries: 0 } }), 'girovo.budgets.bad-input');
  refused(() => readBudgetsSet({ budgets: { salary: 100 } }), 'girovo.budgets.bad-input');
  refused(() => readBudgetsSet({ budgets: { __proto__: 100, constructor: 5 } }), 'girovo.budgets.bad-input');
  refused(() => readBudgetsSet({ budgets: [1] }), 'girovo.budgets.bad-input');
  refused(() => readBudgetsSet(null), 'girovo.budgets.bad-input');
  assert.equal(readCategoryAsk({ category: 'groceries' }), 'groceries');
  refused(() => readCategoryAsk({ category: 'salary' }), 'girovo.budgets.bad-input');
  assert.equal(readMonthAsk({ month: '2026-11' }), '2026-11');
  refused(() => readMonthAsk({ month: '2026-13' }), 'girovo.budgets.bad-input');
});

const tx = (day: string, amount: number, name: string, extra: Partial<SerializedTransaction> = {}): SerializedTransaction => ({
  entryDate: `${day}T00:00:00.000Z`, valueDate: `${day}T00:00:00.000Z`, amount, currency: 'EUR', remoteName: name, purpose: `Zahlung ${name}`, ...extra,
} as SerializedTransaction);

const series = (id: string, over: Partial<RecurringSeries> = {}): RecurringSeries => ({
  id, key: `out|cred:DE98ZZZ09999999999|${id}`, kind: 'expense', name: 'NETFLIX INTERNATIONAL B.V.', iban: 'DE02120300000000202051', creditorId: 'DE98ZZZ09999999999',
  mandateReference: 'M-1', directDebit: true, category: 'media', cadence: 'monthly', cadenceLabel: 'monatlich', intervalDays: 30, amount: -13.99, lastAmount: -13.99,
  previousAmount: -12.99, changed: true, change: 1, priceChange: null, variable: false, monthlyAmount: -13.99, yearlyAmount: -167.88, currency: 'EUR', count: 8,
  firstDate: '2026-05-03', lastDate: '2026-12-03', nextDate: '2027-01-04', overdue: false, ended: false,
  transactions: [tx('2026-12-03', -13.99, 'NETFLIX'), tx('2026-11-03', -12.99, 'NETFLIX')],
  ...over,
} as RecurringSeries);

const account = (n: string): SerializedAccount => ({ accountNumber: n, iban: `DE00${n}` } as SerializedAccount);

function model(over: Partial<RecurringModel> = {}): RecurringModel {
  const netflix = series('rec_a');
  const pay = series('rec_b', { kind: 'income', name: 'ARBEITGEBER GMBH', amount: 2500, monthlyAmount: 2500, yearlyAmount: 30000, directDebit: false, creditorId: null, mandateReference: null, changed: false, change: null });
  const gone = series('rec_c', { ended: true, name: 'FITNESS' });
  return {
    income: [pay], expense: [netflix],
    groups: [{ id: 'media', label: 'Abos & Medien', series: [netflix], monthly: 13.99, yearly: 167.88, currency: 'EUR' }],
    ended: [gone], dismissed: [],
    totals: { monthlyExpense: 13.99, monthlyIncome: 2500, yearlyExpense: 167.88, count: 2, currency: 'EUR' },
    otherCurrency: 0,
    accounts: [
      { account: account('1'), status: 'included', from: '2026-01-01', to: '2026-12-30', span: 240, bookings: 300 },
      { account: account('2'), status: 'missing' },
      { account: account('3'), status: 'unsupported' },
    ],
    basis: { from: '2026-01-01', to: '2026-12-30', accounts: 1, bookings: 300, longestSpan: 240, shortestSpan: 240 },
    unseen: ['yearly'], incomplete: false, accountOf: () => '1', txs: [], loading: false,
    ...over,
  };
}

const listOpts = (m: RecurringModel, names: BookingNames) => ({
  model: m, reminders: { rec_a: { by: '2027-01-10', lead: 14, name: 'Netflix' } }, today: '2026-12-30', names,
  accountLabel: (a: SerializedAccount) => `Konto ${a.accountNumber}`, active: '1', categoryOf: () => ({ id: 'media' as const }), icon,
  unseen: 'Jährliche', noName: 'Unbekannt', sessionOnly: false, applied: { from: '2026-10-01', to: '2026-12-30' }, year: { from: '2025-12-30', to: '2026-12-30' },
});

test('the contracts go out under names of the session, with nothing of the payee\'s account', () => {
  const names = new BookingNames('s');
  const m = model();
  const out = hostContractList(listOpts(m, names));
  const row = out.groups[0].rows[0];
  assert.match(row.id, /^bs-\d+$/);
  assert.equal(names.keyOf(row.id), 'rec_a');
  const text = JSON.stringify(out);
  assert.ok(!text.includes('DE02120300000000202051'), 'no IBAN of the payee');
  assert.ok(!text.includes('rec_a') && !text.includes('out|cred'), 'no id or key of Girovo\'s own');
  assert.deepEqual([row.name, row.initials, row.rhythm, row.amount, row.perYear, row.due], ['Netflix International B.V.', 'NI', 'monatlich', -13.99, 167.88, 'expected']);
  assert.deepEqual(row.rose, { by: 1, before: 12.99 });
  assert.deepEqual(row.reminder, { by: '2027-01-10', lead: 14, near: true });
  assert.deepEqual([row.creditorId, row.mandate, row.directDebit], ['DE98ZZZ09999999999', 'M-1', true]);
  assert.equal(row.bookings.length, 2);
  assert.equal(row.account, '', 'one account is in: no account named');
  assert.equal(out.income[0].reminder, null, 'income has no reminder');
  assert.equal(out.ended[0].due, 'ended');
  assert.deepEqual(out.totals, { perMonthIncome: 2500, perMonthExpense: 13.99, perYearExpense: 167.88 });
  assert.deepEqual(out.basis && [out.basis.short, out.basis.shortestDays], [true, 240]);
  assert.equal(out.unseen, 'Jährliche');
  const [first, second, third] = out.accounts;
  assert.deepEqual([first.status, first.active, first.days, first.thin, first.short], ['included', true, 240, true, true]);
  assert.deepEqual([second.status, second.load, second.loadYear], ['missing', { from: '2026-10-01', to: '2026-12-30' }, { from: '2025-12-30', to: '2026-12-30' }]);
  assert.deepEqual([third.load, third.loadYear], [null, null]);
});

test('while loading there is nothing to show, and a late booking says so', () => {
  const names = new BookingNames('s');
  const loading = hostContractList(listOpts(model({ loading: true }), names));
  assert.deepEqual([loading.loading, loading.basis, loading.groups.length, loading.income.length], [true, null, 0, 0]);
  const late = model();
  late.expense[0].nextDate = '2026-12-29';
  assert.equal(hostContractList(listOpts(late, names)).groups[0].rows[0].due, 'missing');
  late.expense[0].overdue = true;
  assert.equal(hostContractList(listOpts(late, names)).groups[0].rows[0].due, 'overdue');
});

test('a contract a module names is one it was told of', () => {
  const names = new BookingNames('s');
  const m = model();
  const out = hostContractList(listOpts(m, names));
  assert.equal(contractNamed({ id: out.groups[0].rows[0].id }, names, m).id, 'rec_a');
  assert.equal(contractNamed({ id: out.ended[0].id }, names, m).id, 'rec_c');
  refused(() => contractNamed({ id: 'rec_a' }, names, m), 'girovo.contracts.unknown');
  refused(() => contractNamed({ id: 'bs-999' }, names, m), 'girovo.contracts.unknown');
  refused(() => contractNamed({}, names, m), 'girovo.contracts.bad-input');
  // A name from another session means nothing.
  refused(() => contractNamed({ id: out.groups[0].rows[0].id }, new BookingNames('t'), m), 'girovo.contracts.unknown');
});

test('what a module writes about a contract is read as someone else\'s words', () => {
  assert.equal(readRename({ name: '  Bahn\u202e Card \n' }), 'Bahn Card');
  assert.equal(readRename({ name: 'x'.repeat(200) }).length, 70);
  refused(() => readRename({ name: 7 }), 'girovo.contracts.bad-input');
  assert.equal(readRemind({ reminder: null }, '2026-12-30'), null);
  assert.deepEqual(readRemind({ reminder: { by: '2027-01-10', lead: 14, name: 'x' } }, '2026-12-30'), { by: '2027-01-10', lead: 14 });
  refused(() => readRemind({ reminder: { by: '2027-01-10', lead: 10 } }, '2026-12-30'), 'girovo.contracts.bad-input');
  refused(() => readRemind({ reminder: { by: '2027-02-31', lead: 7 } }, '2026-12-30'), 'girovo.contracts.bad-input');
  refused(() => readRemind({ reminder: { by: '2026-12-29', lead: 7 } }, '2026-12-30'), 'girovo.contracts.past');
  refused(() => readRemind({}, '2026-12-30'), 'girovo.contracts.bad-input');
  assert.deepEqual(readLetterAsk({ id: 'x', customerNumber: ' 4711 ', end: '2027-03-31' }), { customerNumber: '4711', end: '2027-03-31' });
  assert.deepEqual(readLetterAsk({ id: 'x' }), { customerNumber: '', end: '' });
  refused(() => readLetterAsk({ id: 'x', end: 'soon' }), 'girovo.contracts.bad-input');
  assert.equal(readLetterWay({ way: 'copy' }), 'copy');
  refused(() => readLetterWay({ way: 'fax' }), 'girovo.contracts.bad-input');
  assert.deepEqual(readAdd({ booking: 'b', name: ' Versicherung ', rhythm: 'yearly' }), { name: 'Versicherung', rhythm: 'yearly' });
  refused(() => readAdd({ booking: 'b', name: 'x', rhythm: 'daily' }), 'girovo.contracts.bad-input');
});

test('the bookings a contract can be made from, and the one a module picks', () => {
  const names = new BookingNames('s');
  const rent = tx('2026-12-01', -900, 'HAUSVERWALTUNG');
  const twin = tx('2026-12-01', -900, 'HAUSVERWALTUNG');
  const shop = tx('2026-12-20', -42.5, 'BUCHLADEN');
  const zero = tx('2026-12-21', 0, 'NULL');
  const taken = tx('2026-12-22', -13.99, 'NETFLIX');
  const txs = [rent, twin, shop, zero, taken];
  const opts = { txs, inContract: new Set([taken]), names, search: (t: SerializedTransaction) => t.remoteName ?? '', nameOf: (t: SerializedTransaction) => t.remoteName ?? '', noName: 'Unbekannt' };
  const all = hostCandidates({ ...opts, query: '' });
  assert.deepEqual(all.map((c) => [c.day, c.name, c.amount]), [['2026-12-20', 'BUCHLADEN', -42.5], ['2026-12-01', 'HAUSVERWALTUNG', -900], ['2026-12-01', 'HAUSVERWALTUNG', -900]]);
  assert.equal(new Set(all.map((c) => c.id)).size, 3, 'two bookings the bank reports alike have names of their own');
  assert.deepEqual(hostCandidates({ ...opts, query: '42,50' }).map((c) => c.name), ['BUCHLADEN']);
  assert.deepEqual(hostCandidates({ ...opts, query: 'haus' }).length, 2);
  assert.equal(candidateNamed({ booking: all[0].id }, names, txs), shop);
  assert.equal(candidateNamed({ booking: all[2].id }, names, txs), twin);
  refused(() => candidateNamed({ booking: 'bs-77' }, names, txs), 'girovo.contracts.unknown');
  refused(() => candidateNamed({}, names, txs), 'girovo.contracts.bad-input');
  // The bookings changed meanwhile: the one named is gone.
  refused(() => candidateNamed({ booking: all[0].id }, names, [rent]), 'girovo.contracts.unknown');
});

test('a module\'s notes have plain keys and a size, its layer a title', () => {
  assert.equal(readStorageKey({ key: 'open' }), 'open');
  refused(() => readStorageKey({ key: 'a/b' }), 'girovo.storage.bad-input');
  refused(() => readStorageKey({ key: '' }), 'girovo.storage.bad-input');
  assert.equal(readStorageValue({ value: null }), null);
  assert.equal(readStorageValue({ value: '{}' }), '{}');
  refused(() => readStorageValue({ value: 7 }), 'girovo.storage.bad-input');
  refused(() => readStorageValue({ value: 'x'.repeat(16_001) }), 'girovo.storage.too-large');
  assert.deepEqual(readLayerAsk({ title: ' Budgets\n', description: 'x', size: 'md' }), { title: 'Budgets', description: 'x', size: 'md' });
  assert.deepEqual(readLayerAsk({ title: 'T', size: 'xl' }), { title: 'T', description: '', size: 'sm' });
  refused(() => readLayerAsk({ title: '  ' }), 'girovo.page.bad-input');
});
