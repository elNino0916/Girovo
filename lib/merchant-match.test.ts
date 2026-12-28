import { test } from 'node:test';
import assert from 'node:assert/strict';
import { candidates, knownInstitution, nameScore } from './merchant-match.ts';

test('the Sparkassen card processor is Helaba, however the bank spells it', () => {
  for (const n of [
    'Landesbank Hessen-Thüringen', 'LANDESBANK HESSEN-THUERINGEN', 'Landesbank Hessen-ThA.ringen',
    'Landesbank Hessen-Thüringen Girozentrale', 'HELABA',
  ]) {
    assert.deepEqual(knownInstitution(n), { domain: 'helaba.com', label: 'Helaba' }, n);
  }
  assert.equal(knownInstitution('Landesbank Baden-Württemberg'), null);
  assert.equal(knownInstitution('REWE Markt GmbH'), null);
});

test('a bare place name is never partial evidence for a brand', () => {
  // The hit that put the Hessian state crest on card payments.
  assert.equal(nameScore('hessen tha ringen hessen tha', 'hessen'), 0);
  assert.equal(nameScore('hessen thueringen', 'Staatskanzlei Hessen'), 0);
  assert.equal(nameScore('hessen', 'hessen'), 1, 'an exact match still counts');
  // Ordinary prefix matches keep working.
  assert.equal(nameScore('amazon prime', 'amazon'), 0.85);
});

// Hit lists as Brandfetch returned them on 2026-10-04 (scored as lib/merchants.ts does).
const hit = (domain: string, score: number) => ({ hit: { domain }, score });

test('a name several unrelated companies share gets no logo', async () => {
  const { unambiguous } = await import('./merchant-match.ts');
  // "The Ridge": a wallet maker, a golf course, a South African venue, a UK pub.
  const ridge = [
    hit('theridge.co.za', 1), hit('theridgealabama.com', 1), hit('ridgewv.com', 1), hit('the-ridge.org.uk', 1),
  ];
  assert.equal(unambiguous(ridge, 'the ridge'), null);
  // Steam answers to three domains of its own — still not provable from a search.
  assert.equal(unambiguous([hit('steampowered.com', 0.85), hit('steamgames.com', 0.85), hit('steamchina.com', 0.85)], 'steam purchase'), null);
});

test('one brand on several domains is fine when exactly one domain is the name', async () => {
  const { unambiguous } = await import('./merchant-match.ts');
  const ikea = [hit('ikea.com', 1), hit('seeacareerwithus.com', 1), hit('ikeamuseum.com', 0.85)];
  assert.equal(unambiguous(ikea, 'ikea')?.hit.domain, 'ikea.com');
  assert.equal(unambiguous([hit('dhl.com', 1), hit('dhlexpress.fr', 0.85)], 'dhl')?.hit.domain, 'dhl.com');
  assert.equal(unambiguous([], 'x'), null);
});

// Ranked as lib/merchants.ts ranks them: score first, then verified first.
const vhit = (domain: string, name: string, score: number, verified: boolean) =>
  ({ hit: { domain, name, verified }, score });

test('a verified brand beats the copycat sites filed under its name', async () => {
  const { unambiguous } = await import('./merchant-match.ts');
  const kaufland = [
    vhit('kaufland.de', 'Kaufland', 0.85, true), vhit('kaufland.bg', 'Kaufland Bulgaria', 0.85, true),
    vhit('kaufland-kundenportal.com', 'Kaufland', 0.85, false), vhit('kaufland-einkaufen.com', 'Kaufland', 0.85, false),
  ];
  assert.equal(unambiguous(kaufland, 'kaufland muelheim')?.hit.domain, 'kaufland.de');
  const openai = [
    vhit('openai.com', 'OpenAI', 0.85, true),
    vhit('chat-gpt-israel.com', 'OpenAI', 0.85, false), vhit('chat-gpt-suomi.fi', 'OpenAI', 0.85, false),
  ];
  assert.equal(unambiguous(openai, 'openai chatgpt subscr')?.hit.domain, 'openai.com');
  const discord = [
    vhit('discord.com', 'Discord', 0.85, true), vhit('discordapp.com', 'Discord', 0.85, true),
    vhit('discordmerch.com', 'Discord', 0.85, false), vhit('dis.gd', 'Discord', 0.85, false),
  ];
  assert.equal(unambiguous(discord, 'discord nitromonthly')?.hit.domain, 'discord.com');
  // Two verified companies that only share a score are still a guess.
  assert.equal(unambiguous([vhit('alpha.com', 'Alpha', 0.85, true), vhit('beta.de', 'Beta', 0.85, true)], 'x y'), null);
});

