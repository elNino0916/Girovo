// Serialisers — map lib-fints objects to plain JSON for the frontend.

import type { AccountBalance, Balance, ClientResponse, PortfolioResponse, Statement } from 'lib-fints';
import type { TanMethod } from './fints-types';
import { accountKeyOf, bankAccountOf } from './account-key';
import { lookupBlz } from './banks';
import { renderFlicker } from './flicker';
import { nearestEntryYear } from './entry-date';
import { repairBankText, statedDay } from './format';
import { camtDay } from './camt-day';
import { parsePurpose } from './sepa-purpose';
import { withPartyFromPurpose } from './purpose-party';
import { balanceFromUpdExtension } from './upd-extension';
import { INSTANT_SEG, TRANSFER_SEG } from './fints-sepa';
import { PENDING_SEG } from './fints-pending';
import { CARD_BALANCE_SEG, CARD_STATEMENT_SEG, CARD_STATEMENT_SEG_HK } from './fints-cards';
import { DEPOT_MOVES_SEG } from './fints-depot-moves';
import { canAskInstant } from './fints-instant-status';
import { hasMailbox } from './fints-mailbox';
import { returnCaps } from './fints-returns';
// Registers HKEKP before any login decodes a BPD, like the order segments below.
import { PDF_STATEMENT_SEG } from './fints-statement-pdf';
// Also registers the order segments and their parameters, before any login
// decodes a BPD (the connect route imports this module).
import { orderCaps } from './fints-orders';
import type {
  SerializedAccount, SerializedBalance, SerializedHolding, SerializedPortfolio, SerializedTanMethod, SerializedTransaction,
  SerializedVop, StatementBlock, TanRequired,
} from './fints-types';
import type { VopResult } from './fints-vop';
import type { Session } from './session';

export function serializeTanMethod(m: TanMethod): SerializedTanMethod {
  return {
    id: m.id,
    name: m.name,
    version: m.version,
    isDecoupled: m.isDecoupled,
    activeTanMedia: m.activeTanMedia || [],
    tanMediaRequirement: m.tanMediaRequirement,
    decoupled: m.decoupled
      ? {
          waitBeforeFirst: m.decoupled.waitingSecondsBeforeFirstStatusRequest,
          waitBetween: m.decoupled.waitingSecondsBetweenStatusRequests,
          maxStatusRequests: m.decoupled.maxStatusRequests,
        }
      : null,
    tanMaxLength: m.tanMaxLength && m.tanMaxLength > 0 ? m.tanMaxLength : null,
    // HITANS "Zulässiges Format": 1 numeric, 2 alphanumeric.
    tanNumeric: m.tanFormat === 1 ? true : m.tanFormat === 2 ? false : null,
  };
}

