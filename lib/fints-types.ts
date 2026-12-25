// Shared types for the FinTS layer.
//
// Two things live here:
//   1. Extensions of lib-fints' response/client surface for the custom segments
//      (HKCCS/HKIPZ/HKVMK) that this app registers itself.
//   2. The JSON contract between the route handlers and the browser. Both sides
//      import from here, so a change to a payload shape is a type error rather
//      than a runtime surprise.

import type { ClientResponse, FinTSClient, Statement } from 'lib-fints';
import type { CustomerOrderInteraction } from './fints-internals.js';
import type { VopVerdict } from './fints-vop';
import type { Country } from './fints-connect';
import type { DatedRules, OrderPause, OrderSchedule, PauseRules, StandingRules } from './order-schedule';

export type { TanMethod } from './fints-internals.js';
export type { VopVerdict };
export type { DatedRules, OrderPause, OrderSchedule, PauseRules, StandingRules };

// ---------------------------------------------------------------------------
// lib-fints extensions
// ---------------------------------------------------------------------------

/** HIIPZ (Echtzeitüberweisung) reports an order id and status; HICCS does not. */
export type TransferResult = {
  orderId: string | null;
  cancellationCode: string | null;
  orderStatus: string | null;
};

export type ClientResponseWithResult = ClientResponse & {
  transferResult?: TransferResult;
  /** Vormerkposten parsed from the MT942 in HIVMK. */
  pendingStatements?: Statement[];
  /**
   * Vormerkposten the bank sent beside the Umsätze, in HIKAZ/HICAZ
   * (lib/fints-statements.ts). Undefined when the answer carried none; null
   * when it carried some the app could not read.
   */
  notedStatements?: Statement[] | null;
  /** The Daueraufträge or terminierten Überweisungen of a Bestand read (HICDB/HICSB, lib/fints-orders.ts). */
  bankOrders?: BankOrdersRead;
  /** A list read in parts (lib/fints-paged.ts); what `items` are is the reading interaction's to know. */
  paged?: PagedRead<unknown>;
  /** What the bank says became of an Echtzeitüberweisung (HIIPS, lib/fints-instant-status.ts). */
  instantOutcome?: InstantOutcome;
  /** The document or documents of one message of the bank's Postfach (HIKAA, lib/fints-mailbox.ts). */
  mailDocuments?: MailDocument[];
};

/** A list as collected over however many answers the bank needed for it. */
export type PagedRead<T> = {
  items: T[];
  /** False when the bank had more to send than was collected. */
  complete: boolean;
  /** Entries the app could not read: left out, and counted. */
  unreadable: number;
};

/**
 * One order of the bank's Bestand as lib/fints-orders.ts read it: what the
 * screen shows, plus the raw pieces a deletion has to send back unchanged.
 * The raw part never leaves the server (lib/session.ts keeps it).
 */
export type ReadBankOrder = {
  order: Omit<SerializedBankOrder, 'ref'>;
  raw: {
    sepaDescriptor: string;
    sepaMessage: string;
    /** The answer segment as decoded, for the delete segment's own fields. */
    fields: Record<string, unknown>;
  };
};

/** A Bestand read: the orders, and whether the bank delivered all of them. */
export type BankOrdersRead = {
  orders: ReadBankOrder[];
  /** False when the bank had more to send than this read collected (an Aufsetzpunkt left over). */
  complete: boolean;
  /** Entries the app could not read (a pain message it could not parse); they are left out, and counted. */
  unreadable: number;
};

/**
 * `startCustomerOrderInteraction` / `continueCustomerInteractionWithTan` drive
 * the custom segments, and `currentDialog` tells us whether the bank closed the
 * dialog between decoupled status polls. All three are marked private in the
 * published declarations even though they are ordinary runtime members, so the
 * client is widened here rather than silenced at each call site.
 *
 * The mapped type is what makes that possible: intersecting a class type that
 * has private members with an object type declaring the same names collapses to
 * `never`, while `{ [K in keyof FinTSClient]: … }` keeps only the public
 * surface and drops the private brand.
 */
type PublicFinTSClient = { [K in keyof FinTSClient]: FinTSClient[K] };

export type FinTSClientEx = PublicFinTSClient & {
  currentDialog?: { hasEnded: boolean };
  startCustomerOrderInteraction(interaction: CustomerOrderInteraction): Promise<ClientResponseWithResult>;
  continueCustomerInteractionWithTan(segIds: string[], tanReference: string, tan?: string): Promise<ClientResponseWithResult>;
};