test('a card descriptor borrows a logo on a prefix only from a verified brand', async () => {
  const { enoughEvidence } = await import('./merchant-match.ts');
  assert.ok(enoughEvidence(0.85, 0.85, true, true), 'Kaufland Muelheim → kaufland.de');
  assert.ok(!enoughEvidence(0.85, 0.85, true, false), 'Café Nova Deutzer F ↛ cafenova.ch');
  assert.ok(enoughEvidence(1, 0.85, true, false), 'an exact name needs no verification');
  assert.ok(enoughEvidence(0.85, 0.85, false, false), 'a transfer keeps the ordinary threshold');
  assert.ok(!enoughEvidence(0.85, 1, true, true), 'a short core still needs an exact hit');
});

test('a lookup is never cut down to an article', async () => {
  const { candidates } = await import('./merchant-match.ts');
  const cores = candidates('The Ridge EU').map((c) => c.core);
  assert.ok(!cores.includes('the'), cores.join(' | '));
});

test('namesakes are told apart by the full name, never by the first word', async () => {
  const { knownInstitution } = await import('./merchant-match.ts');
  assert.deepEqual(knownInstitution('Netto Marken-Discou'), { domain: 'netto-online.de', label: 'Netto Marken-Discount' });
  assert.deepEqual(knownInstitution('NETTO MARKEN-DISCOUNT'), { domain: 'netto-online.de', label: 'Netto Marken-Discount' });
  assert.deepEqual(knownInstitution('Netto ApS & Co. KG'), { domain: 'netto.dk', label: 'Netto' });
  assert.equal(knownInstitution('Netto'), null, 'which Netto? — no logo rather than a guess');
  assert.deepEqual(knownInstitution('The Ridge EU'), { domain: 'ridge.com', label: 'Ridge' });
  assert.equal(knownInstitution('The Ridge'), null);
});

test('candidates: a branch town at the end is also tried without it', async () => {
  const { candidates } = await import('./merchant-match.ts');
  const towns = new Set(['aschaffenburg', 'koblenz']);
  const cores = (name: string) => candidates(name, undefined, { towns }).map((r) => r.core);
  assert.deepEqual(cores('Dominos Aschaffenburg'), ['dominos aschaffenburg', 'dominos'], 'the whole name first');
  assert.deepEqual(cores('DOMINOS PIZZA KOBLENZ'), ['dominos pizza koblenz', 'dominos pizza']);
  // What is left must still be a name: a kind of business alone is not.
  assert.deepEqual(cores('Stadtwerke Koblenz'), ['stadtwerke koblenz']);
  // A town that is the whole name stays the name; without a town list nothing changes.
  assert.deepEqual(cores('Koblenz'), ['koblenz']);
  assert.deepEqual(candidates('Dominos Aschaffenburg').map((r) => r.core), ['dominos aschaffenburg']);
});

