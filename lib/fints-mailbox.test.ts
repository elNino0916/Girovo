import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Message, decode, encode, type FinTSConfig, type Segment } from 'lib-fints';
import {
  MailListInteraction, MailReadInteraction, hasMailbox, holdMails, htmlText, mailTypes, readDocument, readMail,
} from './fints-mailbox.ts';
import type { ClientResponseWithResult } from './fints-types.ts';
import { InstantStatusInteraction, canAskInstant, instantOutcome } from './fints-instant-status.ts';
import { INSTANT_SEG, SepaTransferInteraction, instantOrderIdOf } from './fints-sepa.ts';

const OWN_IBAN = 'DE02120300000000202051';
const BIC = 'GENODEM1GLS';
const ACCT = '1234567890';

type Opts = { bpd?: string[]; upd?: string[]; params?: Record<string, unknown>; version?: number };
function fakeConfig({ bpd = ['HKPOF', 'HKKAA', 'HKIPS'], upd = bpd, params = {}, version = 1 }: Opts = {}): FinTSConfig {
  const account = {
    accountNumber: ACCT, bank: { country: 280, bankId: '43060967' }, iban: OWN_IBAN, currency: 'EUR',
    allowedTransactions: upd.map((transId) => ({ transId })),
  };
  return {
    bankingInformation: { upd: { bankAccounts: [account] } },
    getBankAccount: () => account,
    isTransactionSupported: (id: string) => bpd.includes(id),
    isAccountTransactionSupported: (_a: unknown, id: string) => upd.includes(id),
    getMaxSupportedTransactionVersion: () => version,
    getTransactionParameters: (id: string) => params[id],
  } as unknown as FinTSConfig;
}
const wire = (seg: Segment) => encode({ ...seg, header: { ...seg.header, segNr: 3 } } as Segment);
const paramsOf = (text: string) => (decode(text) as unknown as { params?: Record<string, unknown> }).params;
const bin = (s: string) => `@${s.length}@${s}`;
const answer = (codes: string, ...segs: string[]) => new Message([decode(`HIRMS:4:2:3+${codes}'`), ...segs.map((s) => decode(s))]);
const quietly = <T>(fn: () => T): T => {
  const { log, warn } = console;
  console.log = () => {};
  console.warn = () => {};
  try { return fn(); } finally { console.log = log; console.warn = warn; }
};
const dialog = { hasEnded: false, config: { bankingInformation: {} }, addCustomerInteraction: () => {} } as never;

// ---------------------------------------------------------------------------
// The Postfach

const ATRUVIA = { HKPOF: paramsOf("HIPOFS:98:1:4+1+1+1+J:N:100;Kundenmitteilung'") };

test('hasMailbox: both messages, in the BPD and on an account', () => {
  assert.equal(hasMailbox(fakeConfig()), true);
  assert.equal(hasMailbox(fakeConfig({ bpd: ['HKPOF'] })), false);
  assert.equal(hasMailbox(fakeConfig({ upd: ['HKPOF'] })), false);
});

test('HIPOFS: Atruvia\'s v1 and a v2 name their kinds of message', () => {
  assert.deepEqual([...mailTypes(fakeConfig({ params: ATRUVIA }))], [['100', 'Kundenmitteilung']]);
  const v2 = { HKPOF: paramsOf("HIPOFS:98:2:4+1+1+1+J:N:J:J:J:100;Mitteilung:200;Vertrag'") };
  assert.deepEqual([...mailTypes(fakeConfig({ params: v2 }))], [['100', 'Mitteilung'], ['200', 'Vertrag']]);
  assert.equal(mailTypes(fakeConfig()).size, 0);
});

test('HKPOF: every message, in either version; the Aufsetzpunkt last', () => {
  const read = { items: [], complete: true, unreadable: 0 };
  assert.equal(wire(new MailListInteraction().createSegments(fakeConfig())[0]), "HKPOF:3:1'");
  assert.equal(wire(new MailListInteraction({ offset: 'P2', read, round: 2 }).createSegments(fakeConfig())[0]), "HKPOF:3:1+++P2'");
  assert.equal(
    wire(new MailListInteraction({ offset: 'P2', read, round: 2 }).createSegments(fakeConfig({ version: 2 }))[0]), "HKPOF:3:2+++++++P2'",
  );
});

