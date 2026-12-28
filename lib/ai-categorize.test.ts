import './__fixtures__/tz.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { SerializedTransaction } from './fints-types';
import type { CategoryId } from './categories.ts';
import type { GuessableCategory } from './category-guess.ts';
import { counterpartyKey, txKey } from './categories.ts';
import { categorize } from './categorize.ts';
import { AI_CATEGORY_LIST, AI_CATEGORY_VERSION, aiGroups, aiPrompt, answerKey, applyList, initialPicks, promptPurpose, qualifies, readAnswer } from './ai-categorize.ts';
import { NANO_CATEGORY_LIST, NANO_SYSTEM, nanoBookingText } from './nano-categories.ts';
import { CRED, IBAN, OWN_IBANS, OWN_SAVINGS, camt, mt940 } from './__fixtures__/transactions.ts';

// i18n-data-start (bookings as banks write them)
// Nothing the keywords know: still "Sonstiges".
const hofladen = (day: string, amount = -6.8) =>
  mt940({ day, amount, gvc: '106', text: 'KARTENZAHLUNG', name: 'Kornblume Hofladen//POTSDAM/DE', purpose: '2026-09-01T10:00 Debitk.1 2030-12' });
const tailor = camt({ day: '2026-09-21', amount: -45, code: 'POSD', text: 'Kartenzahlung', name: 'Atelier Fadenlauf' });
const friend = (day: string) => mt940({ day, amount: -20, gvc: '116', text: 'UEBERWEISUNG', name: 'Max Mustermann', iban: IBAN.person, purpose: 'Danke fürs Auslegen' });
const gym = mt940({
  day: '2026-09-03', amount: -29.9, gvc: '105', text: 'BASISLASTSCHRIFT', name: 'Max Kraft', cred: CRED.gym, purpose: 'Beitrag September',
});
const rewe = mt940({ day: '2026-09-02', amount: -23.4, gvc: '106', text: 'KARTENZAHLUNG', name: 'REWE SAGT DANKE//BERLIN/DE' });
const refund = mt940({ day: '2026-09-04', amount: 12, gvc: '166', text: 'GUTSCHRIFT', name: 'Atelier Nadelstich', iban: IBAN.kfz });
const toSavings = mt940({ day: '2026-09-01', amount: -300, gvc: '116', text: 'UEBERWEISUNG', name: 'Nino Muster', iban: OWN_SAVINGS });
const nameless = camt({ day: '2026-09-28', amount: -3, code: 'XXXX', text: '' });
// One payee by IBAN: the rent the keywords know, a bill still in Sonstiges, and money coming in.
const payee = (day: string, amount: number, purpose: string) =>
  mt940({ day, amount, gvc: amount < 0 ? '116' : '166', text: amount < 0 ? 'UEBERWEISUNG' : 'GUTSCHRIFT', name: 'Max Mustermann', iban: IBAN.kfz, purpose });
// One shop, its name with and without the umlauts spelled out.
const atelier = (day: string, name = 'Atelier Grün', amount = -18) =>
  camt({ day, amount, code: 'POSD', text: 'Kartenzahlung', name });
// i18n-data-end

const categoryOf = (rules: Record<string, CategoryId> = {}, overrides: Record<string, CategoryId> = {}) =>
  (tx: SerializedTransaction) => categorize(tx, { ownIbans: OWN_IBANS, rules, overrides });

test('only outgoing bookings nobody filed and the app left in Sonstiges qualify', () => {
  const of = categoryOf();
  assert.equal(qualifies(hofladen('2026-09-01'), of), true);
  assert.equal(qualifies(tailor, of), true);
  assert.equal(qualifies(rewe, of), false, 'groceries by keyword');
  assert.equal(qualifies(refund, of), false, 'money in');
  assert.equal(qualifies(toSavings, of), false, 'own account');
  const filed = categoryOf({}, { [txKey(tailor)]: 'other' });
  assert.equal(qualifies(tailor, filed), false, 'the user put it in Sonstiges');
});