export function accountsFor(s: Session): SerializedAccount[] {
  const cfg = s.client.config;
  const accts = cfg.bankingInformation?.upd?.bankAccounts || [];
  const bankSupports = (segId: string) => cfg.isTransactionSupported(segId);
  const acctSupports = (a: (typeof accts)[number], segId: string) =>
    !!a.allowedTransactions?.find((t) => t.transId === segId);

  // Diagnostics for "the pending panel doesn't show" reports: unlike HKCCS/
  // HKIPZ (sending money — genuinely gated bank-wide by product agreement),
  // HKVMK is a read-only per-account query like HKKAZ/HKSAL, and some banks
  // don't bother (re-)advertising it in the bank-wide BPD list even though the
  // account-level UPD grants it. Log both sides so a report of "no pending
  // panel" can be traced to whichever list is actually missing HKVMK.
  const bpdIds = (cfg.bankingInformation?.bpd?.allowedTransactions || []).map((t) => t.transId);
  console.log(`[accounts] BPD transactions: ${bpdIds.join(', ') || '(none)'}`);
  for (const a of accts) {
    const acctIds = (a.allowedTransactions || []).map((t) => t.transId);
    console.log(`[accounts] acct ...${String(a.accountNumber).slice(-4)} UPD transactions: ${acctIds.join(', ') || '(none)'}`);
  }

  return accts.map((a) => ({
    // The number, with the sub-account id where the bank uses the number twice (lib/account-key.ts).
    accountNumber: accountKeyOf(a, accts),
    iban: a.iban || null,
    bic: lookupBlz(a.bank?.bankId)?.bic || null,
    currency: a.currency || 'EUR',
    accountType: a.accountType,
    holder: [a.holder1, a.holder2].filter(Boolean).join(', '),
    product: a.product || null,
    // HIUPD nests the figure one level down (limit.limitAmount.value); the
    // Express version read limit.value, which never existed and always sent null.
    limit: a.limit?.limitAmount?.value ?? null,
    // A credit card may have requests of its own instead (lib/fints-cards.ts).
    canStatements: ['HKKAZ', 'HKCAZ', CARD_STATEMENT_SEG, CARD_STATEMENT_SEG_HK].some((id) => acctSupports(a, id)),
    canBalance: acctSupports(a, 'HKSAL') || acctSupports(a, CARD_BALANCE_SEG),
    listedBalance: balanceFromUpdExtension((a as { extension?: string }).extension, a.currency || 'EUR'),
    canTransfer: bankSupports(TRANSFER_SEG) && acctSupports(a, TRANSFER_SEG) && !!a.iban,
    canInstant: bankSupports(INSTANT_SEG) && acctSupports(a, INSTANT_SEG) && !!a.iban,
    // Read-only query (like statements/balance above) — gate on the account's
    // own UPD grant only, not also on the bank-wide BPD list (see note above).
    canPending: acctSupports(a, PENDING_SEG),
    // Terminierte Überweisungen and Daueraufträge: BPD and UPD both, with the
    // bank's rules (lib/fints-orders.ts).
    ...ordersOf(cfg, accountKeyOf(a, accts)),
    // A Depot's holdings, and the bank's own Kontoauszüge: reads like the
    // balance, granted per account.
    canPortfolio: acctSupports(a, 'HKWPD'),
    // Over HKEKA, or as a PDF over HKEKP where that is all the account offers (lib/bank-statements.ts).
    canBankStatements: acctSupports(a, 'HKEKA') || acctSupports(a, PDF_STATEMENT_SEG),
    canDepotMoves: bankSupports(DEPOT_MOVES_SEG) && acctSupports(a, DEPOT_MOVES_SEG),
    canInstantStatus: canAskInstant(cfg, accountKeyOf(a, accts)),
    canMailbox: hasMailbox(cfg),
    returns: returnsOf(cfg, accountKeyOf(a, accts)),
  }));
}

function returnsOf(cfg: Session['client']['config'], accountNumber: string): SerializedAccount['returns'] {
  try {
    return returnCaps(cfg, accountNumber);
  } catch (err) {
    console.warn('[accounts] return capabilities unreadable:', (err as Error)?.message || err);
    return null;
  }
}

function ordersOf(cfg: Session['client']['config'], accountNumber: string): Pick<SerializedAccount, 'dated' | 'standing'> {
  try {
    return orderCaps(cfg, accountNumber);
  } catch (err) {
    // Never at the cost of the account list.
    console.warn('[accounts] order capabilities unreadable:', (err as Error)?.message || err);
    return { dated: null, standing: null };
  }
}

const finite = (n: unknown): number | null => (typeof n === 'number' && Number.isFinite(n) ? n : null);

/**
 * A Depot's holdings as the bank's MT535 states them (lib-fints' parser).
 * The parser files a bond's percentage price under the currency "%"; a
 * holding's own currency is then the Depot's. Null when the answer held no
 * statement the parser could read — an empty Depot is a statement with no
 * holdings, not null.
 */