// ---------------------------------------------------------------------------
// Wire format: server → browser
// ---------------------------------------------------------------------------

export type BankMeta = {
  blz: string;
  bankName: string;
  brand: string;
  bic: string | null;
};

export type SerializedTanMethod = {
  id: number;
  name: string;
  version: number;
  isDecoupled: boolean;
  activeTanMedia: string[];
  tanMediaRequirement: number;
  decoupled: {
    waitBeforeFirst: number;
    waitBetween: number;
    maxStatusRequests: number;
  } | null;
  /**
   * For a method with a typed TAN: the longest TAN the bank takes, and
   * whether it is digits only — as its HITANS says. Null where it does not
   * (and on a device remembered before the app read them).
   */
  tanMaxLength?: number | null;
  tanNumeric?: boolean | null;
};

export type SerializedAccount = {
  accountNumber: string;
  iban: string | null;
  bic: string | null;
  currency: string;
  accountType: string;
  holder: string;
  product: string | null;
  limit: number | null;
  canStatements: boolean;
  canBalance: boolean;
  /**
   * The balance the bank put into the account list itself (HIUPD extension,
   * lib/upd-extension.ts), as of its own date; null without one. Used for an
   * account the bank offers no other figure for (a Bausparvertrag at a
   * Sparkasse, issue #22).
   */
  listedBalance?: SerializedBalance | null;
  canTransfer: boolean;
  canInstant: boolean;
  /**
   * Vorgemerkte can be fetched on their own (HKVMK). A bank without it may
   * still send them with the Umsätze (`pending` on a statement answer).
   */
  canPending: boolean;
  /**
   * Terminierte Überweisungen (HKCSE/HKCSB/HKCSL) and Daueraufträge
   * (HKCDE/HKCDB/HKCDL), each where the BPD declares the segment and the
   * account's UPD allows it — with the bank's rules for them. Absent or null:
   * the account offers none of it.
   */
  dated?: (OrderCaps & { rules: DatedRules }) | null;
  standing?: (OrderCaps & { rules: StandingRules; pause?: PauseRules | null }) | null;
  /** A Depot whose holdings can be read (HKWPD in the account's UPD). */
  canPortfolio?: boolean;
  /** The bank hands out its own Kontoauszüge for the account (HKEKA). */
  canBankStatements?: boolean;
  /** Direct debits the bank would still take back (HKDSB), and what a return costs. Null: the bank does not list them. */
  returns?: ReturnCaps | null;
  /** The bank says what became of an Echtzeitüberweisung (HKIPS). */
  canInstantStatus?: boolean;
  /** A Depot whose bookings can be read (HKWDU). */
  canDepotMoves?: boolean;
  /** The login has a Postfach at the bank that can be read (HKPOF, HKKAA). It is the login's: every account of it says so. */
  canMailbox?: boolean;
};

/** What an account can do with the direct debits taken from it. */
export type ReturnCaps = {
  /** One can be returned (HKDSW), not only listed. */
  return: boolean;
  /** What the bank charges for a return; null when it names nothing. */
  fee: { amount: number; currency: string } | null;
};

/** Why a direct debit goes back: MD06, the customer objects; MD01, there never was a mandate. */
export type ReturnReason = 'MD01' | 'MD06';

/** One direct debit of the bank's list of those that can go back. */
export type SerializedDirectDebit = {
  /** The server's handle for this entry of the last read. Opaque. */
  ref: string;
  /** Who collected it. */
  name: string;
  iban: string;
  /** Positive. */
  amount: number;
  currency: string;
  /** yyyy-mm-dd; may lie ahead for one still to come. */
  bookedOn: string;
  purpose: string;
  e2eReference: string;
  mandateReference: string;
  creditorId: string;
  /** Returned already, and when. */
  returned: boolean;
  returnedOn: string | null;
  /** Whether it can be returned here. */
  returnable: boolean;
};

export type DirectDebitsAnswer = { debits: SerializedDirectDebit[]; complete: boolean; unreadable: number };

/** 'running': on its way. 'returned': it came back. 'unknown': the bank said nothing the app can read. */
export type InstantOutcome = 'arrived' | 'running' | 'returned' | 'failed' | 'unknown';

