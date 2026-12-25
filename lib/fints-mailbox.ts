// The Postfach at the bank: the list of messages waiting in it, and one of
// them with its document.
//
//   HKPOF v1/2 → HIPOF   Postfach-Nachrichtenliste               (HIPOFS)
//   HKKAA v1/2 → HIKAA   Postfach-Nachricht abrufen              (HIKAAS)
//
// Layouts from the specification (Rel. 2022, C.9.10.3 and C.9.10.4); the
// parameters checked against Atruvia's and GLS' own (phpFinTS' test data).
// A VR bank answered HKPOF with 3010 "*Es liegen keine Nachrichten vor" while
// its website's Postfach held Kontoauszüge and Rechnungsabschlüsse
// (2026-12-25). Atruvia offers v1 with one kind, 100 Kundenmitteilung, and v1
// has no field for older or archived ones: there is nothing else to ask for.
// A list with messages in it has not been seen from a real bank yet.
//
//   - The Postfach belongs to the login, not to an account: HKPOF names none.
//     Banks still grant it in each account's UPD, which is where the app
//     learns that this login has one.
//   - A message is fetched one at a time and only when the user opens it: the
//     bank may count it as delivered from then on.
//   - The receipt some messages ask for (HKQTG, "Quittung offen") is not sent:
//     it can be a legal statement. The list says that one is open.

import type { BankAnswer, FinTSConfig, Message, Segment } from 'lib-fints';
import {
  AlphaNumeric, Binary, CustomerOrderInteraction, DataGroup, InternationalAccountGroup, Numeric, SegmentDefinition, registerSegmentDefinition,
} from './fints-internals.js';
import type { ClientResponseWithResult, MailDocument, MailboxAnswer, PagedRead, SerializedMail } from './fints-types';
import type { Session } from './session';
import { PagedInteraction, type Round } from './fints-paged.ts';
import { dayKeyOf, newOrderRef } from './fints-orders.ts';
import { repairBankText } from './format.ts';

const flag = (name: string, minVersion?: number) => new AlphaNumeric(name, 0, 1, 1, minVersion);
const day = (name: string, minVersion?: number) => new AlphaNumeric(name, 0, 1, 8, minVersion);
const paramHeader = () => [
  new Numeric('maxTrans', 0, 1, 3),
  new Numeric('minSigs', 0, 1, 1),
  new Numeric('secClass', 0, 1, 1),
];

