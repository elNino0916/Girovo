import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Dialog, FinTSClient, FinTSConfig, Message, encode, type BankingInformation, type ElectronicStatementResponse, type Segment } from 'lib-fints';
import type { Session } from './session';

// The bank's Kontoauszüge through lib-fints' real Dialog; only the wire is faked.
// STATE_DIR is read when state-store.ts loads: the scratch directory first.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fints-statements-'));
process.env.FINTS_STATE_DIR = dir;
const { canAskByNumber, collectStatements, requestStatements, statementSeg } = await import('./bank-statements.ts');
const { readHikau } = await import('./fints-statement-list.ts');
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const ACCT = '1234567890';
const IBAN = 'DE02120300000000202051';
const PDF = '%PDF-1.4\n1 0 obj << >> endobj\n%%EOF';
const bin = (s: string) => `@${s.length}@${s}`;
const HEAD = `HNHBK:1:3+000000000000+300+DLG-1+1'HIRMG:2:2+0010::Nachricht entgegengenommen.'`;
const NOTHING = `HIRMS:3:2:4+3010::Auftrag ausgeführt. Es liegen keine elektron. Dokumente vor'`;

type Bank = {
  /** The overview: number, year, and whether it may be collected. */
  list?: [number, number, ('J' | 'N')?][];
  /** Numbers the bank refuses although it lists them. */
  refuse?: number[];
  tan?: boolean;
  noOverview?: boolean;
  indexAllowed?: boolean;
};

let users = 0;
function session(bank: Bank) {
  const sent: string[] = [];
  const info = {
    systemId: 'SYS-1', bankMessages: [],
    bpd: {
      version: 1, bankId: '12030000', bankName: 'Testbank', countryCode: 280, url: 'https://bank.test/fints',
      maxTransactionsPerMessage: 1, supportedLanguages: [], supportedHbciVersions: [300], availableTanMethodIds: [], supportedTanMethods: [],
      allowedTransactions: [
        { transId: 'HKEKA', tanRequired: !!bank.tan, versions: [3, 5], params: { indexAllowed: bank.indexAllowed ?? true, receiptRequired: true, maxEntryCountAllowed: false, supportedFormats: ['3'] } },
        ...(bank.noOverview ? [] : [{ transId: 'HKKAU', tanRequired: false, versions: [1, 2] }]),
      ],
    },
    upd: { version: 1, usage: 0, bankAccounts: [{ accountNumber: ACCT, bank: { country: 280, bankId: '12030000' }, iban: IBAN, bic: 'GENODEM1GLS', currency: 'EUR', holder1: 'A', isSepaAccount: true, allowedTransactions: [{ transId: 'HKEKA' }] }] },
  } as unknown as BankingInformation;
  const userId = `kunde${++users}`;
  const client = new FinTSClient(FinTSConfig.fromBankingInformation('P', '1', info, userId, '12345'));
  const httpClient = {
    async sendMessage(message: Message): Promise<Message> {
      // As lib-fints' HttpClient: encoded, and an order's own answer held back where it may come in parts.
      const m = message as Message & { encode(): string; supportsPartedResponseSegments?: boolean; orderResponseSegId?: string };
      m.encode();
      const decode = (text: string) => Message.decode(text, m.supportsPartedResponseSegments ? m.orderResponseSegId : undefined);
      const order = message.segments.find((s) => s.header.segId === 'HKEKA' || s.header.segId === 'HKKAU') as (Segment & { statementNumber?: number; statementYear?: number }) | undefined;
      if (!order) return decode(`${HEAD}HIRMS:3:2:4+0020::Auftrag ausgeführt.'`);
      sent.push(encode(order).replace(/^(\w+):\d+/, '$1'));
      if (order.header.segId === 'HKKAU') {
        const rows = (bank.list ?? []).map(([n, y, j = 'J'], i) => `HIKAU:${i + 5}:2:4+${n}+1+${j}+${y}+${y}1201'`);
        return decode(`${HEAD}HIRMS:3:2:4+0020::Auftrag ausgeführt.'${rows.join('')}`);
      }
      const n = order.statementNumber;
      if (!n) return decode(HEAD + NOTHING);
      if (bank.refuse?.includes(n)) return decode(`${HEAD}HIRMS:3:2:4+9210::Auszug nicht vorhanden'`);
      return decode(`${HEAD}HIRMS:3:2:4+0020::Auftrag ausgeführt.'HIEKA:5:5:4+3+${order.statementYear}0101:${order.statementYear}0131+${order.statementYear}0201+${order.statementYear}+${n}+${bin(`${PDF}${n}`)}'`);
    },
  };
  const s = { meta: { blz: '12030000' }, client, pinAccepted: true } as unknown as Session;
  return { s, sent, httpClient };
}