export function serializePortfolio(resp: PortfolioResponse, fallbackCurrency: string, readAt = new Date()): SerializedPortfolio | null {
  const stmt = resp.portfolioStatement;
  if (!stmt) return null;
  const currency = stmt.currency || fallbackCurrency;
  const holdings = (stmt.holdings || []).map((h): SerializedHolding => {
    const percent = h.currency === '%';
    const date = h.date instanceof Date && !Number.isNaN(h.date.getTime()) ? h.date.toISOString() : null;
    return {
      name: repairBankText(h.name || '').trim() || h.isin || h.wkn || '',
      isin: h.isin || null,
      wkn: h.wkn || null,
      quantity: finite(h.amount),
      price: finite(h.price),
      pricePercent: percent,
      priceDate: date,
      value: finite(h.value),
      currency: !percent && h.currency ? h.currency : currency,
      acquisitionPrice: finite(h.acquisitionPrice),
    };
  });
  return { totalValue: finite(stmt.totalValue), currency, holdings, readAt: readAt.toISOString() };
}

export function serializeBalance(b: AccountBalance | undefined | null): SerializedBalance | null {
  if (!b) return null;
  return {
    balance: b.balance,
    currency: b.currency,
    date: b.date,
    availableAmount: b.availableAmount ?? null,
    creditLimit: b.creditLimit ?? null,
    notedBalance: b.notedBalance ?? null,
  };
}

// The account statement already carries the current balance (closingBalance),
// so one statement query yields both Umsätze and Kontostand — avoiding a
// second SCA approval for a separate balance request.
//
// The "Stand" (as-of) date is the MT940 :62F: closing-balance date, i.e. the
// day the balance was last booked. We must pick the *newest* closing balance:
// some banks return statement blocks newest-first, so taking the positionally
// last block would yield the oldest balance (and a long-stale date).
export function balanceFromStatements(statements: Statement[] | undefined): SerializedBalance | null {
  const withBalance = (statements || []).filter((s) => s.closingBalance?.date);
  if (!withBalance.length) return null;

  const cbTime = (s: Statement) => {
    const t = new Date(s.closingBalance.date).getTime();
    return Number.isNaN(t) ? -Infinity : t;
  };
  const last = withBalance.reduce((a, b) => (cbTime(b) >= cbTime(a) ? b : a));
  const cb = last.closingBalance;
  const av = last.availableBalance;

  return {
    balance: cb.value,
    currency: cb.currency,
    date: cb.date, // MT940 :62F: — the day the balance was last booked
    availableAmount: av ? av.value : null,
  };
}

/** A balance as the bank sent it, or null — never a stand-in. */
function blockBalance(b: Balance | undefined | null): { value: number; date: string } | null {
  if (!b || typeof b.value !== 'number' || !Number.isFinite(b.value)) return null;
  const t = new Date(b.date).getTime();
  if (Number.isNaN(t)) return null;
  // JSON's own rendering of a Date, so the client parses these exactly like
  // the bookings' entryDate/valueDate (and buckets them by *local* day).
  return { value: b.value, date: new Date(t).toISOString() };
}

/**
 * Each statement block's own opening and closing balance, for the client to
 * verify a Kontoverlauf against (lib/balance-history.ts). Blocks keep the
 * bank's order — some send newest first, see balanceFromStatements.
 *
 * lib-fints' CAMT parser fills gaps with balances the bank never sent, and a
 * made-up figure must not pass verification. Both stand-ins are recognisable
 * by identity, because the parser builds every real balance from its own XML
 * node, with its own Date:
 *   - a missing opening becomes { value: 0, date: closing.date } — a zero
 *     that shares the closing balance's very Date object;
 *   - a missing closing becomes the opening balance object itself.
 * MT940 leaves a missing :60F:/:62F: undefined, which maps to null anyway.
 */
export function statementBlocks(statements: Statement[] | undefined): StatementBlock[] {
  return (statements || []).map((st) => {
    const ob = st.openingBalance as Balance | undefined;
    const cb = st.closingBalance as Balance | undefined;
    const openingInvented = !!ob && !!cb && ob !== cb && ob.value === 0 && ob.date === cb.date;
    const closingCopied = !!ob && ob === cb;
    const opening = openingInvented ? null : blockBalance(ob);
    const closing = closingCopied ? null : blockBalance(cb);
    return {
      openingBalance: opening?.value ?? null,
      openingDate: opening?.date ?? null,
      closingBalance: closing?.value ?? null,
      closingDate: closing?.date ?? null,
      currency: cb?.currency || ob?.currency || 'EUR',
      count: (st.transactions || []).length,
    };
  });
}