test('HIPOF: subject, kind, day, whether it was fetched, and a receipt still open', () => {
  const seg = decode("HIPOF:5:1:3+DOC-1+100+Neue Bedingungen+20261014+N++2+20261130+++20271014'");
  const m = readMail(seg as never, mailTypes(fakeConfig({ params: ATRUVIA })))!;
  assert.deepEqual(m, {
    documentId: 'DOC-1',
    mail: {
      subject: 'Neue Bedingungen', kind: 'Kundenmitteilung', date: '2026-10-14', read: false,
      receiptOpen: true, receiptUntil: '2026-11-30', keptUntil: '2027-10-14',
    },
  });
  assert.equal(readMail(decode("HIPOF:5:1:3++100+Ohne Kennung'") as never, new Map()), null);
});

test('the list in the session: handles for the page, the bank\'s ids kept, the last list replaced', () => {
  const s = { mails: new Map<string, string>([['old', 'X']]) };
  const i = new MailListInteraction();
  i.dialog = dialog;
  quietly(() => i.createSegments(fakeConfig({ params: ATRUVIA })));
  quietly(() => i.handleClientResponse(answer(
    '0020::Ausgeführt', "HIPOF:5:1:3+D1+100+Alt+20260901+J'", "HIPOF:6:1:3+D2+100+Neu+20261014+N'",
  )));
  const a = quietly(() => holdMails(s, i.read));
  assert.deepEqual(a.mails.map((m) => [m.subject, m.read, s.mails.get(m.ref)]), [['Neu', false, 'D2'], ['Alt', true, 'D1']]);
  assert.equal(s.mails.size, 2);
  assert.ok(!JSON.stringify(a).includes('D2'));
});

test('no message: what the bank said about it goes along, not its notes on the dialog', () => {
  const s = { mails: new Map<string, string>() };
  const none = { items: [], complete: true, unreadable: 0 };
  const codes = [
    { code: 20, text: 'Auftrag ausgeführt.' }, { code: 3060, text: 'Es liegen Warnungen vor.' },
    { code: 3076, text: 'Starke Kundenauthentifizierung nicht notwendig.' }, { code: 3010, text: '*Es liegen keine Nachrichten vor.' },
  ];
  assert.deepEqual(quietly(() => holdMails(s, none, codes)).bankSays, ['Es liegen keine Nachrichten vor.']);
  assert.deepEqual(quietly(() => holdMails(s, none)).bankSays, []);
  // One is there, or one could not be read: then the note is not about an empty list.
  assert.deepEqual(quietly(() => holdMails(s, { ...none, unreadable: 1 }, codes)).bankSays, []);
});

test('HKKAA: the document id alone, and only that message is taken from the answer', () => {
  const i = new MailReadInteraction('DOC:1');
  assert.equal(wire(i.createSegments(fakeConfig())[0]), "HKKAA:3:1+DOC?:1'");
  i.dialog = dialog;
  const r = quietly(() => i.handleClientResponse(answer(
    '0020::Ausgeführt', `HIKAA:5:1:3+DOC?:1+4+${bin('%PDF-1.4 eins')}+Post/Bedingungen.pdf'`, `HIKAA:6:1:3+DOC?:2+4+${bin('%PDF-1.4 zwei')}'`,
  ))) as ClientResponseWithResult;
  assert.equal(r.mailDocuments?.length, 1);
  assert.deepEqual([r.mailDocuments![0].fileName, r.mailDocuments![0].ext], ['Bedingungen.pdf', 'pdf']);
  assert.equal(Buffer.from(r.mailDocuments![0].data, 'base64').toString(), '%PDF-1.4 eins');
});

test('HIKAA v2: a message from the adviser, and the file name behind it', () => {
  const seg = decode(`HIKAA:5:2:3+D1+2+${bin('Guten Tag')}+J+Frau Weber:0201 1:::Antwort:Rückfrage zum Kredit+Nachricht.txt'`) as never;
  const d = readDocument(seg)!;
  assert.deepEqual([d.text, d.fileName, d.ext], ['Guten Tag', 'Nachricht.txt', 'txt']);
  const talk = readDocument(decode("HIKAA:5:2:3+D1+2++J+Frau Weber:::::Nur Text'") as never)!;
  assert.deepEqual([talk.text, talk.ext], ['Nur Text', 'txt']);
});