test('candidates: a dotted legal form is no website', async () => {
  const { candidates, looksCorporate } = await import('./merchant-match.ts');
  const cores = (name: string, towns?: Set<string>) => candidates(name, undefined, { towns }).map((r) => r.core);
  // "Co.KG" once looked like the Kyrgyz site co.kg, and every such company got its logo.
  for (const name of ['Beyerdynamic GmbH CO.KG Heilbronn DE', 'Muster GmbH & Co.KG', 'Example GmbH CO.KGaA']) {
    assert.ok(!cores(name).some((c) => c.includes('.')), `${name}: ${cores(name).join(' | ')}`);
  }
  assert.ok(cores('Beyerdynamic GmbH CO.KG Heilbronn DE').includes('beyerdynamic'));
  assert.deepEqual(
    cores('Beyerdynamic GmbH CO.KG Heilbronn DE', new Set(['heilbronn'])).slice(-1),
    ['beyerdynamic'],
    'without the town, the legal form before it goes too',
  );
  // Nor is a dotted abbreviation or a town with a dot.
  assert.ok(!cores('Dr.Oetker Versorgung GmbH').some((c) => c.includes('.')));
  assert.ok(!cores('Kantonsspital St.Gallen AG').some((c) => c.includes('.')));
  // A real site still is one, and still proves a business.
  assert.equal(cores('AMAZON.DE')[0], 'amazon.de amazon');
  assert.equal(cores('audible.co.uk')[0], 'audible.co.uk audible');
  assert.ok(looksCorporate('G2A.com'));
});

test('candidates: a card terminal\'s "SAGT DANKE" is no part of the name', async () => {
  const { candidates } = await import('./merchant-match.ts');
  const cores = (name: string) => candidates(name).map((r) => r.core);
  assert.deepEqual(cores('NORMA SAGT DANKE'), ['norma sagt danke', 'norma']);
  assert.deepEqual(cores('REWE SAGT DANKE'), ['rewe sagt danke', 'rewe'], 'the whole name, which REWE answers to, first');
});

test('candidates: the kind of payment is never searched as a shop', async () => {
  const { candidates } = await import('./merchant-match.ts');
  assert.deepEqual(candidates('Ratenzahlung'), []);
  // Behind PayPal with only "Ratenzahlung" as the shop, PayPal is what is left to search.
  const viaPaypal = candidates('PayPal Europe S.a.r.l. et Cie S.C.A', 'PP.4711.PP . Ratenzahlung, Ihr Einkauf bei Ratenzahlung');
  assert.ok(!viaPaypal.some((r) => r.core === 'ratenzahlung'), viaPaypal.map((r) => r.core).join(' | '));
});

test('a site named without its ending is looked up by its name', () => {
  assert.deepEqual(candidates('WWW.Amazon.').map((c) => c.core), ['amazon']);
  // With its ending it is still the site.
  assert.equal(candidates('WWW.AMAZON.DE')[0].query.startsWith('amazon.de'), true);
});

test("Deutsche Bahn's companies are Deutsche Bahn, not a search", () => {
  for (const name of ['DB Dialog GmbH', 'DB Vertrieb GmbH', 'DB Fernverkehr AG', 'Deutsche Bahn AG']) {
    assert.deepEqual(knownInstitution(name), { domain: 'bahn.de', label: 'Deutsche Bahn' }, name);
  }
  // Deutsche Bank is not.
  assert.equal(knownInstitution('Deutsche Bank AG'), null);
  assert.equal(knownInstitution('DB Privat- und Firmenkundenbank AG'), null);
});

test('a branch number at the end is not part of the chain', () => {
  const towns = new Set(['koblenz']);
  const cores = (name: string) => candidates(name, undefined, { towns }).map((r) => r.core);
  assert.deepEqual(cores('MCDONALDS 1234'), ['mcdonalds 1234', 'mcdonalds']);
  assert.ok(cores('MCDONALDS REST. 0815 KOBLENZ').includes('mcdonalds'));
  assert.ok(cores('MC DONALDS 77').includes('mc donalds'));
  assert.ok(cores('Burger King 4711 Koblenz').includes('burger king'));
  // The whole name first, and no chain made of a number or of too little.
  assert.equal(cores('Studio 54')[0], 'studio 54');
  assert.deepEqual(cores('A1 24'), ['a1 24']);
  assert.deepEqual(cores('Rewe'), ['rewe']);
});
