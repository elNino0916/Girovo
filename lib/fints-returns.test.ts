import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Message, decode, encode, type FinTSConfig, type Segment } from 'lib-fints';
import {
  DirectDebitListInteraction, DirectDebitReturnInteraction, canName, finTsAmount, holdDirectDebits, readDirectDebit, returnCaps,
  type HeldDirectDebit, type ReadDirectDebit,
} from './fints-returns.ts';
import { MAX_LIST_ROUNDS } from './fints-paged.ts';
import { matchDirectDebit, mayBeListed, mayReturn } from './direct-debits.ts';
import type { SerializedDirectDebit, SerializedTransaction } from './fints-types.ts';

const OWN_IBAN = 'DE02120300000000202051';
const BIC = 'BYLADEM1001';
const KTI = `${OWN_IBAN}:${BIC}:1234567890::280:12030000`;
const ACCT = '1234567890';

function fakeConfig(params: Record<string, unknown> = {}, upd = ['HKDSB', 'HKDSW'], bpd = ['HKDSB', 'HKDSW']): FinTSConfig {
  const account = {
    accountNumber: ACCT, bank: { country: 280, bankId: '12030000' }, iban: OWN_IBAN, currency: 'EUR',
    allowedTransactions: upd.map((transId) => ({ transId })),
  };
  return {
    getBankAccount: () => account,
    isTransactionSupported: (id: string) => bpd.includes(id),
    isAccountTransactionSupported: (_a: unknown, id: string) => upd.includes(id),
    getTransactionParameters: (id: string) => params[id],
  } as unknown as FinTSConfig;
}

const wire = (seg: Segment) => encode({ ...seg, header: { ...seg.header, segNr: 3 } } as Segment);
const paramsOf = (text: string) => (decode(text) as unknown as { params?: Record<string, unknown> }).params;
const quietly = <T>(fn: () => T): T => {
  const { log } = console;
  console.log = () => {};
  try { return fn(); } finally { console.log = log; }
};

// The parameters as real banks send them (phpFinTS' test data).
const SPARKASSE = { HKDSW: paramsOf("HIDSWS:120:1:4+3+1+1+N'") };
const ATRUVIA = { HKDSW: paramsOf("HIDSWS:120:1:4+1+1+1+J'") };
const FEE = { HKDSW: paramsOf("HIDSWS:120:1:4+1+1+1+N:2,50:EUR'") };

const HIDSB = `HIDSB:5:1:3+${KTI}+20261014+42,99:EUR+DE52512108001245126199:TESTDEFFXXX+Stadtwerke Musterstadt+CORE+E2E-77+M-0815`
  + "+DE98ZZZ09999999999+Abschlag Oktober+LS-42+20261014+N'";

const read = (text = HIDSB): ReadDirectDebit => readDirectDebit(decode(text) as never)!;

test('the parameters: which banks take the id alone, how long they keep a debit, and the fee', () => {
  assert.deepEqual(paramsOf("HIDSBS:119:1:4+3+1+1+J:J:56'"), { maxEntriesAllowed: 'J', rangeAllowed: 'J', days: 56 });
  assert.equal(SPARKASSE.HKDSW!.orderDataRequired, 'N');
  assert.deepEqual(returnCaps(fakeConfig(SPARKASSE), ACCT), { return: true, fee: null });
  assert.deepEqual(returnCaps(fakeConfig(FEE), ACCT), { return: true, fee: { amount: 2.5, currency: 'EUR' } });
  assert.deepEqual(returnCaps(fakeConfig(SPARKASSE, ['HKDSB']), ACCT), { return: false, fee: null });
  // Without the list a return has nothing to start from.
  assert.equal(returnCaps(fakeConfig(SPARKASSE, ['HKDSW']), ACCT), null);
  assert.equal(returnCaps(fakeConfig({}, ['HKDSB', 'HKDSW'], []), ACCT), null);
});

test('amounts as FinTS writes them', () => {
  assert.equal(finTsAmount('42,99'), 42.99);
  assert.equal(finTsAmount('50,'), 50);
  assert.equal(finTsAmount('-1,00'), null);
  assert.equal(finTsAmount('1.000,00'), null);
  assert.equal(finTsAmount(undefined), null);
});

test('HKDSB: the account alone, and the Aufsetzpunkt as its last element', () => {
  const i = new DirectDebitListInteraction(ACCT, BIC);
  assert.equal(wire(i.createSegments(fakeConfig())[0]), `HKDSB:3:1+${KTI}'`);
  const next = new DirectDebitListInteraction(ACCT, BIC, { offset: 'P2', read: i.read, round: 2 });
  assert.equal(wire(next.createSegments(fakeConfig())[0]), `HKDSB:3:1+${KTI}++++P2'`);
});