test('documents: the file says what it is; base64 PDFs unwrapped; an empty one is none', () => {
  const pdf = readDocument({ format: '2', document: '%PDF-1.7' })!;
  assert.deepEqual([pdf.ext, pdf.text], ['pdf', null]);
  const wrapped = readDocument({ format: '4', document: Buffer.from('%PDF-1.7 x').toString('base64') })!;
  assert.equal(Buffer.from(wrapped.data, 'base64').toString(), '%PDF-1.7 x');
  assert.equal(readDocument({ format: '9', document: 'abc' })!.ext, 'bin');
  assert.equal(readDocument({ document: '' }), null);
  assert.equal(readDocument({ format: '2', document: Buffer.from('Gebühr', 'utf8').toString('latin1') })!.text, 'Gebühr');
  assert.equal(readDocument({ format: '2', document: 'Gebühr' })!.text, 'Gebühr');
  assert.equal(readDocument({ format: '4', document: '%PDF', fileName: 'C:\\x\\..\\a.pdf' })!.fileName, 'a.pdf');
});

test('htmlText: the words, no markup, no scripts', () => {
  const html = '<html><head><title>T</title><style>p{}</style></head><body><h1>Hallo</h1><p>Eins &amp; zwei<br>Drei &#8364;&uuml;</p>'
    + '<script>alert(1)</script><ul><li>a<li>b</ul><!-- x --></body></html>';
  assert.equal(htmlText(html), 'Hallo\n\nEins & zwei\nDrei €ü\n\n• a\n• b');
  // An escaped tag comes out as text and stays text.
  assert.equal(htmlText('&lt;img src=x&gt;'), '<img src=x>');
});

// ---------------------------------------------------------------------------
// An Echtzeitüberweisung's status

test('HIIPSS as banks send it, and who may ask', () => {
  assert.equal(paramsOf("HIIPSS:110:1:4+1+1+1+35'")!.waitSeconds, 35);
  const dkb = paramsOf("HIIPSS:110:1:4+1+1+1+10:urn?:iso?:std?:iso?:20022?:tech?:xsd?:pain.001.001.03'")!;
  assert.equal(dkb.waitSeconds, 10);
  assert.equal(canAskInstant(fakeConfig(), ACCT), true);
  assert.equal(canAskInstant(fakeConfig({ upd: [] }), ACCT), false);
});

test('HKIPS: the account, a format and the id, escaped', () => {
  const i = new InstantStatusInteraction(ACCT, "A'1", BIC);
  assert.equal(
    wire(i.createSegments(fakeConfig())[0]),
    `HKIPS:3:1+${OWN_IBAN}:${BIC}:${ACCT}::280:43060967+urn?:iso?:std?:iso?:20022?:tech?:xsd?:pain.001.001.03+A?'1'`,
  );
});

test('HIIPS: only 7 is money arrived; another order\'s answer is not this one\'s', () => {
  assert.deepEqual(
    ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', undefined].map(instantOutcome),
    ['running', 'failed', 'running', 'running', 'returned', 'failed', 'arrived', 'failed', 'failed', 'unknown', 'unknown'],
  );
  const ask = (...segs: string[]) => {
    const i = new InstantStatusInteraction(ACCT, 'I-1', BIC);
    i.dialog = dialog;
    return quietly(() => i.handleClientResponse(answer('0020::Ausgeführt', ...segs))) as { instantOutcome?: string };
  };
  const hiips = (id: string, status: string) => `HIIPS:5:1:3+${OWN_IBAN}:${BIC}+urn?:x+${bin('<pain/>')}+${id}++${status}'`;
  assert.equal(ask(hiips('I-1', '7')).instantOutcome, 'arrived');
  assert.equal(ask(hiips('I-2', '7')).instantOutcome, 'unknown');
  assert.equal(ask(hiips('I-2', '2'), hiips('I-1', '7')).instantOutcome, 'arrived');
  assert.equal(ask().instantOutcome, 'unknown');
});

test('an Echtzeitüberweisung answered with an error keeps the id it was given', () => {
  const i = new SepaTransferInteraction(ACCT, {
    creditorName: 'A', creditorIban: 'DE89370400440532013000', amountCents: 100, purpose: '', debtorBic: BIC,
  }, true);
  i.dialog = dialog;
  const r = quietly(() => i.handleClientResponse(answer('9999::Status unbekannt', "HIIPZ:5:1:3+ID?+7++1'")));
  assert.equal(r.success, false);
  assert.deepEqual(instantOrderIdOf(r, INSTANT_SEG), { instantOrderId: 'ID+7' });
  assert.deepEqual(instantOrderIdOf(r, 'HKCCS'), {});
});