/** One booking in a Depot, from the bank's MT536 (lib/mt536.ts). What it left out is null. */
export type DepotMove = {
  name: string;
  isin: string | null;
  wkn: string | null;
  /** Units, or the nominal value of a bond (`nominal`). Always positive: `direction` says which way. */
  quantity: number | null;
  nominal: boolean;
  direction: 'in' | 'out' | null;
  /** What was booked for it, positive. */
  amount: number | null;
  currency: string | null;
  /** Against payment, or free of it. */
  paid: boolean | null;
  /** Bought or sold and delivered; a corporate action; lent; pledged. */
  kind: 'settlement' | 'corporate' | 'lending' | 'collateral' | null;
  /** yyyy-mm-dd */
  day: string | null;
  reversal: boolean;
  /** The bank's own words on it. */
  text: string;
};

export type DepotMovesAnswer = {
  moves: DepotMove[];
  /** The first day asked for (yyyy-mm-dd). */
  from: string;
  complete: boolean;
  unreadable: number;
  /** When the bank was asked (ISO). */
  readAt: string;
};

/** One message in the bank's Postfach, as its list names it. */
export type SerializedMail = {
  /** The server's handle for this entry of the last read. Opaque. */
  ref: string;
  subject: string;
  /** The bank's name for this kind of message. */
  kind: string | null;
  /** yyyy-mm-dd: when it was put there, and how long it stays. */
  date: string | null;
  keptUntil: string | null;
  /** Fetched before, here or elsewhere. */
  read: boolean;
  /** The bank waits for the customer to confirm it, by a day if it names one. */
  receiptOpen: boolean;
  receiptUntil: string | null;
};

export type MailboxAnswer = {
  mails: SerializedMail[];
  complete: boolean;
  unreadable: number;
  /** With no message at all: what the bank said about it, in its own words. Empty where it said nothing. */
  bankSays: string[];
};

/** What a message holds: a file, and its words where it is text or markup. */
export type MailDocument = {
  fileName: string | null;
  ext: string;
  mime: string;
  text: string | null;
  /** The file, base64. */
  data: string;
};

/** What a fetch of the bank's Kontoauszüge brought (lib/bank-statements.ts). */
export type BankStatementsAnswer = {
  /** Statements the bank handed out. */
  received: number;
  /** Of them, the ones not kept before. */
  added: number;
  /** The bank has more waiting than this read fetched. */
  more: boolean;
  /** Statements the bank lists but did not hand out. */
  missed: number;
  /** Some could not be kept on this machine: they are held for this session only. */
  held: boolean;
};

/**
 * One holding of a Depot, as the bank's statement of holdings (MT535 in
 * HIWPD) states it. What the bank left out is null, never a stand-in.
 */
export type SerializedHolding = {
  name: string;
  isin: string | null;
  wkn: string | null;
  /** Units held (Stück), where the bank counts in units. */
  quantity: number | null;
  /** The last price per unit — a percentage of the nominal value for a bond (pricePercent). */
  price: number | null;
  pricePercent: boolean;
  /** When the price was set (ISO). */
  priceDate: string | null;
  /** What the holding is worth, in `currency`. */
  value: number | null;
  currency: string;
  /** The price per unit it was bought at, where the bank says. */
  acquisitionPrice: number | null;
};

/** A Depot's holdings and their total, as one read of the bank's found them. */
export type SerializedPortfolio = {
  /** The bank's own total; null when it sent none. */
  totalValue: number | null;
  currency: string;
  holdings: SerializedHolding[];
  /** When the bank was asked (ISO): prices move, so the read is dated. */
  readAt: string;
};

/** What an account can do with one kind of bank-held order. */
export type OrderCaps = {
  /** Can be placed (HKCSE / HKCDE). */
  create: boolean;
  /** The bank's list can be read (HKCSB / HKCDB). */
  list: boolean;
  /** One can be deleted (HKCSL / HKCDL). */
  remove: boolean;
  /** One can be changed (HKCSA / HKCDN). */
  change: boolean;
};

/** A Dauerauftrag ('standing') or a terminierte Überweisung ('dated'). */
export type BankOrderKind = 'standing' | 'dated';

/**
 * One order the bank holds for the account, as its Bestand lists it — the
 * payment as the bank keeps it in the pain.001, and when it runs.
 */
