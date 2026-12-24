import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Message, decode, encode, type FinTSConfig, type Segment } from 'lib-fints';
import { DepotMovesInteraction, depotMovesAnswer, depotMovesFrom } from './fints-depot-moves.ts';
import { readMt536 } from './mt536.ts';

const DEPOT = '7654321';

function fakeConfig(version: number, params?: unknown): FinTSConfig {
  const account = { accountNumber: DEPOT, bank: { country: 280, bankId: '12030000' }, currency: 'EUR', allowedTransactions: [{ transId: 'HKWDU' }] };
  return {
    getBankAccount: () => account,
    isTransactionSupported: () => true,
    isAccountTransactionSupported: (_a: unknown, id: string) => id === 'HKWDU',
    getMaxSupportedTransactionVersion: () => version,
    getTransactionParameters: () => params,
  } as unknown as FinTSConfig;
}
const wire = (seg: Segment) => encode({ ...seg, header: { ...seg.header, segNr: 3 } } as Segment);
const paramsOf = (text: string) => (decode(text) as unknown as { params?: Record<string, unknown> }).params;

test('HIWDUS: v4 has no Sicherheitsklasse before its days, v5 has', () => {
  assert.deepEqual(paramsOf("HIWDUS:88:4:4+3+1+999'"), { days: 999 });
  assert.deepEqual(paramsOf("HIWDUS:88:5:4+1+1+1+365'"), { days: 365 });
});

test('the period: a year back, or as far as the bank keeps them', () => {
  const today = new Date(2026, 9, 14);
  assert.equal(depotMovesFrom(fakeConfig(4, { days: 999 }), today), '2025-10-14');
  assert.equal(depotMovesFrom(fakeConfig(5, { days: 90 }), today), '2026-07-16');
  assert.equal(depotMovesFrom(fakeConfig(5, undefined), today), '2025-10-14');
});

test('HKWDU: the Depot the national way, all securities, from a day on', () => {
  const i = new DepotMovesInteraction(DEPOT, '2025-10-14');
  assert.equal(wire(i.createSegments(fakeConfig(4))[0]), `HKWDU:3:4+${DEPOT}::280:12030000+N++20251014'`);
  const next = new DepotMovesInteraction(DEPOT, '2025-10-14', { offset: 'P2', read: i.read, round: 2 });
  assert.equal(wire(next.createSegments(fakeConfig(5))[0]), `HKWDU:3:5+${DEPOT}::280:12030000+N++20251014+++P2'`);
});

const lines = (...l: string[]) => l.join('\r\n');
const tran = (...l: string[]) => lines(
  ':16R:TRAN', ':16R:LINK', ':20C::RELA//4711', ':16S:LINK', ':16R:TRANSDET', ...l, ':16S:TRANSDET', ':16S:TRAN',
);
const mt = (...fins: string[]) => lines(
  ':16R:GENL', ':28E:1/ONLY', ':20C::SEME//NONREF', ':23G:NEWM', ':97A::SAFE//12030000/7654321', ':17B::ACTI//Y', ':16S:GENL',
  ':16R:SUBSAFE', ...fins, ':16S:SUBSAFE', '-',
);
const fin = (security: string[], ...trans: string[]) => lines(':16R:FIN', `:35B:${security.join('\r\n')}`, ...trans, ':16S:FIN');

const BUY = tran(
  ':36B::PSTA//UNIT/10,', ':19A::PSTA//NEUR1234,56', ':22F::TRAN//SETT', ':22H::REDE//RECE', ':22H::PAYM//APMT',
  ':98A::ESET//20261012', ':98A::SETT//20261014', ':70E::TRDE//Kauf Boerse', 'Stuttgart',
);