test('groups by counterparty, most bookings first, each booking once', () => {
  const a = hofladen('2026-09-01');
  const b = hofladen('2026-09-15', -9.2);
  const groups = aiGroups([a, tailor, b, a, rewe, refund, nameless], categoryOf());
  assert.deepEqual(groups.map((g) => g.key), [counterpartyKey(a), counterpartyKey(tailor)]);
  assert.equal(groups[0].txs.length, 2);
  assert.equal(groups[0].txs[0], b, 'newest first');
  assert.equal(groups[0].name, 'Kornblume Hofladen');
  assert.equal(groups[0].purpose, '', 'a card record carries no purpose');
});

test('a counterparty the user already filed a booking of is left out', () => {
  const a = hofladen('2026-09-01');
  const b = hofladen('2026-09-15', -9.2);
  const groups = aiGroups([a, b, tailor], categoryOf({}, { [txKey(a)]: 'groceries' }));
  assert.deepEqual(groups.map((g) => g.key), [counterpartyKey(tailor)]);
  const ruled = aiGroups([a, b, tailor], categoryOf({ [counterpartyKey(tailor)]: 'shopping' }));
  assert.deepEqual(ruled.map((g) => g.key), [counterpartyKey(a)]);
});

test('a private person is marked, a direct debit never', () => {
  const groups = aiGroups([friend('2026-09-05'), friend('2026-09-06'), gym], categoryOf());
  const person = groups.find((g) => g.name === 'Max Mustermann');
  const club = groups.find((g) => g.name === 'Max Kraft');
  assert.equal(person?.person, true);
  assert.equal(person?.purpose, 'Danke fürs Auslegen');
  assert.equal(club?.person, false, 'a creditor collects it');
});

test('a name the list of given names does not know still counts as a possible person', async () => {
  const { mayBePerson, looksLikePerson } = await import('./merchant-match.ts');
  // Made-up names from outside the German list: only their shape says so.
  for (const name of ['Zdravko Petrovski', 'NGOZI ADEYEMI', 'Thi Lan Nguyen']) {
    assert.equal(looksLikePerson(name), false, name);
    assert.equal(mayBePerson(name), true, name);
    assert.equal(mayBePerson(name, true), false, `${name} on a direct debit`);
  }
  for (const name of ['Stadtwerke Musterstadt GmbH', 'AMAZON.DE', 'Rewe', 'Shop 24 Online', 'Allianz Versicherung AG']) {
    assert.equal(mayBePerson(name), false, name);
  }
  const transfer = (day: string) => mt940({ day, amount: -20, gvc: '116', text: 'UEBERWEISUNG', name: 'Zdravko Petrovski', iban: IBAN.person, purpose: 'Rate' });
  const [group] = aiGroups([transfer('2026-09-05'), transfer('2026-09-06')], categoryOf());
  assert.equal(group.person, true);
});

test('the prompt is the benchmark’s, and answers are remembered per prompt and version', () => {
  const g = { name: 'Atelier Fadenlauf', purpose: '' };
  assert.deepEqual(aiPrompt(g), { system: NANO_SYSTEM, user: AI_CATEGORY_LIST + nanoBookingText(g.name, g.purpose), maxTokens: 8 });
  // The phone's list, with the desktop's two boundaries.
  assert.ok(AI_CATEGORY_LIST.startsWith(NANO_CATEGORY_LIST.slice(0, 40)) && AI_CATEGORY_LIST.includes('Sportverein'));
  assert.equal(answerKey(g), `${AI_CATEGORY_VERSION}\u0000Atelier Fadenlauf\u0000`);
  assert.notEqual(answerKey(g), answerKey({ ...g, purpose: 'Saum' }));
  assert.equal(readAnswer('NONE'), null);
  assert.equal(readAnswer('shopping'), 'shopping');
  assert.equal(promptPurpose({ purpose: 'Rechnung 42' }), 'Rechnung 42');
});

test('review rows: NONE and unasked are not listed, a person starts unchecked', () => {
  const groups = aiGroups([hofladen('2026-09-30'), tailor, friend('2026-09-05'), gym], categoryOf());
  const answers = new Map<string, GuessableCategory | null>();
  const byName = (n: string) => groups.find((g) => g.name === n)!;
  answers.set(answerKey(byName('Kornblume Hofladen')), 'groceries');
  answers.set(answerKey(byName('Atelier Fadenlauf')), null);
  answers.set(answerKey(byName('Max Mustermann')), 'dining');
  const picks = initialPicks(groups, answers);
  assert.deepEqual(picks, [
    { key: byName('Kornblume Hofladen').key, category: 'groceries', checked: true },
    { key: byName('Max Mustermann').key, category: 'dining', checked: false },
  ]);
});