class HKPOF extends SegmentDefinition {
  static Id = 'HKPOF';
  constructor() { super(HKPOF.Id); }
  version = 2;
  elements = [
    new AlphaNumeric('type', 0, 1, 3),
    new AlphaNumeric('mailboxId', 0, 1, 256, 2),
    new AlphaNumeric('status', 0, 1, 1, 2),
    day('fromDate', 2),
    day('toDate', 2),
    new Numeric('maxEntries', 0, 1, 4),
    new AlphaNumeric('offset', 0, 1, 35),
  ];
  /** Asked for everything it has no element at all, and then no separator after its head either. */
  encode(segment: Segment): string {
    return super.encode(segment).replace(/^(HKPOF:\d+:\d+)\+'$/, "$1'");
  }
}

class HIPOF extends SegmentDefinition {
  static Id = 'HIPOF';
  constructor() { super(HIPOF.Id); }
  version = 2;
  elements = [
    new AlphaNumeric('documentId', 0, 1, 256),
    new AlphaNumeric('type', 0, 1, 3),
    new AlphaNumeric('subject', 0, 1, 80),
    day('date'),
    flag('fetched'),
    day('fetchedOn'),
    new AlphaNumeric('receipt', 0, 1, 1),
    day('receiptUntil'),
    day('receiptOn'),
    new InternationalAccountGroup('account', 0, 1),
    day('keptUntil'),
    new AlphaNumeric('mailboxId', 0, 1, 256, 2),
    new AlphaNumeric('status', 0, 1, 1, 2),
    // Formatinformation: Formattyp, -bezeichnung, -version.
    new DataGroup('formats', [
      new AlphaNumeric('type', 0, 1, 1), new AlphaNumeric('name', 0, 1, 10), new AlphaNumeric('version', 0, 1, 10),
    ], 0, 9),
  ];
}

class HIPOFS extends SegmentDefinition {
  static Id = 'HIPOFS';
  constructor() { super(HIPOFS.Id); }
  version = 2;
  elements = [
    ...paramHeader(),
    new DataGroup('params', [
      flag('typeAllowed'),
      flag('maxEntriesAllowed'),
      flag('mailboxIdAllowed', 2),
      flag('statusAllowed', 2),
      flag('rangeAllowed', 2),
      new AlphaNumeric('types', 0, 99, 64),
    ], 0, 1),
  ];
}

class HKKAA extends SegmentDefinition {
  static Id = 'HKKAA';
  constructor() { super(HKKAA.Id); }
  version = 2;
  elements = [
    new AlphaNumeric('documentId', 0, 1, 256),
    new AlphaNumeric('format', 0, 1, 1),
    new AlphaNumeric('allDocuments', 0, 1, 1),
    new Numeric('maxEntries', 0, 1, 4),
    new AlphaNumeric('offset', 0, 1, 35),
  ];
}

class HIKAA extends SegmentDefinition {
  static Id = 'HIKAA';
  constructor() { super(HIKAA.Id); }
  version = 2;
  elements = [
    new AlphaNumeric('documentId', 0, 1, 256),
    new AlphaNumeric('format', 0, 1, 1),
    new Binary('document', 0, 1),
    // Konversation: a message to and from an adviser. Read, never answered.
    flag('answerable', 2),
    new DataGroup('conversation', [
      new AlphaNumeric('adviser', 0, 1, 35), new AlphaNumeric('phone', 0, 1, 35), new AlphaNumeric('fax', 0, 1, 35),
      new AlphaNumeric('email', 0, 1, 35), new AlphaNumeric('answer', 0, 1), new AlphaNumeric('text', 0, 1),
      new AlphaNumeric('fileName', 0, 1, 256),
    ], 0, 1, 2),
    new AlphaNumeric('fileName', 0, 1, 256),
    new DataGroup('at', [new AlphaNumeric('date', 0, 1, 8), new AlphaNumeric('time', 0, 1, 6)], 0, 1),
    new InternationalAccountGroup('account', 0, 1),
    new Binary('receiptCode', 0, 1),
  ];
}

for (const def of [new HKPOF(), new HIPOF(), new HIPOFS(), new HKKAA(), new HIKAA()]) registerSegmentDefinition(def);

/** Whether the login has a Postfach the app can read: both segments in the BPD, both granted on some account. */
export function hasMailbox(config: FinTSConfig): boolean {
  if (!config.isTransactionSupported(HKPOF.Id) || !config.isTransactionSupported(HKKAA.Id)) return false;
  const accounts = config.bankingInformation?.upd?.bankAccounts ?? [];
  const granted = (segId: string) => accounts.some((a) => a.allowedTransactions?.some((t) => t.transId === segId));
  return granted(HKPOF.Id) && granted(HKKAA.Id);
}

type PofFields = {
  documentId?: string; type?: string; subject?: string; date?: string; fetched?: string; receipt?: string;
  receiptUntil?: string; keptUntil?: string;
};

export type ReadMail = { mail: Omit<SerializedMail, 'ref'>; documentId: string };

/** The bank's names for its kinds of message, from HIPOFS ("100;Kundenmitteilung"). */
export function mailTypes(config: FinTSConfig): Map<string, string> {
  const raw = config.getTransactionParameters<{ types?: string | string[] }>(HKPOF.Id)?.types;
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  return new Map(list.filter(Boolean).map((t): [string, string] => {
    const at = t.indexOf(';');
    return at < 0 ? [t.trim(), ''] : [t.slice(0, at).trim(), repairBankText(t.slice(at + 1)).trim()];
  }));
}

export function readMail(seg: PofFields, types: Map<string, string>): ReadMail | null {
  const documentId = seg.documentId?.trim();
  if (!documentId) return null;
  return {
    documentId,
    mail: {
      subject: repairBankText(seg.subject ?? '').trim(),
      kind: types.get(seg.type?.trim() ?? '') || null,
      date: dayKeyOf(seg.date),
      read: seg.fetched?.trim().toUpperCase() === 'J',
      receiptOpen: seg.receipt?.trim() === '2',
      receiptUntil: dayKeyOf(seg.receiptUntil),
      keptUntil: dayKeyOf(seg.keptUntil),
    },
  };
}

export class MailListInteraction extends PagedInteraction<ReadMail> {
  private types: Map<string, string> = new Map();

