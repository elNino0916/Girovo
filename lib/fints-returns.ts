// SEPA direct debits taken from the account: the bank's list of the ones that
// can be returned, and returning one.
//
//   HKDSB v1 → HIDSB   Bestand rückgabefähiger SEPA-Lastschriften  (HIDSBS)
//   HKDSW v1           SEPA-Lastschriftwiderspruch                 (HIDSWS)
//
// Layouts from the specification ("FinTS 3.0 Messages – Multibankfähige
// Geschäftsvorfälle", Rel. 2022, C.10.2.5) and its data dictionary, checked
// against the parameter segments of real banks (two Sparkassen, DKB,
// Atruvia/GLS) in phpFinTS' test data. Not tried against a real bank yet.
//
//   - Banks differ in what a return must name (HIDSWS "Senden der
//     Auftragsdaten erforderlich"): Sparkassen want the Auftragsidentifikation
//     only, which their list alone hands out; Volksbanken want the direct
//     debit's own data. Either way a return starts from an entry of the list,
//     and sends back what the bank said about it, unchanged. Where the bank's
//     word is missing (a device remembered from before the app read it), both
//     are sent, which answers either.
//   - The list may name debits still to come (a Buchungszeitpunkt in the
//     future); those can be returned as well.
//   - The Rückgabegrund: MD06, the customer objects to a debit they had
//     authorised, or MD01, there never was a mandate. Optional in the
//     specification; sent, because it decides which deadline applies.
//   - Nothing comes back but the return codes.

import type { FinTSConfig, Message, Segment } from 'lib-fints';
import {
  AlphaNumeric, CustomerOrderInteraction, DataGroup, InternationalAccountGroup, Numeric, SegmentDefinition, internationalAccount,
  registerSegmentDefinition,
} from './fints-internals.js';
import type { DirectDebitsAnswer, PagedRead, ReturnCaps, ReturnReason, SerializedDirectDebit } from './fints-types';
import type { Session } from './session';
import { bankAccountOf } from './account-key.ts';
import { PagedInteraction, type Round } from './fints-paged.ts';
import { dayKeyOf, newOrderRef } from './fints-orders.ts';
import { repairBankText } from './format.ts';

const flag = (name: string) => new AlphaNumeric(name, 0, 1, 1);
const paramHeader = () => [
  new Numeric('maxTrans', 0, 1, 3),
  new Numeric('minSigs', 0, 1, 1),
  new Numeric('secClass', 0, 1, 1),
];
/** Betrag (Wert:Währung), as text: sent back exactly as it came. */
const money = (name: string) => new DataGroup(name, [new AlphaNumeric('value', 0, 1, 16), new AlphaNumeric('currency', 0, 1, 3)], 0, 1);

/** The direct debit itself: the same elements in the bank's list and in a return. */
const debit = () => [
  new InternationalAccountGroup('account', 0, 1),
  // Buchungszeitpunkt (Datum:Uhrzeit).
  new DataGroup('booked', [new AlphaNumeric('date', 0, 1, 8), new AlphaNumeric('time', 0, 1, 6)], 0, 1),
  money('amount'),
  new InternationalAccountGroup('payee', 0, 1),
  new AlphaNumeric('payeeName', 0, 1, 140),
  new AlphaNumeric('purposeCode', 0, 1, 35),
  new AlphaNumeric('e2eReference', 0, 1, 35),
  new AlphaNumeric('mandateReference', 0, 1, 35),
  new AlphaNumeric('creditorId', 0, 1, 35),
];

class HKDSB extends SegmentDefinition {
  static Id = 'HKDSB';
  constructor() { super(HKDSB.Id); }
  version = 1;
  elements = [
    new InternationalAccountGroup('account', 1, 1),
    new AlphaNumeric('fromDate', 0, 1, 8),
    new AlphaNumeric('toDate', 0, 1, 8),
    new Numeric('maxEntries', 0, 1, 4),
    new AlphaNumeric('offset', 0, 1, 35),
  ];
}

class HIDSB extends SegmentDefinition {
  static Id = 'HIDSB';
  constructor() { super(HIDSB.Id); }
  version = 1;
  elements = [
    ...debit(),
    new AlphaNumeric('purpose', 0, 1, 140),
    new AlphaNumeric('orderId', 0, 1, 99),
    new AlphaNumeric('valueDate', 0, 1, 8),
    flag('returned'),
    new AlphaNumeric('returnedOn', 0, 1, 8),
  ];
}

class HIDSBS extends SegmentDefinition {
  static Id = 'HIDSBS';
  constructor() { super(HIDSBS.Id); }
  version = 1;
  elements = [
    ...paramHeader(),
    new DataGroup('params', [flag('maxEntriesAllowed'), flag('rangeAllowed'), new Numeric('days', 0, 1, 4)], 0, 1),
  ];
}