test('Übernehmen files the checked rows, with how many bookings each moves', () => {
  const a = hofladen('2026-09-01');
  const b = hofladen('2026-09-15', -9.2);
  const groups = aiGroups([a, b, tailor, friend('2026-09-05')], categoryOf());
  const key = (n: string) => groups.find((g) => g.name === n)!.key;
  const list = applyList(groups, [
    { key: key('Kornblume Hofladen'), category: 'groceries', checked: true },
    { key: key('Atelier Fadenlauf'), category: 'other', checked: true },
    { key: key('Max Mustermann'), category: 'dining', checked: false },
    { key: 'iban:gone', category: 'shopping', checked: true },
  ]);
  assert.deepEqual(list, [{ tx: b, category: 'groceries', count: 2 }]);
});

test('a payee is left out when the rule would also move a booking the review does not show', () => {
  const bill = payee('2026-09-15', -45, 'Rechnung 4711');
  const of = categoryOf();
  assert.equal(qualifies(bill, of), true);
  // Rent the keywords filed: the rule would take it out of Wohnen.
  const rent = payee('2026-09-01', -800, 'Miete September');
  assert.notEqual(of(rent).id, 'other');
  assert.deepEqual(aiGroups([rent, bill], of), []);
  // Money coming in: the rule files both directions.
  const pocket = payee('2026-09-20', 120, 'Taschengeld');
  assert.deepEqual(aiGroups([bill, pocket], of), []);
  // A Vorgemerkte the user filed, loaded but no longer listed.
  const early = payee('2026-09-25', -12, 'Rechnung 4712');
  assert.deepEqual(aiGroups([bill], categoryOf({}, { [txKey(early)]: 'shopping' }), [early]), []);
  // Without them, the bill alone is asked about, and Übernehmen counts it once.
  const groups = aiGroups([bill], of, [bill]);
  assert.equal(groups.length, 1);
  assert.deepEqual(applyList(groups, [{ key: groups[0].key, category: 'shopping', checked: true }]), [{ tx: bill, category: 'shopping', count: 1 }]);
});

test('the rule reaches the other spelling of the name: a filed one keeps it out, open ones join the group', () => {
  const dotted = atelier('2026-09-10');
  const spelled = atelier('2026-09-20', 'ATELIER GRUEN', -22);
  const of = categoryOf();
  assert.equal(qualifies(dotted, of), true);
  assert.equal(qualifies(spelled, of), true);
  assert.notEqual(counterpartyKey(dotted), counterpartyKey(spelled));
  // Filed by hand in one spelling: a rule for the other would lift that choice.
  assert.deepEqual(aiGroups([dotted, spelled], categoryOf({}, { [txKey(spelled)]: 'shopping' })), []);
  // Both open: one group with both bookings, not two that move the same ones twice.
  const groups = aiGroups([dotted, spelled], of);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].txs.length, 2);
  // The rule is set on a booking whose own key is the group's, so it lands where the review counted.
  assert.equal(counterpartyKey(groups[0].anchor), groups[0].key);
  const [apply] = applyList(groups, [{ key: groups[0].key, category: 'shopping', checked: true }]);
  assert.equal(apply.count, 2);
  const rules = { [counterpartyKey(apply.tx)]: apply.category };
  for (const tx of [dotted, spelled]) assert.equal(categoryOf(rules)(tx).id, 'shopping');
});

test('a payee is left out when a rule would also file money in from the same name at another IBAN', () => {
  // i18n-data-next-line
  const fromMax = mt940({ day: '2026-09-10', amount: 50, gvc: '166', text: 'GUTSCHRIFT', name: 'Max Mustermann', iban: IBAN.kfz, purpose: 'Zurück' });
  const out = friend('2026-09-05');
  assert.notEqual(counterpartyKey(out), counterpartyKey(fromMax));
  assert.deepEqual(aiGroups([out, fromMax], categoryOf()).map((g) => g.name), []);
  // Without it, the payee is asked about.
  assert.deepEqual(aiGroups([out], categoryOf()).map((g) => g.name), ['Max Mustermann']);
});