  constructor(next?: Round<ReadMail>) {
    super(HKPOF.Id, HIPOF.Id, next);
  }

  protected again(next: Round<ReadMail>) {
    return new MailListInteraction(next);
  }

  createSegments(config: FinTSConfig): Segment[] {
    this.types = mailTypes(config);
    return [{
      header: { segId: HKPOF.Id, segNr: 0, version: config.getMaxSupportedTransactionVersion(HKPOF.Id) ?? 1 },
      offset: this.offset,
    } as unknown as Segment];
  }

  handleResponse(response: Message): void {
    for (const seg of response.findAllSegments<Segment & PofFields>(HIPOF.Id)) {
      const mail = readMail(seg, this.types);
      if (mail) this.read.items.push(mail);
      else this.read.unreadable++;
    }
    this.read.unreadable += response.findAllUnknownSegments(HIPOF.Id).length;
  }
}

/** Notes about the approval, the dialog or the paging: they say nothing about the Postfach. */
const NOT_ABOUT_MAIL = new Set([3040, 3050, 3060, 3072, 3076, 3905, 3920, 3955, 3956, 3957]);

/** The bank's own notes on an answer without a message ("*Es liegen keine Nachrichten vor"), each once, without Atruvia's leading asterisk. */
function notesOf(answers: readonly BankAnswer[] | undefined): string[] {
  return [...new Set((answers ?? [])
    .filter((a) => a.code >= 3000 && a.code < 4000 && !NOT_ABOUT_MAIL.has(a.code))
    .map((a) => repairBankText(a.text ?? '').replace(/^[\s*]+/, '').trim())
    .filter(Boolean))];
}

/**
 * The list for the browser, newest first; the bank's document ids stay in the
 * session. No message is not the same as an empty Postfach: a bank may keep
 * more in its online banking than it hands out here (a VR bank's Kontoauszüge,
 * say), so its own words go along.
 */
export function holdMails(s: Pick<Session, 'mails'>, read: PagedRead<ReadMail>, answers?: readonly BankAnswer[]): MailboxAnswer {
  s.mails.clear();
  const mails = read.items.map(({ mail, documentId }): SerializedMail => {
    const ref = newOrderRef();
    s.mails.set(ref, documentId);
    return { ...mail, ref };
  }).sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
  console.log(`[mailbox] ${HKPOF.Id} mails=${mails.length} unreadable=${read.unreadable} complete=${read.complete}`);
  return { mails, complete: read.complete, unreadable: read.unreadable, bankSays: mails.length || read.unreadable ? [] : notesOf(answers) };
}

type KaaFields = {
  documentId?: string; format?: string; document?: string; fileName?: string;
  conversation?: { text?: string };
};

/** Formattyp → what kind of file it is. */
const FORMATS: Record<string, { mime: string; ext: string }> = {
  2: { mime: 'text/plain', ext: 'txt' },
  3: { mime: 'text/html', ext: 'html' },
  4: { mime: 'application/pdf', ext: 'pdf' },
  5: { mime: 'application/xml', ext: 'xml' },
  6: { mime: 'text/csv', ext: 'csv' },
  7: { mime: 'application/zip', ext: 'zip' },
};
const OTHER = { mime: 'application/octet-stream', ext: 'bin' };

const startsWith = (b: Buffer, text: string) => b.subarray(0, text.length).toString('latin1') === text;

/** A document's text: UTF-8 where it is valid, else Windows' Latin (ISO 8859-1 with € and „“ in it). */
function textOf(b: Buffer): string {
  const text = b.toString('utf8');
  return text.includes('\ufffd') ? new TextDecoder('windows-1252').decode(b) : text.replace(/^\ufeff/, '');
}

const ENTITIES: Record<string, string> = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', auml: 'ä', ouml: 'ö', uuml: 'ü', Auml: 'Ä', Ouml: 'Ö', Uuml: 'Ü',
  szlig: 'ß', euro: '€', sect: '§', ndash: '–', mdash: '—', bdquo: '„', ldquo: '“', rdquo: '”', hellip: '…', bull: '•', middot: '·',
};