// Date-only diagnostics for the "Stand" issue — no amounts, names or IBANs are
// logged. Shows how the bank ordered its statement blocks and where the newest
// closing balance sits, so a stale "Stand" date can be traced to real data.
export function logStatementDates(accountNumber: string, statements: Statement[] | undefined): void {
  const iso = (d: Date | string) => {
    const t = new Date(d);
    return Number.isNaN(t.getTime()) ? '??' : t.toISOString().slice(0, 10);
  };
  const blocks = (statements || []).map((s, i) => {
    const txDates = (s.transactions || [])
      .map((t) => (t.entryDate ? nearestEntryYear(t.entryDate, t.valueDate) : t.valueDate))
      .filter(Boolean);
    const newestTx = txDates.length
      ? iso(txDates.reduce((a, b) => (new Date(b) > new Date(a) ? b : a)))
      : '-';
    return `#${i} close=${s.closingBalance ? iso(s.closingBalance.date) : '-'} txs=${(s.transactions || []).length} newestTx=${newestTx}`;
  });
  console.log(`[stmt-dates] acct=...${String(accountNumber).slice(-4)} blocks=${statements?.length ?? 0} | ${blocks.join(' | ')}`);
}

/**
 * The "abweichender Empfänger" of a payment or the "abweichender Auftraggeber"
 * of money coming in — the shop behind a card processor, the employer behind
 * a payroll service. lib-fints reads it from ABWE+/ABWA+ (MT940) and
 * UltmtCdtr/UltmtDbtr (CAMT) through this app's patch; a bank that runs the
 * SEPA tags together without spaces leaves them in the purpose, so that is the
 * fallback. Only the side facing the other party counts: on a payment the
 * ultimate *debtor* is the customer, not the shop.
 */
function ultimateParty(t: Statement['transactions'][number]): string {
  const credit = Number(t.amount) > 0;
  const own = (credit ? t.ultimateDebtor : t.ultimateCreditor) || '';
  const tagged = own ? '' : parsePurpose(t.purpose).fields.find((f) => f.tag === (credit ? 'ABWA' : 'ABWE'))?.value || '';
  return repairBankText(own || tagged).replace(/\s+/g, ' ').trim();
}

/**
 * `currency` stands in where a statement names none: MT942 and a camt report
 * of Vormerkposten carry no balance to read it from. Pass the account's.
 */
export function serializeTransactions(statements: Statement[] | undefined, currency = 'EUR'): SerializedTransaction[] {
  const txs: SerializedTransaction[] = [];
  for (const st of statements || []) {
    for (const t of st.transactions || []) {
      // MT940 names the Buchungstag without a year, and lib-fints guesses
      // it wrong across the turn of the year (lib/entry-date.ts).
      const entryDate = nearestEntryYear(t.entryDate, t.valueDate);
      // The day itself: as a camt statement wrote it (lib/camt-day.ts), else
      // read off the parser's Date here, in the time it was built in — the
      // JSON of that Date no longer says which day was meant.
      const bankDay = camtDay(entryDate || t.valueDate) || statedDay(entryDate || t.valueDate);
      // A bank that writes the payee into the purpose lines (Targobank):
      // read out into the fields (lib/purpose-party.ts).
      txs.push(withPartyFromPurpose({
        valueDate: t.valueDate,
        entryDate,
        ...(bankDay ? { bankDay } : {}),
        amount: t.amount, // already signed: debit negative, credit positive
        currency: st.closingBalance?.currency || currency,
        // Repaired here, once, so the list, the CSV, the categories and the
        // logo lookup all see 'Thüringen' rather than the bank's 'ThA.ringen'.
        purpose: repairBankText(t.purpose || ''),
        bookingText: t.bookingText || '',
        remoteName: repairBankText(t.remoteName || ''),
        remoteIban: t.remoteAccountNumber || '',
        // lib-fints files MT940's CRED+/DEBT+ under remoteIdentifier. That is
        // the creditor's SEPA identifier, not a bank code — it used to be
        // preferred here, which put a Gläubiger-ID where the BIC belongs (on
        // screen and on the printed Buchungsbeleg).
        remoteBic: t.remoteBankId || '',
        creditorId: t.remoteIdentifier || '',
        ultimateName: ultimateParty(t),
        e2eReference: t.e2eReference || '',
        mandateReference: t.mandateReference || '',
        customerReference: t.customerReference || '',
        bankReference: t.bankReference || '',
        transactionCode: t.transactionCode || '',
        primeNotesNr: t.primeNotesNr || '',
        textKeyExtension: t.textKeyExtension || '',
        additionalInformation: t.additionalInformation || '',
        statementNumber: st.number || '',
      }));
    }
  }
  // newest first
  txs.sort((a, b) => new Date(b.entryDate || b.valueDate || 0).getTime() - new Date(a.entryDate || a.valueDate || 0).getTime());
  return txs;
}