export type SerializedBankOrder = {
  /** The server's handle for this entry of the last read: what a deletion names. Opaque. */
  ref: string;
  kind: BankOrderKind;
  /** The bank's Auftragsidentifikation. */
  orderId: string | null;
  /** The payee, as the bank keeps the name. */
  name: string;
  iban: string;
  bic: string | null;
  /** Positive, in euros. */
  amount: number;
  currency: string;
  purpose: string;
  /** When it runs; null when the bank's answer did not say in a way the app could read. */
  schedule: OrderSchedule | null;
  /** Further payments in the same order (a bank may keep several in one); 0 for the usual single one. */
  more: number;
  /** Whether it can be deleted here: the account allows it and the bank did not mark it otherwise. */
  deletable: boolean;
  /** Whether it can be changed here (amount, purpose, date or rhythm — never the payee): as for deleting. */
  changeable: boolean;
  /** A Dauerauftrag's Aussetzung, as the bank keeps it; null or absent without one. */
  paused?: OrderPause | null;
  /** Whether it can be paused here: as for deleting. */
  pausable?: boolean;
};

export type SerializedBalance = {
  balance: number;
  currency: string;
  date: Date | string;
  availableAmount: number | null;
  creditLimit?: number | null;
  notedBalance?: number | null;
};

export type SerializedTransaction = {
  valueDate: Date | string;
  entryDate: Date | string;
  /**
   * The Buchungstag as the bank names it (the Wertstellung where it names
   * none), yyyy-mm-dd — a day, with no time zone in it. `entryDate` is a
   * moment the fetching device made of that day in its own time, so its UTC
   * string says another day depending on the format and on where the device
   * was; this does not. Set where a booking is read (lib/serialize.ts);
   * absent on a booking kept from before bookings carried it, and on one
   * read from a CSV file, whose `entryDate` is the bare day already. Read it through
   * bankDay() in lib/format.ts, which works the day out where it is absent.
   */
  bankDay?: string;
  /** Already signed: debit negative, credit positive. */
  amount: number;
  currency: string;
  purpose: string;
  bookingText: string;
  remoteName: string;
  remoteIban: string;
  /** The counterparty's BIC (MT940 ?30 may carry a BLZ instead). Never a creditor ID. */
  remoteBic: string;
  /**
   * The SEPA creditor identifier (or, rarely, debtor identifier) the bank
   * filed separately — MT940's CRED+/DEBT+. Optional because CAMT leaves it
   * inside the purpose; read it through txCreditorId() in lib/categories.ts,
   * which looks in both places.
   */
  creditorId?: string;
  /**
   * The party behind the account holder: the "abweichender Empfänger" of a
   * payment (MT940 ABWE+, CAMT UltmtCdtr) or the "abweichender Auftraggeber"
   * of money coming in (ABWA+, UltmtDbtr). A Sparkasse Visa Debit payment
   * names its card processor as `remoteName` and the shop only here. Read it
   * through counterpartyName() in lib/categories.ts.
   */
  ultimateName?: string;
  /**
   * Set when the payee and identifiers were read out of the purpose lines
   * (lib/purpose-party.ts): "purpose" and the fields filled from them.
   */
  fromPurpose?: string;
  /** With `fromPurpose`: the purpose as the bank sent it, so later rules can read it again. */
  rawPurpose?: string;
  e2eReference: string;
  mandateReference: string;
  customerReference: string;
  bankReference: string;
  transactionCode: string;
  primeNotesNr: string;
  textKeyExtension: string;
  additionalInformation: string;
  statementNumber: string;
};

/**
 * One MT940/CAMT statement block's own balances, exactly as the bank sent them.
 *
 * The client uses these to *verify* a reconstructed balance history — opening
 * plus the block's bookings must land on its closing — and refuses to draw a
 * Kontoverlauf it cannot check. A balance the bank omitted is null, never 0:
 * lib-fints' CAMT parser substitutes 0 for a missing opening balance, and a
 * made-up zero must not pass as a real figure.
 */
export type StatementBlock = {
  openingBalance: number | null;
  openingDate: string | null;
  closingBalance: number | null;
  closingDate: string | null;
  currency: string;
  /** Bookings in this block. */
  count: number;
};

export type BankMessage = { subject: string; text: string };

/** Every TAN-gated endpoint answers with this shape when the bank wants SCA. */
export type TanRequired = {
  needsTan: true;
  /**
   * True: the approval happens in the bank's app, and /api/tan-poll is asked
   * until it is in. False: the user types a TAN, which /api/tan-poll takes.
   */
  decoupled: boolean;
  tanChallenge: string | null;
  tanMediaName: string | null;
  /** photoTAN or chipTAN QR: the graphic to scan, as a data URL. */
  tanImage: string | null;
  /** chipTAN optisch: the code the flicker graphic shows (lib/flicker.ts). */
  flicker: string | null;
  accountNumber?: string;
};