/** One press of "Auszüge abrufen". */
async function fetchAll({ s, httpClient }: ReturnType<typeof session>) {
  const proto = Dialog.prototype as unknown as { getHttpClient: () => unknown };
  const real = proto.getHttpClient;
  const { log, warn } = console;
  proto.getHttpClient = () => httpClient;
  console.log = () => {};
  console.warn = () => {};
  try {
    const first = await requestStatements(s, ACCT, 'HKEKA') as ElectronicStatementResponse;
    assert.equal(first.success, true);
    return await collectStatements(s, ACCT, first, 'HKEKA');
  } finally {
    proto.getHttpClient = real;
    console.log = log;
    console.warn = warn;
  }
}

test('nothing waiting, but the overview lists statements: each is asked for by number, newest first, and once', async () => {
  const bank = session({ list: [[12, 2025], [7, 2026], [8, 2026], [6, 2026, 'N']] });
  assert.deepEqual(await fetchAll(bank), { received: 3, added: 3, more: false, missed: 0, held: false });
  const account = `${IBAN}:GENODEM1GLS:${ACCT}::280:12030000`;
  assert.deepEqual(bank.sent, [
    `HKEKA:5+${account}+3'`, `HKKAU:2+${account}'`,
    `HKEKA:5+${account}+3+8+2026'`, `HKEKA:5+${account}+3+7+2026'`, `HKEKA:5+${account}+3+12+2025'`,
  ]);
  // Kept ones are not fetched again.
  bank.sent.length = 0;
  assert.deepEqual(await fetchAll(bank), { received: 0, added: 0, more: false, missed: 0, held: false });
  assert.equal(bank.sent.length, 2);
});

test('one the bank refuses is counted and the rest still come; two in a row end it', async () => {
  const one = await fetchAll(session({ list: [[3, 2026], [2, 2026], [1, 2026]], refuse: [2] }));
  assert.deepEqual([one.added, one.missed, one.more], [2, 1, false]);
  const bank = session({ list: [[4, 2026], [3, 2026], [2, 2026], [1, 2026]], refuse: [1, 2, 3, 4] });
  const none = await fetchAll(bank);
  assert.deepEqual([none.added, none.missed, none.more], [0, 4, false]);
  assert.equal(bank.sent.length, 4);
});

test('a long list comes in parts: the next read takes up where this one stopped', async () => {
  const bank = session({ list: Array.from({ length: 30 }, (_, i) => [i + 1, 2026] as [number, number]) });
  const a = await fetchAll(bank);
  assert.deepEqual([a.added, a.more, a.missed], [24, true, 0]);
  const b = await fetchAll(bank);
  assert.deepEqual([b.added, b.more, b.missed], [6, false, 0]);
});

test('by number only where the bank has the overview, allows it, and wants no approval for each', async () => {
  for (const bank of [{ noOverview: true }, { indexAllowed: false }, { tan: true }]) {
    assert.equal(canAskByNumber(session(bank).s, 'HKEKA'), false, JSON.stringify(bank));
  }
  assert.equal(canAskByNumber(session({}).s, 'HKEKA'), true);
  const bank = session({ noOverview: true });
  assert.deepEqual(await fetchAll(bank), { received: 0, added: 0, more: false, missed: 0, held: false });
  assert.equal(bank.sent.length, 1);
});

test('the way that has the PDF: HKEKP where the bank names only MT940 for HKEKA, as some Sparkassen do', () => {
  const seg = (offers: string[], formats?: string[]) => statementSeg({
    client: { config: {
      getBankAccount: () => ({ accountNumber: ACCT }),
      bankingInformation: { upd: { bankAccounts: [{ accountNumber: ACCT }] } },
      isAccountTransactionSupported: (_a: unknown, id: string) => offers.includes(id),
      getTransactionParameters: (id: string) => (id === 'HKEKA' && formats ? { supportedFormats: formats } : undefined),
    } },
  } as unknown as Session, ACCT);
  assert.equal(seg(['HKEKA', 'HKEKP'], ['1']), 'HKEKP');
  assert.equal(seg(['HKEKA', 'HKEKP'], ['1', '3']), 'HKEKA');
  // Not named at all: as before. MT940 is still better than nothing.
  assert.equal(seg(['HKEKA', 'HKEKP']), 'HKEKA');
  assert.equal(seg(['HKEKA'], ['1']), 'HKEKA');
  assert.equal(seg(['HKEKP']), 'HKEKP');
  assert.equal(seg([]), null);
});

test('HIKAU: number and year; the year from the day it was made where it is left out', () => {
  assert.deepEqual(readHikau('8+1+J+2026+20261201'), { number: 8, year: 2026 });
  assert.deepEqual(readHikau('00008+0+J++20261201'), { number: 8, year: 2026 });
  assert.equal(readHikau('8+1+N+2026+20261201'), 'withheld');
  assert.equal(readHikau('8+1+J'), null);
  assert.equal(readHikau('+1+J+2026'), null);
});