/** The account's currency as the UPD names it — 'EUR' when it names none. */
export function accountCurrency(s: Pick<Session, 'client'>, accountNumber: string): string {
  try {
    return bankAccountOf(s.client.config, accountNumber)?.currency || 'EUR';
  } catch {
    return 'EUR'; // not in the UPD, or not unique there
  }
}

/**
 * The Vorgemerkte a statement answer carried: undefined when it carried none,
 * null when they could not be read. Kept apart from the bookings: never part
 * of balanceFromStatements, statementBlocks or logStatementDates.
 */
export function serializeNoted(
  s: Pick<Session, 'client'>,
  accountNumber: string,
  statements: Statement[] | null | undefined,
): SerializedTransaction[] | null | undefined {
  if (!statements) return statements;
  return serializeTransactions(statements, accountCurrency(s, accountNumber));
}

/**
 * The bank wants an approval: what the browser needs to ask for it. Whether
 * the user types a TAN follows the login's method; what they type it from —
 * a graphic to scan, a flicker code, or the challenge's words alone — follows
 * the bank's HHD_UC.
 */
export function tanPayload(resp: ClientResponse, s: Session): TanRequired {
  const decoupled = s.client.config.selectedTanMethod?.isDecoupled ?? true;
  const photo = resp.tanPhoto;
  const tanImage = !decoupled && photo && /^image\/(png|jpeg|gif)$/i.test(photo.mimeType.trim()) && photo.image.length
    ? `data:${photo.mimeType.trim().toLowerCase()};base64,${Buffer.from(photo.image).toString('base64')}`
    : null;
  const flicker = !decoupled && !tanImage && resp.tanChallengeHhdUc ? renderFlicker(resp.tanChallengeHhdUc) : null;
  return {
    needsTan: true,
    decoupled,
    tanChallenge: resp.tanChallenge || null,
    tanMediaName: resp.tanMediaName || null,
    tanImage,
    flicker,
  };
}

export function bankAnswerText(resp: ClientResponse): string {
  return (resp.bankAnswers || [])
    .map((a) => `${a.code}: ${repairBankText(a.text || '')}`)
    .join(' | ');
}

/** The bank's return codes as a set — the VoP flow is steered by these. */
export function bankAnswerCodes(resp: ClientResponse): Set<number> {
  return new Set((resp.bankAnswers || []).map((a) => a.code));
}

export function serializeVop(vop: VopResult, submittedName: string): SerializedVop {
  return {
    verdict: vop.verdict,
    suggestedName: vop.suggestedName,
    reason: vop.reason,
    infoText: vop.infoText,
    submittedName,
    iban: vop.iban,
    validTo: vop.validTo,
  };
}

// Log the bank's return codes for a response — this is what we need to see the
// exact decoupled-TAN handshake a bank uses.
export function logResp(label: string, s: Pick<Session, 'client'> | null, resp: ClientResponse): void {
  const codes = (resp.bankAnswers || []).map((a) => `${a.code}:${a.text}`).join(' | ');
  const ended = s?.client?.currentDialog?.hasEnded;
  console.log(`[${label}] requiresTan=${resp.requiresTan} success=${resp.success} hasEnded=${ended} tanRef=${resp.tanReference || '-'}`);
  console.log(`         codes: ${codes || '(none)'}`);
}