test('HIDSB: one direct debit of the list', () => {
  assert.deepEqual(read().debit, {
    name: 'Stadtwerke Musterstadt', iban: 'DE52512108001245126199', amount: 42.99, currency: 'EUR', bookedOn: '2026-10-14',
    purpose: 'Abschlag Oktober', e2eReference: 'E2E-77', mandateReference: 'M-0815', creditorId: 'DE98ZZZ09999999999',
    returned: false, returnedOn: null,
  });
  const gone = read(HIDSB.replace("+20261014+N'", "+20261014+J+20261020'"));
  assert.deepEqual([gone.debit.returned, gone.debit.returnedOn], [true, '2026-10-20']);
  // Without an amount or a day it is nothing to show.
  assert.equal(readDirectDebit(decode(`HIDSB:5:1:3+${KTI}+20261014'`) as never), null);
  assert.equal(readDirectDebit(decode(`HIDSB:5:1:3+${KTI}++1,00:EUR'`) as never), null);
});

test('HKDSW at a Sparkasse: the account, the reason and the id the list gave, nothing else', () => {
  const seg = new DirectDebitReturnInteraction(ACCT, read(), 'MD06', BIC).createSegments(fakeConfig(SPARKASSE))[0];
  assert.equal(wire(seg), `HKDSW:3:1+${KTI}+++++++++MD06++LS-42'`);
});

test('HKDSW at a Volksbank: the debit as the list had it, the time of day with it', () => {
  const timed = read(HIDSB.replace('+20261014+42,99', '+20261014:093000+42,99'));
  const seg = new DirectDebitReturnInteraction(ACCT, timed, 'MD01', BIC).createSegments(fakeConfig(ATRUVIA))[0];
  assert.equal(
    wire(seg),
    `HKDSW:3:1+${KTI}+20261014:093000+42,99:EUR+DE52512108001245126199:TESTDEFFXXX+Stadtwerke Musterstadt+CORE+E2E-77+M-0815`
      + "+DE98ZZZ09999999999+MD01+Abschlag Oktober+LS-42'",
  );
  // No word from the bank on it: both, which answers either.
  const both = new DirectDebitReturnInteraction(ACCT, timed, 'MD01', BIC).createSegments(fakeConfig())[0];
  assert.equal(wire(both), wire(seg));
});

test('an entry that cannot be named is not sent', () => {
  const noId = read(HIDSB.replace('+LS-42+', '++'));
  assert.equal(canName(fakeConfig(SPARKASSE), noId.raw as never), false);
  assert.equal(canName(fakeConfig(ATRUVIA), noId.raw as never), true);
  assert.throws(() => new DirectDebitReturnInteraction(ACCT, noId, 'MD06').createSegments(fakeConfig(SPARKASSE)));
  assert.throws(() => new DirectDebitReturnInteraction(ACCT, read(), 'MD06').createSegments(fakeConfig(SPARKASSE, ['HKDSB'])));
});

const answer = (codes: string, segs: string[]) => new Message([decode(`HIRMS:4:2:3+${codes}'`), ...segs.map((s) => decode(s))]);

test('a list in parts: every round adds to one read; a mark that never ends is cut off and said', () => {
  const queued: DirectDebitListInteraction[] = [];
  const dialog = {
    hasEnded: false, config: { bankingInformation: {} }, addCustomerInteraction: (i: DirectDebitListInteraction) => { queued.push(i); },
  };
  const first = new DirectDebitListInteraction(ACCT, BIC);
  first.dialog = dialog as never;
  quietly(() => first.handleClientResponse(answer('3040::Es liegen weitere Informationen vor:A?+1', [HIDSB])));
  assert.equal(queued.length, 1);
  queued[0].dialog = dialog as never;
  const last = quietly(() => queued[0].handleClientResponse(answer('0020::Auftrag ausgeführt', [HIDSB, 'HIDSB:6:9:3+neu'])));
  assert.equal(last.paged, first.read);
  assert.deepEqual([first.read.items.length, first.read.unreadable, first.read.complete], [2, 1, true]);

  queued.length = 0;
  let i = new DirectDebitListInteraction(ACCT, BIC);
  const { read: endless } = i;
  for (let n = 0; n < MAX_LIST_ROUNDS + 5; n++) {
    i.dialog = dialog as never;
    quietly(() => i.handleClientResponse(answer(`3040::Mehr:X${n}`, [HIDSB])));
    if (!queued.length) break;
    i = queued.shift()!;
  }
  assert.equal(endless.items.length, MAX_LIST_ROUNDS);
  assert.equal(endless.complete, false);

  // The mark just asked with, once more: the same part would come again.
  queued.length = 0;
  const stuck = new DirectDebitListInteraction(ACCT, BIC, { offset: 'X', read: { items: [], complete: true, unreadable: 0 }, round: 2 });
  stuck.dialog = dialog as never;
  quietly(() => stuck.handleClientResponse(answer('3040::Mehr:X', [HIDSB])));
  assert.deepEqual([queued.length, stuck.read.items.length, stuck.read.complete], [0, 1, false]);
});

