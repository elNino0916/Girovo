// What the simulated bank answers to components/provider/bank-extras.ts: the
// preview runs the provider's own hook over these instead of the server.
// Orders ask for an approval, reads mostly do not, as at the banks that offer
// them. Handles carry their list's number, so a reload hands out new ones.

import type {
  DepotMove, SerializedDirectDebit, SerializedMail, SerializedTransaction, TanPollResponse,
} from '@/lib/fints-types';
import { txCreditorId } from '@/lib/categories';
import { addDaysKey, bankDay } from '@/lib/format';

let seq = 0;
let mailboxReads = 0;

type Reply =
  | { answer: Record<string, unknown> }
  /** Goes through an approval; `done` is what the poll then brings. */
  | { approve: Extract<TanPollResponse, { status: 'done' }>; challenge: string };

const text64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));

/** The account's own debits of the last eight weeks, as the bank's list names them, and one already back. */
function debits(today: string, txs: readonly SerializedTransaction[]): SerializedDirectDebit[] {
  const n = ++seq;
  const own = txs
    .filter((t) => t.amount < 0 && t.mandateReference && (bankDay(t) ?? '') >= addDaysKey(today, -56))
    .map((t, i) => ({
      ref: `mock-debit-${n}-${i}`, name: t.remoteName ?? '', iban: t.remoteIban ?? '', amount: -t.amount, currency: t.currency,
      bookedOn: bankDay(t) ?? today, purpose: t.purpose ?? '', e2eReference: t.e2eReference ?? '',
      mandateReference: t.mandateReference ?? '', creditorId: txCreditorId(t) ?? '', returned: false, returnedOn: null, returnable: true,
    }));
  return [
    ...own,
    {
      ref: `mock-debit-${n}-r`, name: 'Fitnesswelt Rheintal GmbH', iban: '', amount: 39.9, currency: 'EUR', bookedOn: addDaysKey(today, -20),
      purpose: 'Beitrag', e2eReference: '', mandateReference: 'FW-20417', creditorId: '', returned: true,
      returnedOn: addDaysKey(today, -17), returnable: false,
    },
  ];
}

function moves(today: string): DepotMove[] {
  const etf = { name: 'MUSTER MSCI WORLD UCITS ETF', isin: 'IE00MOCK0001', wkn: 'MCK001', nominal: false, currency: 'EUR', reversal: false, text: '' };
  return [
    { ...etf, quantity: 2.389, direction: 'in', amount: 250, paid: true, kind: 'settlement', day: addDaysKey(today, -9) },
    { ...etf, name: 'RHEINTAL SOFTWARE AG INHABER-AKTIEN', isin: 'DE000MOCK002', wkn: 'MCK002', quantity: 10, direction: 'out', amount: 598.4, paid: true, kind: 'settlement', day: addDaysKey(today, -23) },
    { ...etf, quantity: 2.41, direction: 'in', amount: 250, paid: true, kind: 'settlement', day: addDaysKey(today, -40) },
    { ...etf, name: 'NORDWIND ENERGIE AG', isin: 'DE000MOCK003', wkn: 'MCK003', quantity: 25, direction: 'in', amount: null, currency: null, paid: false, kind: 'corporate', day: addDaysKey(today, -66) },
    { ...etf, name: '2,5 % MUSTERSTADT ANLEIHE 2024/2031', isin: 'DE000MOCK005', wkn: 'MCK005', quantity: 5000, nominal: true, direction: 'in', amount: null, currency: null, paid: false, kind: null, day: null },
  ];
}

function mails(today: string): SerializedMail[] {
  const n = ++seq;
  return [
    { ref: `mock-mail-${n}-pdf`, subject: 'Änderung der Allgemeinen Geschäftsbedingungen', kind: 'Kundenmitteilung', date: addDaysKey(today, -3), keptUntil: addDaysKey(today, 87), read: false, receiptOpen: true, receiptUntil: addDaysKey(today, 25) },
    { ref: `mock-mail-${n}-txt`, subject: 'Ihre Anfrage zum Freistellungsauftrag', kind: 'Kundenmitteilung', date: addDaysKey(today, -12), keptUntil: null, read: false, receiptOpen: false, receiptUntil: null },
    { ref: `mock-mail-${n}-old`, subject: 'Rechnungsabschluss', kind: 'Kundenmitteilung', date: addDaysKey(today, -80), keptUntil: null, read: true, receiptOpen: false, receiptUntil: null },
  ];
}

const mailText = 'Guten Tag,\n\nIhr Freistellungsauftrag ist eingerichtet.\n\nFreundliche Grüße\nIhre Bank';

export function mockExtra(path: string, body: Record<string, unknown>, today: string, txs: readonly SerializedTransaction[]): Reply {
  const accountNumber = String(body.accountNumber);
  const from = { needsTan: false, accountNumber };
  switch (path) {
    case '/api/direct-debits':
      return { answer: { ...from, debits: debits(today, txs), complete: true, unreadable: 0 } };
    case '/api/direct-debits/return':
      return { approve: { status: 'done', kind: 'debitReturned', bankAnswers: '0010: Rückgabe entgegengenommen.' }, challenge: 'Rückgabe der Lastschrift freigeben' };
    case '/api/bank-orders/pause':
      return { approve: { status: 'done', kind: 'orderPaused', bankAnswers: '0010: Aussetzung entgegengenommen.' }, challenge: 'Pause des Dauerauftrags freigeben' };
    case '/api/instant-status':
      return { answer: { ...from, outcome: 'arrived' } };
    case '/api/depot-moves':
      return { answer: { ...from, moves: moves(today), from: addDaysKey(today, -365), complete: true, unreadable: 0, readAt: new Date().toISOString() } };
    case '/api/mailbox':
      // Loaded again, the bank sends nothing: that state is there to look at too.
      mailboxReads += 1;
      return { answer: mailboxReads % 2
        ? { ...from, mails: mails(today), complete: true, unreadable: 0, bankSays: [] }
        : { ...from, mails: [], complete: true, unreadable: 0, bankSays: ['Es liegen keine Nachrichten vor.'] } };
    default: {
      const pdf = String(body.ref).endsWith('txt') ? null : { fileName: 'Bedingungen.pdf', ext: 'pdf', mime: 'application/pdf', text: null, data: text64('%PDF-1.4\n%%EOF') };
      return { answer: { ...from, documents: [pdf ?? { fileName: null, ext: 'txt', mime: 'text/plain', text: mailText, data: text64(mailText) }] } };
    }
  }
}
