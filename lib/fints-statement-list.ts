// The bank's overview of an account's Kontoauszüge (HKKAU, "Übersicht
// Kontoauszüge"): which statements there are, by number and year.
//
// Asked without a number, HKEKA hands out only statements nobody has fetched
// yet, and one opened in the online banking counts as fetched: banks at
// Atruvia (VR banks, Renault Bank) then answer 3010 "Es liegen keine elektron.
// Dokumente vor" while their overview lists a year of them. So the overview is
// read, and what it lists is asked for by number (lib/bank-statements.ts).
//
// Element order after python-fints' definitions: number, receipt (0/1/2),
// may be collected (J/N), year, day it was made, time, kind. It worked at a VR
// bank (Atruvia, 2026-12-25). The answer (HIKAU) stays unregistered and is read here,
// so a shape we did not expect costs an entry, never the dialog.

import type { FinTSConfig, Message, Segment } from 'lib-fints';
import {
  AccountGroup, AlphaNumeric, InternationalAccountGroup, Numeric, SegmentDefinition, internationalAccount, registerSegmentDefinition,
  splitBySeparator,
} from './fints-internals.js';
import { bankAccountOf } from './account-key.ts';
import { PagedInteraction, type Round } from './fints-paged.ts';

class HKKAU extends SegmentDefinition {
  static Id = 'HKKAU';
  constructor() { super(HKKAU.Id); }
  version = 2;
  elements = [
    new AccountGroup('account', 1, 1, 1, 1),
    new InternationalAccountGroup('account', 1, 1, 2),
    new Numeric('maxEntries', 0, 1, 4),
    // Not "continuationMark" (lib/fints-paged.ts).
    new AlphaNumeric('offset', 0, 1, 35),
  ];
}

registerSegmentDefinition(new HKKAU());

export const STATEMENT_LIST_SEG = HKKAU.Id;
const ANSWER_SEG = 'HIKAU';

/** One statement the bank has, as its overview names it. */
export type ListedStatement = { number: number; year: number };

/** One HIKAU's content; null when it names no statement, or one the bank says cannot be collected. */
export function readHikau(raw: string): ListedStatement | null | 'withheld' {
  const [number = '', , collectable = '', year = '', made = ''] = splitBySeparator(raw, '+').map((e) => e.trim());
  if (!/^\d{1,5}$/.test(number) || Number(number) === 0) return null;
  if (collectable === 'N') return 'withheld';
  const y = /^\d{4}$/.test(year) ? year : /^\d{8}$/.test(made) ? made.slice(0, 4) : '';
  if (!y || Number(y) < 1990) return null;
  return { number: Number(number), year: Number(y) };
}

/** The overview of one account's statements, every part of it. */
export class StatementListInteraction extends PagedInteraction<ListedStatement> {
  readonly accountNumber: string;

  constructor(accountNumber: string, next?: Round<ListedStatement>) {
    super(HKKAU.Id, ANSWER_SEG, next);
    this.accountNumber = accountNumber;
  }

  protected again(next: Round<ListedStatement>) {
    return new StatementListInteraction(this.accountNumber, next);
  }

  createSegments(config: FinTSConfig): Segment[] {
    const account = bankAccountOf(config, this.accountNumber);
    const version = config.getMaxSupportedTransactionVersion(HKKAU.Id) ?? 1;
    return [{
      header: { segId: HKKAU.Id, segNr: 0, version },
      account: version === 1
        ? { accountNumber: account.accountNumber, subAccountId: account.subAccountId, bank: account.bank }
        : internationalAccount(config, account),
      offset: this.offset,
    } as Segment];
  }

  handleResponse(response: Message): void {
    for (const seg of response.findAllUnknownSegments(ANSWER_SEG) as unknown as { rawData?: string }[]) {
      const listed = readHikau(String(seg.rawData ?? ''));
      if (listed === null) this.read.unreadable++;
      else if (listed !== 'withheld') this.read.items.push(listed);
    }
  }
}