/** Markup as the words in it. The page shows text only: a document from outside is never rendered. */
export function htmlText(html: string): string {
  const point = (n: number) => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '');
  return html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|head|title)\b[\s\S]*?<\/\1\s*>/gi, '')
    .replace(/\s+/g, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '\n• ')
    .replace(/<\/(p|div|h[1-6]|tr|table|ul|ol|section|article)\s*>/gi, '\n\n')
    .replace(/<\/t[dh]\s*>/gi, ' ')
    .replace(/<[^>]*>/g, '')
    .replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]+));/gi, (whole, dec, hex, name) => (
      dec ? point(Number(dec)) : hex ? point(parseInt(hex, 16)) : ENTITIES[name] ?? whole))
    .replace(/[ \t]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** One HIKAA as the browser gets it; null when it carries nothing. */
export function readDocument(seg: KaaFields): MailDocument | null {
  const talk = repairBankText(seg.conversation?.text ?? '').trim();
  let bytes = Buffer.from(seg.document ?? '', 'latin1');
  // A PDF wrapped in base64 inside the binary field, as some banks send their Kontoauszüge.
  if (startsWith(bytes, 'JVBERi')) {
    const inner = Buffer.from(bytes.toString('latin1'), 'base64');
    if (startsWith(inner, '%PDF')) bytes = inner;
  }
  if (!bytes.length) {
    return talk ? { fileName: null, ext: 'txt', mime: 'text/plain', text: talk, data: Buffer.from(talk, 'utf8').toString('base64') } : null;
  }
  const type = startsWith(bytes, '%PDF') ? FORMATS[4] : FORMATS[seg.format?.trim() ?? ''] ?? OTHER;
  const text = type.ext === 'txt' ? textOf(bytes).replace(/\r\n?/g, '\n').trim()
    : type.ext === 'html' ? htmlText(textOf(bytes)) : null;
  return {
    // The name alone: a path in it is the bank's, not this computer's.
    fileName: repairBankText(seg.fileName ?? '').replace(/^.*[\\/]/, '').trim() || null,
    ext: type.ext,
    mime: type.mime,
    text,
    data: bytes.toString('base64'),
  };
}

/** HKKAA: one message of the last list, by the bank's own document id. */
export class MailReadInteraction extends CustomerOrderInteraction {
  readonly documentId: string;

  constructor(documentId: string) {
    super(HKKAA.Id, HIKAA.Id);
    this.documentId = documentId;
  }

  createSegments(config: FinTSConfig): Segment[] {
    // No Formattyp: the bank sends the document as it keeps it.
    return [{
      header: { segId: HKKAA.Id, segNr: 0, version: config.getMaxSupportedTransactionVersion(HKKAA.Id) ?? 1 },
      documentId: this.documentId,
    } as unknown as Segment];
  }

  handleResponse(response: Message, clientResponse: ClientResponseWithResult): void {
    clientResponse.mailDocuments = response.findAllSegments<Segment & KaaFields>(HIKAA.Id)
      // One was asked for; whatever else a bank sends along is not this message.
      .filter((seg) => !seg.documentId?.trim() || seg.documentId.trim() === this.documentId)
      .map(readDocument)
      .filter((d): d is MailDocument => !!d);
  }
}