class HKDSW extends SegmentDefinition {
  static Id = 'HKDSW';
  constructor() { super(HKDSW.Id); }
  version = 1;
  elements = [
    ...debit(),
    new AlphaNumeric('reason', 0, 1, 4),
    new AlphaNumeric('purpose', 0, 1, 140),
    new AlphaNumeric('orderId', 0, 1, 99),
  ];
}

class HIDSWS extends SegmentDefinition {
  static Id = 'HIDSWS';
  constructor() { super(HIDSWS.Id); }
  version = 1;
  elements = [
    ...paramHeader(),
    // Rückgabepreis is an amount within the group: its two parts follow on.
    new DataGroup('params', [
      flag('orderDataRequired'), new AlphaNumeric('fee', 0, 1, 16), new AlphaNumeric('feeCurrency', 0, 1, 3),
    ], 0, 1),
  ];
}

for (const def of [new HKDSB(), new HIDSB(), new HIDSBS(), new HKDSW(), new HIDSWS()]) registerSegmentDefinition(def);

type ReturnParams = { orderDataRequired?: string; fee?: string; feeCurrency?: string };

/** "12,34" or "50," → 12.34; null when it is no amount. */
export function finTsAmount(raw: string | undefined | null): number | null {
  const s = String(raw ?? '').trim();
  if (!/^\d{1,13}(,\d{0,2})?$/.test(s)) return null;
  return Number(s.replace(',', '.'));
}

const returnParams = (config: FinTSConfig) => config.getTransactionParameters<ReturnParams>(HKDSW.Id);

/** What the account can do with its direct debits; null where the bank does not list them. */
export function returnCaps(config: FinTSConfig, accountNumber: string): ReturnCaps | null {
  let account;
  try {
    account = bankAccountOf(config, accountNumber);
  } catch {
    return null;
  }
  const can = (segId: string) => config.isTransactionSupported(segId)
    && !!account.allowedTransactions?.find((t) => t.transId === segId);
  // A return names an entry of the list: the return alone has nothing to start from.
  if (!can(HKDSB.Id)) return null;
  const params = returnParams(config);
  const amount = finTsAmount(params?.fee);
  return {
    return: can(HKDSW.Id),
    fee: amount ? { amount, currency: params?.feeCurrency || 'EUR' } : null,
  };
}

type DebitFields = {
  account?: Record<string, unknown>;
  booked?: { date?: string; time?: string };
  amount?: { value?: string; currency?: string };
  payee?: { iban?: string } & Record<string, unknown>;
  payeeName?: string;
  purposeCode?: string;
  e2eReference?: string;
  mandateReference?: string;
  creditorId?: string;
  purpose?: string;
  orderId?: string;
  returned?: string;
  returnedOn?: string;
};

/** One entry as read: what the screen shows, and what a return sends back. The raw part never leaves the server. */
export type ReadDirectDebit = { debit: Omit<SerializedDirectDebit, 'ref' | 'returnable'>; raw: DebitFields };

const clean = (s: string | undefined) => repairBankText(String(s ?? '')).replace(/\s+/g, ' ').trim();

/** One HIDSB; null when it names no amount or no day. */
export function readDirectDebit(seg: DebitFields): ReadDirectDebit | null {
  const amount = finTsAmount(seg.amount?.value);
  const bookedOn = dayKeyOf(seg.booked?.date);
  if (amount === null || !bookedOn) return null;
  return {
    debit: {
      name: clean(seg.payeeName),
      iban: seg.payee?.iban?.replace(/\s+/g, '').toUpperCase() || '',
      amount,
      currency: seg.amount?.currency || 'EUR',
      bookedOn,
      purpose: clean(seg.purpose),
      e2eReference: seg.e2eReference?.trim() || '',
      mandateReference: seg.mandateReference?.trim() || '',
      creditorId: seg.creditorId?.trim() || '',
      returned: seg.returned?.trim().toUpperCase() === 'J',
      returnedOn: dayKeyOf(seg.returnedOn),
    },
    raw: seg,
  };
}

/** The account as this app names it to the bank. */
function ownAccount(config: FinTSConfig, accountNumber: string, segId: string, bic: string | undefined) {
  const account = bankAccountOf(config, accountNumber);
  if (!config.isAccountTransactionSupported(account, segId)) {
    throw Error(`Account ${accountNumber} does not support business transaction '${segId}'`);
  }
  return { ...internationalAccount(config, account), bic: bic || undefined };
}