test('the list in the session: raw data stays there, the last one replaced, newest first', () => {
  const session = { client: { config: fakeConfig(SPARKASSE) }, directDebits: new Map<string, HeldDirectDebit>() } as never as
    Parameters<typeof holdDirectDebits>[0];
  const older = read(HIDSB.replace('+20261014+42,99', '+20260914+42,99'));
  const returned = read(HIDSB.replace("+20261014+N'", "+20261014+J'"));
  quietly(() => holdDirectDebits(session, ACCT, { items: [older], complete: true, unreadable: 0 }));
  const a = quietly(() => holdDirectDebits(session, ACCT, { items: [older, returned], complete: true, unreadable: 0 }));
  assert.equal(session.directDebits.size, 2);
  assert.deepEqual(a.debits.map((d) => [d.bookedOn, d.returnable]), [['2026-10-14', false], ['2026-09-14', true]]);
  assert.ok(!('raw' in a.debits[0]));
});

// ---------------------------------------------------------------------------
// The booking on screen and the bank's entry

const booking = (extra: Partial<SerializedTransaction> = {}) => ({
  amount: -42.99, currency: 'EUR', entryDate: '2026-10-14T00:00:00.000Z', valueDate: '2026-10-14T00:00:00.000Z', bankDay: '2026-10-14',
  bookingText: 'FOLGELASTSCHRIFT', mandateReference: 'M-0815', e2eReference: 'E2E-77', remoteIban: 'DE52512108001245126199', purpose: '',
  ...extra,
}) as unknown as SerializedTransaction;
const entry = (extra: Partial<SerializedDirectDebit> = {}): SerializedDirectDebit => ({ ...read().debit, ref: 'r1', returnable: true, ...extra });

test('mayReturn: a debit by mandate or by the bank\'s word, for 13 months', () => {
  const today = '2026-11-01';
  assert.equal(mayReturn(booking(), today), true);
  assert.equal(mayReturn(booking({ mandateReference: undefined }), today), true);
  assert.equal(mayReturn(booking({ mandateReference: undefined, bookingText: 'DAUERAUFTRAG' }), today), false);
  assert.equal(mayReturn(booking({ amount: 42.99 }), today), false);
  assert.equal(mayReturn(booking(), '2027-12-01'), false);
});

test('matchDirectDebit: the one entry that is this booking, and none where two could be', () => {
  assert.equal(matchDirectDebit(booking(), [entry({ ref: 'x', amount: 43 }), entry()])?.ref, 'r1');
  // The amount and the day alone say too little.
  assert.equal(matchDirectDebit(booking(), [entry({ e2eReference: '', mandateReference: 'M-9', creditorId: '', iban: '' })]), null);
  assert.equal(matchDirectDebit(booking(), [entry({ bookedOn: '2026-09-14' })]), null);
  const twins = [entry({ ref: 'a' }), entry({ ref: 'b' })];
  assert.equal(matchDirectDebit(booking(), twins), null);
  // The end-to-end reference tells two debits of one mandate apart.
  assert.equal(matchDirectDebit(booking(), [entry({ ref: 'a', e2eReference: 'E2E-78' }), entry({ ref: 'b' })])?.ref, 'b');
  // Another reference is another debit, alone in the list too.
  assert.equal(matchDirectDebit(booking(), [entry({ e2eReference: 'E2E-78' })]), null);
  assert.equal(mayBeListed(booking(), [entry({ e2eReference: 'E2E-78' })]), true);
  assert.equal(mayBeListed(booking(), [entry({ amount: 43 })]), false);
  // "NOTPROVIDED" is nobody's reference.
  const none = entry({ e2eReference: 'NOTPROVIDED', mandateReference: '', creditorId: '', iban: '' });
  assert.equal(matchDirectDebit(booking({ e2eReference: 'NOTPROVIDED', mandateReference: undefined, remoteIban: undefined }), [none]), null);
});
