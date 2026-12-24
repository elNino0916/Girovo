// Kreditkartenumsätze over DKKKU (6.0): the Sparkassen's own business
// transaction for a credit card's bookings, offered where a card account has
// neither HKCAZ nor HKKAZ (lib/fints-statements.ts picks it then).
//
// lib-fints brings the request (DKKKU v2) and the answer's frame (DIKKU v2),
// and an interaction of its own — whose reading splits each booking at every
// ':' (an escaped '?:' in a Verwendungszweck breaks it apart) and answers in
// a shape of its own. Here only the reading is replaced: each booking is split
// the way FinTS escapes it (lib-fints' splitBySeparator), and the answer is
// the Statement lib-fints' MT940 and camt readers give, so the Umsätze list,
// the kept Umsätze, the Kontostand and an approval's continuation
// (getAccountStatementsWithTan) all take it as they take any other.
//
// DKKKU is not in the FinTS catalogue; its fields follow hbci4java
// (hbci-300.xml, KreditkartenUmsatz / GVRKreditkartenUmsatz), which several
// institutes answer to:
//   0 card number   1 Buchungsdatum   2 Umsatzdatum     3 reference
//   4 original amount  5 its currency  6 its C/D      7 exchange rate
//   8 amount        9 currency       10 C/D           11 purpose (the shop)
//   12 location     13–19 details    20 finalized     …
//
// HKKKU v1 → HIKKU is its successor in the FinTS catalogue (DK G112), the only
// one some banks offer (Postbank): the same frame, its bookings in an order of
// their own (readCardEntry). DKKKU goes first where an account has both, being
// the one tried on real accounts.
//
// HKKKS v1 → HIKKS (same source, C.12.2; the layout as hbci4java's catalogue
// has it) is a card's balance on its own, asked where the account has no HKSAL.
//
// Dates come as yyyymmdd and, from some institutes, as yyyy-mm-dd; amounts as
// "12,34" with C/D beside them, and from some with a sign as well.

import type {
  AccountBalanceResponse, BankAccount, Balance, FinTSConfig, Message, Segment, Statement, StatementResponse, Transaction,
} from 'lib-fints';
import {
  AlphaNumeric, CreditCardStatementInteraction, CreditCardStatementInteractionHKKKU, CustomerOrderInteraction, DataGroup,
  InternationalAccountGroup, Numeric, SegmentDefinition, internationalAccount, registerSegmentDefinition, splitBySeparator,
} from './fints-internals.js';
import { bankAccountOf } from './account-key.ts';
import { msgs } from './i18n/index.ts';

export const CARD_STATEMENT_SEG = 'DKKKU';
export const CARD_STATEMENT_SEG_HK = 'HKKKU';

/** What a card account's Umsätze are asked with; null when it has neither. */
export function cardSegment(config: FinTSConfig, account: BankAccount): string | null {
  return [CARD_STATEMENT_SEG, CARD_STATEMENT_SEG_HK].find((id) => config.isAccountTransactionSupported(account, id)) ?? null;
}

/** A DIKKU segment as lib-fints decodes it: the bookings stay raw data groups. */
type DikkuSegment = Segment & {
  accountNumber?: string;
  balance?: { creditDebit?: string; amount?: { value?: number; currency?: string }; date?: Date; time?: Date };
  transactions?: string[];
};

/** One booking from a DIKKU data group, read; null when it carries no date or no amount. */
export type CardBooking = {
  bookingDate: Date;
  valueDate: Date;
  amount: number;
  currency: string;
  shop: string;
  location: string;
  reference: string;
  original: { amount: number; currency: string; rate: number | null } | null;
};