/** HKDSB: every direct debit the bank would still take back, as far as it keeps them. */
export class DirectDebitListInteraction extends PagedInteraction<ReadDirectDebit> {
  readonly accountNumber: string;
  readonly bic: string | undefined;

  constructor(accountNumber: string, bic?: string, next?: Round<ReadDirectDebit>) {
    super(HKDSB.Id, HIDSB.Id, next);
    this.accountNumber = accountNumber;
    this.bic = bic;
  }

  protected again(next: Round<ReadDirectDebit>) {
    return new DirectDebitListInteraction(this.accountNumber, this.bic, next);
  }

  createSegments(config: FinTSConfig): Segment[] {
    // No period: without one the bank lists all it keeps.
    return [{
      header: { segId: HKDSB.Id, segNr: 0, version: 1 },
      account: ownAccount(config, this.accountNumber, HKDSB.Id, this.bic),
      offset: this.offset,
    } as unknown as Segment];
  }

  handleResponse(response: Message): void {
    for (const seg of response.findAllSegments<Segment & DebitFields>(HIDSB.Id)) {
      const entry = readDirectDebit(seg);
      if (entry) this.read.items.push(entry);
      else this.read.unreadable++;
    }
    this.read.unreadable += response.findAllUnknownSegments(HIDSB.Id).length;
  }
}

/** Whether the bank takes the Auftragsidentifikation alone. */
const idSuffices = (config: FinTSConfig) => returnParams(config)?.orderDataRequired?.trim().toUpperCase() === 'N';

/** Whether a return can name this entry in the way the bank asks for. */
export function canName(config: FinTSConfig, raw: DebitFields): boolean {
  if (idSuffices(config)) return !!raw.orderId?.trim();
  return !!(raw.booked?.date && raw.amount?.value && raw.payee?.iban && raw.payeeName?.trim());
}

/** HKDSW for an entry of the last list read. */
export class DirectDebitReturnInteraction extends CustomerOrderInteraction {
  readonly accountNumber: string;
  readonly entry: ReadDirectDebit;
  readonly reason: ReturnReason;
  readonly bic: string | undefined;

  constructor(accountNumber: string, entry: ReadDirectDebit, reason: ReturnReason, bic?: string) {
    super(HKDSW.Id, '');
    this.accountNumber = accountNumber;
    this.entry = entry;
    this.reason = reason;
    this.bic = bic;
  }

  createSegments(config: FinTSConfig): Segment[] {
    const own = ownAccount(config, this.accountNumber, HKDSW.Id, this.bic);
    const { raw } = this.entry;
    if (!canName(config, raw)) throw Error('HKDSW: this direct debit cannot be named');
    const data = idSuffices(config) ? {} : {
      booked: raw.booked,
      amount: raw.amount,
      payee: raw.payee,
      payeeName: raw.payeeName,
      purposeCode: raw.purposeCode,
      e2eReference: raw.e2eReference,
      mandateReference: raw.mandateReference,
      creditorId: raw.creditorId,
      // The one free text among them: a line break cannot go back in this element.
      purpose: raw.purpose?.replace(/[\r\n]+/g, ' ').trim(),
    };
    return [{
      header: { segId: HKDSW.Id, segNr: 0, version: 1 },
      account: raw.account?.iban ? raw.account : own,
      ...data,
      reason: this.reason,
      orderId: raw.orderId?.trim() || undefined,
    } as unknown as Segment];
  }

  handleResponse(): void {
    // HKDSW has no answer segment: the return codes say it all.
  }
}

/** An entry in the session, under its handle: a return sends its raw data back. */
export type HeldDirectDebit = ReadDirectDebit & { accountNumber: string };

/**
 * Keeps a fresh list in the session, replacing the account's last one, and
 * answers it for the browser, newest first. Counts only in the log.
 */
export function holdDirectDebits(
  s: Pick<Session, 'client' | 'directDebits'>,
  accountNumber: string,
  read: PagedRead<ReadDirectDebit>,
): DirectDebitsAnswer {
  for (const [ref, held] of s.directDebits) if (held.accountNumber === accountNumber) s.directDebits.delete(ref);
  const canReturn = !!returnCaps(s.client.config, accountNumber)?.return;
  const debits = read.items.map((entry): SerializedDirectDebit => {
    const ref = newOrderRef();
    s.directDebits.set(ref, { ...entry, accountNumber });
    return { ...entry.debit, ref, returnable: canReturn && !entry.debit.returned && canName(s.client.config, entry.raw) };
  }).sort((a, b) => b.bookedOn.localeCompare(a.bookedOn));
  console.log(`[returns] ${HKDSB.Id} debits=${debits.length} unreadable=${read.unreadable} complete=${read.complete}`);
  return { debits, complete: read.complete, unreadable: read.unreadable };
}
