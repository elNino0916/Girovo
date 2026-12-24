// Depotumsätze: what was bought, sold, delivered or booked in a Depot.
//
//   HKWDU v4/v5 → HIWDU   Depotumsätze, as an MT536            (HIWDUS)
//
// Layout from the specification (Rel. 2022, C.4.3.2: v5); v4 has the same
// elements in hbci4java's catalogue and is what the Sparkassen and DKB
// declare. The Depot is named the national way (Kontonummer, BLZ), as in
// lib-fints' own HKWPD. Read by lib/mt536.ts. Not tried against a real bank.

import type { FinTSConfig, Message, Segment } from 'lib-fints';
import { AccountGroup, AlphaNumeric, Binary, DataGroup, Numeric, SegmentDefinition, registerSegmentDefinition } from './fints-internals.js';
import type { DepotMovesAnswer, PagedRead } from './fints-types';
import { bankAccountOf } from './account-key.ts';
import { PagedInteraction, type Round } from './fints-paged.ts';
import { repairBankText } from './format.ts';
import { readMt536 } from './mt536.ts';

class HKWDU extends SegmentDefinition {
  static Id = 'HKWDU';
  constructor() { super(HKWDU.Id); }
  version = 5;
  elements = [
    new AccountGroup('depot', 1, 1),
    new AlphaNumeric('allDepots', 1, 1, 1),
    // Wertpapierreferenz (Art:Nummer): one security only. Never sent: all of them are asked for.
    new DataGroup('security', [new AlphaNumeric('kind', 0, 1, 1), new AlphaNumeric('number', 0, 1, 30)], 0, 1),
    new AlphaNumeric('fromDate', 0, 1, 8),
    new AlphaNumeric('toDate', 0, 1, 8),
    new Numeric('maxEntries', 0, 1, 4),
    new AlphaNumeric('offset', 0, 1, 35),
  ];
}

class HIWDU extends SegmentDefinition {
  static Id = 'HIWDU';
  constructor() { super(HIWDU.Id); }
  version = 5;
  elements = [new Binary('statement', 0, 1)];
}

class HIWDUS extends SegmentDefinition {
  static Id = 'HIWDUS';
  constructor() { super(HIWDUS.Id); }
  version = 5;
  elements = [
    new Numeric('maxTrans', 0, 1, 3),
    new Numeric('minSigs', 0, 1, 1),
    // Sicherheitsklasse came with v5: the Sparkassen's v4 goes straight on to the days.
    new Numeric('secClass', 0, 1, 1, 5),
    new DataGroup('params', [new Numeric('days', 0, 1, 4)], 0, 1),
  ];
}

for (const def of [new HKWDU(), new HIWDU(), new HIWDUS()]) registerSegmentDefinition(def);

export const DEPOT_MOVES_SEG = HKWDU.Id;

/** How far back is asked for, where the bank keeps them longer: a year. */
const ASKED_DAYS = 365;

/** The first day to ask for (yyyy-mm-dd): a year back, or as far as the bank keeps them. */
export function depotMovesFrom(config: FinTSConfig, today = new Date()): string {
  const kept = config.getTransactionParameters<{ days?: number }>(HKWDU.Id)?.days;
  const days = kept && kept > 0 ? Math.min(kept, ASKED_DAYS) : ASKED_DAYS;
  const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** The parts of the MT536 as they came: one stream over all rounds. */
export class DepotMovesInteraction extends PagedInteraction<string> {
  readonly accountNumber: string;
  /** yyyy-mm-dd */
  readonly from: string;

  constructor(accountNumber: string, from: string, next?: Round<string>) {
    super(HKWDU.Id, HIWDU.Id, next);
    this.accountNumber = accountNumber;
    this.from = from;
  }

  protected again(next: Round<string>) {
    return new DepotMovesInteraction(this.accountNumber, this.from, next);
  }

  createSegments(config: FinTSConfig): Segment[] {
    const account = bankAccountOf(config, this.accountNumber);
    if (!config.isAccountTransactionSupported(account, HKWDU.Id)) {
      throw Error(`Account ${this.accountNumber} does not support business transaction '${HKWDU.Id}'`);
    }
    return [{
      header: { segId: HKWDU.Id, segNr: 0, version: config.getMaxSupportedTransactionVersion(HKWDU.Id) ?? 5 },
      depot: { accountNumber: account.accountNumber, subAccountId: account.subAccountId, bank: account.bank },
      allDepots: 'N',
      fromDate: this.from.replace(/-/g, ''),
      offset: this.offset,
    } as unknown as Segment];
  }

  handleResponse(response: Message): void {
    for (const seg of response.findAllSegments<Segment & { statement?: string }>(HIWDU.Id)) {
      if (seg.statement) this.read.items.push(seg.statement);
    }
    this.read.unreadable += response.findAllUnknownSegments(HIWDU.Id).length;
  }
}

/** The read for the browser. Counts only in the log. */
export function depotMovesAnswer(read: PagedRead<string>, from: string, readAt = new Date()): DepotMovesAnswer {
  const { moves, unreadable } = readMt536(read.items.join('\n'));
  const lost = read.unreadable + unreadable;
  console.log(`[depot-moves] moves=${moves.length} unreadable=${lost} complete=${read.complete}`);
  return {
    moves: moves.map((m) => ({ ...m, name: repairBankText(m.name) || m.isin || m.wkn || '', text: repairBankText(m.text) })),
    from,
    complete: read.complete,
    unreadable: lost,
    readAt: readAt.toISOString(),
  };
}
