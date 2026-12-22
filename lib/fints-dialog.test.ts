import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FinTSClient, FinTSConfig, type BankingInformation, type Message } from 'lib-fints';
import { BankRequestCancelled, BankUnavailable, withBankSignal } from './bank-fetch.ts';
import { CustomerOrderInteraction } from './fints-internals.js';
import { OrderUnanswered, startOrder } from './fints-order.ts';
import { PENDING_SEG } from './fints-pending.ts';
import type { FinTSClientEx } from './fints-types';

// How a broken exchange leaves lib-fints' real dialog, its real HTTP client
// and the bank policy: only the network is faked. The library itself would
// answer with `success: false` (since 1.6), which reads like the bank's
// refusal; patches/ has it throw, and these tests keep it that way through
// the next update.

const BLZ = '12030000';
const GIRO = '1234567890';

function client(): FinTSClientEx {
  const info = {
    systemId: 'SYS-1',
    bankMessages: [],
    bpd: {
      version: 1, bankId: BLZ, bankName: 'Testbank', countryCode: 280, url: 'https://bank.test/fints',
      maxTransactionsPerMessage: 1, supportedLanguages: [], supportedHbciVersions: [300], availableTanMethodIds: [940],
      supportedTanMethods: [{
        id: 940, name: 'App-Freigabe', version: 7, isDecoupled: true, activeTanMediaCount: 0, activeTanMedia: [],
        tanMediaRequirement: 1,
      }],
      allowedTransactions: [
        { transId: PENDING_SEG, tanRequired: true, versions: [1] },
        { transId: 'HKTAB', tanRequired: false, versions: [4] },
        { transId: 'HKTAN', tanRequired: false, versions: [7] },
      ],
    },
    upd: {
      version: 1, usage: 0,
      bankAccounts: [{ accountNumber: GIRO, bank: { country: 280, bankId: BLZ }, currency: 'EUR', holder1: 'X', allowedTransactions: [{ transId: PENDING_SEG }] }],
    },
  } as unknown as BankingInformation;
  return new FinTSClient(FinTSConfig.fromBankingInformation('PRODUCT', '1.0', info, 'user', 'pin', 940)) as unknown as FinTSClientEx;
}

/** Any order with a segment of its own; `read` is what it does with the bank's answer. */
class Order extends CustomerOrderInteraction {
  read: () => void;
  constructor(read: () => void = () => {}) { super(PENDING_SEG, 'HIVMK'); this.read = read; }
  createSegments() {
    return [{ header: { segId: PENDING_SEG, segNr: 0, version: 1 }, account: { accountNumber: GIRO, bank: { country: 280, bankId: BLZ } }, allAccounts: false }] as never;
  }
  handleResponse(_response: Message) { this.read(); }
}

const ok = (...segs: string[]) => [`HNHBK:1:3+000000000000+300+DLG-1+1'`, `HIRMG:2:2+0010::Nachricht entgegengenommen.'`, ...segs].join('');

/** Answers each message by the first of `answers` whose segment it carries; notes what was sent. */
async function withNetwork<T>(answers: [string, () => string | Response][], fn: (sent: string[]) => Promise<T>): Promise<T> {
  const real = globalThis.fetch;
  const { log, warn } = console;
  const sent: string[] = [];
  globalThis.fetch = (async (_url: unknown, init?: RequestInit) => {
    const text = Buffer.from(String(init?.body), 'base64').toString('latin1');
    for (const [segId, answer] of answers) {
      if (!text.includes(`'${segId}:`) && !text.includes(`@${segId}:`)) continue;
      sent.push(segId);
      const a = answer();
      return typeof a === 'string' ? new Response(Buffer.from(a, 'latin1').toString('base64')) : a;
    }
    throw new Error('a message the test does not know');
  }) as typeof fetch;
  console.log = () => {};
  console.warn = () => {};
  try {
    return await fn(sent);
  } finally {
    globalThis.fetch = real;
    console.log = log;
    console.warn = warn;
  }
}

