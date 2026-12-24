// What became of an Echtzeitüberweisung: asked of the bank under the order's
// Auftragsidentifikation.
//
//   HKIPS v1 → HIIPS   SEPA-Instant Payment Status               (HIIPSS)
//
// Layout from the specification (Rel. 2022, C.10.2.9.2). It needs the
// Auftragsidentifikation the bank gave when it took the order (HIIPZ); an
// order whose whole answer was lost has none, and cannot be asked about.
// Not tried against a real bank yet.

import type { FinTSConfig, Message, Segment } from 'lib-fints';
import {
  AlphaNumeric, Binary, CustomerOrderInteraction, DataGroup, InternationalAccountGroup, Numeric, SegmentDefinition, internationalAccount,
  registerSegmentDefinition,
} from './fints-internals.js';
import type { ClientResponseWithResult, InstantOutcome } from './fints-types';
import { bankAccountOf } from './account-key.ts';
import { pickSepaDescriptor } from './fints-sepa.ts';

class HKIPS extends SegmentDefinition {
  static Id = 'HKIPS';
  constructor() { super(HKIPS.Id); }
  version = 1;
  elements = [
    new InternationalAccountGroup('account', 1, 1),
    new DataGroup('supportedFormats', [new AlphaNumeric('descriptor', 1, 99, 256)], 1, 1),
    new AlphaNumeric('orderId', 1, 1, 99),
  ];
}

class HIIPS extends SegmentDefinition {
  static Id = 'HIIPS';
  constructor() { super(HIIPS.Id); }
  version = 1;
  elements = [
    new InternationalAccountGroup('account', 0, 1),
    new AlphaNumeric('sepaDescriptor', 0, 1, 256),
    new Binary('sepaMessage', 0, 1),
    new AlphaNumeric('orderId', 0, 1, 99),
    new AlphaNumeric('cCode', 0, 1, 1),
    new AlphaNumeric('status', 0, 1, 1),
  ];
}

class HIIPSS extends SegmentDefinition {
  static Id = 'HIIPSS';
  constructor() { super(HIIPSS.Id); }
  version = 1;
  elements = [
    new Numeric('maxTrans', 0, 1, 3),
    new Numeric('minSigs', 0, 1, 1),
    new Numeric('secClass', 0, 1, 1),
    new DataGroup('params', [
      new Numeric('waitSeconds', 0, 1, 4),
      new AlphaNumeric('supportedFormats', 0, 9, 256),
    ], 0, 1),
  ];
}

for (const def of [new HKIPS(), new HIIPS(), new HIIPSS()]) registerSegmentDefinition(def);

export function canAskInstant(config: FinTSConfig, accountNumber: string): boolean {
  try {
    const account = bankAccountOf(config, accountNumber);
    return config.isTransactionSupported(HKIPS.Id) && !!account.allowedTransactions?.find((t) => t.transId === HKIPS.Id);
  } catch {
    return false;
  }
}

/**
 * "Status SEPA-Auftrag" in the app's terms. Only 7 says the money arrived,
 * and only 2, 6, 8 and 9 that it did not go. 5 is an R-transaction: it comes
 * back. 1, 3 and 4 are on their way.
 */
export function instantOutcome(code: string | null | undefined): InstantOutcome {
  switch ((code ?? '').trim()) {
    case '7': return 'arrived';
    case '2': case '6': case '8': case '9': return 'failed';
    case '5': return 'returned';
    case '1': case '3': case '4': return 'running';
    default: return 'unknown';
  }
}

export class InstantStatusInteraction extends CustomerOrderInteraction {
  readonly accountNumber: string;
  readonly orderId: string;
  readonly bic: string | undefined;

  constructor(accountNumber: string, orderId: string, bic?: string) {
    super(HKIPS.Id, HIIPS.Id);
    this.accountNumber = accountNumber;
    this.orderId = orderId;
    this.bic = bic;
  }

  createSegments(config: FinTSConfig): Segment[] {
    const account = bankAccountOf(config, this.accountNumber);
    if (!config.isAccountTransactionSupported(account, HKIPS.Id)) {
      throw Error(`Account ${this.accountNumber} does not support business transaction '${HKIPS.Id}'`);
    }
    return [{
      header: { segId: HKIPS.Id, segNr: 0, version: 1 },
      account: { ...internationalAccount(config, account), bic: this.bic || undefined },
      supportedFormats: [pickSepaDescriptor(config, HKIPS.Id)],
      orderId: this.orderId,
    } as unknown as Segment];
  }

  handleResponse(response: Message, clientResponse: ClientResponseWithResult): void {
    const answers = response.findAllSegments<Segment & { orderId?: string; status?: string }>(HIIPS.Id);
    // One order was asked about; an answer naming another one is not its.
    const own = answers.find((a) => !a.orderId?.trim() || a.orderId.trim() === this.orderId);
    clientResponse.instantOutcome = instantOutcome(own?.status);
  }
}