test('MT536: a purchase with its security, figures, day and the bank\'s words', () => {
  const { moves, unreadable } = readMt536(mt(fin(['ISIN DE0007164600', '/DE/716460', 'SAP SE', 'Inhaber-Aktien o.N.'], BUY)));
  assert.equal(unreadable, 0);
  assert.deepEqual(moves, [{
    isin: 'DE0007164600', wkn: '716460', name: 'SAP SE Inhaber-Aktien o.N.', quantity: 10, nominal: false, direction: 'in',
    amount: 1234.56, currency: 'EUR', paid: true, kind: 'settlement', day: '2026-10-12', reversal: false, text: 'Kauf Boerse Stuttgart',
  }]);
});

test('MT536: a bond\'s nominal value, a free delivery, a reversal; newest first', () => {
  const bond = tran(':36B::PSTA//FAMT/5000,', ':19A::PSTA//EUR4987,', ':22H::REDE//DELI', ':22H::PAYM//APMT', ':98C::ESET//20261020093000', ':25D::MOVE//REVE');
  const free = tran(':36B::PSTA//UNIT/3,5', ':22F::TRAN//CORP', ':22H::REDE//RECE', ':22H::PAYM//FREE', ':98A::SETT//20261101');
  const { moves } = readMt536(mt(
    fin(['ISIN DE0001102580', 'BUND 32'], bond),
    fin(['/DE/ETF123', 'WELT ETF'], free, BUY),
  ));
  assert.deepEqual(moves.map((m) => m.day), ['2026-11-01', '2026-10-20', '2026-10-12']);
  const [f, b, second] = moves;
  assert.deepEqual([f.isin, f.wkn, f.quantity, f.amount, f.currency, f.paid, f.kind], [null, 'ETF123', 3.5, null, null, false, 'corporate']);
  assert.deepEqual([b.nominal, b.quantity, b.amount, b.direction, b.reversal], [true, 5000, 4987, 'out', true]);
  assert.equal(second.name, 'WELT ETF');
});

test('MT536: what says neither quantity nor amount is counted; nothing at all is an empty list', () => {
  assert.deepEqual(readMt536(mt(fin(['X'], tran(':22H::REDE//DELI')))), { moves: [], unreadable: 1 });
  assert.deepEqual(readMt536(''), { moves: [], unreadable: 0 });
  assert.deepEqual(readMt536(mt()), { moves: [], unreadable: 0 });
});

test('MT536: a security the bank did not close keeps its bookings to itself', () => {
  const open = fin(['ONE'], BUY).replace(/\r\n:16S:FIN$/, '');
  assert.deepEqual(readMt536(mt(open, fin(['TWO'], BUY))).moves.map((m) => m.name), ['ONE', 'TWO']);
});

test('HIWDU over two answers: read as one, an umlaut in UTF-8 repaired', () => {
  const log = console.log;
  console.log = () => {};
  try {
    const bin = (s: string) => `@${s.length}@${s}`;
    const queued: DepotMovesInteraction[] = [];
    const dialog = { hasEnded: false, config: { bankingInformation: {} }, addCustomerInteraction: (i: DepotMovesInteraction) => { queued.push(i); } };
    const answer = (codes: string, text: string) => new Message([decode(`HIRMS:4:2:3+${codes}'`), decode(`HIWDU:5:5:3+${bin(text)}'`)]);
    const i = new DepotMovesInteraction(DEPOT, '2025-10-14');
    i.dialog = dialog as never;
    const umlaut = Buffer.from('Münchener Rück', 'utf8').toString('latin1');
    i.handleClientResponse(answer('3040::Mehr:P2', mt(fin(['ISIN DE0008430026', umlaut], BUY))));
    queued[0].dialog = dialog as never;
    queued[0].handleClientResponse(answer('0020::Ausgeführt', mt(fin(['SAP SE'], BUY))));
    const a = depotMovesAnswer(i.read, i.from, new Date(Date.UTC(2026, 9, 14, 9)));
    assert.deepEqual(a.moves.map((m) => m.name), ['Münchener Rück', 'SAP SE']);
    assert.deepEqual([a.complete, a.unreadable, a.from, a.readAt], [true, 0, '2025-10-14', '2026-10-14T09:00:00.000Z']);
  } finally {
    console.log = log;
  }
});