export type ConnectResponse =
  | {
      sessionId: string;
      bank: BankMeta;
      restored: true;
      accounts: SerializedAccount[];
      selectedTanMethod: SerializedTanMethod | null;
      /** Not a remembered device: the server took the PIN and has no approval methods at all (FinTS/Connect). */
      withoutApproval?: true;
    }
  | {
      sessionId: string;
      bank: BankMeta;
      restored?: false;
      tanMethods: SerializedTanMethod[];
      bankMessages: BankMessage[];
      /**
       * A remembered device that must log in afresh: its bank knows Girovo's
       * own product ID now, and the device was set up under the previous one
       * (lib/product-fallback.ts).
       */
      productChanged?: true;
    };

export type SelectTanResponse =
  | { chooseTanMedia: string[] }
  | TanRequired
  | {
      needsTan: false;
      accounts: SerializedAccount[];
      deviceSaved: boolean;
      /**
       * The bank refused Girovo's own product ID only at this step, and the
       * remembered device opened as it is, under the previous one, with
       * the TAN method it was set up with.
       */
      restored?: true;
      selectedTanMethod?: SerializedTanMethod | null;
    };

export type TanPollResponse =
  /** Not approved yet. `again`: the bank asks for another TAN after the one sent, with its new challenge. */
  | { status: 'pending'; again?: TanRequired }
  | { status: 'dialog_ended'; type: string; accountNumber?: string }
  /**
   * The bank answered the approval with an error. 'refused': its answer
   * refuses the operation and says nothing else (lib/bank-answer.ts) — for an
   * order, no money moved. 'unclear': an error that does not say so (a dialog
   * abort, or an execution code beside it) — an order may have gone through.
   */
  | (({ status: 'refused' } | { status: 'unclear' }) & { type: string; accountNumber?: string; bankAnswers: string; instantOrderId?: string })
  | { status: 'done'; kind: 'accounts'; accounts: SerializedAccount[]; deviceSaved: boolean }
  | { status: 'done'; kind: 'balance'; accountNumber?: string; balance: SerializedBalance | null }
  | { status: 'done'; kind: 'portfolio'; accountNumber?: string; portfolio: SerializedPortfolio | null }
  | ({ status: 'done'; kind: 'bankStatements'; accountNumber?: string } & BankStatementsAnswer)
  | { status: 'done'; kind: 'statements'; accountNumber?: string; transactions: SerializedTransaction[]; balance: SerializedBalance | null; blocks?: StatementBlock[]; pending?: SerializedTransaction[] | null }
  | { status: 'done'; kind: 'pending'; accountNumber?: string; pending: SerializedTransaction[] }
  | { status: 'done'; kind: 'transfer'; accountNumber?: string; transferResult: TransferResult | null; bankAnswers: string }
  | ({ status: 'done'; kind: 'bankOrders'; accountNumber?: string } & BankOrdersAnswer)
  | { status: 'done'; kind: 'orderDeleted'; accountNumber?: string; bankAnswers: string }
  | { status: 'done'; kind: 'orderPaused'; accountNumber?: string; bankAnswers: string }
  | ({ status: 'done'; kind: 'directDebits'; accountNumber?: string } & DirectDebitsAnswer)
  | { status: 'done'; kind: 'debitReturned'; accountNumber?: string; bankAnswers: string }
  | { status: 'done'; kind: 'instantStatus'; accountNumber?: string; outcome: InstantOutcome; bankAnswers: string }
  | ({ status: 'done'; kind: 'depotMoves'; accountNumber?: string } & DepotMovesAnswer)
  | ({ status: 'done'; kind: 'mailbox'; accountNumber?: string } & MailboxAnswer)
  | { status: 'done'; kind: 'mail'; accountNumber?: string; documents: MailDocument[] };

/** The bank's list of one kind of orders for an account (lib/fints-orders.ts). */
export type BankOrdersAnswer = {
  orderKind: BankOrderKind;
  orders: SerializedBankOrder[];
  /** False when the bank had more to send than the read collected: the list is incomplete. */
  complete: boolean;
  /** Orders the bank listed that the app could not read; left out of `orders`. */
  unreadable: number;
};