const dropped = () => { throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } }); };
const init: [string, () => string] = ['HKIDN', () => ok()];
const tab: [string, () => string] = ['HKTAB', () => ok()];
const end: [string, () => string] = ['HKEND', () => ok()];
const start = (order: Order) => startOrder(client(), order as never);

test('an order whose answer is lost is unanswered, whatever way it was lost', async () => {
  for (const lost of [
    dropped,
    () => new Response('<html>Wartung</html>', { status: 503 }),
    () => new Response('<html>Wartung</html>'),
    // Cut off after its header: no answer to the order in it.
    () => `HNHBK:1:3+000000000000+300+DLG-1+1'`,
  ]) {
    await withNetwork([init, tab, end, [PENDING_SEG, lost]], () =>
      assert.rejects(start(new Order()), (e: Error) => e instanceof OrderUnanswered));
  }
});

test('an order answered in a way the app cannot read is unanswered too, and the dialog is closed at the bank', async () => {
  await withNetwork([init, tab, end, [PENDING_SEG, () => ok()]], async (sent) => {
    await assert.rejects(start(new Order(() => { throw new Error('unreadable'); })), (e: Error) => e instanceof OrderUnanswered);
    assert.equal(sent.at(-1), 'HKEND');
  });
});

test('lost before the order went out: the connection\'s own error, so the app says nothing was sent', async () => {
  await withNetwork([['HKIDN', dropped]], () =>
    assert.rejects(start(new Order()), (e: Error) => !(e instanceof OrderUnanswered) && e.message === 'fetch failed'));
  await withNetwork([['HKIDN', () => new Response('', { status: 503 })]], () =>
    assert.rejects(start(new Order()), (e: Error) => e instanceof BankUnavailable));
});

test('only the dialog end lost: the bank\'s answer to the order stands', async () => {
  const resp = await withNetwork([init, tab, [PENDING_SEG, () => ok()], ['HKEND', dropped]], () => start(new Order()));
  assert.equal(resp.success, true);
});

test('a login called off reaches the caller as that', async () => {
  const ctrl = new AbortController();
  ctrl.abort();
  await withNetwork([init], () =>
    assert.rejects(withBankSignal(ctrl.signal, () => client().synchronize()), (e: Error) => e instanceof BankRequestCancelled));
});

test('a poll whose connection dropped can be asked again', async () => {
  const c = client();
  let polls = 0;
  const wants = ok(`HIRMS:3:2:4+0030::Freigabe erforderlich'`, `HITAN:4:7:5+4++REF-1+Bitte freigeben'`);
  // The poll's own HKTAN; the messages with an order carry one as well, so it comes last.
  const resp = await withNetwork([init, tab, end, [PENDING_SEG, () => wants], ['HKTAN', () => (++polls === 1 ? dropped() : ok()) as string]], async () => {
    const first = await startOrder(c, new Order() as never);
    assert.equal(first.requiresTan, true);
    await assert.rejects(c.continueCustomerInteractionWithTan([PENDING_SEG], first.tanReference!), /fetch failed/);
    return c.continueCustomerInteractionWithTan([PENDING_SEG], first.tanReference!);
  });
  assert.equal(resp.success, true);
});

test('a bank that refuses the list of approval devices does not refuse the login, with an approval or without', async () => {
  const refused: [string, () => string] = ['HKTAB', () => ok(`HIRMS:3:2:4+9210::Auftrag abgelehnt.'`)];
  const plain = await withNetwork([init, refused, end], () => client().synchronize());
  assert.equal(plain.success, true);

  const c = client();
  const wants: [string, () => string] = ['HKIDN', () => ok(`HIRMS:3:2:4+0030::Freigabe erforderlich'`, `HITAN:4:7:5+4++REF-1+Bitte freigeben'`)];
  const approved = await withNetwork([wants, refused, end, ['HKTAN', () => ok()]], async () => {
    const first = await c.synchronize();
    assert.equal(first.requiresTan, true);
    return c.synchronizeWithTan(first.tanReference!);
  });
  assert.equal(approved.success, true);
});