/** Undoes FinTS' escaping: '?' before a separator, a '?' or an '@' stands for that character. */
const unescape = (s: string): string => s.replace(/\?([?:+'@])/g, '$1').trim();

/** yyyymmdd or yyyy-mm-dd, as the local day — the way lib-fints' MT940 reader dates a booking. */
export function cardDay(text: string | undefined): Date | null {
  const m = /^(\d{4})-?(\d{2})-?(\d{2})$/.exec((text ?? '').trim());
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const day = new Date(y, mo - 1, d);
  return day.getFullYear() === y && day.getMonth() === mo - 1 && day.getDate() === d ? day : null;
}

/**
 * An amount as the card answers it — "1.234,56", "12,34", "-12,34" or
 * "12.34" — signed by C/D where the bank says which: a debit is negative
 * whatever sign the figure carried. Null when it is no number.
 */
export function cardAmount(text: string | undefined, creditDebit: string | undefined): number | null {
  let s = (text ?? '').replace(/\s/g, '');
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  // FinTS writes a whole amount with its separator and nothing after it ("50,").
  if (!/^[+-]?\d+(\.\d*)?$/.test(s)) return null;
  const value = Number(s);
  if (!Number.isFinite(value)) return null;
  const cd = (creditDebit ?? '').trim().toUpperCase();
  if (cd === 'D') return -Math.abs(value);
  if (cd === 'C') return Math.abs(value);
  return value;
}

/** One booking's data group (raw, as DIKKU carries it), read. */
export function readCardBooking(raw: string): CardBooking | null {
  const f = splitBySeparator(raw, ':').map(unescape);
  const bookingDate = cardDay(f[1]);
  const valueDate = cardDay(f[2]) ?? bookingDate;
  const amount = cardAmount(f[8], f[10]);
  if (!bookingDate || !valueDate || amount === null) return null;
  const currency = (f[9] || 'EUR').toUpperCase();
  const originalAmount = cardAmount(f[4], f[6]);
  const originalCurrency = (f[5] ?? '').toUpperCase();
  const rate = cardAmount(f[7], undefined);
  return {
    bookingDate,
    valueDate,
    amount,
    currency,
    shop: f[11] ?? '',
    location: f[12] ?? '',
    reference: f[3] ?? '',
    // Only a payment in another currency says what it was there.
    original: originalAmount !== null && /^[A-Z]{3}$/.test(originalCurrency) && originalCurrency !== currency
      ? { amount: originalAmount, currency: originalCurrency, rate: rate && rate > 0 ? Math.abs(rate) : null }
      : null,
  };
}

/**
 * One booking of HIKKU, read. Its fields: 1 receipt, 2 booking and 4 value
 * day; 5–8 original amount, currency, C/D and rate; 9–11 the booked amount;
 * 12–19 text; 20 country; 21 shop; 24 reference.
 */
export function readCardEntry(raw: string): CardBooking | null {
  const f = splitBySeparator(raw, ':').map(unescape);
  const bookingDate = cardDay(f[2]) ?? cardDay(f[1]);
  const amount = cardAmount(f[9], f[11]);
  if (!bookingDate || amount === null) return null;
  const currency = (f[10] || 'EUR').toUpperCase();
  const originalAmount = cardAmount(f[5], f[7]);
  const originalCurrency = (f[6] ?? '').toUpperCase();
  const rate = cardAmount(f[8], undefined);
  const text = f.slice(12, 20).filter(Boolean);
  return {
    bookingDate,
    valueDate: cardDay(f[4]) ?? bookingDate,
    amount,
    currency,
    // A bank that leaves the shop's own field empty names it in the first line.
    shop: f[21] || (text.shift() ?? ''),
    location: [...text, f[20]].filter(Boolean).join(' '),
    reference: f[24] ?? '',
    original: originalAmount !== null && /^[A-Z]{3}$/.test(originalCurrency) && originalCurrency !== currency
      ? { amount: originalAmount, currency: originalCurrency, rate: rate && rate > 0 ? Math.abs(rate) : null }
      : null,
  };
}

/** A card booking as lib-fints' statement readers give one: the shop as the counterparty. */
function asTransaction(b: CardBooking): Transaction {
  const said = msgs().transactions.api;
  const foreign = b.original ? said.cardForeign(Math.abs(b.original.amount), b.original.currency, b.original.rate) : '';
  return {
    valueDate: b.valueDate,
    entryDate: b.bookingDate,
    fundsCode: '',
    amount: b.amount,
    transactionType: '',
    customerReference: '',
    bankReference: b.reference,
    bookingText: said.cardBooking,
    remoteName: b.shop,
    purpose: [b.location, foreign].filter(Boolean).join(' · '),
  };
}

/** The card's balance from DIKKU, signed: what is owed is negative. */
function balanceOf(seg: DikkuSegment | undefined, fallbackCurrency: string): Balance | null {
  const bal = seg?.balance;
  const value = bal?.amount?.value;
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const date = bal?.date instanceof Date && !Number.isNaN(bal.date.getTime()) ? new Date(bal.date) : new Date();
  return {
    value: (bal?.creditDebit ?? '').toUpperCase() === 'D' ? -Math.abs(value) : Math.abs(value),
    currency: bal?.amount?.currency || fallbackCurrency,
    date,
  };
}

/**
 * The DIKKU segments of one answer as one Statement. A long list spread over
 * several messages arrives as several DIKKU — the balance in each, the
 * bookings not. The opening balance is unknown: it is marked as invented
 * (0 on the closing day, lib/serialize.ts statementBlocks), never a figure
 * the Kontoverlauf could check against.
 */
export function cardStatements(segments: readonly DikkuSegment[], read: (raw: string) => CardBooking | null = readCardBooking): { statements: Statement[]; unread: number } {
  const raws = segments.flatMap((s) => (Array.isArray(s.transactions) ? s.transactions : []));
  const bookings: CardBooking[] = [];
  let unread = 0;
  for (const raw of raws) {
    const b = typeof raw === 'string' ? read(raw) : null;
    if (b) bookings.push(b);
    else unread++;
  }
  if (!segments.length) return { statements: [], unread };
  const currency = bookings[0]?.currency || 'EUR';
  const closing = balanceOf(segments[0], currency);
  const statement = {
    account: segments[0]?.accountNumber,
    transactions: bookings.map(asTransaction),
    ...(closing
      ? { closingBalance: closing, openingBalance: { value: 0, currency: closing.currency, date: closing.date } }
      : {}),
  } as Statement;
  return { statements: [statement], unread };
}

/**
 * lib-fints' DKKKU request, read here (see the top of this file); a long list's
 * further pages arrive after an approval as without one (lib-fints).
 */
export class CardStatementInteraction extends CreditCardStatementInteraction {
  handleResponse(response: Message, answer: Parameters<CreditCardStatementInteraction['handleResponse']>[1]): void {
    // Answered as a statement answer, not lib-fints' own card shape (see the top of this file).
    const clientResponse = answer as unknown as StatementResponse;
    const segments = response.findAllSegments<DikkuSegment>('DIKKU');
    try {
      const { statements, unread } = cardStatements(segments);
      clientResponse.statements = statements;
      // Counts only — never a shop, an amount or a card number.
      console.log(`[stmt-card] segs=${segments.length} tx=${statements[0]?.transactions.length ?? 0}${unread ? ` unread=${unread}` : ''}`);
    } catch (err) {
      console.warn('[stmt-card] DIKKU not readable:', (err as Error)?.message || err);
      clientResponse.statements = [];
    }
  }
}

type HikkuSegment = Segment & { cardNumber?: string; balance?: DikkuSegment['balance']; entries?: string[] };

/** The same over HKKKU: lib-fints' request, its answer read here. */
export class CardStatementInteractionHK extends CreditCardStatementInteractionHKKKU {
  handleResponse(response: Message, answer: Parameters<CreditCardStatementInteractionHKKKU['handleResponse']>[1]): void {
    const clientResponse = answer as unknown as StatementResponse;
    const segments = response.findAllSegments<HikkuSegment>('HIKKU');
    try {
      const { statements, unread } = cardStatements(
        segments.map((s) => ({ header: s.header, accountNumber: s.cardNumber, balance: s.balance, transactions: s.entries })), readCardEntry,
      );
      clientResponse.statements = statements;
      console.log(`[stmt-card] segs=${segments.length} tx=${statements[0]?.transactions.length ?? 0}${unread ? ` unread=${unread}` : ''}`);
    } catch (err) {
      console.warn('[stmt-card] HIKKU not readable:', (err as Error)?.message || err);
      clientResponse.statements = [];
    }
  }
}

// ---------------------------------------------------------------------------
// The balance on its own
// ---------------------------------------------------------------------------

class HKKKS extends SegmentDefinition {
  static Id = 'HKKKS';
  constructor() { super(HKKKS.Id); }
  version = 1;
  elements = [
    new InternationalAccountGroup('account', 0, 1),
    new AlphaNumeric('cardNumber', 1, 1, 30),
    new AlphaNumeric('subAccountId', 0, 1, 30),
  ];
}

class HIKKS extends SegmentDefinition {
  static Id = 'HIKKS';
  constructor() { super(HIKKS.Id); }
  version = 1;
  elements = [
    new AlphaNumeric('cardNumber', 0, 1, 30),
    new AlphaNumeric('subAccountId', 0, 1, 30),
    new DataGroup('balance', [
      new AlphaNumeric('creditDebit', 0, 1, 1), new AlphaNumeric('value', 0, 1, 16), new AlphaNumeric('currency', 0, 1, 3),
      new AlphaNumeric('date', 0, 1, 8), new AlphaNumeric('time', 0, 1, 6),
    ], 0, 1),
    new DataGroup('available', [
      new AlphaNumeric('value', 0, 1, 16), new AlphaNumeric('currency', 0, 1, 3), new AlphaNumeric('creditDebit', 0, 1, 1),
    ], 0, 1),
    // Authorised, not booked yet.
    new DataGroup('authorised', [new AlphaNumeric('value', 0, 1, 16), new AlphaNumeric('currency', 0, 1, 3)], 0, 1),
    new DataGroup('limit', [new AlphaNumeric('value', 0, 1, 16), new AlphaNumeric('currency', 0, 1, 3)], 0, 1),
    new AlphaNumeric('nextStatementDate', 0, 1, 8),
  ];
}

class HIKKSS extends SegmentDefinition {
  static Id = 'HIKKSS';
  constructor() { super(HIKKSS.Id); }
  version = 1;
  elements = [
    new Numeric('maxTrans', 0, 1, 3),
    new Numeric('minSigs', 0, 1, 1),
    new Numeric('secClass', 0, 1, 1),
    new DataGroup('params', [new AlphaNumeric('accountRequired', 0, 1, 1)], 0, 1),
  ];
}

for (const def of [new HKKKS(), new HIKKS(), new HIKKSS()]) registerSegmentDefinition(def);

export const CARD_BALANCE_SEG = HKKKS.Id;

type HikksSegment = Segment & {
  balance?: { creditDebit?: string; value?: string; currency?: string; date?: string };
  available?: { value?: string; currency?: string; creditDebit?: string };
  limit?: { value?: string; currency?: string };
};

/** HIKKS as lib-fints' balance answer; null when it states no balance. */
export function readCardBalance(seg: HikksSegment | undefined, today = new Date()): NonNullable<AccountBalanceResponse['balance']> | null {
  const b = seg?.balance;
  const balance = cardAmount(b?.value, b?.creditDebit);
  if (balance === null) return null;
  return {
    date: cardDay(b?.date) ?? today,
    currency: b?.currency || 'EUR',
    balance,
    availableAmount: cardAmount(seg?.available?.value, seg?.available?.creditDebit) ?? undefined,
    creditLimit: cardAmount(seg?.limit?.value, undefined) ?? undefined,
  };
}

/** HKKKS: a card's balance, answered as HKSAL's is. */
export class CardBalanceInteraction extends CustomerOrderInteraction {
  readonly accountNumber: string;

  constructor(accountNumber: string) {
    super(HKKKS.Id, HIKKS.Id);
    this.accountNumber = accountNumber;
  }

  createSegments(config: FinTSConfig): Segment[] {
    const account = bankAccountOf(config, this.accountNumber);
    if (!config.isAccountTransactionSupported(account, HKKKS.Id)) {
      throw Error(`Account ${this.accountNumber} does not support business transaction '${HKKKS.Id}'`);
    }
    const required = config.getTransactionParameters<{ accountRequired?: string }>(HKKKS.Id)?.accountRequired?.trim().toUpperCase();
    return [{
      header: { segId: HKKKS.Id, segNr: 0, version: 1 },
      // Left out where the bank does not ask for it, as the catalogue has it.
      account: required === 'N' ? undefined : internationalAccount(config, account),
      cardNumber: account.accountNumber,
      subAccountId: account.subAccountId,
    } as unknown as Segment];
  }

  handleResponse(response: Message, clientResponse: AccountBalanceResponse): void {
    clientResponse.balance = readCardBalance(response.findSegment<HikksSegment>(HIKKS.Id)) ?? undefined;
  }
}