export type BankOrdersResponse =
  | TanRequired
  | ({ needsTan: false; accountNumber: string } & BankOrdersAnswer);

/** An order that answers with its return codes only (deleting, pausing, returning a direct debit): refused, unclear, or done. */
export type OrderActionResponse =
  | TanRequired
  | { outcome: 'refused' | 'unclear'; accountNumber: string; bankAnswers: string }
  | { needsTan: false; accountNumber: string; bankAnswers: string };

export type TransactionsResponse =
  | TanRequired
  | {
      needsTan: false;
      accountNumber: string;
      transactions: SerializedTransaction[];
      balance: SerializedBalance | null;
      blocks?: StatementBlock[];
      /**
       * Vorgemerkte the bank sent with these Umsätze; absent when it sent
       * none, null when it sent some the server could not read. Never part
       * of `transactions`, `balance` or `blocks`.
       */
      pending?: SerializedTransaction[] | null;
    };

export type PendingResponse =
  | TanRequired
  | { needsTan: false; accountNumber: string; pending: SerializedTransaction[] };

export type BalanceResponse =
  | TanRequired
  | { needsTan: false; accountNumber: string; balance: SerializedBalance | null };

export type DirectDebitsResponse = TanRequired | ({ needsTan: false; accountNumber: string } & DirectDebitsAnswer);

export type InstantStatusResponse =
  | TanRequired
  | { needsTan: false; accountNumber: string; outcome: InstantOutcome; bankAnswers: string };

export type DepotMovesResponse = TanRequired | ({ needsTan: false; accountNumber: string } & DepotMovesAnswer);

export type MailboxResponse = TanRequired | ({ needsTan: false; accountNumber: string } & MailboxAnswer);

export type MailResponse = TanRequired | { needsTan: false; accountNumber: string; documents: MailDocument[] };

export type PortfolioResponse =
  | TanRequired
  | { needsTan: false; accountNumber: string; portfolio: SerializedPortfolio | null };

export type BankStatementsResponse =
  | TanRequired
  | ({ needsTan: false; accountNumber: string } & BankStatementsAnswer);

/**
 * What the Namensabgleich turned up, as shown to the user before the transfer
 * is authorised. `verdict` is the bank's own comparison of the payee name we
 * sent against the name behind the IBAN.
 */
export type SerializedVop = {
  verdict: VopVerdict;
  /** The name the bank holds for that IBAN — sent on a Close Match. */
  suggestedName: string | null;
  /** Why no check was possible (Not Applicable). */
  reason: string | null;
  /** The bank's legally required explanation; shown verbatim. */
  infoText: string | null;
  /** The name we submitted, for a side-by-side comparison. */
  submittedName: string;
  iban: string | null;
  validTo: string | null;
};

export type TransferResponse =
  | (TanRequired & { vop?: SerializedVop })
  /** The bank voided the challenge: the user must confirm the VoP result first. */
  | { needsVop: true; accountNumber: string; vop: SerializedVop }
  /**
   * The bank answered the order with an error — refused, or unclear as in TanPollResponse.
   * `instantOrderId`: an unclear Echtzeitüberweisung the bank can be asked about (HKIPS).
   */
  | { outcome: 'refused' | 'unclear'; accountNumber: string; bankAnswers: string; instantOrderId?: string }
  | { needsTan: false; accountNumber: string; transferResult: TransferResult | null; bankAnswers: string; vop?: SerializedVop };

export type MetaResponse = {
  productRegistered: boolean;
  bankCount: number;
  /** Whether this build offers company logos via Brandfetch. Whether the user agreed is theirs to say (logoConsent). */
  merchantLogos: boolean;
};

/** A counterparty recognised as a company, with a logo to show for it. */
export type Merchant = {
  id: string;
  label: string;
  logo: string;
  /**
   * The payment provider the purchase went through, when the shop was only
   * identifiable from the Verwendungszweck because the booking's counterparty
   * was the provider itself. Present exactly when the row shows one company's
   * mark but the statement names another.
   */
  via?: { label: string; logo: string };
};

export type MerchantsResponse = Record<string, Merchant | null>;

export type BankSearchHit = {
  blz: string;
  name: string;
  location: string;
  bic: string;
  url: string;
  brand: string;
  country: Country;
  /** Reached through FinTS/Connect (lib/fints-connect.ts). */
  connect?: true;
};
